import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ResumeSource, ResumeView } from '../../lib/ipc'
import { resumeHash } from './match'

/** 简历正文上限：一份中文简历通常 3~8K 字，60K 已经够长，再长只是在浪费 token。 */
export const RESUME_LIMIT = 60_000

/**
 * 简历单独存 resume.json，不塞进 settings.json：
 * - 它是用户数据（会随导出、迁移一起走），不是应用配置；
 * - 界面每次刷新都会带上它，和 settings 那种「小、经常变」的东西分开更好换实现。
 * 求职简历属于个人隐私，只落本机，任何联网行为都发生在用户点「算匹配度」时。
 *
 * `source` 记这份文本是从哪个文件导入的（PDF / Word），手工粘贴或改完保存后置空。
 */
export class ResumeStore {
  private text = ''
  private updatedAt: string | null = null
  private source: ResumeSource | null = null

  constructor(private readonly dir: string) {}

  private get file(): string {
    return join(this.dir, 'resume.json')
  }

  load(): ResumeView {
    try {
      if (existsSync(this.file)) {
        const data = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, unknown>
        this.text = typeof data.text === 'string' ? data.text.slice(0, RESUME_LIMIT) : ''
        this.updatedAt = typeof data.updatedAt === 'string' && data.updatedAt ? data.updatedAt : null
        this.source = parseSource(data.source)
      }
    } catch {
      // 读不出来就当没填过：简历丢了也不该挡住启动，用户重贴一次即可
      this.text = ''
      this.updatedAt = null
      this.source = null
    }
    return this.get()
  }

  get(): ResumeView {
    return { text: this.text, updatedAt: this.updatedAt, hash: resumeHash(this.text), source: this.source }
  }

  /** 手工保存（设置页的「保存简历」）不带来源：这份文本是用户自己写的。 */
  set(text: string, source: ResumeSource | null = null): ResumeView {
    const value = String(text ?? '').trim().slice(0, RESUME_LIMIT)
    this.text = value
    this.updatedAt = value ? new Date().toISOString() : null
    this.source = value ? source : null
    this.save()
    return this.get()
  }

  private save(): void {
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify({ text: this.text, updatedAt: this.updatedAt, source: this.source }), 'utf8')
    renameSync(tmp, this.file)
  }
}

function parseSource(value: unknown): ResumeSource | null {
  if (!value || typeof value !== 'object') return null
  const source = value as Record<string, unknown>
  if (typeof source.name !== 'string' || !source.name) return null
  const kind = String(source.kind ?? '')
  if (kind !== 'pdf' && kind !== 'docx' && kind !== 'doc' && kind !== 'txt') return null
  return {
    name: source.name,
    kind,
    bytes: typeof source.bytes === 'number' && Number.isFinite(source.bytes) ? source.bytes : 0,
    importedAt: typeof source.importedAt === 'string' ? source.importedAt : '',
  }
}
