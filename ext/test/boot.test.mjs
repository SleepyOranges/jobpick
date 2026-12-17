/**
 * 回归测试：service worker 顶层求值不能被「可选 API 缺失」打死。
 *
 * 真实故障：Edge 没有 chrome.contextMenus.onShown，installMenu() 在顶层抛出
 * TypeError，整份 sw.js 求值失败 → chrome.action.onClicked 从未注册 →
 * 点工具栏图标没有任何反应（角标都不动，本地存储一次都没被写过）。
 *
 * 跑法：node ext/test/boot.test.mjs
 *      EXT_DIR=<别的目录> node ext/test/boot.test.mjs   # 用来自检测试本身能不能红
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SRC = process.env.EXT_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FILES = ['sw.js', 'menu.js', 'outbox.js', 'badge.js', 'config.js', 'collect.js']

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'jobpick-ext-boot-'))

/** 每个 case 一份独立拷贝：模块图要全新，否则 menu.js 的 registered 会串场。 */
function stage(caseName) {
  const dir = path.join(WORK, caseName)
  fs.mkdirSync(dir, { recursive: true })
  for (const f of FILES) fs.copyFileSync(path.join(SRC, f), path.join(dir, f))
  // 让 Node 把这些 .js 当 ESM 解析（浏览器里由 manifest 的 type: module 决定，与此无关）
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}')
  return dir
}

function events() {
  const listeners = []
  return {
    addListener: (fn) => listeners.push(fn),
    hasListeners: () => listeners.length > 0,
    listeners,
  }
}

/** 最小 chrome 桩：withMenu / withOnShown 决定模拟哪个浏览器。 */
function makeChrome({ withMenu = true, withOnShown = true } = {}) {
  const store = {}
  const menus = []
  const chrome = {
    action: {
      onClicked: events(),
      setBadgeText: async () => {},
      setBadgeBackgroundColor: async () => {},
      setTitle: async () => {},
      getBadgeText: async () => '',
      getTitle: async () => '',
    },
    runtime: {
      id: 'stub',
      getManifest: () => ({ version: '1.0.0' }),
      getURL: (p) => `chrome-extension://stub/${p}`,
      onStartup: events(),
      onInstalled: events(),
    },
    alarms: { onAlarm: events(), get: async () => null, create: async () => {}, clear: async () => {} },
    storage: {
      local: {
        get: async () => ({}),
        set: async (obj) => Object.assign(store, obj),
        onChanged: events(),
      },
    },
    tabs: { query: async () => [] },
    scripting: { executeScript: async () => [] },
  }
  if (withMenu) {
    chrome.contextMenus = {
      onClicked: events(),
      removeAll: async () => menus.splice(0),
      create: (item) => menus.push(item),
      refresh: () => {},
    }
    if (withOnShown) chrome.contextMenus.onShown = events()
  }
  return { chrome, menus, store }
}

let caseId = 0
async function boot(opts) {
  const stub = makeChrome(opts)
  globalThis.chrome = stub.chrome
  const dir = stage(`case-${caseId}`)
  // 扩展自己会 console.warn（比如没有 contextMenus），测试里收走，别弄脏输出
  const realWarn = console.warn
  console.warn = () => {}
  try {
    // 每次从独立拷贝导入，等于一次全新的 SW 冷启动
    await import(pathToFileURL(path.join(dir, 'sw.js')).href + `?case=${caseId++}`)
    // bootstrapMenus() 是在顶层 fire-and-forget 的，给它几个微任务/宏任务
    for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0))
  } finally {
    console.warn = realWarn
  }
  return stub
}

const results = []
function check(name, ok, detail = '') {
  results.push([name, ok, detail])
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
}

/* 1) Edge：有 contextMenus，但没有 onShown（本次真实故障） */
{
  const { chrome, menus, store } = await boot({ withOnShown: false })
  check('Edge 无 onShown：SW 求值不抛错', true)
  check('Edge 无 onShown：action.onClicked 已注册', chrome.action.onClicked.hasListeners())
  check('Edge 无 onShown：右键菜单 onClicked 已注册', chrome.contextMenus.onClicked.hasListeners())
  check('Edge 无 onShown：菜单仍然建出来了', menus.length > 0, `${menus.length} 项`)
  check('Edge 无 onShown：menuBuilt 已落盘', store.menuBuilt === true)
}

/* 2) contextMenus 整个不存在：菜单退化，但左键采集必须还在 */
{
  const { chrome } = await boot({ withMenu: false })
  check('无 contextMenus：SW 求值不抛错', true)
  check('无 contextMenus：action.onClicked 已注册', chrome.action.onClicked.hasListeners())
}

/* 3) Chromium：onShown 存在 */
{
  const { chrome } = await boot({ withOnShown: true })
  check('有 onShown：action.onClicked 已注册', chrome.action.onClicked.hasListeners())
  check('有 onShown：onShown 已注册', chrome.contextMenus.onShown.hasListeners())
}

fs.rmSync(WORK, { recursive: true, force: true })

const failed = results.filter(([, ok]) => !ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length) process.exit(1)
