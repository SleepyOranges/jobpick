/** 列表视图：左侧目录/状态导航、筛选条、表格、批量条。 */

import { STATUSES, type JobRecord, type Status } from '../../lib/schema'
import {
  button,
  byId,
  byInput,
  bySelect,
  clear,
  el,
  fillOptions,
  fmtDate,
  fmtPublishDate,
  icon,
  salaryPct,
  salaryText,
  type SelectOption,
} from './dom'
import {
  clearSelection,
  collectionName,
  collections,
  countByStatus,
  countInCollection,
  ctx,
  needApi,
  pendingCount,
  records,
  resetFilters,
  retainDays,
  service,
  ui,
  visibleRecords,
} from './state'
import { matchCell } from './match'
import { statusControl, statusDot, statusLabel, toStatus } from './widgets'

/* ---------- 侧栏 ---------- */

export function renderSidebar(): void {
  renderCollectionNav()
  renderStatusNav()

  const count = byId('pendingCount')
  if (count) count.textContent = String(pendingCount())
  byId('pendingNav')?.classList.toggle('is-active', ui.view === 'pending')
  byId('settingsNav')?.classList.toggle('is-active', ui.view === 'settings')

  const { running, port } = service()
  const text = byId('svcText')
  if (text) text.textContent = running ? '采集服务运行中' : '采集服务未启动'
  const meta = byId('svcMeta')
  if (meta) meta.textContent = `127.0.0.1:${port || '—'} · 原文保留 ${retainDays()} 天`
  byId('svcDot')?.classList.toggle('is-off', !running)
  byId('svcPillDot')?.classList.toggle('is-off', !running)
  const pill = byId('svcPillPort')
  if (pill) pill.textContent = port ? String(port) : '—'
}

function renderCollectionNav(): void {
  const nav = byId('collNav')
  if (!nav) return
  clear(nav)
  nav.appendChild(collItem('all', '全部', records().length, 'inbox'))
  nav.appendChild(collItem('none', '未归类', countInCollection(null), 'folder'))
  for (const coll of collections()) {
    nav.appendChild(collItem(coll.id, coll.name, countInCollection(coll.id), 'folder', true))
  }
}

function collItem(id: string, label: string, count: number, glyph: string, withMenu = false): HTMLElement {
  const item = el('div', {
    cls: `nav-item${ui.view === 'list' && ui.collection === id ? ' is-active' : ''}`,
    title: label,
    attrs: { 'data-coll': id, role: 'button', tabindex: 0 },
  })
  item.appendChild(
    el('span', { cls: 'ni-label' }, [icon(glyph), el('span', { cls: 'ni-text', text: label })]),
  )
  item.appendChild(el('span', { cls: 'count', text: String(count) }))
  if (withMenu) {
    const more = button({ cls: 'coll-more', text: '⋯', ariaLabel: `${label} 的操作`, title: '重命名或删除' })
    more.dataset.collMore = id
    item.appendChild(more)
  }
  item.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    item.click()
  })
  return item
}

function renderStatusNav(): void {
  const nav = byId('statusNav')
  if (!nav) return
  clear(nav)
  nav.appendChild(statusItem('all', '全部', records().length))
  for (const status of STATUSES) {
    nav.appendChild(statusItem(status, statusLabel(status), countByStatus(status)))
  }
}

function statusItem(id: Status | 'all', label: string, count: number): HTMLButtonElement {
  const active = ui.view === 'list' && ui.status === id
  const item = el('button', { cls: `nav-item${active ? ' is-active' : ''}`, attrs: { type: 'button', 'data-status': id } })
  const wrap = el('span', { cls: 'ni-label' })
  if (id !== 'all') wrap.appendChild(statusDot(id))
  wrap.appendChild(document.createTextNode(label))
  item.appendChild(wrap)
  item.appendChild(el('span', { cls: 'count', text: String(count) }))
  return item
}

/* ---------- 列表主区 ---------- */

export function renderList(): void {
  const rows = visibleRecords()
  const total = records().length

  renderHeading(rows.length, total)
  syncFilterOptions()
  renderChips()
  syncBatchCollections()
  renderPendingStrip()
  renderTable(rows, total)
  renderBatchBar()

  const summary = byId('tableSummary')
  if (summary) {
    const shown =
      rows.length === total ? `已显示全部 ${total} 条` : `已显示 ${rows.length} 条，共 ${total} 条`
    const run = ui.matchRun
    summary.textContent = run ? `${shown} · 正在算匹配 ${run.done}/${run.total}` : shown
  }
  const foot = byId('footSync')
  if (foot) foot.textContent = `数据保存在本机 · 原文保留 ${retainDays()} 天`
}

function renderHeading(shown: number, total: number): void {
  const title = byId('listTitle')
  const count = byId('listCount')
  const coll = ui.collection === 'all' ? '' : collectionName(ui.collection === 'none' ? null : ui.collection)
  const status = ui.status === 'all' ? '' : statusLabel(ui.status)
  const parts = [coll, status].filter((part) => part.length > 0)
  if (title) title.textContent = parts.length ? parts.join(' · ') : '全部岗位'
  if (count) count.textContent = shown === total ? `${total} 条` : `${shown} / ${total} 条`
}

let cityKey = ''
let sourceKey = ''

function syncFilterOptions(): void {
  const cities = [...new Set(records().map((record) => record.city).filter((city): city is string => !!city))].sort(
    (a, b) => a.localeCompare(b, 'zh-CN'),
  )
  const sources = [
    ...new Set(records().map((record) => record.sourceName).filter((name): name is string => !!name)),
  ].sort((a, b) => a.localeCompare(b, 'zh-CN'))

  const citySelect = bySelect('cityFilter')
  const nextCityKey = cities.join('\n')
  if (citySelect && nextCityKey !== cityKey) {
    fillOptions(citySelect, [{ value: '', label: '全部城市' }, ...cities.map((city) => ({ value: city, label: city }))])
    cityKey = nextCityKey
  }
  if (citySelect) citySelect.value = ui.city

  const sourceSelect = bySelect('sourceFilter')
  const nextSourceKey = sources.join('\n')
  if (sourceSelect && nextSourceKey !== sourceKey) {
    fillOptions(sourceSelect, [
      { value: '', label: '全部来源' },
      ...sources.map((name) => ({ value: name, label: name })),
    ])
    sourceKey = nextSourceKey
  }
  if (sourceSelect) sourceSelect.value = ui.source

  const sortSelect = bySelect('sortFilter')
  if (sortSelect) sortSelect.value = ui.sort

  const search = byInput('searchInput')
  if (search && document.activeElement !== search && search.value !== ui.search) search.value = ui.search
}

function renderChips(): void {
  const wrap = byId('activeFilters')
  if (!wrap) return
  clear(wrap)

  const chips: { key: string; label: string }[] = []
  if (ui.collection !== 'all') {
    chips.push({
      key: 'collection',
      label: ui.collection === 'none' ? '未归类' : collectionName(ui.collection),
    })
  }
  if (ui.status !== 'all') chips.push({ key: 'status', label: statusLabel(ui.status) })
  if (ui.city) chips.push({ key: 'city', label: ui.city })
  if (ui.source) chips.push({ key: 'source', label: ui.source })
  if (ui.search.trim()) chips.push({ key: 'search', label: `“${ui.search.trim()}”` })

  for (const chip of chips) {
    wrap.appendChild(
      el('span', { cls: 'filter-tag' }, [
        chip.label,
        el('button', {
          text: '✕',
          attrs: { type: 'button', 'data-clear': chip.key, 'aria-label': `移除筛选：${chip.label}` },
        }),
      ]),
    )
  }

  const reset = byId('resetFilters')
  if (reset) reset.hidden = chips.length === 0
}

function renderPendingStrip(): void {
  const strip = byId('pendingStrip')
  const text = byId('pendingStripText')
  const waiting = pendingCount()
  if (strip) strip.hidden = waiting === 0
  if (!text) return
  clear(text)
  text.appendChild(el('b', { text: `${waiting} 条采集待处理` }))
  text.appendChild(document.createTextNode('，正在按顺序结构化。可以先继续浏览已入库的岗位。'))
}

function renderTable(rows: JobRecord[], total: number): void {
  const wrap = byId('tableWrap')
  if (!wrap) return
  clear(wrap)
  if (!rows.length) {
    wrap.appendChild(emptyState(total))
    return
  }
  wrap.appendChild(buildTable(rows))
}

function emptyState(total: number): HTMLElement {
  const box = el('div', { cls: 'empty' })
  box.appendChild(el('span', { cls: 'glyph' }, [icon('search')]))
  box.appendChild(el('h3', { text: '没有匹配的岗位' }))
  box.appendChild(
    el('p', { text: total ? `换个关键词，或者清空筛选看看全部 ${total} 条记录。` : '还没有记录：先去招聘页抓一条，或用顶部「粘贴文本」入队。' }),
  )
  box.appendChild(
    el('div', { cls: 'empty-actions' }, [
      button({
        cls: 'btn btn-sm',
        text: '清空筛选',
        onClick: () => {
          resetFilters()
          renderList()
        },
      }),
    ]),
  )
  return box
}

function buildTable(rows: JobRecord[]): HTMLTableElement {
  const table = el('table', { cls: 'jobs' })

  const thead = el('thead')
  const headRow = el('tr')
  const checkCell = el('th', { cls: 'col-check' })
  const checkAll = el('input', { cls: 'check', attrs: { type: 'checkbox', 'aria-label': '选择全部' } })
  const allSelected = rows.every((record) => ui.selected.has(record.id))
  const someSelected = rows.some((record) => ui.selected.has(record.id))
  checkAll.checked = allSelected
  checkAll.indeterminate = !allSelected && someSelected
  checkAll.addEventListener('change', () => {
    for (const record of rows) {
      if (checkAll.checked) ui.selected.add(record.id)
      else ui.selected.delete(record.id)
    }
    renderList()
  })
  checkCell.appendChild(checkAll)
  headRow.appendChild(checkCell)
  headRow.appendChild(el('th', { cls: 'col-company', text: '公司' }))
  headRow.appendChild(el('th', { text: '岗位' }))
  headRow.appendChild(el('th', { cls: 'col-salary', text: '月薪' }))
  headRow.appendChild(el('th', { cls: 'col-city', text: '城市' }))
  headRow.appendChild(el('th', { cls: 'col-match', text: '匹配', title: '简历 × 岗位匹配度，点格子可以计算或重算' }))
  headRow.appendChild(el('th', { cls: 'col-status', text: '状态' }))
  headRow.appendChild(el('th', { cls: 'col-publish', text: '发布时间' }))
  headRow.appendChild(el('th', { cls: 'col-date', text: '采集时间' }))
  headRow.appendChild(el('th', { cls: 'col-more' }))
  thead.appendChild(headRow)
  table.appendChild(thead)

  const tbody = el('tbody')
  for (const record of rows) tbody.appendChild(jobRow(record))
  table.appendChild(tbody)

  table.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    // 按钮自己处理点击（行末「详情」、匹配度格子）；输入类控件也不该跳详情
    if (target.closest('input, select, textarea, button')) return
    const row = target.closest('tr[data-id]')
    if (!(row instanceof HTMLElement)) return
    if (row.dataset.id) ctx().openDetail(row.dataset.id)
  })

  return table
}

function jobRow(record: JobRecord): HTMLTableRowElement {
  const selected = ui.selected.has(record.id)
  const row = el('tr', { cls: selected ? 'is-selected' : '', attrs: { 'data-id': record.id } })

  const checkCell = el('td')
  const check = el('input', { cls: 'check', attrs: { type: 'checkbox', 'aria-label': `选择 ${record.title ?? '这条记录'}` } })
  check.checked = selected
  check.addEventListener('change', () => {
    if (check.checked) ui.selected.add(record.id)
    else ui.selected.delete(record.id)
    renderList()
  })
  checkCell.appendChild(check)
  row.appendChild(checkCell)

  const companyCell = el('td')
  companyCell.appendChild(
    el('div', { cls: 'cell-company' }, [
      el('span', { cls: 'co-name', text: record.company ?? '未知公司' }),
      el('span', { cls: 'co-source', text: record.sourceName ?? (record.origin === 'paste' ? '粘贴' : '未标注来源') }),
    ]),
  )
  row.appendChild(companyCell)

  const jobCell = el('td')
  const sub = el('div', { cls: 'job-sub' })
  sub.appendChild(document.createTextNode(`${record.experience ?? '经验不限'} · ${record.education ?? '学历不限'}`))
  if (record.duplicateOf) {
    sub.appendChild(document.createTextNode(' · '))
    sub.appendChild(el('span', { cls: 'dup', text: '疑似重复' }))
  }
  jobCell.appendChild(
    el('div', { cls: 'cell-job' }, [el('div', { cls: 'job-title', text: record.title ?? '未命名岗位' }), sub]),
  )
  row.appendChild(jobCell)
  row.appendChild(salaryCell(record))

  const cityCell = el('td')
  cityCell.appendChild(
    el('div', { cls: 'cell-city' }, [
      record.city ?? '—',
      record.district ? el('div', { cls: 'district', text: record.district }) : null,
    ]),
  )
  row.appendChild(cityCell)
  row.appendChild(matchCell(record))

  const statusCell = el('td')
  statusCell.appendChild(
    statusControl(record.status, (next) => {
      void changeStatus([record.id], next)
    }),
  )
  row.appendChild(statusCell)

  const publishCell = el('td')
  publishCell.appendChild(
    el('div', {
      cls: `cell-date${record.publishDate ? '' : ' is-empty'}`,
      text: fmtPublishDate(record.publishDate),
      title: record.publishDate ? `原页发布时间 ${record.publishDate}` : '原文未给出发布时间',
    }),
  )
  row.appendChild(publishCell)

  const dateCell = el('td')
  dateCell.appendChild(el('div', { cls: 'cell-date', text: fmtDate(record.capturedAt) }))
  row.appendChild(dateCell)

  const moreCell = el('td')
  moreCell.appendChild(
    button({
      cls: 'row-more',
      iconName: 'chevron',
      ariaLabel: '查看详情',
      onClick: () => ctx().openDetail(record.id),
    }),
  )
  row.appendChild(moreCell)

  return row
}

function salaryCell(record: JobRecord): HTMLTableCellElement {
  const cell = el('td')
  const box = el('div', { cls: 'cell-salary' })
  const text = salaryText(record.salaryMin, record.salaryMax)

  if (text) {
    box.appendChild(
      el('div', { cls: 'salary-line' }, [
        el('span', { cls: 'salary-val num', text }),
        record.salaryMonths ? el('span', { cls: 'salary-months', text: `${record.salaryMonths} 薪` }) : null,
      ]),
    )
    const min = record.salaryMin ?? 0
    const max = record.salaryMax ?? min
    const left = salaryPct(min)
    const width = Math.max(2, salaryPct(max) - left)
    const ruler = el('div', { cls: 'ruler', attrs: { 'data-type': record.salaryType ?? 'month' }, title: '相对刻度 0–60K/月' })
    ruler.appendChild(el('span', { cls: 'track' }))
    const fillBar = el('span', { cls: 'fill' })
    fillBar.style.left = `${left}%`
    fillBar.style.width = `${width}%`
    ruler.appendChild(fillBar)
    box.appendChild(ruler)
  } else {
    box.appendChild(
      el('div', { cls: 'salary-line' }, [
        el('span', { cls: 'salary-negotiable', text: record.salaryRaw ?? '面议' }),
      ]),
    )
  }

  cell.appendChild(box)
  return cell
}

/* ---------- 批量条 ---------- */

let batchCollKey = ''

function syncBatchCollections(): void {
  const select = bySelect('batchCollection')
  if (!select) return
  const options: SelectOption[] = [
    { value: '', label: '目录…' },
    { value: 'none', label: '未归类' },
    ...collections().map((coll) => ({ value: coll.id, label: coll.name })),
  ]
  const key = options.map((option) => `${option.value}:${option.label}`).join('|')
  if (key !== batchCollKey) {
    fillOptions(select, options)
    batchCollKey = key
  }
  select.value = ''
}

function renderBatchBar(): void {
  const bar = byId('batchBar')
  const count = byId('selCount')
  const total = ui.selected.size
  if (bar) bar.hidden = total === 0
  if (count) count.textContent = String(total)
  const statusSelect = bySelect('batchStatus')
  if (statusSelect) statusSelect.value = ''
  const matchButton = byId('batchMatch')
  if (matchButton instanceof HTMLButtonElement) {
    const running = !!ui.matchRun
    matchButton.disabled = running
    matchButton.title = running ? '正在计算匹配度，等这批跑完' : '用当前简历和模型服务算所选岗位的匹配度'
  }
}

/* ---------- 供 main 复用的动作 ---------- */

export async function changeStatus(ids: string[], status: Status): Promise<void> {
  if (!ids.length) return
  try {
    const changed = await needApi().setStatus(ids, status)
    ctx().toast(`已改为「${statusLabel(status)}」，${changed} 条`)
    // 自己再拉一次状态：左栏计数与行内下拉都跟着变，不依赖广播是否到达
    await ctx().refresh()
  } catch (error) {
    ctx().toast(`改状态失败：${String(error)}`, 'error')
  }
}

export async function changeCollection(ids: string[], collectionId: string | null): Promise<void> {
  if (!ids.length) return
  try {
    const changed = await needApi().assignCollection(ids, collectionId)
    ctx().toast(collectionId ? `已归入「${collectionName(collectionId)}」，${changed} 条` : `已移到未归类，${changed} 条`)
    await ctx().refresh()
  } catch (error) {
    ctx().toast(`归入目录失败：${String(error)}`, 'error')
  }
}

/** 批量条「改状态」：改完清空选中并刷新。 */
export async function applyBatchStatus(value: string): Promise<void> {
  const status = toStatus(value)
  if (!status || !ui.selected.size) return
  await changeStatus([...ui.selected], status)
  clearSelection()
  renderList()
}

/** 批量条「归入目录」：value 为 'none' 表示移出目录。 */
export async function applyBatchCollection(value: string): Promise<void> {
  if (!value || !ui.selected.size) return
  await changeCollection([...ui.selected], value === 'none' ? null : value)
  clearSelection()
  renderList()
}

export function clearSelectionAndRender(): void {
  clearSelection()
  renderList()
}
