import type { ModelJob } from './schema'

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ldquo: '“', rdquo: '”', mdash: '—', hellip: '…',
}

export function htmlToText(html: string): string {
  return String(html ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '· ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
      if (code.startsWith('#x') || code.startsWith('#X')) return String.fromCodePoint(Number.parseInt(code.slice(2), 16))
      if (code.startsWith('#')) return String.fromCodePoint(Number.parseInt(code.slice(1), 10))
      return ENTITIES[code.toLowerCase()] ?? whole
    })
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function expandJsonLd(value: unknown): unknown[] {
  if (!value) return []
  if (Array.isArray(value)) return value.flatMap(expandJsonLd)
  if (typeof value === 'object') {
    const graph = (value as Record<string, unknown>)['@graph']
    return graph ? [value, ...expandJsonLd(graph)] : [value]
  }
  return []
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function findJobPosting(jsonLd: unknown): Record<string, unknown> | null {
  for (const node of expandJsonLd(jsonLd)) {
    if (!isRecord(node)) continue
    const type = node['@type']
    const types = Array.isArray(type) ? type : [type]
    if (types.some((t) => typeof t === 'string' && t.toLowerCase() === 'jobposting')) return node
  }
  return null
}

const EMPLOYMENT_TYPE: Record<string, string> = {
  FULL_TIME: '全职', PART_TIME: '兼职', CONTRACTOR: '合同工',
  TEMPORARY: '临时', INTERN: '实习', VOLUNTEER: '志愿', PER_DIEM: '按日',
}

function text(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null
  if (typeof value === 'number') return String(value)
  if (isRecord(value)) return text(value.name)
  return null
}

function salaryRawFrom(baseSalary: unknown): string | null {
  if (!isRecord(baseSalary)) return text(baseSalary)
  const raw = baseSalary.value
  if (!isRecord(raw)) return text(raw)
  const min = typeof raw.minValue === 'number' ? raw.minValue : typeof raw.value === 'number' ? raw.value : null
  const max = typeof raw.maxValue === 'number' ? raw.maxValue : min
  if (min === null) return null
  const unit = String(raw.unitText ?? '').toUpperCase()
  const suffix = unit === 'HOUR' ? '/小时' : unit === 'DAY' ? '/天' : unit === 'YEAR' ? '' : '/月'
  const range = max !== null && max !== min ? `${min}-${max}` : `${min}`
  return unit === 'YEAR' ? `年薪${range}元` : `${range}元${suffix}`
}

function locationOf(jobLocation: unknown): { city: string | null; district: string | null } {
  const first = Array.isArray(jobLocation) ? jobLocation[0] : jobLocation
  if (!isRecord(first)) return { city: text(first), district: null }
  const address = isRecord(first.address) ? first.address : first
  return {
    city: text(address.addressLocality) ?? text(first.name),
    district: text(address.addressRegion),
  }
}

/** JSON-LD → 模型同形结构（§6.3 第 2 步的快路径，跳过模型调用）。 */
export function jobPostingToModel(jp: Record<string, unknown>): ModelJob {
  const { city, district } = locationOf(jp.jobLocation)
  const org = isRecord(jp.hiringOrganization) ? jp.hiringOrganization : null
  const company = org ? text(org.name) : text(jp.hiringOrganization)
  const title = text(jp.title)
  const salaryRaw = salaryRawFrom(jp.baseSalary)
  const employmentType = Array.isArray(jp.employmentType) ? jp.employmentType[0] : jp.employmentType
  const skills = Array.isArray(jp.skills)
    ? jp.skills.map((s) => text(s)).filter((s): s is string => !!s)
    : typeof jp.skills === 'string' ? jp.skills.split(/[,，、;；]/).map((s) => s.trim()).filter(Boolean) : []
  const evidence: Record<string, string> = {}
  const quote = (field: string, value: string | null) => {
    if (value && value.length >= 4) evidence[field] = value.slice(0, 60)
  }
  quote('company', company)
  quote('title', title)
  quote('city', city)
  quote('salaryRaw', salaryRaw)

  return {
    company,
    title,
    jobType: employmentType ? EMPLOYMENT_TYPE[String(employmentType).toUpperCase()] ?? text(employmentType) : null,
    city,
    district,
    workplace: /telecommute/i.test(String(jp.jobLocationType ?? '')) ? '远程' : null,
    salaryRaw,
    experience: text(jp.experienceRequirements),
    education: text(jp.educationRequirements),
    headcount: typeof jp.totalJobOpenings === 'number' ? jp.totalJobOpenings : null,
    publishDate: text(jp.datePosted),
    deadline: text(jp.validThrough),
    skills,
    description: jp.description ? htmlToText(String(jp.description)) : null,
    requirements: jp.responsibilities ? htmlToText(String(jp.responsibilities)) : null,
    contact: null,
    applyUrl: text(jp.url) ?? text(jp.directApply),
    notes: '',
    evidence,
  }
}
