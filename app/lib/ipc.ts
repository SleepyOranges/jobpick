import type { MatchResult } from './match'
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
  saveResume: 'resume:save',
  importResume: 'resume:import',
  matchRecord: 'match:record',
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

/** 简历文本的来源文件：界面据此显示「来自 张川-简历.pdf」。 */
export interface ResumeSource {
  name: string
  kind: 'pdf' | 'docx' | 'doc' | 'txt'
  bytes: number
  importedAt: string
}

/** 简历只存本机（resume.json）；hash 用来判断某条匹配结果是不是基于旧简历算的。 */
export interface ResumeView {
  text: string
  updatedAt: string | null
  hash: string
  /** 从文档导入时的文件信息；手工粘贴 / 编辑保存后是 null。 */
  source: ResumeSource | null
}

/** 拖拽导入时渲染层直接把文件字节递过来；不带参数表示由主进程弹文件选择框。 */
export interface ResumeImportPayload {
  name: string
  data: ArrayBuffer
}

export interface ResumeImportResult {
  ok: boolean
  canceled?: boolean
  resume?: ResumeView
  error?: string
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
  resume: ResumeView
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

/** 一次匹配计算的结果：失败时 error 直接可以给用户看。 */
export interface MatchOutcome {
  ok: boolean
  match?: MatchResult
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
  saveResume(text: string): Promise<ResumeView>
  /** 导入 PDF / Word / TXT：不传参数由主进程弹选择框，传了就是拖拽进来的字节。 */
  importResume(payload?: ResumeImportPayload): Promise<ResumeImportResult>
  matchRecord(id: string): Promise<MatchOutcome>
}
