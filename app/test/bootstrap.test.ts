import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

/**
 * 主进程启动的端到端检查：把 electron 换成桩，真跑 index.ts →
 * settings / store / 采集服务 / IPC 注册 / 窗口创建。
 * 这样即使本机起不来 Chromium 窗口，也能验证我们自己那部分代码没问题。
 */

const dataDir = mkdtempSync(join(process.cwd(), 'test', '.tmp-boot-'))
const PORT = 17981

const appEmitter = new EventEmitter()
const windows: { webContents: { sent: unknown[] } }[] = []
const handlers = new Map<string, (...args: unknown[]) => unknown>()
let windowClosed = false

class FakeBrowserWindow {
  webContents = {
    sent: [] as unknown[],
    send: (channel: string, payload: unknown) => this.webContents.sent.push({ channel, payload }),
    on: () => undefined,
    setWindowOpenHandler: () => undefined,
  }
  constructor() {
    windows.push(this)
  }
  static getAllWindows(): FakeBrowserWindow[] {
    return windowClosed ? [] : (windows as unknown as FakeBrowserWindow[])
  }
  once(event: string, cb: () => void): void {
    if (event === 'ready-to-show') setTimeout(cb, 0)
  }
  on(): void {}
  loadURL(): Promise<void> {
    return Promise.resolve()
  }
  loadFile(): Promise<void> {
    return Promise.resolve()
  }
  isDestroyed(): boolean {
    return false
  }
  isMinimized(): boolean {
    return false
  }
  restore(): void {}
  focus(): void {}
  show(): void {}
  close(): void {
    windowClosed = true
  }
}

vi.mock('electron', () => ({
  // 直接用 EventEmitter 当 app：on/emit 用它的原生实现，别覆盖 on 否则自递归
  app: Object.assign(appEmitter, {
    setName: () => undefined,
    getPath: () => dataDir,
    getVersion: () => '1.0.0',
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(),
    quit: () => {
      appEmitter.emit('before-quit')
    },
  }),
  BrowserWindow: FakeBrowserWindow,
  dialog: { showErrorBox: () => undefined, showSaveDialog: async () => ({ canceled: true }) },
  shell: { openExternal: async () => undefined, openPath: async () => '' },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn),
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (buffer: Buffer) => buffer.toString('utf8'),
  },
}))

beforeAll(async () => {
  writeFileSync(
    join(dataDir, 'settings.json'),
    JSON.stringify({ port: PORT, token: 'boot-token', retainCaptureDays: 180 }),
    'utf8',
  )
  await import('../src/main/index')
  // 等采集服务起来（whenReady → startServer 是异步的）
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/api/health`)
      if (res.ok) return
    } catch {
      /* 还没起来 */
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
})

afterAll(() => {
  appEmitter.emit('before-quit')
  rmSync(dataDir, { recursive: true, force: true })
})

describe('主进程启动', () => {
  it('采集服务监听在设置里的端口', async () => {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/health`)
    const body = (await res.json()) as { ok: boolean; contractVersion: number }
    expect(res.status).toBe(200)
    expect(body).toMatchObject({ ok: true, contractVersion: 1 })
  })

  it('窗口被创建', () => {
    expect(windows.length).toBeGreaterThan(0)
  })

  it('IPC 通道全部注册（preload 能调到的都在）', () => {
    for (const channel of [
      'app:get-state', 'record:update', 'record:delete', 'record:merge',
      'records:set-status', 'records:assign-collection', 'collection:create',
      'collection:rename', 'collection:delete', 'capture:paste', 'capture:reextract',
      'capture:read', 'settings:update', 'settings:set-api-key', 'settings:test-model',
      'settings:test-server', 'settings:open-data-dir', 'export:csv', 'store:prune-captures',
      'resume:save', 'resume:import', 'match:record',
    ]) {
      expect(handlers.has(channel), `缺少 ${channel}`).toBe(true)
    }
  })

  it('首次启动生成了 Token 与 settings.json', async () => {
    const state = (await handlers.get('app:get-state')!({})) as { settings: { token: string }; dataDir: string }
    expect(state.settings.token).toBe('boot-token')
    expect(state.dataDir).toBe(dataDir)
  })

  it('粘贴文本能入队，没配模型时失败但不崩', async () => {
    const result = (await handlers.get('capture:paste')!({}, '星野科技 招聘 高级前端工程师 杭州 15-25K', '粘贴')) as {
      ok: boolean
    }
    expect(result.ok).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 300))
    const state = (await handlers.get('app:get-state')!({})) as {
      stats: { captures: number }
      queue: { failed: { error: string }[] }
    }
    expect(state.stats.captures).toBe(1)
    expect(state.queue.failed[0]?.error).toContain('Base URL')
  })

  it('导入 PDF 简历：IPC 解析入库，state 里读得到正文与来源', async () => {
    const file = readFileSync(join(process.cwd(), 'test', 'fixtures', 'resume-zh.pdf'))
    const data = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)
    const result = (await handlers.get('resume:import')!({}, { name: '张川-简历.pdf', data })) as {
      ok: boolean
      resume?: { text: string; source: { name: string; kind: string } | null }
      error?: string
    }
    expect(result.error).toBeUndefined()
    expect(result.ok).toBe(true)
    expect(result.resume?.text).toContain('张川')
    expect(result.resume?.source).toMatchObject({ name: '张川-简历.pdf', kind: 'pdf' })

    const state = (await handlers.get('app:get-state')!({})) as {
      resume: { text: string; source: { name: string } | null }
    }
    expect(state.resume.text).toContain('杭州电子科技大学')
    expect(state.resume.source?.name).toBe('张川-简历.pdf')
    expect(readFileSync(join(dataDir, 'resume.json'), 'utf8')).toContain('张川')
  })
})
