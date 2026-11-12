import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { CHANNELS, type AppState, type CaptureView, type ExportOptions, type ExportResult } from '../../lib/ipc'
import { Capture, EDITABLE_FIELDS, type JobRecord, type Status } from '../../lib/schema'
import { buildCsv } from './export'
import { testModelConnection } from './llm'
import type { CaptureQueue } from './queue'
import type { SettingsStore } from './settings'
import type { Store } from './store'

export interface IpcDeps {
  store: Store
  settings: SettingsStore
  queue: CaptureQueue
  dataDir: string
  serverInfo: { running: boolean; port: number }
  log: (message: string) => void
}

const EDITABLE = new Set<string>([...EDITABLE_FIELDS, 'status', 'collectionId'])
const STATUS_VALUES = new Set<Status>(['new', 'applied', 'interview', 'rejected', 'offer', 'archived'])

export function registerIpc(deps: IpcDeps): { broadcast: () => void; toast: (message: string) => void } {
  const { store, settings, queue, dataDir, serverInfo } = deps

  const windows = (): BrowserWindow[] => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
  const broadcast = (): void => {
    for (const win of windows()) win.webContents.send(CHANNELS.changed)
  }
  const toast = (message: string): void => {
    for (const win of windows()) win.webContents.send('app:toast', message)
  }

  const state = (): AppState => ({
    records: store.getRecords(),
    collections: store.getCollections(),
    settings: settings.get(),
    stats: store.stats(),
    queue: queue.getStatus(),
    dataDir,
    apiKeySet: settings.hasApiKey(),
    serverRunning: serverInfo.running,
    serverPort: serverInfo.port,
    lastError: store.getLastError(),
  })

  const sanitize = (patch: Record<string, unknown>): Partial<JobRecord> => {
    const clean: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(patch ?? {})) {
      if (EDITABLE.has(key)) clean[key] = value
    }
    return clean as Partial<JobRecord>
  }

  ipcMain.handle(CHANNELS.getState, () => state())

  ipcMain.handle(CHANNELS.updateRecord, (_event, id: string, patch: Record<string, unknown>) => {
    const record = store.getRecord(id)
    if (!record) return null
    const clean = sanitize(patch)
    for (const field of Object.keys(clean)) record.confidence[field] = 'manual'
    if (clean.status && !STATUS_VALUES.has(clean.status as Status)) delete clean.status
    return store.updateRecord(id, clean)
  })

  ipcMain.handle(CHANNELS.deleteRecord, (_event, id: string) => store.deleteRecord(id))

  ipcMain.handle(CHANNELS.mergeRecord, (_event, duplicateId: string, keepId: string) => {
    const keep = store.getRecord(keepId)
    const duplicate = store.getRecord(duplicateId)
    if (!keep || !duplicate || keep.id === duplicate.id) return false
    keep.notes = [keep.notes, duplicate.notes].filter(Boolean).join('\n')
    keep.tags = [...new Set([...keep.tags, ...duplicate.tags])]
    store.deleteRecord(duplicate.id)
    return true
  })

  ipcMain.handle(CHANNELS.setStatus, (_event, ids: string[], status: Status) => {
    if (!STATUS_VALUES.has(status)) return 0
    let changed = 0
    for (const id of ids ?? []) {
      if (store.updateRecord(id, { status })) changed += 1
    }
    return changed
  })

  ipcMain.handle(CHANNELS.assignCollection, (_event, ids: string[], collectionId: string | null) => {
    const target = collectionId && store.hasCollection(collectionId) ? collectionId : null
    let changed = 0
    for (const id of ids ?? []) {
      if (store.updateRecord(id, { collectionId: target })) changed += 1
    }
    return changed
  })

  ipcMain.handle(CHANNELS.createCollection, (_event, name: string) => store.createCollection(String(name ?? '')))
  ipcMain.handle(CHANNELS.renameCollection, (_event, id: string, name: string) => store.renameCollection(id, String(name ?? '')))
  ipcMain.handle(CHANNELS.deleteCollection, (_event, id: string) => store.deleteCollection(id))

  ipcMain.handle(CHANNELS.pasteCapture, (_event, text: string, pageTitle?: string) => {
    const rawText = String(text ?? '').trim()
    if (!rawText) return { ok: false, error: '文本为空' }
    const id = randomUUID()
    const capture = Capture.parse({
      id,
      client: { name: 'jobpick-app', version: '1.0.0' },
      capturedAt: new Date().toISOString(),
      url: `https://paste.local/${id}`,
      pageTitle: pageTitle?.trim() || '粘贴的文本',
      sourceName: '粘贴',
      rawText: rawText.slice(0, 200_000),
      truncated: rawText.length > 200_000,
      meta: {},
      jsonLd: null,
    })
    store.appendCapture(capture)
    queue.enqueue(id)
    return { ok: true }
  })

  ipcMain.handle(CHANNELS.reextract, (_event, recordId: string) => {
    const record = store.getRecord(recordId)
    if (!record) return { ok: false, error: '记录不存在' }
    if (!store.getCapture(record.captureId)) {
      return {
        ok: false,
        error: `原文已过期（保留 ${settings.get().retainCaptureDays} 天），无法重新抽取`,
      }
    }
    queue.enqueue(record.captureId)
    return { ok: true }
  })

  ipcMain.handle(CHANNELS.readCapture, (_event, captureId: string): CaptureView | null => {
    const capture = store.getCapture(captureId)
    if (!capture) return null
    return {
      id: capture.id,
      pageTitle: capture.pageTitle,
      url: capture.url,
      capturedAt: capture.capturedAt,
      rawText: capture.rawText,
      sourceName: capture.sourceName,
      attachments: capture.attachments,
      truncated: capture.truncated,
    }
  })

  ipcMain.handle(CHANNELS.updateSettings, async (_event, patch: Record<string, unknown>) => {
    const before = settings.get()
    const next = settings.update(patch as never)
    if (next.port !== before.port) toast('端口已改，重启应用后生效')
    return next
  })
  ipcMain.handle(CHANNELS.setApiKey, (_event, key: string) => {
    settings.setApiKey(String(key ?? '').trim())
    return true
  })
  ipcMain.handle(CHANNELS.testModel, () =>
    testModelConnection({ baseURL: settings.get().baseURL, apiKey: settings.getApiKey(), modelName: settings.get().modelName }),
  )
  ipcMain.handle(CHANNELS.testServer, async () => {
    try {
      const res = await fetch(`http://127.0.0.1:${serverInfo.port}/api/health`, { signal: AbortSignal.timeout(3000) })
      const body = (await res.json()) as { appVersion?: string }
      return { ok: res.ok, message: `服务正常（${body.appVersion ?? res.status}）` }
    } catch (error) {
      return { ok: false, message: String(error) }
    }
  })
  ipcMain.handle(CHANNELS.openDataDir, async () => {
    await shell.openPath(dataDir)
  })
  ipcMain.handle(CHANNELS.pruneCaptures, () => store.pruneCaptures(settings.get().retainCaptureDays))

  ipcMain.handle(CHANNELS.exportCsv, async (_event, options: ExportOptions): Promise<ExportResult> => {
    const result = await dialog.showSaveDialog({
      title: '导出 CSV',
      defaultPath: `岗位拾取-${new Date().toISOString().slice(0, 10)}.csv`,
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    })
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    const all = store.getRecords()
    const ids = options?.ids
    const records = Array.isArray(ids) && ids.length ? all.filter((r) => new Set(ids).has(r.id)) : all
    const { csv, expired } = buildCsv(records, store.getCollections(), {
      includeRawText: !!options?.includeRawText,
      includeEvidence: !!options?.includeEvidence,
      includeConfidence: !!options?.includeConfidence,
      getRawText: (captureId) => store.getCapture(captureId)?.rawText ?? null,
    })
    try {
      writeFileSync(result.filePath, csv, 'utf8')
      return { ok: true, path: result.filePath, expired, count: records.length }
    } catch (error) {
      deps.log(`导出失败：${String(error)}`)
      return { ok: false, error: String(error) }
    }
  })

  store.on('change', broadcast)
  queue.on('status', broadcast)
  queue.on('done', ({ jobs }: { jobs: JobRecord[] }) => {
    broadcast()
    toast(`已入库 ${jobs.length} 条岗位`)
  })
  queue.on('failed', ({ error }: { error: string }) => {
    broadcast()
    toast(`抽取失败：${error.slice(0, 120)}`)
  })
  queue.on('skipped', () => {
    broadcast()
    toast('原文已过期，跳过处理')
  })

  return { broadcast, toast }
}
