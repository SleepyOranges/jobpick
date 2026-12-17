/**
 * 真实浏览器冒烟测试：把 ext/ 装进一个临时 Edge/Chrome 实例，断言
 *   1) sw.js 的 service worker 能求值（顶层不抛错）
 *   2) chrome.action.onClicked 真的注册上了（点图标才有反应）
 *   3) bootstrapMenus 跑过、本地存储里有 menuBuilt
 *
 * 为什么需要它：Node 里的 stub 测试永远不知道浏览器到底有没有 contextMenus.onShown。
 * 这个 bug 就是「Edge 没有 onShown → 顶层抛错 → onClicked 没注册 → 点图标毫无反应」。
 *
 * 跑法：node ext/test/edge-smoke.mjs
 *      EDGE_PATH=<自定义浏览器路径> node ext/test/edge-smoke.mjs
 */
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CANDIDATES = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean)
const BROWSER = CANDIDATES.find((p) => fs.existsSync(p))
if (!BROWSER) {
  console.log('SKIP  没找到 Edge/Chrome，设置 EDGE_PATH 后再跑')
  process.exit(0)
}

const PORT = 9300 + Math.floor(Math.random() * 400)
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'jobpick-edge-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const extId = (() => {
  const key = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8')).key
  const hex = crypto.createHash('sha256').update(Buffer.from(key, 'base64')).digest().subarray(0, 16)
  return [...hex]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .split('')
    .map((x) => String.fromCharCode(parseInt(x, 16) + 97))
    .join('')
})()

const child = spawn(
  BROWSER,
  [
    `--user-data-dir=${PROFILE}`,
    `--load-extension=${EXT}`,
    `--disable-extensions-except=${EXT}`,
    `--remote-debugging-port=${PORT}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--headless=new',
    'about:blank',
  ],
  { detached: true, stdio: 'ignore' },
)
child.unref()

async function version() {
  for (let i = 0; i < 80; i += 1) {
    try {
      return await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()
    } catch {
      await sleep(250)
    }
  }
  throw new Error('CDP 端口没起来')
}

const state = { attached: false, exception: '', sw: null }
let ws
try {
  const ver = await version()
  ws = new WebSocket(ver.webSocketDebuggerUrl)
  let seq = 0
  const pending = new Map()
  ws.onmessage = async (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m)
      pending.delete(m.id)
      return
    }
    if (m.method === 'Target.attachedToTarget' && m.params.targetInfo.type === 'service_worker' && m.params.targetInfo.url.includes(extId)) {
      state.attached = true
      const sid = m.params.sessionId
      await send('Runtime.enable', {}, sid)
      await send('Runtime.runIfWaitingForDebugger', {}, sid)
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails
      state.exception = String(d?.exception?.description || d?.text || '').slice(0, 500)
    }
  }
  function send(method, params = {}, sessionId) {
    return new Promise((resolve) => {
      const id = ++seq
      pending.set(id, resolve)
      const msg = { id, method, params }
      if (sessionId) msg.sessionId = sessionId
      ws.send(JSON.stringify(msg))
    })
  }
  await new Promise((r) => (ws.onopen = r))
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true })
  await sleep(4000)

  if (!state.attached) {
    console.log('FAIL  service worker 没有起来（sw.js 求值失败或扩展没加载）')
    if (state.exception) console.log('      异常：', state.exception)
    process.exitCode = 1
  } else if (state.exception) {
    console.log('FAIL  service worker 顶层抛错：', state.exception)
    process.exitCode = 1
  } else {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
    const sw = list.find((t) => t.type === 'service_worker' && t.url.includes(extId))
    if (!sw) {
      console.log('FAIL  service worker 起来又立刻消失')
      process.exitCode = 1
    } else {
      const c = new WebSocket(sw.webSocketDebuggerUrl)
      let s = 0
      const sp = new Map()
      c.onmessage = (ev) => {
        const m = JSON.parse(ev.data)
        if (m.id && sp.has(m.id)) {
          sp.get(m.id)(m)
          sp.delete(m.id)
        }
      }
      await new Promise((r) => (c.onopen = r))
      const evaluate = (expression) =>
        new Promise((resolve) => {
          const id = ++s
          sp.set(id, resolve)
          c.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
        })
      const r = await evaluate(`(async () => ({
        onClicked: chrome.action.onClicked.hasListeners(),
        menus: Boolean(chrome.contextMenus),
        onShown: Boolean(chrome.contextMenus && chrome.contextMenus.onShown),
        storage: Object.keys(await chrome.storage.local.get(null)).sort(),
      }))()`)
      const v = r.result?.result?.value || {}
      const pass = (name, ok, detail = '') => {
        console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
        if (!ok) process.exitCode = 1
      }
      pass('sw.js 求值不抛错', true)
      pass('chrome.action.onClicked 已注册', v.onClicked === true)
      pass('本地存储里有 menuBuilt', (v.storage || []).includes('menuBuilt'), JSON.stringify(v.storage))
      console.log(`INFO  浏览器没有 contextMenus.onShown：${v.onShown !== true}`)
      c.close()
    }
  }
} finally {
  try { ws?.close() } catch {}
  // 整棵树一起收：只 kill 浏览器主进程会留下 renderer/GPU 子进程，锁住 profile 目录
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  await sleep(500)
  try {
    fs.rmSync(PROFILE, { recursive: true, force: true })
  } catch {
    // 还被占着就留给系统清理，测试结果不受影响
  }
}
