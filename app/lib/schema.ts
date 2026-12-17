import { z } from 'zod'
import type { MatchResult } from './match'

/** 状态词表全局一套，目录不派生独立状态集（§4.3）。 */
export const STATUSES = ['new', 'applied', 'interview', 'rejected', 'offer', 'archived'] as const
export type Status = (typeof STATUSES)[number]

export const STATUS_LABELS: Record<Status, string> = {
  new: '新采集',
  applied: '已投递',
  interview: '面试中',
  rejected: '未通过',
  offer: '已录用',
  archived: '已归档',
}

export const SALARY_TYPES = [
  'month',
  'year',
  'day',
  'hour',
  'negotiable',
  'negotiated-by-policy',
] as const
export type SalaryType = (typeof SALARY_TYPES)[number]

export type Confidence = 'high' | 'medium' | 'low' | 'manual'

/* ── 外部输入：扩展上报的原始捕获（§4.1） ─────────────────────────── */

export const Capture = z.object({
  id: z.string().uuid(),
  contractVersion: z.number().int().default(1),
  collectionId: z.string().nullable().default(null),
  client: z.object({ name: z.string(), version: z.string() }),
  capturedAt: z.string(),
  url: z.string().url(),
  pageTitle: z.string().default(''),
  sourceName: z.string().nullable().default(null),
  rawText: z.string().max(200_000).default(''),
  truncated: z.boolean().default(false),
  jsonLd: z.unknown().nullable().default(null),
  meta: z.record(z.string(), z.string()).default({}),
  attachments: z.array(z.string()).max(20).default([]),
})
export type Capture = z.infer<typeof Capture>

/* ── 外部输入：模型输出（§4.2） ──────────────────────────────────── */

/**
 * 模型给的 JSON 不一定守类型：headcount 会写「若干」「2 人」，skills 会给一个字符串，
 * notes / evidence 会给 null。这些都不该让整条记录作废 —— 能读准的读准，读不准的当空。
 */
const looseCount = z.preprocess((value) => {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) : null
  const match = String(value).match(/\d+/)
  return match ? Number.parseInt(match[0], 10) : null
}, z.number().int().nullable())

const looseList = z.preprocess((value) => {
  const items = typeof value === 'string' ? value.split(/[,，、;；/]/) : Array.isArray(value) ? value : []
  return items
    .filter((item) => typeof item === 'string' || typeof item === 'number')
    .map((item) => String(item).trim())
    .filter(Boolean)
}, z.array(z.string()))

const looseText = z.preprocess((value) => {
  if (value === null || value === undefined) return ''
  return typeof value === 'string' ? value : String(value)
}, z.string())

const looseRecord = z.preprocess((value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (item === null || item === undefined) continue
    out[key] = typeof item === 'string' ? item : String(item)
  }
  return out
}, z.record(z.string(), z.string()))

export const ModelJob = z.object({
  company: z.string().nullable(),
  title: z.string().nullable(),
  jobType: z.string().nullable(),
  city: z.string().nullable(),
  district: z.string().nullable(),
  workplace: z.string().nullable(),
  salaryRaw: z.string().nullable(),
  experience: z.string().nullable(),
  education: z.string().nullable(),
  headcount: looseCount,
  publishDate: z.string().nullable(),
  deadline: z.string().nullable(),
  skills: looseList,
  description: z.string().nullable(),
  requirements: z.string().nullable(),
  contact: z.string().nullable(),
  applyUrl: z.string().nullable(),
  notes: looseText,
  evidence: looseRecord,
})
export type ModelJob = z.infer<typeof ModelJob>

export const ModelOutput = z.object({ jobs: z.array(ModelJob).min(1) })
export type ModelOutput = z.infer<typeof ModelOutput>

/** zod 的原生报错是英文 JSON，待处理里没法看：压成一句「字段：原因」。 */
export function describeIssues(error: z.ZodError): string {
  const issues = error.issues.slice(0, 3).map((issue) => `${issue.path.join('.') || '输出'}：${issue.message}`)
  return `模型输出不符合字段结构（${issues.join('；')}）`
}

/** 模型可能省略字段，填 null 后再解析，避免整页失败。 */
export function parseModelOutput(value: unknown): ModelOutput {
  const jobs = Array.isArray((value as { jobs?: unknown })?.jobs)
    ? ((value as { jobs: unknown[] }).jobs as Record<string, unknown>[])
    : []
  const filled = jobs.map((job) => {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(ModelJob.shape)) {
      const raw = job?.[key]
      out[key] = raw === undefined ? (key === 'skills' || key === 'notes' || key === 'evidence' ? undefined : null) : raw
    }
    return out
  })
  const parsed = ModelOutput.safeParse({ jobs: filled })
  if (!parsed.success) throw new Error(describeIssues(parsed.error))
  return parsed.data
}

/* ── 目录（§4.3） ───────────────────────────────────────────────── */

export const Collection = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(24),
  order: z.number().int().default(0),
})
export type Collection = z.infer<typeof Collection>

/* ── 本地记录（§4.2）。正文不在其中，靠 captureId 关联。 ──────────── */

export interface JobRecord {
  id: string
  captureId: string
  duplicateOf?: string
  collectionId: string | null
  origin: 'extension' | 'paste'
  url: string
  sourceName: string | null
  pageTitle: string
  capturedAt: string
  company: string | null
  title: string | null
  jobType: string | null
  city: string | null
  district: string | null
  workplace: string | null
  salaryRaw: string | null
  salaryMin: number | null
  salaryMax: number | null
  salaryType: SalaryType | null
  salaryMonths: number | null
  annualMin: number | null
  annualMax: number | null
  experience: string | null
  education: string | null
  headcount: number | null
  publishDate: string | null
  deadline: string | null
  skills: string[]
  description: string | null
  requirements: string | null
  contact: string | null
  applyUrl: string | null
  attachmentUrls: string[]
  evidence: Record<string, string>
  confidence: Record<string, Confidence>
  truncated: boolean
  status: Status
  notes: string
  tags: string[]
  /** 简历 × 岗位匹配度；没算过就是 undefined（老库读出来也没有这个键）。 */
  match?: MatchResult | null
}

/** 可被用户编辑的字段（渲染层据此生成表单，§8.2）。 */
export const EDITABLE_FIELDS = [
  'company', 'title', 'jobType', 'city', 'district', 'workplace',
  'salaryRaw', 'experience', 'education', 'headcount', 'publishDate', 'deadline',
  'skills', 'description', 'requirements', 'contact', 'applyUrl',
  'notes', 'tags',
] as const satisfies readonly (keyof JobRecord)[]

export const SettingsSchema = z.object({
  port: z.number().int().min(1024).max(65535).default(17890),
  token: z.string().default(''),
  baseURL: z.string().default(''),
  modelName: z.string().default(''),
  retainCaptureDays: z.number().int().min(0).max(3650).default(180),
  textBudget: z.number().int().min(1000).max(60_000).default(12_000),
  enableJsonLd: z.boolean().default(true),
})
export type Settings = z.infer<typeof SettingsSchema>
