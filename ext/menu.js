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

/** 菜单 API 可能整个不存在（权限被收回/浏览器裁剪），一切菜单操作都要先问这一句。 */
function menusAvailable() {
  return Boolean(globalThis.chrome && chrome.contextMenus)
}

/**
 * Edge 目前没有 `chrome.contextMenus.onShown`（Chromium 独有）。有它时菜单能在
 * 弹出前按最新目录重建；没有时只能在 SW 启动时对齐一次缓存。
 */
function menusHaveOnShown() {
  return menusAvailable() && Boolean(chrome.contextMenus.onShown)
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
 *
 * 注意：这里任何一个 API 缺失都不能往外抛。sw.js 是在顶层调用本函数的，
 * 抛出去就等于整份 service worker 求值失败——左手采集也跟着一起死（角标都不动）。
 */
export function installMenu({ capture } = {}) {
  if (typeof capture === 'function') captureRef = capture
  if (registered) return
  registered = true
  if (!menusAvailable()) {
    console.warn('[岗位拾取] 没有 contextMenus API，右键「抓取到 ▸ 目录」不可用')
    return
  }
  if (menusHaveOnShown()) {
    chrome.contextMenus.onShown.addListener(onShown)
  }
  chrome.contextMenus.onClicked.addListener(onClicked)
}

/**
 * 首次安装 / 扩展重载 / SW 启动后补建菜单。
 * 有 onShown 时：建过一次就够，内容在弹出前会自己按最新目录重建；
 * 没有 onShown 时（Edge）：每次启动拿最新目录对齐一遍（连不上桌面端就退回缓存）。
 */
export async function bootstrapMenus() {
  if (!menusAvailable()) return
  try {
    const { menuBuilt = false, menuKey = '' } = await chrome.storage.local.get([
      'menuBuilt',
      'menuKey',
    ])
    if (typeof menuKey === 'string' && menuKey) lastKey = menuKey
    // 有 onShown：菜单在弹出前自己同步，启动时读缓存就够；
    // 没有 onShown（Edge）：启动时同步一次目录（内部有 5 秒 TTL，连不上桌面端也不报错）
    const cols = menusHaveOnShown() ? await readCache() : await syncCollections()
    const key = keyOf(cols)
    if (menuBuilt && (menusHaveOnShown() || key === lastKey)) return
    await withMenuLock(async () => {
      if (menuBuilt && (menusHaveOnShown() || key === lastKey)) return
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
