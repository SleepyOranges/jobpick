import { appendFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow, app, dialog, shell } from 'electron'
import { registerIpc } from './ipc'
import { CaptureQueue } from './queue'
import { ResumeStore } from './resume'
import { startServer, type RunningServer } from './server'
import { SettingsStore } from './settings'
import { Store } from './store'

app.setName('岗位拾取')

/**
 * 启动面包屑：Electron 起不来时窗口不会出现、终端也常常没有输出，
 * 只能靠这些行判断到底走到哪一步。同时写控制台（electron-vite dev 会转发）
 * 和 %APPDATA%/岗位拾取/boot.log。
 */
let bootDir = ''
try {
  bootDir = app.getPath('userData')
} catch {
  bootDir = ''
}
if (!bootDir) bootDir = join(tmpdir(), 'jobpick')
try {
  mkdirSync(bootDir, { recursive: true })
} catch {
  bootDir = ''
}

function bootLog(message: string): void {
  console.log(`[岗位拾取] ${message}`)
  if (!bootDir) return
  try {
    appendFileSync(join(bootDir, 'boot.log'), `${new Date().toISOString()} ${message}\n`, 'utf8')
  } catch {
    /* 日志失败不影响启动 */
  }
}

bootLog(
  `启动 electron=${process.versions.electron} node=${process.versions.node} chromium=${process.versions.chrome} argv=${process.argv.slice(1).join(' ')}`,
)
process.on('uncaughtException', (error) => bootLog(`uncaughtException ${error?.stack ?? error}`))
process.on('unhandledRejection', (reason) => bootLog(`unhandledRejection ${String(reason)}`))

if (!app.requestSingleInstanceLock()) {
  bootLog('已有实例在运行，本次退出')
  app.quit()
}


let mainWindow: BrowserWindow | null = null
let server: RunningServer | null = null
const serverInfo = { running: false, port: 17890 }

function createWindow(preload: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    backgroundColor: '#ECEEF2',
    title: '岗位拾取',
    autoHideMenuBar: true,
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  win.once('ready-to-show', () => {
    bootLog('窗口 ready-to-show')
    win.show()
  })
  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    bootLog(`渲染层加载失败 ${code} ${description} ${url}`)
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    bootLog(`渲染进程退出 ${details.reason} ${details.exitCode}`)
  })
  win.on('closed', () => bootLog('窗口已关闭'))
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
}

app.on('second-instance', () => {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.focus()
})

void app.whenReady().then(async () => {
  bootLog('ready 主进程已就绪')
  const dataDir = app.getPath('userData')
  const log = (message: string): void => {
    try {
      appendFileSync(join(dataDir, 'errors.log'), `${new Date().toISOString()} ${message}\n`, 'utf8')
    } catch {
      /* 日志写不进去不影响主流程 */
    }
  }

  const settings = new SettingsStore(dataDir)
  settings.load()
  const store = new Store(dataDir)
  store.load()
  const resume = new ResumeStore(dataDir)
  resume.load()

  const queue = new CaptureQueue({
    store,
    getSettings: () => settings.get(),
    getApiKey: () => settings.getApiKey(),
    log,
  })

  registerIpc({
    store,
    settings,
    queue,
    resume,
    dataDir,
    serverInfo,
    log,
  })

  const pruned = store.pruneCaptures(settings.get().retainCaptureDays)
  if (pruned) log(`清理过期原文 ${pruned} 条`)

  serverInfo.port = settings.get().port
  try {
    server = await startServer(
      {
        getSettings: () => settings.get(),
        store,
        onCapture: (id) => queue.enqueue(id),
        log,
      },
      serverInfo.port,
    )
    serverInfo.running = true
    serverInfo.port = server.port
    bootLog(`采集服务 127.0.0.1:${server.port}`)
  } catch (error) {
    serverInfo.running = false
    log(String(error))
    bootLog(`采集服务启动失败 ${String(error)}`)
    dialog.showErrorBox('采集服务未能启动', String(error))
  }

  // 启动补偿：有原文但没有记录的，补回队列（§6.2）
  for (const id of store.pendingCaptureIds()) queue.enqueue(id)

  const preload = join(__dirname, '../preload/index.js')
  mainWindow = createWindow(preload)
  bootLog(`窗口已创建 preload=${preload} renderer=${process.env.ELECTRON_RENDERER_URL ?? 'file'}`)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow(preload)
  })

  app.on('before-quit', () => {
    // 最后一次改动不许丢（§7.2）
    store.flushSync()
    if (server) {
      server.close().catch(() => undefined)
      server = null
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

process.on('SIGTERM', () => app.quit())
