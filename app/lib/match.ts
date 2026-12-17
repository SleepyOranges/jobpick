/**
 * 简历 × 岗位匹配度：以招聘 HR 初筛的口径给的综合评定。
 *
 * 全是纯函数，不碰网络也不碰文件：主进程负责调用与落盘，渲染层只读结果。
 * 分数、结论、逐条核对、建议一律在这里兜住 —— 模型会把分数写成「78 分」、
 * 把结论写成「推荐录用」、把数组写成字符串，一条不合规就让整次调用失败不值当。
 *
 * 注意：v2 之前算出来的结果没有 recommendation / checks / highlights / risks，
 * 所以这些字段在 `MatchResult` 上是可选的，渲染层读的时候按分数兜底。
 */

/** HR 初筛的五个维度，上限合计 100。总分由代码加总，不采信模型自报的数。 */
export const MATCH_DIMENSIONS = [
  { key: 'screening', label: '硬性门槛', max: 25 },
  { key: 'relevance', label: '经历相关性', max: 30 },
  { key: 'evidence', label: '成果与量化', max: 20 },
  { key: 'competitiveness', label: '竞争力', max: 15 },
  { key: 'presentation', label: '简历质量与动机', max: 10 },
] as const

export type MatchDimensionKey = (typeof MATCH_DIMENSIONS)[number]['key']

export interface MatchDimension {
  key: string
  label: string
  score: number
  max: number
  note: string
}

/** HR 的初筛结论。和分数一一对应（见 recommendationFor），模型给的会被这条规则纠正。 */
export type MatchRecommendation = 'strong' | 'yes' | 'maybe' | 'no'

export const MATCH_RECOMMENDATION_LABELS: Record<MatchRecommendation, string> = {
  strong: '强烈推荐',
  yes: '推荐',
  maybe: '待定',
  no: '不建议',
}

/** 一条硬性条件：pass 满足 / fail 不满足 / unknown 简历里没写（不猜）。 */
export type MatchCheckStatus = 'pass' | 'fail' | 'unknown'

export interface MatchCheck {
  label: string
  status: MatchCheckStatus
  note: string
}

/** 建议的优先级：不改就会被筛 / 改了明显加分 / 锦上添花。 */
export type MatchPriority = 'must' | 'should' | 'nice'

export const MATCH_PRIORITY_LABELS: Record<MatchPriority, string> = {
  must: '必须改',
  should: '建议改',
  nice: '加分项',
}

export interface MatchSuggestion {
  /** 改简历的哪一段：项目经历 · 第二段 / 技能栏 / 自我评价。 */
  target: string
  /** 具体怎么改，以及对应岗位的哪条要求。 */
  action: string
  /** 可直接粘贴的改写示例；模型编不出真实经历时应留空。 */
  example: string
  priority?: MatchPriority
}

/** 模型给出的结论部分。 */
export interface MatchAnalysis {
  score: number
  /** 一句话结论（≤30 字）。 */
  verdict: string
  recommendation?: MatchRecommendation
  /** HR 写给用人经理的 2~3 句评语。 */
  hrComment?: string
  dimensions: MatchDimension[]
  checks?: MatchCheck[]
  matched: string[]
  missing: string[]
  /** 亮点：能指回简历具体事实的优势。 */
  highlights?: string[]
  /** 短板：岗位要 X，简历只有 Y。 */
  gaps: string[]
  /** 风险：稳定性、动机、地域、期望薪资、信息缺失。 */
  risks?: string[]
  suggestions: MatchSuggestion[]
}

/** 落库的完整结果：模型的结论 + 我们自己记的元信息（哪份简历、哪个模型、什么时候）。 */
export interface MatchResult extends MatchAnalysis {
  at: string
  model: string
  resumeHash: string
}

export type MatchBand = 'high' | 'good' | 'fair' | 'low'

/** 分数 → HR 结论。提示词里也写了同一条规则，代码再兜一次，避免出现「80 分但不建议」。 */
export function recommendationFor(score: number): MatchRecommendation {
  if (score >= 80) return 'strong'
  if (score >= 65) return 'yes'
  if (score >= 50) return 'maybe'
  return 'no'
}

const BAND_BY_RECOMMENDATION: Record<MatchRecommendation, MatchBand> = {
  strong: 'high',
  yes: 'good',
  maybe: 'fair',
  no: 'low',
}

/** 只决定颜色，文案用 MATCH_RECOMMENDATION_LABELS。 */
export function matchBand(score: number): MatchBand {
  return BAND_BY_RECOMMENDATION[recommendationFor(score)]
}

/** 读旧结果时用：结论可能没存，就按分数推。 */
export function recommendationOf(match: Pick<MatchAnalysis, 'score' | 'recommendation'>): MatchRecommendation {
  return match.recommendation ?? recommendationFor(match.score)
}

export function matchSummary(match: MatchAnalysis): string {
  return match.verdict || MATCH_RECOMMENDATION_LABELS[recommendationOf(match)]
}

/* ── 模型输出的归一化 ───────────────────────────────────────────── */

const MAX_MATCHED = 10
const MAX_MISSING = 10
const MAX_CHECKS = 6
const MAX_HIGHLIGHTS = 4
const MAX_GAPS = 4
const MAX_RISKS = 4
const MAX_SUGGESTIONS = 6
const MAX_VERDICT = 90
const MAX_COMMENT = 300
const PRIORITY_ORDER: Record<MatchPriority, number> = { must: 0, should: 1, nice: 2 }

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/** 「78」「78 分」「78/100」以外的怪值一律当没给。 */
function toScore(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value) : null
  const hit = String(value ?? '').match(/-?\d+(?:\.\d+)?/)
  if (!hit) return null
  const parsed = Number.parseFloat(hit[0])
  return Number.isFinite(parsed) ? Math.round(parsed) : null
}

/** 单行文本：折叠空白，避免模型在标签里换行把布局撑开。 */
function toText(value: unknown, limit = 200): string {
  if (value === null || value === undefined) return ''
  const text = (typeof value === 'string' ? value : String(value)).replace(/\s+/g, ' ').trim()
  return text.length > limit ? text.slice(0, limit) : text
}

/** 多行文本：保留换行（改写示例可能是两行）。 */
function toBlock(value: unknown): string {
  if (value === null || value === undefined) return ''
  return (typeof value === 'string' ? value : String(value)).trim()
}

function toList(value: unknown, limit: number): string[] {
  const items = typeof value === 'string' ? value.split(/[,，、;；|\n]/) : Array.isArray(value) ? value : []
  const out: string[] = []
  for (const item of items) {
    const text = toText(item)
    if (text && !out.includes(text)) out.push(text)
    if (out.length >= limit) break
  }
  return out
}

/** 模型可能把结论再包一层：{"match":{...}} / {"result":{...}}。 */
function pickRoot(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const root = value as Record<string, unknown>
  if ('dimensions' in root || 'score' in root || 'verdict' in root || 'suggestions' in root) return root
  for (const key of ['match', 'result', 'data', 'analysis']) {
    const nested = root[key]
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) return nested as Record<string, unknown>
  }
  return root
}

/** 维度既可能是数组，也可能被写成 {screening: {score, note}} 这种对象。 */
function dimensionsOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (!value || typeof value !== 'object') return []
  return Object.entries(value as Record<string, unknown>).map(([key, entry]) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? { key, ...(entry as Record<string, unknown>) }
      : { key, score: entry },
  )
}

const CHECK_STATUS_BY_TEXT: Record<string, MatchCheckStatus> = {
  pass: 'pass',
  ok: 'pass',
  通过: 'pass',
  满足: 'pass',
  符合: 'pass',
  是: 'pass',
  fail: 'fail',
  ng: 'fail',
  不通过: 'fail',
  不满足: 'fail',
  不符合: 'fail',
  否: 'fail',
  unknown: 'unknown',
  未知: 'unknown',
  未写: 'unknown',
  未提及: 'unknown',
  待确认: 'unknown',
}

function toCheckStatus(value: unknown): MatchCheckStatus {
  const text = toText(value).toLowerCase().replace(/\s+/g, '')
  return CHECK_STATUS_BY_TEXT[text] ?? 'unknown'
}

const PRIORITY_BY_TEXT: Record<string, MatchPriority> = {
  must: 'must',
  high: 'must',
  必须: 'must',
  必须改: 'must',
  高: 'must',
  紧急: 'must',
  should: 'should',
  medium: 'should',
  建议: 'should',
  建议改: 'should',
  中: 'should',
  nice: 'nice',
  low: 'nice',
  加分: 'nice',
  加分项: 'nice',
  低: 'nice',
  可选: 'nice',
}

function toPriority(value: unknown): MatchPriority {
  const text = toText(value).toLowerCase().replace(/\s+/g, '')
  return PRIORITY_BY_TEXT[text] ?? 'should'
}

function parseChecks(value: unknown): MatchCheck[] {
  const items = typeof value === 'object' && value && !Array.isArray(value) ? Object.entries(value) : null
  const list: unknown[] = Array.isArray(value) ? value : (items ?? []).map(([key, entry]) => {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) return { label: key, ...(entry as Record<string, unknown>) }
    return { label: key, status: entry }
  })

  const out: MatchCheck[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const entry = item as Record<string, unknown>
    const label = toText(entry.label || entry.name || entry.item, 60)
    if (!label) continue
    out.push({ label, status: toCheckStatus(entry.status ?? entry.result ?? entry.ok), note: toText(entry.note) })
    if (out.length >= MAX_CHECKS) break
  }
  return out
}

/**
 * 把模型输出收成 MatchAnalysis。
 *
 * 总分优先用维度分加总（模型自己算的数经常对不上）；结论按分数纠正，
 * 避免出现「82 分 · 不建议」这种自相矛盾的评定。
 * 结论、维度、建议、核对全空说明这次调用跑题了，抛错让上层换参数重试。
 */
export function parseMatchOutput(value: unknown): MatchAnalysis {
  const root = pickRoot(value)
  const modelScore = toScore(root.score)

  const byKey = new Map<string, Record<string, unknown>>()
  for (const item of dimensionsOf(root.dimensions)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const entry = item as Record<string, unknown>
    const key = (toText(entry.key) || toText(entry.name)).toLowerCase()
    if (key) byKey.set(key, entry)
  }

  const dimensions: MatchDimension[] = MATCH_DIMENSIONS.map((def) => {
    const entry = byKey.get(def.key) ?? {}
    return {
      key: def.key,
      label: def.label,
      score: clamp(toScore(entry.score) ?? 0, 0, def.max),
      max: def.max,
      note: toText(entry.note, 120),
    }
  })

  const hasDimensions = MATCH_DIMENSIONS.some((def) => byKey.has(def.key))
  const score = hasDimensions ? dimensions.reduce((sum, item) => sum + item.score, 0) : clamp(modelScore ?? 0, 0, 100)
  const recommendation = recommendationFor(score)

  const verdict = toText(root.verdict || root.summary || root.conclusion, MAX_VERDICT)
  const hrComment = toText(root.hrComment || root.comment || root.hrReview || root.assessment, MAX_COMMENT)

  const checks = parseChecks(root.checks ?? root.hardChecks ?? root.screening)

  const highlights = toList(root.highlights ?? root.strengths, MAX_HIGHLIGHTS)
  const gaps = toList(root.gaps ?? root.weaknesses, MAX_GAPS)
  const risks = toList(root.risks ?? root.concerns, MAX_RISKS)

  const suggestions: MatchSuggestion[] = []
  const rawSuggestions = Array.isArray(root.suggestions) ? root.suggestions : root.suggestions ? [root.suggestions] : []
  for (const item of rawSuggestions) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      // 模型把建议写成纯字符串时也收：至少把这句话留住
      const text = toBlock(item)
      if (text) suggestions.push({ target: '简历', action: text, example: '', priority: 'should' })
      continue
    }
    const entry = item as Record<string, unknown>
    const action = toText(entry.action || entry.suggestion || entry.content, 220)
    if (!action) continue
    suggestions.push({
      target: toText(entry.target || entry.section || entry.where, 40) || '简历',
      action,
      example: toBlock(entry.example || entry.rewrite || entry.sample),
      priority: toPriority(entry.priority ?? entry.level ?? entry.importance),
    })
    if (suggestions.length >= MAX_SUGGESTIONS) break
  }
  suggestions.sort((a, b) => PRIORITY_ORDER[a.priority ?? 'should'] - PRIORITY_ORDER[b.priority ?? 'should'])

  const analysis: MatchAnalysis = {
    score,
    verdict,
    recommendation,
    hrComment,
    dimensions: hasDimensions ? dimensions : [],
    checks,
    matched: toList(root.matched ?? root.matchedSkills, MAX_MATCHED),
    missing: toList(root.missing ?? root.missingSkills ?? root.uncovered, MAX_MISSING),
    highlights,
    gaps,
    risks,
    suggestions,
  }

  const empty =
    !hasDimensions &&
    !verdict &&
    !hrComment &&
    suggestions.length === 0 &&
    checks.length === 0 &&
    highlights.length === 0 &&
    gaps.length === 0
  if (empty) throw new Error('模型输出里没有匹配结论（dimensions / verdict / checks / suggestions 全空）')
  return analysis
}

/* ── 提示词输入 ─────────────────────────────────────────────────── */

export interface MatchJobInput {
  company: string | null
  title: string | null
  jobType?: string | null
  city: string | null
  district?: string | null
  workplace?: string | null
  salaryRaw: string | null
  experience: string | null
  education: string | null
  skills: readonly string[]
  description: string | null
  requirements: string | null
}

export const MATCH_INPUT_BUDGET = {
  /** 简历正文上限：一份中文简历通常在 3~8K 字。 */
  resume: 12_000,
  /** 职位描述 / 任职要求各自的上限。 */
  field: 3_000,
}

export function clipText(text: string, max: number): string {
  const value = (text ?? '').trim()
  if (value.length <= max) return value
  return `${value.slice(0, max)}\n…（原文 ${value.length} 字，已截断 ${value.length - max} 字）`
}

/** 拼成「简历 + 岗位」两段；岗位只带结构化字段，不读原始网页正文。 */
export function buildMatchInput(job: MatchJobInput, resume: string, budget = MATCH_INPUT_BUDGET): string {
  const lines: string[] = ['【候选人简历】', clipText(resume, budget.resume) || '（未填写）', '', '【岗位信息】']

  const facts: [string, string][] = [
    ['公司', job.company ?? ''],
    ['岗位', job.title ?? ''],
    ['城市', [job.city, job.district].filter((part): part is string => !!part).join(' · ')],
    ['工作地点', job.workplace ?? ''],
    ['类型', job.jobType ?? ''],
    ['薪资', job.salaryRaw ?? ''],
    ['经验要求', job.experience ?? ''],
    ['学历要求', job.education ?? ''],
    ['技能标签', job.skills.join('、')],
  ]
  for (const [label, value] of facts) {
    const text = toText(value)
    if (text) lines.push(`${label}：${text}`)
  }

  const description = clipText(job.description ?? '', budget.field)
  if (description) lines.push('', '职位描述：', description)
  const requirements = clipText(job.requirements ?? '', budget.field)
  if (requirements) lines.push('', '任职要求：', requirements)

  return lines.join('\n')
}
