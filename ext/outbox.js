/**
 * outbox：chrome.storage.local.outbox 是「完整 Capture 数组」的待发队列（§5.4）。
 *
 * 状态机（服务端响应见 §3.3）：
 *   202        → 出队
 *   400 / 413  → 出队并记错误
 *   401        → 保留 + 置「需配对」+ 中断（别再刷 401）
 *   429 / 5xx  → 保留 + 中断，交给 alarms 每分钟退避重试
 *   网络错误   → 同上（桌面端没启动是最常见的情况）
 * 出错即中断，保留剩余全部；成功即移除。flush 结束时按索引重建数组，顺序不变。
 */

import { getConfig, patchState } from './config.js'

export const ALARM_NAME = 'flush'

const OUTBOX_KEY = 'outbox'
const ERROR_KEY = 'errors'
const MAX_ERRORS = 20
const FETCH_TIMEOUT_MS = 15_000
const MAX_DETAIL_CHARS = 300

let inflight = null

function isCaptureLike(value) {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.url === 'string'
  )
}

function clampText(value, max) {
  return String(value == null ? '' : value).slice(0, max)
}

async function safeBody(res) {
  try {
    return clampText(await res.text(), MAX_DETAIL_CHARS)
  } catch {
    return ''
  }
}

export async function readOutbox() {
  const { outbox } = await chrome.storage.local.get(OUTBOX_KEY)
  return Array.isArray(outbox) ? outbox.filter(isCaptureLike) : []
}

export async function readErrors() {
  const { errors } = await chrome.storage.local.get(ERROR_KEY)
  return Array.isArray(errors) ? errors.filter((e) => e && typeof e === 'object') : []
}

async function logError(capture, status, detail) {
  const list = await readErrors()
  list.push({
    id: clampText(capture && capture.id, 80),
    url: clampText(capture && capture.url, 300),
    status: Number(status) || 0,
    detail: clampText(detail, MAX_DETAIL_CHARS),
    at: new Date().toISOString(),
  })
  await chrome.storage.local.set({ [ERROR_KEY]: list.slice(-MAX_ERRORS) })
}

/** outbox 非空时建 alarms（已存在就不重建，避免每次 flush 把重试往后推），空时清除。 */
async function syncAlarm(count) {
  try {
    if (count > 0) {
      const existing = await chrome.alarms.get(ALARM_NAME)
      if (!existing) {
        await chrome.alarms.create(ALARM_NAME, { delayInMinutes: 1, periodInMinutes: 1 })
      }
    } else {
      await chrome.alarms.clear(ALARM_NAME)
    }
  } catch {
    // alarms 不可用不该阻断采集
  }
}

/**
 * 入队。本地存储有配额（约 10MB），写不进去时丢最老的采集重试，
 * 只留最后一条还写不进才抛错——宁可丢旧的，也别让新采的一条都进不来。
 */
export async function enqueue(capture) {
  if (!isCaptureLike(capture)) throw new Error('capture 无效')
  const list = await readOutbox()
  list.push(capture)

  let size = list.length
  for (;;) {
    const slice = list.slice(list.length - size)
    try {
      await chrome.storage.local.set({ [OUTBOX_KEY]: slice })
      await syncAlarm(slice.length)
      return slice.length
    } catch (err) {
      if (size <= 1) throw err
      size = Math.max(1, Math.floor(size / 2))
    }
  }
}

export async function clearOutbox() {
  await chrome.storage.local.set({ [OUTBOX_KEY]: [] })
  await syncAlarm(0)
}

/** 同一上下文内并发调用复用同一个 flush，避免两个循环互相覆盖 outbox。 */
export function flush() {
  if (!inflight) {
    inflight = doFlush().finally(() => {
      inflight = null
    })
  }
  return inflight
}

async function doFlush() {
  const list = await readOutbox()
  const report = {
    total: list.length,
    sent: 0,
    kept: 0,
    rejected: 0,
    authFailed: false,
    networkFailed: false,
    detail: '',
  }

  if (!list.length) {
    await syncAlarm(0)
    return report
  }

  const cfg = await getConfig()
  let index = 0

  for (; index < list.length; index += 1) {
    const capture = list[index]
    let res = null
    try {
      res = await fetch(`${cfg.server}/api/captures`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Auth-Token': cfg.token,
        },
        body: JSON.stringify(capture),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
    } catch {
      report.networkFailed = true
      report.detail = '桌面端未启动或地址不通'
      break
    }

    if (res.status === 202) {
      report.sent += 1
      continue
    }

    if (res.status === 401) {
      report.authFailed = true
      report.detail = '配对失败 · 401'
      await patchState({ pairingNeeded: true })
      break
    }

    if (res.status === 400 || res.status === 413) {
      const body = await safeBody(res)
      report.rejected += 1
      report.detail = `${res.status} ${body}`.trim()
      await logError(capture, res.status, body)
      continue
    }

    // 429 / 5xx：保留本条及之后全部，按顺序中断
    const body = await safeBody(res)
    report.detail = `${res.status} ${body}`.trim()
    await logError(capture, res.status, body)
    break
  }

  // 直接按索引重建：index 之前全部已处理（成功或已判死），之后原样保留
  const rest = list.slice(index)
  try {
    await chrome.storage.local.set({ [OUTBOX_KEY]: rest })
  } catch {
    // 写回失败说明配额又满了；保留内存里的 rest 也没意义，交给下次 flush 重读
  }
  await syncAlarm(rest.length)

  report.kept = rest.length
  if (report.sent > 0 && !report.authFailed) {
    await patchState({ pairingNeeded: false })
  }
  await patchState({ lastFlushAt: new Date().toISOString() })
  return report
}
