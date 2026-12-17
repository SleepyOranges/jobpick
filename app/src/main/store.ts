import { EventEmitter } from 'node:events'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { findDuplicate } from '../../lib/dedupe'
import {
  Capture as CaptureSchema,
  Collection as CollectionSchema,
  type Capture,
  type Collection,
  type JobRecord,
} from '../../lib/schema'

interface StoreFile {
  version: number
  collections: Collection[]
  records: JobRecord[]
}

export interface SaveStats {
  records: number
  collections: number
  jobsBytes: number
  captures: number
}

/**
 * 两个文件分工（§7.1）：jobs.json 是可编辑的结论，全量重写；
 * captures.jsonl 是不可变的证据，只追加。正文不进 jobs.json。
 */
export class Store extends EventEmitter {
  private records: JobRecord[] = []
  private collections: Collection[] = []
  private captures = new Map<string, Capture>()
  private dirty = false
  private timer: NodeJS.Timeout | null = null
  private lastError: string | null = null

  constructor(readonly dir: string) {
    super()
    mkdirSync(dir, { recursive: true })
  }

  private get jobsPath(): string {
    return join(this.dir, 'jobs.json')
  }

  private get capturesPath(): string {
    return join(this.dir, 'captures.jsonl')
  }

  load(): void {
    this.loadJobs()
    this.loadCaptures()
  }

  private loadJobs(): void {
    const parse = (file: string): StoreFile | null => {
      try {
        if (!existsSync(file)) return null
        const data = JSON.parse(readFileSync(file, 'utf8')) as StoreFile
        if (!Array.isArray(data.records)) throw new Error('records 不是数组')
        return data
      } catch (error) {
        this.lastError = `读取 ${file} 失败：${String(error)}`
        return null
      }
    }

    let data = parse(this.jobsPath)
    let loadedPath = this.jobsPath
    if (!data) {
      // 损坏时改名保留，再试 .tmp，绝不清空（§7.2）
      if (existsSync(this.jobsPath)) {
        const backup = join(this.dir, `jobs.corrupt-${Date.now()}.json`)
        try {
          renameSync(this.jobsPath, backup)
          this.lastError = `jobs.json 解析失败，已备份为 ${backup}`
        } catch {
          /* 备份失败不阻塞启动 */
        }
      }
      data = parse(`${this.jobsPath}.tmp`)
      loadedPath = `${this.jobsPath}.tmp`
    }
    if (!data) {
      this.records = []
      this.collections = []
      return
    }
    this.collections = (data.collections ?? []).flatMap((c) => {
      const parsed = CollectionSchema.safeParse(c)
      return parsed.success ? [parsed.data] : []
    })
    this.records = (data.records ?? []).map((r) => ({ ...r, confidence: r.confidence ?? {}, evidence: r.evidence ?? {} }))
    if (loadedPath.endsWith('.tmp')) this.markDirty()
  }

  private loadCaptures(): void {
    if (!existsSync(this.capturesPath)) return
    const text = readFileSync(this.capturesPath, 'utf8')
    for (const line of text.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const parsed = CaptureSchema.safeParse(JSON.parse(trimmed))
        if (parsed.success) this.captures.set(parsed.data.id, parsed.data)
      } catch {
        /* 坏行跳过，不影响其它行 */
      }
    }
  }

  /* ── 记录 ─────────────────────────────────────────────────── */

  getRecords(): JobRecord[] {
    return this.records
  }

  getRecord(id: string): JobRecord | undefined {
    return this.records.find((r) => r.id === id)
  }

  /** §6.3 第 8 步：同 url 覆盖（保留用户状态），同 key 插入并标重。 */
  upsert(job: JobRecord): JobRecord {
    const hit = findDuplicate(this.records, job)
    if (hit?.kind === 'url') {
      const old = hit.record
      const merged: JobRecord = {
        ...job,
        id: old.id,
        status: old.status,
        notes: old.notes,
        tags: old.tags,
        collectionId: old.collectionId ?? job.collectionId,
        duplicateOf: old.duplicateOf,
        // 重新抽取同一页面不该把已经花钱算过的匹配度冲掉；字段变了用户重算即可
        match: old.match ?? job.match,
      }
      this.records[this.records.indexOf(old)] = merged
      this.markDirty()
      this.emit('change')
      return merged
    }
    if (hit?.kind === 'key') job.duplicateOf = hit.record.id
    this.records.unshift(job)
    this.markDirty()
    this.emit('change')
    return job
  }

  updateRecord(id: string, patch: Partial<JobRecord>): JobRecord | null {
    const record = this.getRecord(id)
    if (!record) return null
    Object.assign(record, patch, { id: record.id, captureId: record.captureId })
    this.markDirty()
    this.emit('change')
    return record
  }

  deleteRecord(id: string): boolean {
    const index = this.records.findIndex((r) => r.id === id)
    if (index < 0) return false
    this.records.splice(index, 1)
    this.markDirty()
    this.emit('change')
    return true
  }

  /* ── 目录（§4.3：单层、不嵌套、删目录只置空） ────────────────── */

  getCollections(): Collection[] {
    return [...this.collections].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  }

  createCollection(name: string): Collection {
    const trimmed = name.trim().slice(0, 24)
    const existing = this.collections.map((c) => c.order)
    const collection: Collection = {
      id: `c-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
      name: trimmed || '未命名目录',
      order: existing.length ? Math.max(...existing) + 1 : 0,
    }
    this.collections.push(collection)
    this.markDirty()
    this.emit('change')
    return collection
  }

  renameCollection(id: string, name: string): boolean {
    const collection = this.collections.find((c) => c.id === id)
    if (!collection) return false
    collection.name = name.trim().slice(0, 24) || collection.name
    this.markDirty()
    this.emit('change')
    return true
  }

  deleteCollection(id: string): boolean {
    const index = this.collections.findIndex((c) => c.id === id)
    if (index < 0) return false
    this.collections.splice(index, 1)
    for (const record of this.records) {
      if (record.collectionId === id) record.collectionId = null
    }
    this.markDirty()
    this.emit('change')
    return true
  }

  hasCollection(id: string | null): boolean {
    return !!id && this.collections.some((c) => c.id === id)
  }

  /* ── 原始捕获 ─────────────────────────────────────────────── */

  appendCapture(capture: Capture): void {
    if (this.captures.has(capture.id)) return
    appendFileSync(this.capturesPath, `${JSON.stringify(capture)}\n`, 'utf8')
    this.captures.set(capture.id, capture)
  }

  getCapture(id: string): Capture | undefined {
    return this.captures.get(id)
  }

  captureCount(): number {
    return this.captures.size
  }

  /** 启动补偿：有捕获但没有对应记录的，补回队列（§6.2）。 */
  pendingCaptureIds(): string[] {
    const done = new Set(this.records.map((r) => r.captureId))
    return [...this.captures.values()].filter((c) => !done.has(c.id)).map((c) => c.id)
  }

  /** 按保留天数清理正文；清完后对应记录仍在，只是原文不可读（§7.3）。 */
  pruneCaptures(retainDays: number): number {
    const cutoff = Date.now() - retainDays * 86_400_000
    const keep: Capture[] = []
    let removed = 0
    for (const capture of this.captures.values()) {
      const at = Date.parse(capture.capturedAt)
      if (Number.isFinite(at) && at < cutoff) {
        this.captures.delete(capture.id)
        removed += 1
      } else {
        keep.push(capture)
      }
    }
    if (removed) {
      this.saveAtomic(this.capturesPath, keep.map((c) => JSON.stringify(c)).join('\n') + '\n')
      this.emit('change')
    }
    return removed
  }

  /* ── 落盘 ─────────────────────────────────────────────────── */

  private saveAtomic(file: string, content: string): void {
    const tmp = `${file}.tmp`
    writeFileSync(tmp, content, 'utf8')
    renameSync(tmp, file)
  }

  markDirty(): void {
    this.dirty = true
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush()
    }, 500)
  }

  flush(): void {
    if (!this.dirty) return
    this.dirty = false
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    const payload: StoreFile = { version: 1, collections: this.collections, records: this.records }
    this.saveAtomic(this.jobsPath, JSON.stringify(payload))
    this.emit('saved')
  }

  /** 退出前必须调用：500 ms 合并写的最后一次改动不许丢（§7.2）。 */
  flushSync(): void {
    this.flush()
  }

  getLastError(): string | null {
    return this.lastError
  }

  stats(): SaveStats {
    const jobsBytes = existsSync(this.jobsPath) ? readFileSync(this.jobsPath).length : 0
    return {
      records: this.records.length,
      collections: this.collections.length,
      jobsBytes,
      captures: this.captures.size,
    }
  }
}
