import { randomUUID } from 'node:crypto'
import type { Capture, Confidence, JobRecord, ModelJob, Settings } from '../../lib/schema'
import { findJobPosting, jobPostingToModel } from '../../lib/extract'
import { annualRange, parseSalary } from '../../lib/salary'
import { verify } from '../../lib/verify'
import { callModel, truncateForModel } from './llm'
import type { Store } from './store'

export interface ProcessDeps {
  store: Store
  getSettings: () => Settings
  getApiKey: () => string
  log?: (message: string) => void
}

/** 没给 evidence 就置空的短字段：模型最容易在这些字段上编（§6.6）。 */
const NULL_IF_UNVERIFIED = new Set([
  'company', 'title', 'jobType', 'city', 'district', 'workplace', 'salaryRaw',
  'experience', 'education', 'publishDate', 'deadline', 'headcount',
])

/**
 * 模型输入不只是正文：小米、字节这类 SPA 把公司名一字不落地放在正文之外，
 * 只在 <title>（「测试开发实习生 - 小米实习生招聘」）和 description（「到小米科技…」）里。
 * 正文里一个字都没有，模型看不见就当没有，company 还会被 verify 判 low 置空。
 * 所以把这几行元信息挂到正文前面，模型与 evidence 回溯都按同一份文本走。
 */
export function pageContext(capture: Pick<Capture, 'pageTitle' | 'meta'>): string {
  const title = (capture.pageTitle ?? '').trim()
  const desc = (capture.meta?.description ?? '').trim().slice(0, 300)
  const site = (capture.meta?.siteName ?? '').trim()
  return [
    title ? `页面标题：${title}` : '',
    site ? `站点名称：${site}` : '',
    desc ? `页面简介：${desc}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

function applyVerification(
  job: ModelJob,
  rawText: string,
  trusted: boolean,
): { job: ModelJob; confidence: Record<string, Confidence>; evidence: Record<string, string> } {
  const verdicts = rawText.trim() ? verify(job.evidence ?? {}, rawText) : {}
  const confidence: Record<string, Confidence> = {}
  const evidence: Record<string, string> = {}
  const out: ModelJob = { ...job }

  for (const [field, quote] of Object.entries(job.evidence ?? {})) {
    if (verdicts[field] === 'high') evidence[field] = quote
  }

  for (const field of Object.keys(job) as (keyof ModelJob)[]) {
    if (field === 'evidence' || field === 'notes') continue
    const value = job[field]
    if (value === null || value === undefined || (Array.isArray(value) && value.length === 0)) continue
    const verdict = verdicts[field as string]
    if (verdict === 'high') {
      confidence[field] = 'high'
      continue
    }
    if (trusted) {
      // JSON-LD 是站点自己给的结构化数据：即使生成的引文（如把薪资格式化成
      // 「15000-25000元/月」）在正文里找不到，也不能置空，否则薪资这类字段会整片丢
      confidence[field] = 'high'
      continue
    }
    if (verdict === 'low') {
      ;(out[field] as unknown) = null
      confidence[field] = 'low'
      continue
    }
    if (NULL_IF_UNVERIFIED.has(field)) {
      ;(out[field] as unknown) = null
      confidence[field] = 'low'
    }
  }
  return { job: out, confidence, evidence }
}

function buildRecord(
  job: ModelJob,
  confidence: Record<string, Confidence>,
  evidence: Record<string, string>,
  captured: { captureId: string; collectionId: string | null; origin: 'extension' | 'paste'; url: string; sourceName: string | null; pageTitle: string; capturedAt: string; attachments: string[]; truncated: boolean },
  index: number,
): JobRecord {
  const salary = parseSalary(job.salaryRaw)
  const annual = annualRange(salary)
  const id = randomUUID()
  return {
    id: index === 0 ? id : `${id}-${index + 1}`,
    captureId: captured.captureId,
    collectionId: captured.collectionId,
    origin: captured.origin,
    url: captured.url,
    sourceName: captured.sourceName,
    pageTitle: captured.pageTitle,
    capturedAt: captured.capturedAt,
    company: job.company,
    title: job.title,
    jobType: job.jobType,
    city: job.city,
    district: job.district,
    workplace: job.workplace,
    salaryRaw: job.salaryRaw,
    salaryMin: salary.min,
    salaryMax: salary.max,
    salaryType: salary.type,
    salaryMonths: salary.months,
    annualMin: annual.annualMin,
    annualMax: annual.annualMax,
    experience: job.experience,
    education: job.education,
    headcount: job.headcount,
    publishDate: job.publishDate,
    deadline: job.deadline,
    skills: job.skills ?? [],
    description: job.description,
    requirements: job.requirements,
    contact: job.contact,
    applyUrl: job.applyUrl,
    attachmentUrls: captured.attachments,
    evidence,
    confidence,
    truncated: captured.truncated,
    status: 'new',
    notes: job.notes ?? '',
    tags: [],
  }
}

/**
 * §6.3 八步：读捕获 → JSON-LD 快路径或模型 → 校验 → 薪资 → 剥正文 → 去重入库。
 * 重新抽取走同一条路径，只是捕获从 captures.jsonl 读。
 */
export async function processCapture(captureId: string, deps: ProcessDeps): Promise<JobRecord[] | null> {
  const capture = deps.store.getCapture(captureId)
  if (!capture) {
    deps.log?.(`捕获 ${captureId} 的正文已过期或不存在`)
    return null
  }
  const settings = deps.getSettings()
  const rawText = capture.rawText ?? ''
  const context = pageContext(capture)
  // 回溯 evidence 用全文（元信息 + 完整正文）；元信息不进截断预算，不能被挤掉
  const evidenceText = [context, rawText].filter(Boolean).join('\n')
  const jobPosting = settings.enableJsonLd ? findJobPosting(capture.jsonLd) : null

  let jobs: ModelJob[]
  let usedJsonLd = false
  let truncated = capture.truncated
  if (jobPosting) {
    jobs = [jobPostingToModel(jobPosting)]
    usedJsonLd = true
  } else {
    if (!rawText.trim()) throw new Error('正文为空，无法抽取')
    const trimmed = truncateForModel(rawText, settings.textBudget)
    truncated = truncated || trimmed.truncated
    const output = await callModel(
      { baseURL: settings.baseURL, apiKey: deps.getApiKey(), modelName: settings.modelName },
      [context, trimmed.text].filter(Boolean).join('\n'),
    )
    jobs = output.jobs
  }

  const captured = {
    captureId: capture.id,
    collectionId: capture.collectionId,
    origin: (capture.client?.name === 'jobpick-app' ? 'paste' : 'extension') as 'extension' | 'paste',
    url: capture.url,
    sourceName: capture.sourceName,
    pageTitle: capture.pageTitle,
    capturedAt: capture.capturedAt,
    attachments: capture.attachments ?? [],
    truncated,
  }

  const saved: JobRecord[] = []
  jobs.forEach((job, index) => {
    const checked = applyVerification(job, evidenceText, usedJsonLd)
    saved.push(deps.store.upsert(buildRecord(checked.job, checked.confidence, checked.evidence, captured, index)))
  })
  return saved
}
