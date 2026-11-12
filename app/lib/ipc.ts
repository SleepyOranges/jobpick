import type { Collection, JobRecord, Settings, Status } from './schema'

/** 渲染层与主进程之间的白名单契约（§9 第 8 条）。 */
export const CHANNELS = {
  getState: 'app:get-state',
  changed: 'app:changed',
  updateRecord: 'record:update',
  deleteRecord: 'record:delete',
  mergeRecord: 'record:merge',
  setStatus: 'records:set-status',
  assignCollection: 'records:assign-collection',
  createCollection: 'collection:create',
  renameCollection: 'collection:rename',
  deleteCollection: 'collection:delete',
  pasteCapture: 'capture:paste',
  reextract: 'capture:reextract',
  readCapture: 'capture:read',
  updateSettings: 'settings:update',
  setApiKey: 'settings:set-api-key',
  testModel: 'settings:test-model',
  testServer: 'settings:test-server',
  openDataDir: 'settings:open-data-dir',
  exportCsv: 'export:csv',
  pruneCaptures: 'store:prune-captures',
} as const

export interface QueueStatus {
  pending: string[]
  running: string | null
  failed: { captureId: string; error: string }[]
}

export interface StoreStats {
  records: number
  collections: number
  jobsBytes: number
  captures: number
}

export interface CaptureView {
  id: string
  pageTitle: string
  url: string
  capturedAt: string
  rawText: string
  sourceName: string | null
  attachments: string[]
  truncated: boolean
}

export interface AppState {
  records: JobRecord[]
  collections: Collection[]
  settings: Settings
  stats: StoreStats
  queue: QueueStatus
  dataDir: string
  apiKeySet: boolean
  serverRunning: boolean
  serverPort: number
  lastError: string | null
}

export interface ExportOptions {
  includeRawText: boolean
  includeEvidence: boolean
  includeConfidence: boolean
  /** 只导出这些记录；不传表示整库。 */
  ids?: string[]
}

export interface ExportResult {
  ok: boolean
  path?: string
  canceled?: boolean
  expired?: number
  count?: number
  error?: string
}

export interface JobpickApi {
  getState(): Promise<AppState>
  onChange(listener: () => void): () => void
  onToast(listener: (message: string) => void): () => void
  updateRecord(id: string, patch: Partial<JobRecord>): Promise<JobRecord | null>
  deleteRecord(id: string): Promise<boolean>
  mergeRecord(duplicateId: string, keepId: string): Promise<boolean>
  setStatus(ids: string[], status: Status): Promise<number>
  assignCollection(ids: string[], collectionId: string | null): Promise<number>
  createCollection(name: string): Promise<Collection>
  renameCollection(id: string, name: string): Promise<boolean>
  deleteCollection(id: string): Promise<boolean>
  pasteCapture(text: string, pageTitle?: string): Promise<{ ok: boolean; error?: string }>
  reextract(recordId: string): Promise<{ ok: boolean; error?: string }>
  readCapture(captureId: string): Promise<CaptureView | null>
  updateSettings(patch: Partial<Settings>): Promise<Settings>
  setApiKey(key: string): Promise<boolean>
  testModel(): Promise<{ ok: boolean; message: string }>
  testServer(): Promise<{ ok: boolean; message: string }>
  openDataDir(): Promise<void>
  exportCsv(options: ExportOptions): Promise<ExportResult>
  pruneCaptures(): Promise<number>
}
