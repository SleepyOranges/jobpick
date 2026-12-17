/**
 * 渲染层的唯一状态：主进程推来的 AppState 快照 + 界面筛选与选中。
 * 没有状态管理库，一个对象加一组选择器（§14.1）。
 */

import type { AppState, JobpickApi, QueueStatus, ResumeView, StoreStats } from '../../lib/ipc'
import type { Collection, JobRecord, Settings, Status } from '../../lib/schema'

declare global {
  interface Window {
    /** preload 通过 contextBridge 暴露的白名单 API。 */
    jobpick?: JobpickApi
  }
}

export type View = 'list' | 'detail' | 'pending' | 'settings'
/** 详情页签：字段 / 匹配与建议 / 原文与证据。 */
export type TabKey = 'fields' | 'match' | 'source'
export type SortMode = 'captured' | 'salary' | 'company' | 'match'

export interface ExportDefaults {
  includeRawText: boolean
  includeEvidence: boolean
  includeConfidence: boolean
}

export interface UiState {
  view: View
  /** 'all' | 'none'（未归类）| 目录 id */
  collection: string
  status: Status | 'all'
  search: string
  city: string
  source: string
  sort: SortMode
  selected: Set<string>
  /** 正在算匹配度的记录：行内 spinner 与重复点击拦截都看它。 */
  matching: Set<string>
  /** 批量算匹配的进度；null 表示没在跑。 */
  matchRun: { total: number; done: number } | null
  activeId: string | null
  tab: TabKey
  exportDefaults: ExportDefaults
}

export const ui: UiState = {
  view: 'list',
  collection: 'all',
  status: 'all',
  search: '',
  city: '',
  source: '',
  sort: 'captured',
  selected: new Set<string>(),
  matching: new Set<string>(),
  matchRun: null,
  activeId: null,
  tab: 'fields',
  exportDefaults: { includeRawText: false, includeEvidence: false, includeConfidence: false },
}

let snapshot: AppState | null = null

export function setAppState(next: AppState): void {
  snapshot = next
}

export function getAppState(): AppState | null {
  return snapshot
}

export function api(): JobpickApi | null {
  return window.jobpick ?? null
}

export function needApi(): JobpickApi {
  const bridge = api()
  if (!bridge) throw new Error('window.jobpick 不可用')
  return bridge
}

export function records(): readonly JobRecord[] {
  return snapshot?.records ?? []
}

export function collections(): readonly Collection[] {
  return snapshot?.collections ?? []
}

export function settings(): Settings | null {
  return snapshot?.settings ?? null
}

export function resume(): ResumeView | null {
  return snapshot?.resume ?? null
}

export function retainDays(): number {
  return snapshot?.settings.retainCaptureDays ?? 180
}

export function stats(): StoreStats | null {
  return snapshot?.stats ?? null
}

export function queue(): QueueStatus | null {
  return snapshot?.queue ?? null
}

export function service(): { running: boolean; port: number } {
  return { running: snapshot?.serverRunning ?? false, port: snapshot?.serverPort ?? 0 }
}

export function dataDir(): string {
  return snapshot?.dataDir ?? ''
}

export function apiKeySet(): boolean {
  return snapshot?.apiKeySet ?? false
}

export function recordById(id: string | null): JobRecord | null {
  if (!id) return null
  return snapshot?.records.find((record) => record.id === id) ?? null
}

export function activeRecord(): JobRecord | null {
  return recordById(ui.activeId)
}

export function collectionName(id: string | null): string {
  if (!id) return '未归类'
  return snapshot?.collections.find((coll) => coll.id === id)?.name ?? '未归类'
}

export function countInCollection(id: string | null): number {
  return records().filter((record) => (record.collectionId ?? null) === id).length
}

export function countByStatus(status: Status): number {
  return records().filter((record) => record.status === status).length
}

export function selectedIds(): string[] {
  return [...ui.selected]
}

export function clearSelection(): void {
  ui.selected.clear()
}

export function pendingCount(): number {
  const status = queue()
  if (!status) return 0
  return status.pending.length + status.failed.length + (status.running ? 1 : 0)
}

export function hasFilters(): boolean {
  return (
    ui.collection !== 'all' ||
    ui.status !== 'all' ||
    ui.search.trim() !== '' ||
    ui.city !== '' ||
    ui.source !== ''
  )
}

export function resetFilters(): void {
  ui.collection = 'all'
  ui.status = 'all'
  ui.search = ''
  ui.city = ''
  ui.source = ''
}

/** 目录 → 状态 → 城市 → 来源 → 关键词叠加，最终按排序口径排一次。 */
export function visibleRecords(): JobRecord[] {
  const query = ui.search.trim().toLowerCase()
  let rows = records().slice()

  if (ui.collection === 'none') rows = rows.filter((record) => !record.collectionId)
  else if (ui.collection !== 'all') rows = rows.filter((record) => record.collectionId === ui.collection)

  if (ui.status !== 'all') rows = rows.filter((record) => record.status === ui.status)
  if (ui.city) rows = rows.filter((record) => record.city === ui.city)
  if (ui.source) rows = rows.filter((record) => record.sourceName === ui.source)
  if (query) {
    rows = rows.filter((record) =>
      [record.company, record.title, record.city].some((value) => (value ?? '').toLowerCase().includes(query)),
    )
  }

  switch (ui.sort) {
    case 'salary':
      rows.sort((a, b) => (b.salaryMax ?? b.salaryMin ?? 0) - (a.salaryMax ?? a.salaryMin ?? 0))
      break
    case 'company':
      rows.sort((a, b) => (a.company ?? '').localeCompare(b.company ?? '', 'zh-CN'))
      break
    case 'match':
      // 没算过的排在最后：-1 比任何分数都小
      rows.sort((a, b) => (b.match?.score ?? -1) - (a.match?.score ?? -1))
      break
    default:
      rows.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))
  }
  return rows
}

/* ---------- 渲染器各模块之间唯一的耦合点：main 装进来的动作 ---------- */

export interface RendererContext {
  /** 重新拉 getState 并渲染（保留当前视图、筛选与选中）。 */
  refresh(): Promise<void>
  render(): void
  toast(message: string, kind?: 'ok' | 'error'): void
  setView(view: View): void
  openDetail(id: string): void
  openExport(): void
  openModal(id: string): void
  closeModals(): void
  openCollectionModal(id: string | null): void
  openCollectionDelete(id: string): void
  openDeleteModal(): void
}

let installed: RendererContext | null = null

export function installContext(context: RendererContext): void {
  installed = context
}

export function ctx(): RendererContext {
  if (!installed) throw new Error('渲染层尚未初始化')
  return installed
}
