import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserWindow, app, dialog, shell } from 'electron'
import { registerIpc } from './ipc'
import { CaptureQueue } from './queue'
import { startServer, type RunningServer } from './server'
import { SettingsStore } from './settings'
import { Store } from './store'

app.setName('岗位拾取')

if (!app.requestSingleInstanceLock()) {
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
  win.once('ready-to-show', () => win.show())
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
  } catch (error) {
    serverInfo.running = false
    log(String(error))
    dialog.showErrorBox('采集服务未能启动', String(error))
  }

  // 启动补偿：有原文但没有记录的，补回队列（§6.2）
  for (const id of store.pendingCaptureIds()) queue.enqueue(id)

  const preload = join(__dirname, '../preload/index.js')
  mainWindow = createWindow(preload)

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
