/**
 * 图标右键菜单：「抓取到 ▸ 目录」（§5.7）。
 *
 * 要点：
 * - 菜单在 onShown 里按当前目录重建，不能只在 onInstalled 建一次（MV3 SW 会休眠）
 * - 只有 id:name 串真的变了才 removeAll 重建，否则只 refresh()，避免菜单闪一下
 * - 桌面端没启动就用 chrome.storage.local 里上一次的目录；从没连过则只有「未归类」
 * - 目录是只读消费方：扩张不提供增删改入口
 */

import { getConfig } from './config.js'

const ROOT_ID = 'cap-root'
const NONE_ID = 'cap:none'
const SEP_ID = 'cap-sep'
const CACHE_TTL_MS = 5000
const MAX_TITLE_CHARS = 24

let captureRef = null
let registered = false
let cachedCols = []
let lastKey = ''
let menuTask = Promise.resolve()

/**
 * 菜单的 removeAll/create 不能并发（bootstrap 与 onShown 可能同时跑），
 * 用一条 promise 串行化，避免 removeAll 把刚建好的项又清掉。
 */
function withMenuLock(fn) {
  const run = menuTask.then(fn, fn)
  menuTask = run.catch(() => {})
  return run
}

function keyOf(cols) {
  return (Array.isArray(cols) ? cols : []).map((c) => `${c.id}:${c.name}`).join('|')
}

function isCollection(value) {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.name === 'string' &&
    value.name.length > 0
  )
}

async function readCache() {
  const { collections = [] } = await chrome.storage.local.get(['collections'])
  return Array.isArray(collections) ? collections.filter(isCollection) : []
}

async function rebuildMenus(cols) {
  const list = (Array.isArray(cols) ? cols : []).filter(isCollection)
  const seen = new Set()
  try {
    await chrome.contextMenus.removeAll()
    chrome.contextMenus.create({ id: ROOT_ID, title: '抓取到', contexts: ['action'] })
    for (const col of list) {
      if (seen.has(col.id)) continue
      seen.add(col.id)
      const title = col.name.slice(0, MAX_TITLE_CHARS) || '未命名目录'
      chrome.contextMenus.create({
        id: `cap:${col.id}`,
        parentId: ROOT_ID,
        title,
        contexts: ['action'],
      })
    }
    chrome.contextMenus.create({
      id: SEP_ID,
      parentId: ROOT_ID,
      type: 'separator',
      contexts: ['action'],
    })
    chrome.contextMenus.create({
      id: NONE_ID,
      parentId: ROOT_ID,
      title: '未归类',
      contexts: ['action'],
    })
    lastKey = keyOf(list)
    cachedCols = list
    await chrome.storage.local.set({ menuKey: lastKey })
  } catch (err) {
    console.warn('[岗位拾取] 重建右键菜单失败', err)
  }
}

/**
 * 目录同步：5 秒内复用缓存（防连点抖动）；桌面端未启动时静默用缓存，不报错。
 */
async function syncCollections() {
  const { collections = [], fetchedAt = 0 } = await chrome.storage.local.get([
    'collections',
    'fetchedAt',
  ])
  cachedCols = Array.isArray(collections) ? collections.filter(isCollection) : []
  if (Date.now() - Number(fetchedAt || 0) < CACHE_TTL_MS) return cachedCols

  try {
    const cfg = await getConfig()
    const res = await fetch(`${cfg.server}/api/collections`, {
      headers: { 'X-Auth-Token': cfg.token },
      cache: 'no-store',
      signal: AbortSignal.timeout(2000),
    })
    if (res.ok) {
      const data = await res.json()
      const fresh = Array.isArray(data && data.collections)
        ? data.collections.filter(isCollection)
        : []
      await chrome.storage.local.set({ collections: fresh, fetchedAt: Date.now() })
      cachedCols = fresh
      return fresh
    }
  } catch {
    // 桌面端未启动：用缓存，不报错
  }
  // 失败也记一次时间，避免每次右键都打网络
  try {
    await chrome.storage.local.set({ fetchedAt: Date.now() })
  } catch {
    // 忽略
  }
  return cachedCols
}

async function onShown(info) {
  const ids = Array.isArray(info && info.menuIds) ? info.menuIds : []
  if (!ids.includes(ROOT_ID)) return // 只处理工具栏图标的右键

  const cols = await syncCollections()
  const key = keyOf(cols)
  if (key !== lastKey) {
    await withMenuLock(async () => {
      if (key === lastKey) return // 等锁期间别人已经建好了
      await rebuildMenus(cols)
    })
  }
  try {
    if (typeof chrome.contextMenus.refresh === 'function') chrome.contextMenus.refresh()
  } catch {
    // refresh 在旧版本不可用；菜单内容本身已经是对的
  }
}

function onClicked(info, tab) {
  const id = String((info && info.menuItemId) || '')
  if (!id.startsWith('cap:')) return
  const collectionId = id === NONE_ID ? null : id.slice(4)
  if (collectionId !== null && !collectionId) return
  if (!captureRef || !tab) return
  try {
    Promise.resolve(captureRef(tab, { collectionId })).catch((err) => {
      console.warn('[岗位拾取] 右键菜单采集失败', err)
    })
  } catch (err) {
    console.warn('[岗位拾取] 右键菜单采集失败', err)
  }
}

/**
 * 注册监听（同一 SW 生命周期内只注册一次），并从存储里恢复 lastKey，
 * 让 SW 休眠重启后的第一次 onShown 不会误判成「目录变了」而重建菜单。
 */
export function installMenu({ capture } = {}) {
  if (typeof capture === 'function') captureRef = capture
  if (registered) return
  registered = true
  chrome.contextMenus.onShown.addListener(onShown)
  chrome.contextMenus.onClicked.addListener(onClicked)
}

/** 首次安装 / 扩展重载后补建菜单：只读缓存，不联网。 */
export async function bootstrapMenus() {
  try {
    const { menuBuilt = false, menuKey = '' } = await chrome.storage.local.get([
      'menuBuilt',
      'menuKey',
    ])
    if (typeof menuKey === 'string' && menuKey) lastKey = menuKey
    if (menuBuilt) return
    const cols = await readCache()
    await withMenuLock(async () => {
      await rebuildMenus(cols)
      await chrome.storage.local.set({ menuBuilt: true })
    })
  } catch (err) {
    console.warn('[岗位拾取] 初始化右键菜单失败', err)
  }
}

/** onInstalled 里调用：浏览器侧的菜单已随扩展重载被清空，下次 bootstrap 重建。 */
export async function resetMenus() {
  lastKey = ''
  await chrome.storage.local.set({ menuBuilt: false, menuKey: '' })
}
