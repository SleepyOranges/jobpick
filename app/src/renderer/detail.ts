/** 详情视图：FIELDS 驱动的表单、证据灰字、置信度徽标、跟进栏、原文与证据页签。 */

import type { CaptureView } from '../../lib/ipc'
import { matchBand, matchSummary } from '../../lib/match'
import { skillNeedles, skillPattern, splitPoints } from '../../lib/points'
import type { Confidence, JobRecord, Status } from '../../lib/schema'
import { FIELD_GROUPS, FIELDS, fieldOf, type FieldDef } from './fields'
import { matchRailCard, matchTab, matchOf } from './match'
import {
  button,
  byId,
  clear,
  el,
  fmtDateTime,
  fmtNum,
  icon,
  inputEl,
  selectEl,
  shortId,
  salaryText,
  textareaEl,
} from './dom'
import {
  activeRecord,
  collections,
  ctx,
  needApi,
  recordById,
  retainDays,
  ui,
  type TabKey,
} from './state'
import { changeCollection, changeStatus } from './list'
import { readTags, statusControl, statusLabel, tagEditor } from './widgets'

/** 已读过的原文按 captureId 缓存；null 表示主进程也读不到（已过期）。 */
const captures = new Map<string, CaptureView | null>()

/** 当前 DOM 里画的是哪条记录；null 表示详情区没有内容或显示的是空状态。 */
let builtId: string | null = null
let expired = false

/** 两段长文本按要点读：描述与要求本来就是「一条一条」的，堆在文本域里没法扫。 */
const POINT_FIELDS = new Set<string>(['description', 'requirements'])
const MAX_POINTS = 40

export function isDetailDirty(): boolean {
  const record = activeRecord()
  if (!record || builtId !== record.id) return false
  return collectPatch(record).changed > 0
}

export function resetDetailState(): void {
  builtId = null
  expired = false
}

export function renderDetail(options: { force?: boolean } = {}): void {
  const host = byId('view-detail')
  if (!host) return

  const record = activeRecord()
  if (!record) {
    builtId = null
    expired = false
    clear(host)
    host.appendChild(missingRecord())
    return
  }

  if (builtId !== record.id) {
    // 换了记录：无条件重建，上一条没提交的改动按丢弃处理
    builtId = record.id
    expired = captures.get(record.captureId) === null
  } else if (!options.force && collectPatch(record).changed > 0) {
    // 同一条记录且有未提交的改动时不重建 DOM，否则用户正在输入的内容会被冲掉
    return
  }

  clear(host)
  host.appendChild(topBar(record))
  host.appendChild(head(record))
  host.appendChild(tabsBar(record))
  host.appendChild(ui.tab === 'fields' ? fieldsBody(record) : ui.tab === 'match' ? matchTab(record) : sourceBody(record))
  host.appendChild(footBar(record))
  void loadCapture(record)
}

/* ---------- 顶栏 / 底栏 ---------- */

function topBar(record: JobRecord): HTMLElement {
  const bar = el('div', { cls: 'detail-top' })
  bar.appendChild(
    button({
      cls: 'link-btn back',
      iconName: 'arrow-left',
      text: '岗位库',
      onClick: () => ctx().setView('list'),
    }),
  )
  const actions = el('div', { cls: 'detail-actions' })
  for (const node of actionButtons(record)) actions.appendChild(node)
  bar.appendChild(actions)
  return bar
}

function footBar(record: JobRecord): HTMLElement {
  const bar = el('div', { cls: 'detail-foot' })
  bar.appendChild(
    el('span', {
      cls: 'tiny grow',
      text: '状态与目录改动即时生效；字段、标签与备注点「保存」提交，改过的字段会标记为「手改」。',
    }),
  )
  for (const node of actionButtons(record)) bar.appendChild(node)
  return bar
}

function actionButtons(record: JobRecord): HTMLElement[] {
  const save = button({
    cls: 'btn btn-primary',
    iconName: 'check',
    text: '保存',
    onClick: () => {
      void saveRecord(record)
    },
  })
  const reextract = button({
    cls: 'btn',
    iconName: 'refresh',
    text: '重新抽取',
    title: '用本机保存的原文重跑，不重新访问网页',
    onClick: () => {
      void reextractRecord(record)
    },
  })
  reextract.dataset.action = 'reextract'
  const external = button({
    cls: 'btn',
    iconName: 'external',
    text: '外部浏览器打开',
    onClick: () => openExternal(record),
  })
  const remove = button({
    cls: 'btn btn-icon btn-danger',
    iconName: 'trash',
    ariaLabel: '删除岗位',
    title: '删除岗位',
    onClick: () => ctx().openDeleteModal(),
  })
  return [save, reextract, external, remove]
}

/* ---------- 报头 ---------- */

function head(record: JobRecord): HTMLElement {
  const wrap = el('header', { cls: 'detail-head' })

  const left = el('div')
  const kicker = el('div', { cls: 'dh-kicker' })
  kicker.appendChild(el('span', { cls: 'co', text: record.company ?? '未知公司' }))
  kicker.appendChild(
    el('span', { cls: 'stamp', text: statusLabel(record.status), attrs: { 'data-status': record.status } }),
  )
  const match = matchOf(record)
  if (match) {
    kicker.appendChild(
      el('span', {
        cls: 'stamp match-stamp',
        text: `匹配 ${match.score}`,
        attrs: { 'data-band': matchBand(match.score) },
        title: matchSummary(match),
      }),
    )
  }
  kicker.appendChild(el('span', { cls: 'dotsep' }))
  kicker.appendChild(el('span', { text: `采集于 ${fmtDateTime(record.capturedAt)}` }))
  kicker.appendChild(el('span', { cls: 'dotsep' }))
  kicker.appendChild(
    el('span', { text: record.sourceName ?? (record.origin === 'paste' ? '粘贴的文本' : '未标注来源') }),
  )
  left.appendChild(kicker)
  left.appendChild(el('h1', { cls: 'dh-title', text: record.title ?? '未命名岗位' }))

  const meta = el('dl', { cls: 'meta-grid' })
  meta.appendChild(metaItem('城市', record.city ? `${record.city}${record.district ? ` · ${record.district}` : ''}` : ''))
  meta.appendChild(metaItem('经验', record.experience ?? ''))
  meta.appendChild(metaItem('学历', record.education ?? ''))
  meta.appendChild(metaItem('招聘', record.headcount !== null ? `${record.headcount} 人` : ''))
  meta.appendChild(metaItem('类型', record.jobType ?? ''))
  left.appendChild(meta)

  wrap.appendChild(left)
  wrap.appendChild(salaryBlock(record))
  return wrap
}

function metaItem(label: string, value: string): HTMLElement {
  const item = el('div', { cls: 'meta-item' })
  item.appendChild(el('dt', { text: label }))
  item.appendChild(el('dd', { cls: value ? '' : 'is-empty', text: value || '未说明' }))
  return item
}

function salaryBlock(record: JobRecord): HTMLElement {
  const box = el('div', { cls: 'dh-salary' })
  const text = salaryText(record.salaryMin, record.salaryMax)

  if (text) {
    box.appendChild(el('div', { cls: 'salary-big num' }, [text, el('span', { cls: 'per', text: '/ 月' })]))
    const parts: string[] = []
    if (record.salaryMonths) parts.push(`${record.salaryMonths} 薪`)
    if (record.annualMin !== null) {
      const min = (record.annualMin / 10000).toFixed(1)
      const max = ((record.annualMax ?? record.annualMin) / 10000).toFixed(1)
      parts.push(`年包 ${min}–${max} 万`)
    }
    if (parts.length) box.appendChild(el('div', { cls: 'salary-sub', text: parts.join(' · ') }))
  } else {
    box.appendChild(el('div', { cls: 'salary-unparsed', text: record.salaryRaw ?? '未提供薪资' }))
    box.appendChild(el('div', { cls: 'salary-raw', text: '未能从原文解析出数值，保留原文' }))
  }

  if (record.salaryRaw) {
    const raw = el('div', { cls: 'salary-raw' })
    raw.appendChild(document.createTextNode('原文 '))
    raw.appendChild(el('q', { text: record.salaryRaw }))
    box.appendChild(raw)
  }
  return box
}

/* ---------- 页签 ---------- */

function tabsBar(record: JobRecord): HTMLElement {
  const bar = el('div', { cls: 'detail-tabs', attrs: { role: 'tablist' } })
  const withEvidence = FIELDS.filter((field) => (record.evidence[field.key] ?? '').trim().length > 0).length
  bar.appendChild(tabButton('fields', '字段', record))
  bar.appendChild(tabButton('match', '匹配与建议', record))
  bar.appendChild(tabButton('source', '原文与证据', record))
  const match = matchOf(record)
  const meta = [`${withEvidence} / ${FIELDS.length} 个字段有原文证据`]
  if (match) meta.push(`匹配 ${match.score}`)
  bar.appendChild(el('span', { cls: 'tab-meta', text: meta.join(' · ') }))
  return bar
}

function tabButton(tab: TabKey, label: string, record: JobRecord): HTMLButtonElement {
  const node = button({
    cls: `tab${ui.tab === tab ? ' is-active' : ''}`,
    text: label,
    onClick: () => {
      void switchTab(tab, record)
    },
  })
  node.setAttribute('role', 'tab')
  node.setAttribute('aria-selected', ui.tab === tab ? 'true' : 'false')
  return node
}

async function switchTab(next: TabKey, record: JobRecord): Promise<void> {
  if (next === ui.tab) return
  if (collectPatch(record).changed > 0 && !(await persist(record))) return
  ui.tab = next
  renderDetail({ force: true })
}

/* ---------- 字段区 ---------- */

function fieldsBody(record: JobRecord): HTMLElement {
  const body = el('div', { cls: 'detail-body' })
  const column = el('div', { cls: 'field-col' })

  for (const group of FIELD_GROUPS) {
    const section = el('section', { cls: 'fgroup' })
    section.appendChild(
      el('div', { cls: 'fgroup-head' }, [
        el('h2', { text: group.title }),
        el('span', { text: `${group.fields.length} 个字段` }),
      ]),
    )
    const grid = el('div', { cls: 'fgrid' })
    for (const key of group.fields) grid.appendChild(fieldRow(record, fieldOf(key)))
    section.appendChild(grid)
    column.appendChild(section)
  }

  body.appendChild(column)
  body.appendChild(rail(record))
  return body
}

function fieldRow(record: JobRecord, field: FieldDef): HTMLElement {
  const wrap = el('div', { cls: `field${field.half ? ' half' : ''}`, attrs: { 'data-wrap': field.key } })
  const confidence = record.confidence[field.key] ?? null

  const headRow = el('div', { cls: 'field-head' })
  headRow.appendChild(el('span', { cls: 'field-label', text: field.label, attrs: { id: `lbl-${field.key}` } }))
  const badge = confidenceBadge(confidence)
  if (badge) headRow.appendChild(badge)
  wrap.appendChild(headRow)

  wrap.appendChild(POINT_FIELDS.has(field.key) ? pointsField(record, field) : control(record, field))

  const evidence = evidenceLine(record, field, confidence)
  if (evidence) wrap.appendChild(evidence)
  return wrap
}

function confidenceBadge(confidence: Confidence | null): HTMLElement | null {
  switch (confidence) {
    case 'high':
      return el('span', { cls: 'conf', text: '原文', attrs: { 'data-conf': 'high', title: 'evidence 在原文里逐字命中' } })
    case 'manual':
      return el('span', { cls: 'conf is-grey', text: '手改', attrs: { 'data-conf': 'manual', title: '字段被人工改过' } })
    case 'low':
      return el('span', { cls: 'conf', text: '未找到', attrs: { 'data-conf': 'low', title: '未在原文中找到，字段已置空' } })
    case 'medium':
      return el('span', { cls: 'conf', text: '元数据', attrs: { 'data-conf': 'medium', title: '来自页面元数据或链接' } })
    default:
      return null
  }
}

function evidenceLine(record: JobRecord, field: FieldDef, confidence: Confidence | null): HTMLElement | null {
  const quote = (record.evidence[field.key] ?? '').trim()
  if (quote) {
    const short = quote.length > 78 ? `${quote.slice(0, 78)}…` : quote
    return el('p', { cls: 'evidence', title: quote }, [el('span', { cls: 'ev-quote', text: `原文「${short}」` })])
  }
  if (confidence === 'low') {
    return el('p', { cls: 'evidence is-missing', text: '原文中未找到，已置空（置信度保留供排查）' })
  }
  if (confidence === 'manual') return el('p', { cls: 'evidence is-manual', text: '已人工填写' })
  if (confidence === 'medium') {
    return el('p', { cls: 'evidence is-meta', text: '来自页面元数据或链接，正文里没有原句' })
  }
  return null
}

function withField<T extends HTMLElement>(node: T, key: string): T {
  node.setAttribute('data-field', key)
  return node
}

function control(record: JobRecord, field: FieldDef): HTMLElement {
  const value = record[field.key]

  if (field.type === 'tags') {
    const tags = Array.isArray(value) ? value : []
    return tagEditor(tags, { fieldKey: field.key, ariaLabel: field.label })
  }

  if (field.type === 'textarea') {
    return withField(
      textareaEl({
        cls: 'textarea',
        value: typeof value === 'string' ? value : '',
        placeholder: field.placeholder ?? '原文未提供',
        ariaLabel: field.label,
      }),
      field.key,
    )
  }

  if (field.type === 'number') {
    return withField(
      inputEl({
        cls: 'input',
        type: 'number',
        value: typeof value === 'number' ? String(value) : '',
        placeholder: '原文未提供',
        ariaLabel: field.label,
      }),
      field.key,
    )
  }

  const text = typeof value === 'string' ? value : ''
  if (field.type === 'date') {
    const isIso = /^\d{4}-\d{2}-\d{2}$/.test(text)
    return withField(
      inputEl({
        cls: 'input',
        type: isIso ? 'date' : 'text',
        value: text,
        placeholder: field.placeholder ?? 'YYYY-MM-DD',
        ariaLabel: field.label,
      }),
      field.key,
    )
  }

  return withField(
    inputEl({
      cls: 'input',
      type: field.type === 'url' ? 'url' : 'text',
      value: text,
      placeholder: field.placeholder ?? '原文未提供',
      ariaLabel: field.label,
    }),
    field.key,
  )
}

/* ---------- 长文本：要点视图 ---------- */

/**
 * 「职位描述 / 任职要求」：默认显示成一条一行的要点，技能词高亮。
 * 文本域仍然留在 DOM 里（`[data-field]`），点「编辑原文」才露出来，读写路径不变。
 */
function pointsField(record: JobRecord, field: FieldDef): HTMLElement {
  const value = typeof record[field.key] === 'string' ? (record[field.key] as string) : ''
  const needles = skillNeedles(record.skills)

  const box = el('div', { cls: 'points' })
  const count = el('span', { cls: 'points-count' })
  const bar = el('div', { cls: 'points-bar' }, [count])
  const legend = el('span', { cls: 'points-legend' }, [
    el('mark', { cls: 'skill', text: '技能' }),
    '本段正文里的技能点',
  ])
  legend.hidden = true
  bar.appendChild(legend)

  const view = el('div', { cls: 'points-view' })
  const area = withField(
    textareaEl({
      cls: 'textarea',
      value,
      placeholder: field.placeholder ?? '原文未提供',
      ariaLabel: `${field.label}原文`,
      onInput: (next) => renderPoints(view, count, legend, next, needles),
    }),
    field.key,
  )

  const toggle = button({
    cls: 'link-btn points-toggle',
    text: '编辑原文',
    onClick: () => {
      const editing = box.classList.toggle('is-editing')
      toggle.textContent = editing ? '收起编辑' : '编辑原文'
      toggle.setAttribute('aria-expanded', editing ? 'true' : 'false')
      if (editing) area.focus()
    },
  })
  toggle.setAttribute('aria-expanded', 'false')
  bar.appendChild(toggle)

  const editWrap = el('div', { cls: 'points-edit' })
  editWrap.appendChild(area)

  box.appendChild(bar)
  box.appendChild(view)
  box.appendChild(editWrap)

  renderPoints(view, count, legend, value, needles)
  // 空字段直接给文本域，别让用户先点一下「编辑」
  if (!value.trim()) {
    box.classList.add('is-editing')
    toggle.textContent = '收起编辑'
    toggle.setAttribute('aria-expanded', 'true')
  }
  return box
}

function renderPoints(
  host: HTMLElement,
  count: HTMLElement,
  legend: HTMLElement,
  value: string,
  needles: readonly string[],
): void {
  clear(host)
  const { points, numbered } = splitPoints(value)
  count.textContent = points.length ? `${points.length} 条要点` : '原文没有要点'

  if (!points.length) {
    legend.hidden = true
    host.appendChild(el('p', { cls: 'points-empty', text: '这条原文没有可分的内容，点「编辑原文」手写。' }))
    return
  }

  let hits = 0
  const list = document.createElement(numbered ? 'ol' : 'div')
  list.className = 'point-list'
  for (const point of points.slice(0, MAX_POINTS)) {
    const ranges = skillRanges(point, needles)
    hits += ranges.length
    const item = document.createElement(numbered ? 'li' : 'p')
    item.className = 'point'
    item.appendChild(markRanges(point, ranges, 'skill'))
    list.appendChild(item)
  }
  legend.hidden = hits === 0
  if (points.length > MAX_POINTS) {
    const more = document.createElement(numbered ? 'li' : 'p')
    more.className = 'point is-more'
    more.textContent = `还有 ${points.length - MAX_POINTS} 条，点「编辑原文」看全文`
    list.appendChild(more)
  }
  host.appendChild(list)
}

/** 技能词区间：长词先占位，重叠的让给先来的，最后按位置排序。 */
function skillRanges(text: string, needles: readonly string[]): { start: number; end: number }[] {
  const taken: { start: number; end: number }[] = []
  for (const needle of needles) {
    for (const match of text.matchAll(skillPattern(needle))) {
      const start = match.index ?? 0
      const end = start + match[0].length
      if (taken.some((range) => start < range.end && end > range.start)) continue
      taken.push({ start, end })
    }
  }
  return taken.sort((a, b) => a.start - b.start)
}

/** 把区间用 <mark> 包起来；全程 textContent 拼接，不拼 innerHTML。 */
function markRanges(
  text: string,
  ranges: readonly { start: number; end: number }[],
  cls = '',
): DocumentFragment {
  const fragment = document.createDocumentFragment()
  let cursor = 0
  for (const range of ranges) {
    if (range.start > cursor) fragment.appendChild(document.createTextNode(text.slice(cursor, range.start)))
    const mark = document.createElement('mark')
    if (cls) mark.className = cls
    mark.textContent = text.slice(range.start, range.end)
    fragment.appendChild(mark)
    cursor = range.end
  }
  if (cursor < text.length) fragment.appendChild(document.createTextNode(text.slice(cursor)))
  return fragment
}

/* ---------- 右栏 ---------- */

function rail(record: JobRecord): HTMLElement {
  const aside = el('aside', { cls: 'rail' })
  if (record.duplicateOf) aside.appendChild(duplicateCard(record))
  aside.appendChild(
    matchRailCard(record, () => {
      void switchTab('match', record)
    }),
  )
  aside.appendChild(followCard(record))
  aside.appendChild(salaryCard(record))
  aside.appendChild(captureCard(record))
  aside.appendChild(attachmentCard(record))
  return aside
}

function railField(label: string, node: HTMLElement): HTMLElement {
  const wrap = el('div', { cls: 'rail-field' })
  wrap.appendChild(el('span', { cls: 'label', text: label }))
  wrap.appendChild(node)
  return wrap
}

function followCard(record: JobRecord): HTMLElement {
  const card = el('section', { cls: 'rail-card' })
  card.appendChild(el('h3', {}, [icon('tag'), '跟进']))

  const collectionSelect = selectEl({
    cls: 'select coll-select',
    ariaLabel: '归入目录',
    value: record.collectionId ?? 'none',
    options: [
      { value: 'none', label: '未归类' },
      ...collections().map((coll) => ({ value: coll.id, label: coll.name })),
    ],
    onChange: (value) => {
      void changeCollection([record.id], value === 'none' ? null : value)
    },
  })
  card.appendChild(railField('目录', collectionSelect))

  card.appendChild(
    railField(
      '状态',
      statusControl(record.status, (next: Status) => {
        void changeStatus([record.id], next)
      }),
    ),
  )
  card.appendChild(railField('标签', tagEditor(record.tags, { fieldKey: 'tags', ariaLabel: '标签' })))
  card.appendChild(
    railField(
      '备注',
      withField(
        textareaEl({
          cls: 'textarea',
          value: record.notes,
          placeholder: '记下面试时间、内推人、薪资谈判…',
          ariaLabel: '备注',
        }),
        'notes',
      ),
    ),
  )
  card.appendChild(el('p', { cls: 'rail-note', text: '状态与目录改动即时生效；标签与备注随「保存」提交。' }))
  return card
}

function salaryCard(record: JobRecord): HTMLElement {
  const card = el('section', { cls: 'rail-card' })
  card.appendChild(el('h3', {}, [icon('spark'), '薪资解析']))
  const kv = el('dl', { cls: 'kv' })
  kv.appendChild(kvRow('原文', record.salaryRaw ?? '—'))
  kv.appendChild(
    kvRow(
      '月薪',
      record.salaryMin !== null
        ? `${fmtNum(record.salaryMin)} – ${fmtNum(record.salaryMax ?? record.salaryMin)}`
        : '—',
      true,
    ),
  )
  kv.appendChild(kvRow('薪月数', record.salaryMonths !== null ? String(record.salaryMonths) : '—', true))
  kv.appendChild(
    kvRow(
      '年包',
      record.annualMin !== null
        ? `${(record.annualMin / 10000).toFixed(1)} – ${((record.annualMax ?? record.annualMin) / 10000).toFixed(1)} 万`
        : '—',
      true,
    ),
  )
  card.appendChild(kv)
  card.appendChild(el('p', { cls: 'rail-note', text: '数值由 salary.ts 从原文计算，不采用模型返回的值。' }))
  return card
}

function kvRow(label: string, value: string, numeric = false): HTMLElement {
  const row = el('div')
  row.appendChild(el('dt', { text: label }))
  row.appendChild(el('dd', { cls: numeric ? 'num' : '', text: value }))
  return row
}

function captureCard(record: JobRecord): HTMLElement {
  const card = el('section', { cls: 'rail-card' })
  card.appendChild(el('h3', {}, [icon('file'), '采集信息']))
  const kv = el('dl', { cls: 'kv' })
  kv.appendChild(kvRow('来源', record.sourceName ?? (record.origin === 'paste' ? '粘贴' : '未标注')))
  kv.appendChild(kvRow('采集时间', fmtDateTime(record.capturedAt), true))
  kv.appendChild(kvRow('采集 ID', shortId(record.captureId), true))

  const lengthRow = kvRow('原文长度', captures.has(record.captureId) ? '—' : '读取中…')
  lengthRow.querySelector('dd')?.setAttribute('data-length', '')
  kv.appendChild(lengthRow)

  kv.appendChild(kvRow('抽取方式', record.origin === 'paste' ? '粘贴文本' : '扩展采集'))
  if (record.truncated) kv.appendChild(kvRow('截断', '已截断至字符预算'))
  card.appendChild(kv)

  if (record.url) {
    card.appendChild(el('p', { cls: 'rail-note', text: record.url }))
  }
  return card
}

function attachmentCard(record: JobRecord): HTMLElement {
  const card = el('section', { cls: 'rail-card' })
  card.appendChild(
    el('h3', {}, ['附件 ', el('span', { cls: 'count', text: String(record.attachmentUrls.length) })]),
  )
  if (!record.attachmentUrls.length) {
    card.appendChild(el('p', { cls: 'rail-empty', text: '采集时未发现附件链接' }))
    return card
  }
  for (const url of record.attachmentUrls) {
    card.appendChild(el('div', { cls: 'attachment', title: url }, [icon('file'), el('span', { text: fileName(url) })]))
  }
  return card
}

function fileName(url: string): string {
  try {
    const parsed = new URL(url)
    const last = parsed.pathname.split('/').filter(Boolean).pop()
    return last ? decodeURIComponent(last) : url
  } catch {
    return url
  }
}

function duplicateCard(record: JobRecord): HTMLElement {
  const card = el('section', { cls: 'rail-card is-dup' })
  card.appendChild(el('h3', {}, [icon('alert'), '疑似重复']))
  const other = recordById(record.duplicateOf ?? null)
  card.appendChild(
    el('p', {
      cls: 'dup-text',
      text: other
        ? `与「${other.company ?? '未知公司'} · ${other.title ?? '未命名岗位'}」的公司、岗位与城市相同，原记录采集自 ${other.sourceName ?? '未知来源'}。`
        : '这条记录与库里另一条的公司、岗位与城市相同。',
    }),
  )
  if (other) {
    const actions = el('div', { cls: 'dup-actions' })
    actions.appendChild(
      button({ cls: 'btn btn-sm', text: '查看原记录', onClick: () => ctx().openDetail(other.id) }),
    )
    actions.appendChild(
      button({
        cls: 'btn btn-sm btn-primary',
        text: '合并到原记录',
        onClick: () => {
          void mergeInto(record, other.id)
        },
      }),
    )
    card.appendChild(actions)
  }
  return card
}

async function mergeInto(record: JobRecord, keepId: string): Promise<void> {
  try {
    const ok = await needApi().mergeRecord(record.id, keepId)
    if (!ok) {
      ctx().toast('合并失败', 'error')
      return
    }
    ctx().toast('已合并到原记录，本条已移除')
    await ctx().refresh()
    ctx().openDetail(keepId)
  } catch (error) {
    ctx().toast(`合并失败：${String(error)}`, 'error')
  }
}

/* ---------- 原文与证据 ---------- */

function sourceBody(record: JobRecord): HTMLElement {
  const host = el('div', { cls: 'source-wrap', attrs: { 'data-source-host': '' } })
  const cached = captures.get(record.captureId)
  renderSourceContent(host, record, cached === undefined ? null : cached, captures.has(record.captureId))
  return host
}

function renderSourceContent(
  host: HTMLElement,
  record: JobRecord,
  view: CaptureView | null,
  loaded = true,
): void {
  clear(host)

  if (!loaded) {
    host.appendChild(el('p', { cls: 'source-skel', text: '正在按 captureId 读取原文…' }))
    return
  }
  if (!view) {
    host.appendChild(expiredCard())
    return
  }

  const bar = el('div', { cls: 'source-bar' })
  bar.appendChild(
    el('span', { cls: `source-badge${record.origin === 'paste' ? ' model' : ''}` }, [
      icon('spark'),
      record.origin === 'paste' ? '粘贴文本' : '扩展采集',
    ]),
  )
  const badge = el('span', { cls: `source-badge${view.truncated ? ' truncated' : ''}`, attrs: { 'data-length-badge': '' } })
  badge.textContent = view.truncated
    ? `已截断至 ${fmtNum(view.rawText.length)} 字符`
    : `${fmtNum(view.rawText.length)} 字符 · 未截断`
  bar.appendChild(badge)

  const meta = el('div', { cls: 'source-meta' })
  meta.appendChild(el('span', { text: `采集时间 ${fmtDateTime(view.capturedAt)}` }))
  meta.appendChild(el('span', { text: '·' }))
  meta.appendChild(el('span', { text: `采集 ID ${shortId(view.id)}` }))
  meta.appendChild(el('span', { text: '·' }))
  meta.appendChild(el('span', { text: `来源 ${view.sourceName ?? '未标注'}` }))

  host.appendChild(bar)
  host.appendChild(meta)

  const paper = el('div', { cls: 'paper' })
  const pre = el('pre', { cls: 'rawtext', attrs: { 'data-raw': '' } })
  pre.appendChild(highlight(view.rawText, Object.values(record.evidence)))
  paper.appendChild(pre)
  host.appendChild(paper)

  host.appendChild(
    el('div', { cls: 'source-legend' }, [
      el('span', { cls: 'swatch' }),
      '高亮处是模型给出的 evidence，逐字回查原文；对不上的字段已置空。',
    ]),
  )
  host.appendChild(
    el('p', {
      cls: 'source-hint',
      text: `「重新抽取」会用这段保存下来的原文重跑，不会重新访问网页。原文按保留天数（${retainDays()} 天）清理，过期后这里会换成空状态。`,
    }),
  )
}

function expiredCard(): HTMLElement {
  const box = el('div', { cls: 'source-expired' })
  box.appendChild(el('span', { cls: 'se-glyph' }, [icon('clock')]))
  box.appendChild(el('h3', { text: `原文已过期（保留 ${retainDays()} 天）` }))
  box.appendChild(
    el('p', {
      text: '正文已按保留天数从 captures.jsonl 清理。字段、证据与状态仍然可读可改，只是没法再对照原文，也不能重新抽取。',
    }),
  )
  box.appendChild(button({ cls: 'btn btn-sm', text: '调整保留天数', onClick: () => ctx().setView('settings') }))
  return box
}

/** 把 evidence 引文在原文里的命中区间用 <mark> 包起来；全程 textContent 拼接。 */
function highlight(raw: string, quotes: readonly string[]): DocumentFragment {
  const needles = [...new Set(quotes.map((quote) => quote.trim()))]
    .filter((quote) => quote.length >= 4)
    .sort((a, b) => b.length - a.length)

  const hits: { start: number; end: number }[] = []
  for (const needle of needles) {
    let from = 0
    for (;;) {
      const index = raw.indexOf(needle, from)
      if (index < 0) break
      hits.push({ start: index, end: index + needle.length })
      from = index + needle.length
    }
  }
  hits.sort((a, b) => a.start - b.start)

  const merged: { start: number; end: number }[] = []
  for (const hit of hits) {
    const last = merged[merged.length - 1]
    if (last && hit.start <= last.end) {
      if (hit.end > last.end) last.end = hit.end
    } else {
      merged.push({ start: hit.start, end: hit.end })
    }
  }

  return markRanges(raw, merged)
}

/* ---------- 原文读取与过期状态 ---------- */

async function loadCapture(record: JobRecord): Promise<void> {
  let view = captures.get(record.captureId)
  if (view === undefined) {
    try {
      view = await needApi().readCapture(record.captureId)
    } catch {
      view = null
    }
    captures.set(record.captureId, view)
  }
  if (builtId !== record.id) return
  expired = view === null
  syncExpiredUI(record, view)
}

function syncExpiredUI(record: JobRecord, view: CaptureView | null): void {
  const host = byId('view-detail')
  if (!host) return

  const lengthText = view ? `${fmtNum(view.rawText.length)} 字符` : '已过期'
  for (const node of host.querySelectorAll<HTMLElement>('[data-length]')) {
    node.textContent = lengthText
    node.classList.toggle('is-expired', view === null)
  }

  for (const node of host.querySelectorAll<HTMLButtonElement>('[data-action="reextract"]')) {
    node.classList.toggle('is-disabled', view === null)
    if (view === null) {
      node.setAttribute('aria-disabled', 'true')
      node.title = `原文已过期（保留 ${retainDays()} 天），无法重新抽取`
    } else {
      node.removeAttribute('aria-disabled')
      node.title = '用本机保存的原文重跑，不重新访问网页'
    }
  }

  const sourceHost = host.querySelector('[data-source-host]')
  if (sourceHost instanceof HTMLElement) renderSourceContent(sourceHost, record, view)
}

/* ---------- 读数与保存 ---------- */

interface Collected {
  patch: Partial<JobRecord>
  changed: number
}

function collectPatch(record: JobRecord): Collected {
  const host = byId('view-detail')
  const patch: Partial<JobRecord> = {}
  let changed = 0
  if (!host || builtId !== record.id) return { patch, changed }

  for (const field of FIELDS) {
    const controlNode = host.querySelector(`[data-field="${field.key}"]`)
    if (!controlNode) continue
    const next = readControl(controlNode, field)
    if (sameValue(record[field.key], next)) continue
    changed += 1
    Object.assign(patch, { [field.key]: next })
  }

  const notesNode = host.querySelector('[data-field="notes"]')
  if (notesNode) {
    const next = readText(notesNode)
    if (!sameValue(record.notes, next)) {
      changed += 1
      Object.assign(patch, { notes: next })
    }
  }

  const tagsNode = host.querySelector('[data-field="tags"]')
  if (tagsNode) {
    const next = readTags(tagsNode)
    if (!sameValue(record.tags, next)) {
      changed += 1
      Object.assign(patch, { tags: next })
    }
  }

  return { patch, changed }
}

function readControl(node: Element, field: FieldDef): string | string[] | number | null {
  if (field.type === 'tags') return readTags(node)
  if (field.type === 'number') {
    const raw = node instanceof HTMLInputElement ? node.value.trim() : ''
    if (!raw) return null
    const parsed = Number.parseInt(raw, 10)
    return Number.isFinite(parsed) ? parsed : null
  }
  const raw = readText(node)
  return raw ? raw : null
}

function readText(node: Element): string {
  if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) return node.value.trim()
  return ''
}

function sameValue(current: unknown, next: unknown): boolean {
  if (Array.isArray(current) || Array.isArray(next)) {
    const left = Array.isArray(current) ? current : []
    const right = Array.isArray(next) ? next : []
    return left.length === right.length && left.every((value, index) => value === right[index])
  }
  if (current === null || current === undefined) return next === null || next === undefined || next === ''
  if (next === null || next === undefined) return current === '' || current === null
  return current === next
}

async function saveRecord(record: JobRecord): Promise<void> {
  if (collectPatch(record).changed === 0) {
    ctx().toast('没有需要保存的修改')
    return
  }
  await persist(record)
}

async function persist(record: JobRecord): Promise<boolean> {
  const { patch, changed } = collectPatch(record)
  if (changed === 0) return true
  try {
    const updated = await needApi().updateRecord(record.id, patch)
    if (!updated) {
      ctx().toast('保存失败：记录已不存在', 'error')
      return false
    }
    ctx().toast(`已保存 ${changed} 处改动，置信度标记为「手改」`)
    await ctx().refresh()
    return true
  } catch (error) {
    ctx().toast(`保存失败：${String(error)}`, 'error')
    return false
  }
}

/* ---------- 动作 ---------- */

async function reextractRecord(record: JobRecord): Promise<void> {
  if (expired) {
    ctx().toast(`原文已过期（保留 ${retainDays()} 天），无法重新抽取`, 'error')
    return
  }
  try {
    const result = await needApi().reextract(record.id)
    if (!result.ok) {
      ctx().toast(result.error ?? '重新抽取失败', 'error')
      return
    }
    ctx().toast('已重新加入队列，抽取完成后会自动刷新')
    await ctx().refresh()
  } catch (error) {
    ctx().toast(`重新抽取失败：${String(error)}`, 'error')
  }
}

function openExternal(record: JobRecord): void {
  if (!/^https?:\/\//i.test(record.url)) {
    ctx().toast('这条记录没有可打开的网页链接', 'error')
    return
  }
  if (/^https?:\/\/paste\.local\//i.test(record.url)) {
    ctx().toast('粘贴的文本不是网页，没有可打开的来源', 'error')
    return
  }
  window.open(record.url, '_blank', 'noopener')
}

function missingRecord(): HTMLElement {
  const box = el('div', { cls: 'empty' })
  box.appendChild(el('span', { cls: 'glyph' }, [icon('inbox')]))
  box.appendChild(el('h3', { text: '记录不在了' }))
  box.appendChild(el('p', { text: '这条记录可能已被删除，或已合并到别的记录。' }))
  box.appendChild(button({ cls: 'btn btn-sm', text: '回岗位库', onClick: () => ctx().setView('list') }))
  return box
}
