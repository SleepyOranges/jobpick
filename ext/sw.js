/**
 * 岗位拾取 · 采集器 —— service worker（MV3）
 *
 * 左键图标 → 注入采集 → 打包 Capture → 写 outbox → flush（§5.2）
 * 右键图标 → 同一套 capture(tab, { collectionId })，只是落指定目录（§5.7）
 *
 * 注意：这里只做编排，不碰 DOM，不做模型调用。页面数据一律当作不可信输入，
 * 全部截断成纯数据再发出去（§9 第 11 条）。
 */

import { collectFromPage } from './collect.js'
import { CONTRACT_VERSION } from './config.js'
import { flush, enqueue, readOutbox, ALARM_NAME } from './outbox.js'
import { installMenu, bootstrapMenus, resetMenus } from './menu.js'
import { setBadge, clearBadge, flashOk, showCount, showError } from './badge.js'

const CLIENT_NAME = 'jobpick-ext'
const READABILITY_FILE = 'vendor/readability.js'
const MAX_TEXT = 200_000
const MAX_JSONLD_CHARS = 100_000
const MAX_ATTACHMENTS = 20
const MAX_META_CHARS = 1000
const MAX_TITLE_CHARS = 300
const MAX_NAME_CHARS = 200
const MAX_URL_CHARS = 2048

/* ---------------- 纯数据整形（返回值视为不可信） ---------------- */

function clip(value, max) {
  const text = typeof value === 'string' ? value : value == null ? '' : String(value)
  return text.slice(0, max)
}

function httpUrl(value) {
  const raw = clip(value, MAX_URL_CHARS)
  if (!raw) return ''
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return url.href.slice(0, MAX_URL_CHARS)
  } catch {
    return ''
  }
}

function newCaptureId() {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID()
    }
  } catch {
    // 落到手工 v4
  }
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function sanitizeMeta(value) {
  const out = {}
  if (!value || typeof value !== 'object') return out
  let count = 0
  for (const key of Object.keys(value)) {
    if (count >= 8) break
    const name = clip(key, 40)
    const text = clip(value[key], MAX_META_CHARS).trim()
    if (!name || !text) continue
    out[name] = text
    count += 1
  }
  return out
}

function sanitizeAttachments(value) {
  if (!Array.isArray(value)) return []
  const out = []
  const seen = new Set()
  for (const item of value) {
    if (out.length >= MAX_ATTACHMENTS) break
    const url = httpUrl(item)
    if (!url || seen.has(url)) continue
    seen.add(url)
    out.push(url)
  }
  return out
}

/** jsonLd 序列化后必须 ≤ 100KB，超了宁可丢掉也不发一个必被 400 的包。 */
function fitJsonLd(value) {
  if (!value || typeof value !== 'object') return null
  try {
    if (JSON.stringify(value).length <= MAX_JSONLD_CHARS) return value
  } catch {
    return null
  }
  return null
}

function buildCapture(pageUrl, result, collectionId) {
  const source = result || {}
  const rawText = clip(source.rawText, MAX_TEXT)
  const attachments = sanitizeAttachments(source.attachments)

  return {
    id: newCaptureId(),
    contractVersion: CONTRACT_VERSION,
    collectionId: typeof collectionId === 'string' && collectionId ? clip(collectionId, 64) : null,
    client: { name: CLIENT_NAME, version: chrome.runtime.getManifest().version },
    capturedAt: new Date().toISOString(),
    url: httpUrl(pageUrl) || clip(pageUrl, MAX_URL_CHARS),
    pageTitle: clip(source.pageTitle, MAX_TITLE_CHARS),
    sourceName: clip(source.sourceName, MAX_NAME_CHARS) || null,
    rawText,
    truncated: source.truncated === true,
    jsonLd: fitJsonLd(source.jsonLd),
    meta: sanitizeMeta(source.meta),
    attachments,
  }
}

/* ---------------- 角标汇报 ---------------- */

async function reportBadge(report, queuedCount = 0) {
  if (!report) {
    await clearBadge()
    return
  }
  if (report.authFailed) {
    await showError('需要重新配对：Token 与桌面端不一致')
    return
  }
  if (report.kept > 0) {
    await showCount(
      report.kept,
      `桌面端未启动或繁忙，${report.kept} 条已排队，每分钟自动重试`,
    )
    return
  }
  if (report.rejected > 0) {
    await showError(`有 ${report.rejected} 条被桌面端拒绝，详情见选项页`)
    return
  }
  if (report.sent > 0) {
    await flashOk(`已送达 ${report.sent} 条，正在结构化`)
    return
  }
  if (queuedCount > 0) {
    await showCount(queuedCount, `${queuedCount} 条已排队，每分钟自动重试`)
    return
  }
  await clearBadge()
}

/* ---------------- 采集主流程 ---------------- */

async function capture(tab, { collectionId = null } = {}) {
  const tabId = tab && typeof tab.id === 'number' ? tab.id : -1
  if (tabId < 0) {
    await showError('这个标签页不能采集')
    return
  }
  const pageUrl = httpUrl(tab.url)
  if (!pageUrl) {
    await showError('浏览器内部页面不能采集，请打开一个招聘网页')
    return
  }

  await setBadge('…', '正在采集当前页面…')

  // 先注入 Readability（同 world），失败不影响后续：正文会退化到 innerText
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: [READABILITY_FILE],
      world: 'ISOLATED',
    })
  } catch {
    // CSP / 权限都可能让这一步失败，不致命
  }

  let result = null
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      func: collectFromPage,
      world: 'ISOLATED',
    })
    result = injection ? injection.result : null
  } catch (err) {
    const message = err && err.message ? err.message : String(err)
    await showError(`注入失败：${clip(message, 120)}`)
    return
  }

  if (!result || typeof result !== 'object') {
    await showError('注入没有返回可用的数据')
    return
  }
  if (!result.rawText && !result.jsonLd) {
    await showError('本页未取到正文，请改用桌面端「粘贴文本」')
    return
  }

  const cap = buildCapture(pageUrl, result, collectionId)

  let queued = 0
  try {
    queued = await enqueue(cap)
  } catch (err) {
    const message = err && err.message ? err.message : String(err)
    await showError(`本地队列写入失败：${clip(message, 100)}`)
    return
  }

  const report = await flush()
  await reportBadge(report, queued)
}

async function runFlush() {
  const report = await flush()
  await reportBadge(report)
}

async function syncBadgeFromOutbox() {
  const list = await readOutbox()
  if (!list.length) {
    await clearBadge()
    return
  }
  await showCount(list.length, `${list.length} 条采集等待补传，每分钟自动重试`)
}

/* ---------------- 生命周期 ---------------- */

async function onStart() {
  // 浏览器重启：菜单还在，角标先按 outbox 恢复，然后补传
  try {
    await bootstrapMenus()
  } catch {
    // 菜单失败不影响补传
  }
  await syncBadgeFromOutbox()
  await runFlush()
}

async function onInstalled(details) {
  const reason = details && details.reason
  if (reason === 'install' || reason === 'update') {
    await resetMenus()
    try {
      await bootstrapMenus()
    } catch {
      // 忽略
    }
  }
  if (reason === 'install') {
    try {
      await chrome.runtime.openOptionsPage()
    } catch {
      // 打不开就靠用户自己去 chrome://extensions
    }
  }
  await syncBadgeFromOutbox()
  await runFlush()
}

/* ---------------- 注册（每个 SW 生命周期一次） ---------------- */

// 左键采集是唯一主路径，必须第一个挂上：顶层任何一处抛错都会让整份 SW 求值失败，
// 那时 onClicked 没注册，点图标就是「一点反应都没有」（角标都不动）。
chrome.action.onClicked.addListener((tab) => {
  capture(tab, { collectionId: null }).catch((err) => {
    console.warn('[岗位拾取] 采集失败', err)
  })
})

// 右键菜单是可选的：Edge 目前没有 chrome.contextMenus.onShown，菜单 API 也可能整体缺失
try {
  installMenu({ capture })
} catch (err) {
  console.warn('[岗位拾取] 右键菜单注册失败，左键采集不受影响', err)
}

chrome.runtime.onStartup.addListener(() => {
  onStart().catch((err) => console.warn('[岗位拾取] 启动补传失败', err))
})

chrome.runtime.onInstalled.addListener((details) => {
  onInstalled(details).catch((err) => console.warn('[岗位拾取] 安装处理失败', err))
})

chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm || alarm.name !== ALARM_NAME) return
  runFlush().catch((err) => console.warn('[岗位拾取] 定时补传失败', err))
})

// SW 冷启动时补建菜单（已建过则只是一次 storage 读）；不在这里动角标，
// 否则可能把刚写上去的 … / ✓ 覆盖掉。
void bootstrapMenus()
