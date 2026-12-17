import { MATCH_PRIORITY_LABELS, MATCH_RECOMMENDATION_LABELS, recommendationOf } from '../../lib/match'
import { STATUS_LABELS, type Collection, type JobRecord } from '../../lib/schema'

export interface CsvOptions {
  includeRawText: boolean
  includeEvidence: boolean
  includeConfidence: boolean
  getRawText?: (captureId: string) => string | null
}

const BOM = '\uFEFF'

function cell(value: unknown): string {
  const text = value == null ? '' : Array.isArray(value) ? value.join(' / ') : String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

type Row = [string, (record: JobRecord) => unknown]

/** 列顺序按 §4.2；首列固定「目录」（§7.4）。 */
const COLUMNS: Row[] = [
  ['公司', (r) => r.company],
  ['岗位', (r) => r.title],
  ['类型', (r) => r.jobType],
  ['城市', (r) => r.city],
  ['区域', (r) => r.district],
  ['工作地', (r) => r.workplace],
  ['薪资原文', (r) => r.salaryRaw],
  ['月薪下限', (r) => r.salaryMin],
  ['月薪上限', (r) => r.salaryMax],
  ['薪资类型', (r) => r.salaryType],
  ['薪月数', (r) => r.salaryMonths],
  ['年薪下限', (r) => r.annualMin],
  ['年薪上限', (r) => r.annualMax],
  ['经验', (r) => r.experience],
  ['学历', (r) => r.education],
  ['人数', (r) => r.headcount],
  ['发布时间', (r) => r.publishDate],
  ['截止时间', (r) => r.deadline],
  ['技能', (r) => r.skills],
  ['岗位描述', (r) => r.description],
  ['任职要求', (r) => r.requirements],
  ['联系方式', (r) => r.contact],
  ['投递链接', (r) => r.applyUrl],
  ['附件', (r) => r.attachmentUrls],
  ['来源', (r) => r.sourceName],
  ['页面标题', (r) => r.pageTitle],
  ['原文链接', (r) => r.url],
  ['采集时间', (r) => r.capturedAt],
  ['状态', (r) => STATUS_LABELS[r.status] ?? r.status],
  ['备注', (r) => r.notes],
  ['标签', (r) => r.tags],
  ['匹配度', (r) => r.match?.score ?? ''],
  ['匹配等级', (r) => (r.match ? MATCH_RECOMMENDATION_LABELS[recommendationOf(r.match)] : '')],
  ['匹配结论', (r) => r.match?.verdict ?? ''],
  ['HR 评语', (r) => r.match?.hrComment ?? ''],
  ['未覆盖要求', (r) => r.match?.missing ?? []],
  [
    '简历修改建议',
    (r) =>
      (r.match?.suggestions ?? []).map(
        (item) => `【${MATCH_PRIORITY_LABELS[item.priority ?? 'should']}】${item.target}：${item.action}`,
      ),
  ],
]

export function buildCsv(
  records: readonly JobRecord[],
  collections: readonly Collection[],
  options: CsvOptions,
): { csv: string; expired: number } {
  const nameOf = new Map(collections.map((c) => [c.id, c.name]))
  const extra: Row[] = []
  if (options.includeEvidence) extra.push(['证据', (r) => Object.entries(r.evidence).map(([k, v]) => `${k}: ${v}`).join('\n')])
  if (options.includeConfidence) extra.push(['置信度', (r) => Object.entries(r.confidence).map(([k, v]) => `${k}: ${v}`).join(' / ')])
  if (options.includeRawText) extra.push(['原文', (r) => options.getRawText?.(r.captureId) ?? ''])

  const header = ['目录', ...COLUMNS.map(([name]) => name), ...extra.map(([name]) => name)]
  let expired = 0
  const lines = [header.map(cell).join(',')]

  for (const record of records) {
    const dirName = record.collectionId ? nameOf.get(record.collectionId) ?? '' : ''
    const base = [dirName, ...COLUMNS.map(([, get]) => get(record))]
    const tail = extra.map(([, get]) => get(record))
    if (options.includeRawText) {
      const text = options.getRawText?.(record.captureId) ?? ''
      if (text === '') expired += 1
    }
    lines.push([...base, ...tail].map(cell).join(','))
  }

  return { csv: BOM + lines.join('\r\n') + '\r\n', expired }
}
