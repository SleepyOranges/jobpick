import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import {
  CHANNELS,
  type AppState,
  type CaptureView,
  type ExportOptions,
  type ExportResult,
  type MatchOutcome,
  type ResumeImportPayload,
  type ResumeImportResult,
} from '../../lib/ipc'
import type { MatchResult } from '../../lib/match'
import { Capture, EDITABLE_FIELDS, type JobRecord, type Status } from '../../lib/schema'
import { buildCsv } from './export'
import { testModelConnection } from './llm'
import { callMatch, resumeHash } from './match'
import type { CaptureQueue } from './queue'
import { parseResumeFile, RESUME_EXTENSIONS } from './resume-file'
import type { ResumeStore } from './resume'
import type { SettingsStore } from './settings'
import type { Store } from './store'

export interface IpcDeps {
  store: Store
  settings: SettingsStore
  queue: CaptureQueue
  resume: ResumeStore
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
    resume: deps.resume.get(),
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

  /* ── 简历与匹配度 ───────────────────────────────────────────── */

  ipcMain.handle(CHANNELS.saveResume, (_event, text: string) => deps.resume.set(String(text ?? '')))

  /**
   * 导入简历文档。两条路：不带参数 → 主进程弹选择框；带 { name, data } → 渲染层拖进来的字节。
   * 解析在解析完之后才算数：扫描件、加密 PDF、坏文件都在这里变成一句能看懂的错误。
   */
  ipcMain.handle(
    CHANNELS.importResume,
    async (_event, payload?: ResumeImportPayload): Promise<ResumeImportResult> => {
      let name: string
      let data: Buffer

      if (payload && typeof payload.name === 'string' && payload.name && payload.data) {
        name = payload.name
        data = Buffer.from(payload.data)
      } else {
        const picked = await dialog.showOpenDialog({
          title: '导入简历',
          buttonLabel: '导入',
          properties: ['openFile'],
          filters: [{ name: '简历文档', extensions: [...RESUME_EXTENSIONS] }],
        })
        const file = picked.filePaths?.[0]
        if (picked.canceled || !file) return { ok: false, canceled: true }
        name = file
        try {
          data = readFileSync(file)
        } catch (error) {
          return { ok: false, error: `读不了这个文件：${String(error)}` }
        }
      }

      try {
        const parsed = await parseResumeFile(name, data)
        const resume = deps.resume.set(parsed.text, {
          name: parsed.name,
          kind: parsed.kind,
          bytes: data.byteLength,
          importedAt: new Date().toISOString(),
        })
        deps.log(`导入简历 ${parsed.name}（${parsed.kind}，${data.byteLength} 字节，${parsed.text.length} 字）`)
        return { ok: true, resume }
      } catch (error) {
        deps.log(`导入简历失败 ${name}：${String(error)}`)
        return { ok: false, error: String(error) }
      }
    },
  )

  /** 正在算的记录：连点两下按钮不该发两次请求（模型按次计费）。 */
  const matching = new Set<string>()

  ipcMain.handle(CHANNELS.matchRecord, async (_event, id: string): Promise<MatchOutcome> => {
    const record = store.getRecord(String(id ?? ''))
    if (!record) return { ok: false, error: '记录不存在' }

    const resumeText = deps.resume.get().text
    if (!resumeText.trim()) return { ok: false, error: '还没有填写简历：设置 → 我的简历' }
    const config = settings.get()
    if (!config.baseURL.trim() || !config.modelName.trim()) {
      return { ok: false, error: '还没有配置模型服务（设置页）' }
    }
    if (matching.has(record.id)) return { ok: false, error: '这条正在计算，等它跑完' }

    matching.add(record.id)
    try {
      const analysis = await callMatch(
        { baseURL: config.baseURL, apiKey: settings.getApiKey(), modelName: config.modelName },
        record,
        resumeText,
      )
      const match: MatchResult = {
        ...analysis,
        at: new Date().toISOString(),
        model: config.modelName,
        resumeHash: resumeHash(resumeText),
      }
      // 只写结论：总分、维度、建议都很小，落 jobs.json 不会把文件撑大
      store.updateRecord(record.id, { match })
      deps.log(`匹配度 ${record.id} = ${match.score}（${config.modelName}）`)
      return { ok: true, match }
    } catch (error) {
      deps.log(`匹配度计算失败 ${record.id}：${String(error)}`)
      return { ok: false, error: `计算失败：${String(error)}` }
    } finally {
      matching.delete(record.id)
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
