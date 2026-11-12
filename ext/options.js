/**
 * 选项页（§5.6）：服务地址、Token、测试连接、outbox 列表、权限自检、
 * 扩展 ID 与首次配对三步。
 *
 * 硬约束：页面文本一律 createElement + textContent，绝不 innerHTML（§9 第 9 条）。
 * 静态骨架写在 options.html 里，这里只填内容。
 */

import {
  CONTRACT_VERSION,
  DEFAULT_SERVER,
  getConfig,
  isLocalServer,
  normalizeServer,
  patchState,
  readState,
  saveConfig,
} from './config.js'
import { clearOutbox, flush, readErrors, readOutbox } from './outbox.js'
import { clearBadge, flashOk, showCount, showError } from './badge.js'

const $ = (id) => document.getElementById(id)

const el = {
  versionChip: $('versionChip'),
  footVersion: $('footVersion'),
  statusPill: $('statusPill'),
  statusText: $('statusText'),
  contractNote: $('contractNote'),
  server: $('serverInput'),
  token: $('tokenInput'),
  toggleToken: $('toggleTokenBtn'),
  pasteToken: $('pasteTokenBtn'),
  test: $('testBtn'),
  save: $('saveBtn'),
  testResult: $('testResult'),
  testText: $('testText'),
  pairError: $('pairError'),
  pairErrorTitle: $('pairErrorTitle'),
  pairErrorText: $('pairErrorText'),
  extId: $('extId'),
  lastRequest: $('lastRequest'),
  outboxCount: $('outboxCount'),
  outboxList: $('outboxList'),
  outboxEmpty: $('outboxEmpty'),
  lastErrorLine: $('lastErrorLine'),
  retry: $('retryBtn'),
  clear: $('clearBtn'),
  permList: $('permList'),
  denyList: $('denyList'),
  originsNote: $('originsNote'),
  collectionList: $('collectionList'),
  toasts: $('toasts'),
}

/* ---------------- 小工具 ---------------- */

function message(err) {
  if (!err) return '未知错误'
  return String(err.message || err).slice(0, 160)
}

function hhmm(value) {
  const date = value ? new Date(value) : new Date()
  if (Number.isNaN(date.getTime())) return '—'
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function hostOf(url) {
  try {
    return new URL(url).hostname || '未知来源'
  } catch {
    return '未知来源'
  }
}

function hoursSince(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 0
  return Math.max(0, (Date.now() - date.getTime()) / 3_600_000)
}

function toast(text) {
  const node = document.createElement('div')
  node.className = 'toast'
  node.textContent = text
  el.toasts.appendChild(node)
  setTimeout(() => node.remove(), 2800)
}

function setStatus(tone, text) {
  el.statusPill.dataset.tone = tone
  el.statusText.textContent = text
}

function setTestResult(tone, text) {
  el.testResult.dataset.tone = tone
  el.testText.textContent = text
}

/* ---------------- 连接与配对 ---------------- */

async function persist() {
  const rawServer = el.server.value
  const normalized = normalizeServer(rawServer)
  if (isLocalServer(rawServer) && normalized) {
    el.server.value = normalized
  }
  const saved = await saveConfig({ server: normalized || DEFAULT_SERVER, token: el.token.value })
  if (saved.server !== rawServer.trim() && !normalized) {
    el.server.value = saved.server
    toast('地址只能是 http://127.0.0.1:<端口>，已回退到默认')
  }
  return saved
}

async function checkHealth() {
  const rawServer = el.server.value
  if (!isLocalServer(rawServer)) {
    setStatus('bad', '地址不合法')
    setTestResult('bad', '服务地址只能是 http://127.0.0.1:<端口> 或 http://localhost:<端口>')
    return
  }
  const cfg = await persist()
  const token = cfg.token
  const startedAt = Date.now()

  el.pairError.hidden = true
  el.test.disabled = true
  setTestResult('busy', '正在请求 /api/health…')

  let health = {
    ok: false,
    status: 0,
    at: new Date().toISOString(),
    appVersion: '',
    contractVersion: 0,
    ms: 0,
    detail: '',
  }

  try {
    const res = await fetch(`${cfg.server}/api/health`, {
      method: 'GET',
      headers: { 'X-Auth-Token': token },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    })
    const ms = Date.now() - startedAt
    const body = await res.json().catch(() => null)

    if (res.status === 401) {
      health = { ...health, status: 401, ms, detail: 'unauthorized' }
      setStatus('bad', '未配对')
      setTestResult('bad', '配对失败 · 401')
      el.pairErrorTitle.textContent = '配对失败 · 401'
      el.pairErrorText.textContent =
        'Token 为空、与桌面端不一致，或桌面端换了端口。填入正确 Token 后再测试。'
      el.pairError.hidden = false
      toast('配对失败，请检查 Token')
    } else if (res.ok && body && body.ok === true) {
      const appVersion = typeof body.appVersion === 'string' ? body.appVersion : ''
      const contractVersion = Number(body.contractVersion) || 0
      health = {
        ok: true,
        status: res.status,
        at: new Date().toISOString(),
        appVersion,
        contractVersion,
        ms,
        detail: 'ok',
      }
      setStatus('ok', '已连接')
      setTestResult(
        'ok',
        `连接正常 · 桌面端 ${appVersion || '未知版本'} · 契约版本 ${contractVersion || '?'} · ${ms} ms`,
      )
      if (contractVersion > CONTRACT_VERSION) {
        toast('扩展版本较旧，桌面端可能已更新')
      } else {
        toast('连接正常，可以去招聘页点图标了')
      }
    } else {
      health = { ...health, status: res.status, ms, detail: 'unexpected' }
      setStatus('bad', '连不上')
      setTestResult('bad', `连接异常 · 桌面端返回 ${res.status}`)
      el.pairErrorTitle.textContent = '连接异常'
      el.pairErrorText.textContent = `桌面端在 ${cfg.server} 上回应了 ${res.status}，但它没有返回正常的健康检查结果。`
      el.pairError.hidden = false
    }
  } catch (err) {
    health = {
      ...health,
      status: 0,
      ms: Date.now() - startedAt,
      detail: message(err),
    }
    setStatus('bad', '连不上')
    setTestResult(
      'bad',
      `连不上 ${cfg.server} —— 桌面端没启动，或地址 / 端口不对`,
    )
    el.pairErrorTitle.textContent = '连不上桌面端'
    el.pairErrorText.textContent =
      '确认「岗位拾取」桌面端已经启动，且设置里的端口与上面地址一致。'
    el.pairError.hidden = false
  }

  el.test.disabled = false
  await patchState({ lastHealth: health })
  renderLastRequest(health)
}

function renderLastRequest(health) {
  if (!health || typeof health !== 'object') {
    el.lastRequest.textContent = '—'
    return
  }
  const at = hhmm(health.at)
  if (health.ok) {
    el.lastRequest.textContent = `${at} · ${health.status || 200} 正常`
  } else if (Number(health.status) > 0) {
    el.lastRequest.textContent = `${at} · ${health.status} 失败`
  } else {
    el.lastRequest.textContent = `${at} · 连不上`
  }
}

/* ---------------- 待发送队列 ---------------- */

function errorFor(errors, id) {
  for (let i = errors.length - 1; i >= 0; i -= 1) {
    if (errors[i] && errors[i].id === id) return errors[i]
  }
  return null
}

function buildOutboxItem(capture, errors, pairingNeeded) {
  const li = document.createElement('li')
  li.className = 'out-item'

  const age = hoursSince(capture.capturedAt)
  const rejected = errorFor(errors, capture.id)
  const isAuth = Boolean(rejected && Number(rejected.status) === 401) || (!rejected && pairingNeeded)

  let state = 'offline'
  if (isAuth) state = 'auth'
  else if (age >= 24) state = 'stale'
  li.dataset.state = state

  const top = document.createElement('div')
  top.className = 'out-top'
  const dot = document.createElement('span')
  dot.className = 'o-dot'
  const host = document.createElement('b')
  host.textContent = hostOf(capture.url)
  const time = document.createElement('span')
  time.className = 'out-time num'
  time.textContent = hhmm(capture.capturedAt)
  top.append(dot, host, time)

  const title = document.createElement('div')
  title.className = 'out-title'
  title.textContent = String(capture.pageTitle || capture.url || '未命名页面')
  title.title = title.textContent

  const note = document.createElement('div')
  note.className = 'out-note'
  if (isAuth) {
    note.classList.add('bad')
    note.textContent = '401 鉴权失败 · 已暂停重试'
  } else if (rejected) {
    note.classList.add('bad')
    const status = Number(rejected.status) || 0
    note.textContent = `最近错误 · ${status || '未知'} ${String(rejected.detail || '').slice(0, 80)}`
  } else if (age >= 24) {
    note.classList.add('warn')
    note.textContent = `已积压 ${Math.floor(age)} 小时 · 继续保留`
  } else {
    note.textContent = '桌面端未启动，1 分钟后重试'
  }

  li.append(top, title, note)
  return li
}

async function refreshOutbox() {
  const [list, errors, state] = await Promise.all([readOutbox(), readErrors(), readState()])

  const items = list.map((capture) => buildOutboxItem(capture, errors, state.pairingNeeded))
  el.outboxList.replaceChildren(...items)
  el.outboxList.hidden = items.length === 0
  el.outboxEmpty.hidden = items.length > 0

  el.outboxCount.textContent = `${items.length} 条`
  el.outboxCount.hidden = items.length === 0

  el.retry.disabled = items.length === 0
  el.clear.disabled = items.length === 0

  const latest = errors.length ? errors[errors.length - 1] : null
  if (latest) {
    el.lastErrorLine.hidden = false
    const status = Number(latest.status) || 0
    el.lastErrorLine.textContent = `最近错误 · ${hhmm(latest.at)} · ${status || '网络'} · ${String(
      latest.detail || '',
    ).slice(0, 120)}`
  } else {
    el.lastErrorLine.hidden = true
    el.lastErrorLine.textContent = ''
  }

  return { list, errors, state }
}

/* ---------------- 权限自检 ---------------- */

const WANTED_PERMISSIONS = [
  { code: 'activeTab', label: '读取当前标签页' },
  { code: 'scripting', label: '注入采集脚本' },
  { code: 'storage', label: '保存本地队列' },
  { code: 'alarms', label: '定时重试' },
]

const FORBIDDEN_PERMISSIONS = ['cookies', 'tabs', 'webRequest']

async function renderPermissions() {
  let granted = []
  let origins = []
  try {
    const all = await chrome.permissions.getAll()
    granted = Array.isArray(all.permissions) ? all.permissions : []
    origins = Array.isArray(all.origins) ? all.origins : []
  } catch {
    // getAll 不可用时改用 manifest 声明兜底
  }

  const manifest = chrome.runtime.getManifest()
  const declared = new Set([
    ...(Array.isArray(manifest.permissions) ? manifest.permissions : []),
    ...(Array.isArray(manifest.host_permissions) ? manifest.host_permissions : []),
  ])
  const has = (code) => granted.includes(code) || declared.has(code)

  const rows = WANTED_PERMISSIONS.map((item) => {
    const li = document.createElement('li')
    const icon = document.createElement('span')
    icon.className = 'perm-ico'
    icon.dataset.ok = has(item.code) ? 'true' : 'false'
    icon.textContent = has(item.code) ? '✓' : '✕'
    const label = document.createElement('span')
    label.textContent = item.label
    const code = document.createElement('code')
    code.textContent = item.code
    li.append(icon, label, code)
    return li
  })
  el.permList.replaceChildren(...rows)

  const chips = FORBIDDEN_PERMISSIONS.map((code) => {
    const chip = document.createElement('s')
    const present = granted.includes(code) || declared.has(code)
    chip.dataset.bad = present ? 'true' : 'false'
    chip.textContent = present ? `${code}（已申请！）` : code
    return chip
  })
  const allUrls = origins.some((o) => o === '<all_urls>' || o === '*://*/*')
  const allUrlsChip = document.createElement('s')
  allUrlsChip.dataset.bad = allUrls ? 'true' : 'false'
  allUrlsChip.textContent = allUrls ? '<all_urls>（已申请！）' : '<all_urls>'
  chips.push(allUrlsChip)
  el.denyList.replaceChildren(...chips)

  const shown = origins.length
    ? origins.join(' · ')
    : (Array.isArray(manifest.host_permissions) ? manifest.host_permissions.join(' · ') : '—')
  el.originsNote.textContent = `host_permissions：${shown}`
}

/* ---------------- 目录缓存 ---------------- */

async function renderCollections() {
  const { collections = [], fetchedAt = 0 } = await chrome.storage.local.get([
    'collections',
    'fetchedAt',
  ])
  const list = Array.isArray(collections) ? collections.filter((c) => c && c.id && c.name) : []
  const chips = list.map((col) => {
    const chip = document.createElement('span')
    chip.className = 'col-chip'
    chip.textContent = String(col.name).slice(0, 24)
    return chip
  })
  const uncat = document.createElement('span')
  uncat.className = 'col-chip is-uncat'
  uncat.textContent = '未归类'
  chips.push(uncat)

  if (list.length) {
    el.collectionList.replaceChildren(...chips)
    el.collectionList.title = `目录缓存于 ${hhmm(fetchedAt)}`
  } else {
    const empty = document.createElement('span')
    empty.className = 'col-empty'
    empty.textContent = '还没有缓存目录：连上桌面端后右键菜单才会出现「抓取到 ▸ 目录」'
    el.collectionList.replaceChildren(empty)
  }
}

/* ---------------- 事件 ---------------- */

el.toggleToken.addEventListener('click', () => {
  const hidden = el.token.type === 'password'
  el.token.type = hidden ? 'text' : 'password'
  el.toggleToken.textContent = hidden ? '隐藏' : '显示'
})

el.pasteToken.addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText()
    if (!text || !text.trim()) {
      toast('剪贴板是空的')
      return
    }
    el.token.value = text.trim().slice(0, 200)
    await persist()
    toast('Token 已粘贴')
  } catch {
    toast('浏览器拒绝了剪贴板读取，请手动粘贴')
  }
})

el.test.addEventListener('click', () => {
  checkHealth().catch((err) => {
    el.test.disabled = false
    setTestResult('bad', `测试失败：${message(err)}`)
  })
})

el.save.addEventListener('click', async () => {
  const saved = await persist()
  toast(saved.token ? '设置已保存' : '已保存，但还缺少配对 Token')
  setStatus(saved.token ? 'idle' : 'bad', saved.token ? '待测试' : '未配对')
})

el.server.addEventListener('change', async () => {
  const saved = await persist()
  el.server.value = saved.server
  toast('服务地址已保存')
})

el.token.addEventListener('change', async () => {
  const saved = await persist()
  setStatus(saved.token ? 'idle' : 'bad', saved.token ? '待测试' : '未配对')
  toast(saved.token ? 'Token 已保存' : 'Token 已清空')
})

el.retry.addEventListener('click', async () => {
  el.retry.disabled = true
  setTestResult('busy', '正在补传待发送队列…')
  try {
    const report = await flush()
    if (report.authFailed) {
      await showError('需要重新配对：Token 与桌面端不一致')
      setStatus('bad', '未配对')
      setTestResult('bad', '补传中断 · 需要重新配对（401）')
      el.pairError.hidden = false
      el.pairErrorTitle.textContent = '配对失败 · 401'
      el.pairErrorText.textContent = '队列被暂停了。修好 Token 后再点一次「立即重试」。'
    } else if (report.kept > 0) {
      await showCount(report.kept, `${report.kept} 条待补传，桌面端可能没启动`)
      setTestResult('busy', `还有 ${report.kept} 条没送出去 · ${report.detail || '桌面端未启动'}`)
    } else if (report.rejected > 0) {
      await showError(`有 ${report.rejected} 条被桌面端拒绝`)
      setTestResult('bad', `${report.rejected} 条被拒绝 · ${report.detail}`)
    } else if (report.sent > 0) {
      await flashOk(`已送达 ${report.sent} 条`)
      setTestResult('ok', `${report.sent} 条采集已送达桌面端`)
      toast(`${report.sent} 条采集已送达`)
    } else if (report.total === 0) {
      await clearBadge()
      setTestResult('idle', '队列是空的')
    } else {
      setTestResult('bad', '补传没有成功，稍后再试')
    }
  } catch (err) {
    setTestResult('bad', `补传失败：${message(err)}`)
  }
  el.retry.disabled = false
  await refreshOutbox()
})

el.clear.addEventListener('click', async () => {
  const { list } = await refreshOutbox()
  if (!list.length) {
    toast('队列已经是空的')
    return
  }
  if (!confirm(`清空待发送队列？这 ${list.length} 条采集还没送到桌面端，清空后无法恢复。`)) return
  await clearOutbox()
  await clearBadge()
  toast('已清空待发送队列')
  await refreshOutbox()
})

/* ---------------- 启动 ---------------- */

async function init() {
  const manifest = chrome.runtime.getManifest()
  el.versionChip.textContent = manifest.version
  el.footVersion.textContent = manifest.version
  el.extId.textContent = chrome.runtime.id
  el.contractNote.textContent = `契约版本 ${CONTRACT_VERSION}`

  const cfg = await getConfig()
  el.server.value = cfg.server || DEFAULT_SERVER
  el.token.value = cfg.token

  const state = await readState()
  renderLastRequest(state.lastHealth)
  if (!cfg.token) {
    setStatus('bad', '未配对')
    setTestResult('idle', '填入桌面端 Token 后点「测试连接」')
  } else if (state.lastHealth && state.lastHealth.ok) {
    setStatus('ok', '已连接')
    renderLastRequest(state.lastHealth)
  } else {
    setStatus('idle', '待测试')
  }

  await refreshOutbox()
  await renderPermissions()
  await renderCollections()

  // 别的页面改了 outbox / 目录缓存时同步刷新（service worker 与选项页共用 storage）
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return
    if ('outbox' in changes || 'errors' in changes || 'pairingNeeded' in changes) {
      refreshOutbox().catch(() => {})
    }
    if ('collections' in changes) {
      renderCollections().catch(() => {})
    }
  })
}

init().catch((err) => {
  setStatus('bad', '初始化失败')
  setTestResult('bad', `初始化失败：${message(err)}`)
})
