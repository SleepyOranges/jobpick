/**
 * 配置读写：chrome.storage.local 里的 server / token，以及少量运行状态。
 *
 * 只允许本机地址（127.0.0.1 / localhost），这是 §9 安全要求的硬约束：
 * 任何走到 fetch 的地址都会先经过 normalizeServer() 过滤。
 */

export const DEFAULT_SERVER = 'http://127.0.0.1:17890'
export const CONTRACT_VERSION = 1

const MAX_SERVER_LEN = 200
const MAX_TOKEN_LEN = 200

/**
 * 判断一个地址是否为本机 HTTP 地址。
 * 只接受 http（桌面端没有 https）与 127.0.0.1 / localhost / [::1]。
 */
export function isLocalServer(input) {
  const raw = String(input || '').trim()
  if (!raw || raw.length > MAX_SERVER_LEN) return false
  let url = null
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'http:') return false
  const host = url.hostname.toLowerCase()
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]'
}

/**
 * 归一化服务地址：合法则返回 origin（丢掉路径与尾斜杠），非法返回空串。
 */
export function normalizeServer(input) {
  if (!isLocalServer(input)) return ''
  try {
    return new URL(String(input).trim()).origin
  } catch {
    return ''
  }
}

export async function getConfig() {
  const { server = '', token = '' } = await chrome.storage.local.get(['server', 'token'])
  return {
    server: normalizeServer(server) || DEFAULT_SERVER,
    token: typeof token === 'string' ? token.trim() : '',
  }
}

export async function saveConfig({ server, token } = {}) {
  const safe = {
    server: normalizeServer(server) || DEFAULT_SERVER,
    token: String(token || '').trim().slice(0, MAX_TOKEN_LEN),
  }
  await chrome.storage.local.set(safe)
  return safe
}

/** 运行状态：pairingNeeded / lastHealth / lastFlushAt，仅供界面展示，不参与鉴权。 */
export async function readState() {
  const {
    pairingNeeded = false,
    lastHealth = null,
    lastFlushAt = '',
  } = await chrome.storage.local.get(['pairingNeeded', 'lastHealth', 'lastFlushAt'])
  return {
    pairingNeeded: pairingNeeded === true,
    lastHealth: lastHealth && typeof lastHealth === 'object' ? lastHealth : null,
    lastFlushAt: typeof lastFlushAt === 'string' ? lastFlushAt : '',
  }
}

export async function patchState(patch) {
  if (!patch || typeof patch !== 'object') return
  await chrome.storage.local.set(patch)
}
