/**
 * 渲染层入口：拉 getState、订阅 onChange、维护筛选与选中、分发四个视图的渲染，
 * 以及弹层、Toast、键盘与目录右键菜单。
 */

import type { AppState } from '../../lib/ipc'
import { byButton, byId, byInput, bySelect, byTextarea, el, fmtNum, icon } from './dom'
import { renderDetail, resetDetailState } from './detail'
import {
  applyBatchCollection,
  applyBatchStatus,
  clearSelectionAndRender,
  renderList,
  renderSidebar,
} from './list'
import { renderPending } from './pending'
import { computeMatch } from './match'
import { renderSettings, wireSettings } from './settings'
import {
  api,
  collections,
  installContext,
  needApi,
  records,
  resetFilters,
  setAppState,
  ui,
  visibleRecords,
  type RendererContext,
  type SortMode,
  type View,
} from './state'
import { toStatus } from './widgets'

const MODAL_IDS = ['modal-paste', 'modal-collection', 'modal-collection-del', 'modal-delete', 'modal-export']

let editingCollection: string | null = null
let deletingCollection: string | null = null
let menuCollection: string | null = null
let refreshing = false
let refreshQueued = false

/* ---------- Toast ---------- */

function toast(message: string, kind: 'ok' | 'error' = 'ok'): void {
  const wrap = byId('toasts')
  if (!wrap) return
  while (wrap.childElementCount >= 4) wrap.firstElementChild?.remove()
  const node = el('div', { cls: 'toast', attrs: { 'data-kind': kind, role: 'status' } })
  node.appendChild(el('span', { cls: 'ico' }, [icon(kind === 'error' ? 'alert' : 'check', '')]))
  node.appendChild(el('span', { text: message }))
  wrap.appendChild(node)
  window.setTimeout(() => {
    node.classList.add('is-out')
    window.setTimeout(() => node.remove(), 220)
  }, 3000)
}

/* ---------- 状态同步 ---------- */

async function refresh(): Promise<void> {
  const bridge = api()
  if (!bridge) {
    showNoApi()
    return
  }
  if (refreshing) {
    refreshQueued = true
    return
  }
  refreshing = true
  try {
    const next = await bridge.getState()
    setAppState(next)
    reconcile(next)
    render()
  } catch (error) {
    toast(`读取状态失败：${String(error)}`, 'error')
  } finally {
    refreshing = false
    if (refreshQueued) {
      refreshQueued = false
      void refresh()
    }
  }
}

/** 保持视图、筛选、选中项不跳：只丢掉已经不存在的东西。 */
function reconcile(next: AppState): void {
  const ids = new Set(next.records.map((record) => record.id))
  for (const id of [...ui.selected]) {
    if (!ids.has(id)) ui.selected.delete(id)
  }
  if (ui.activeId && !ids.has(ui.activeId)) {
    ui.activeId = null
    resetDetailState()
    if (ui.view === 'detail') ui.view = 'list'
  }
  if (
    ui.collection !== 'all' &&
    ui.collection !== 'none' &&
    !next.collections.some((coll) => coll.id === ui.collection)
  ) {
    ui.collection = 'all'
  }
  if (ui.city && !next.records.some((record) => record.city === ui.city)) ui.city = ''
  if (ui.source && !next.records.some((record) => record.sourceName === ui.source)) ui.source = ''
}

/* ---------- 渲染分发 ---------- */

function render(): void {
  renderSidebar()
  renderSettings()
  updateViewVisibility()
  switch (ui.view) {
    case 'list':
      renderList()
      break
    case 'detail':
      renderDetail()
      break
    case 'pending':
      renderPending()
      break
    case 'settings':
      break
  }
}

function updateViewVisibility(): void {
  const map: Record<View, string> = {
    list: 'view-list',
    detail: 'view-detail',
    pending: 'view-pending',
    settings: 'view-settings',
  }
  for (const view of Object.keys(map) as View[]) {
    const node = byId(map[view])
    if (node) node.hidden = view !== ui.view
  }
}

function setView(view: View): void {
  ui.view = view
  closeModals()
  render()
}

function openDetail(id: string): void {
  ui.activeId = id
  ui.tab = 'fields'
  ui.view = 'detail'
  closeModals()
  render()
  const host = byId('view-detail')
  if (host) host.scrollTop = 0
}

/* ---------- 弹层 ---------- */

function openModal(id: string): void {
  closeModals()
  const modal = byId(id)
  if (!modal) return
  byId('scrim')?.classList.add('is-open')
  modal.classList.add('is-open')
  modal.querySelector<HTMLElement>('input, textarea, select, button')?.focus()
}

function closeModals(): void {
  byId('scrim')?.classList.remove('is-open')
  for (const id of MODAL_IDS) byId(id)?.classList.remove('is-open')
  closeCollectionMenu()
}

/* ---------- 粘贴 ---------- */

function openPaste(): void {
  const text = byTextarea('pasteText')
  if (text) text.value = ''
  const title = byInput('pastePageTitle')
  if (title) title.value = ''
  const count = byId('pasteCount')
  if (count) count.textContent = '0 字符'
  const submit = byButton('pasteSubmit')
  if (submit) submit.disabled = true
  openModal('modal-paste')
  text?.focus()
}

async function submitPaste(): Promise<void> {
  const text = byTextarea('pasteText')
  const title = byInput('pastePageTitle')
  const value = text?.value.trim() ?? ''
  if (!value) return
  const submit = byButton('pasteSubmit')
  if (submit) submit.disabled = true
  try {
    const result = await needApi().pasteCapture(value, title?.value.trim() || undefined)
    if (!result.ok) {
      toast(result.error ?? '粘贴失败', 'error')
      if (submit) submit.disabled = false
      return
    }
    closeModals()
    toast('已加入待处理，结构化完成后会自动出现在列表')
    await refresh()
  } catch (error) {
    toast(`粘贴失败：${String(error)}`, 'error')
    if (submit) submit.disabled = false
  }
}

/* ---------- 目录 ---------- */

function openCollectionModal(id: string | null): void {
  editingCollection = id
  const coll = id ? collections().find((item) => item.id === id) : undefined
  const head = byId('collTitle')
  if (head) head.textContent = coll ? '重命名目录' : '新建目录'
  const desc = byId('collDesc')
  if (desc) {
    desc.textContent = coll
      ? '改名只影响显示文案，记录的归属不变。'
      : '目录用来分开不同目标岗位的进展。一个岗位只属于一个目录，其余都在未归类。'
  }
  const name = byInput('collName')
  if (name) name.value = coll?.name ?? ''
  const hint = byId('collNameHint')
  if (hint) hint.textContent = '最多 24 个字符，允许重名，判定只认 id。'
  const submit = byButton('collSubmit')
  if (submit) submit.textContent = coll ? '保存' : '创建'
  openModal('modal-collection')
  name?.focus()
  name?.select()
}

async function submitCollection(): Promise<void> {
  const input = byInput('collName')
  const hint = byId('collNameHint')
  const name = input?.value.trim() ?? ''
  if (!name) {
    if (hint) hint.textContent = '名称不能为空'
    input?.focus()
    return
  }
  if (name.length > 24) {
    if (hint) hint.textContent = '名称最多 24 个字符'
    input?.focus()
    return
  }
  try {
    if (editingCollection) {
      const ok = await needApi().renameCollection(editingCollection, name)
      editingCollection = null
      if (!ok) {
        toast('重命名失败：目录不存在', 'error')
        return
      }
      toast(`已重命名为「${name}」`)
    } else {
      await needApi().createCollection(name)
      toast(`已创建目录「${name}」，抓取时右键扩展图标可以选它`)
    }
    closeModals()
    await refresh()
  } catch (error) {
    toast(`目录操作失败：${String(error)}`, 'error')
  }
}

function openCollectionDelete(id: string): void {
  const coll = collections().find((item) => item.id === id)
  if (!coll) return
  deletingCollection = id
  const count = records().filter((record) => record.collectionId === id).length
  const head = byId('collDelTitle')
  if (head) head.textContent = `删除目录「${coll.name}」？`
  const text = byId('collDelText')
  if (text) {
    text.textContent = count
      ? `这个目录里的 ${count} 条记录不会删除，会回到未归类。`
      : '这个目录里还没有记录，删除后不可恢复。'
  }
  openModal('modal-collection-del')
}

async function confirmCollectionDelete(): Promise<void> {
  const id = deletingCollection
  deletingCollection = null
  if (!id) {
    closeModals()
    return
  }
  try {
    const ok = await needApi().deleteCollection(id)
    if (!ok) {
      toast('删除目录失败', 'error')
      return
    }
    if (ui.collection === id) ui.collection = 'all'
    closeModals()
    toast('已删除目录，记录回到未归类')
    await refresh()
  } catch (error) {
    toast(`删除目录失败：${String(error)}`, 'error')
  }
}

function openCollectionMenu(id: string, at: { left: number; top: number }): void {
  const menu = byId('collMenu')
  const app = byId('app')
  if (!menu || !app) return
  menuCollection = id
  menu.hidden = false
  menu.style.left = '0px'
  menu.style.top = '0px'
  const box = app.getBoundingClientRect()
  const left = Math.max(6, Math.min(at.left - box.left, box.width - menu.offsetWidth - 8))
  const top = Math.max(6, Math.min(at.top - box.top, box.height - menu.offsetHeight - 8))
  menu.style.left = `${left}px`
  menu.style.top = `${top}px`
}

function closeCollectionMenu(): void {
  const menu = byId('collMenu')
  if (menu) menu.hidden = true
  menuCollection = null
}

/* ---------- 删除记录 ---------- */

function openDeleteModal(): void {
  const record = ui.activeId ? records().find((item) => item.id === ui.activeId) : null
  if (!record) return
  const text = byId('deleteText')
  if (text) {
    text.textContent = `「${record.company ?? '未知公司'} · ${record.title ?? '未命名岗位'}」会立即从列表移除，原始捕获仍然保留在 captures.jsonl，正文不会跟着删除。`
  }
  openModal('modal-delete')
}

async function confirmDelete(): Promise<void> {
  const id = ui.activeId
  if (!id) {
    closeModals()
    return
  }
  try {
    const ok = await needApi().deleteRecord(id)
    if (!ok) {
      toast('删除失败：记录不存在', 'error')
      return
    }
    ui.activeId = null
    resetDetailState()
    ui.view = 'list'
    closeModals()
    toast('已删除岗位记录，原始捕获仍保留')
    await refresh()
  } catch (error) {
    toast(`删除失败：${String(error)}`, 'error')
  }
}

/* ---------- 导出 ---------- */

function openExport(): void {
  const total = records().length
  const shown = visibleRecords().length
  const picked = ui.selected.size
  const range = byId('exportRange')
  if (range) {
    range.textContent = picked
      ? `范围：已选 ${fmtNum(picked)} 条（共 ${fmtNum(total)} 条记录）。`
      : `范围：当前筛选后 ${fmtNum(shown)} 条（共 ${fmtNum(total)} 条记录）。`
  }
  const raw = byInput('exportRawTextModal')
  if (raw) raw.checked = ui.exportDefaults.includeRawText
  const evidence = byInput('exportEvidenceModal')
  if (evidence) evidence.checked = ui.exportDefaults.includeEvidence
  const confidence = byInput('exportConfidenceModal')
  if (confidence) confidence.checked = ui.exportDefaults.includeConfidence
  const name = byId('exportFileName')
  if (name) name.textContent = `文件名：岗位拾取-${new Date().toISOString().slice(0, 10)}.csv`
  openModal('modal-export')
}

async function doExport(): Promise<void> {
  const ids = ui.selected.size ? [...ui.selected] : visibleRecords().map((record) => record.id)
  const options = {
    includeRawText: byInput('exportRawTextModal')?.checked ?? false,
    includeEvidence: byInput('exportEvidenceModal')?.checked ?? false,
    includeConfidence: byInput('exportConfidenceModal')?.checked ?? false,
    ids,
  }
  try {
    const result = await needApi().exportCsv(options)
    if (result.canceled) {
      closeModals()
      return
    }
    if (!result.ok) {
      toast(result.error ?? '导出失败', 'error')
      return
    }
    closeModals()
    const expiredNote = result.expired ? `，其中 ${result.expired} 条原文已过期，正文列为空` : ''
    toast(`已导出 ${fmtNum(result.count ?? ids.length)} 条到 ${result.path ?? 'CSV'}${expiredNote}`)
  } catch (error) {
    toast(`导出失败：${String(error)}`, 'error')
  }
}

/* ---------- 筛选 ---------- */

function toSort(value: string): SortMode {
  if (value === 'salary' || value === 'company' || value === 'match') return value
  return 'captured'
}

function clearFilter(key: string): void {
  switch (key) {
    case 'collection':
      ui.collection = 'all'
      break
    case 'status':
      ui.status = 'all'
      break
    case 'city':
      ui.city = ''
      break
    case 'source':
      ui.source = ''
      break
    case 'search':
      ui.search = ''
      break
    default:
      return
  }
  renderList()
}

/* ---------- 事件绑定 ---------- */

function wire(): void {
  byButton('newCollectionBtn')?.addEventListener('click', () => openCollectionModal(null))
  byButton('pendingNav')?.addEventListener('click', () => setView('pending'))
  byButton('settingsNav')?.addEventListener('click', () => setView('settings'))
  byButton('svcPill')?.addEventListener('click', () => setView('settings'))
  byButton('svcLink')?.addEventListener('click', () => setView('settings'))
  byButton('openSettingsBtn')?.addEventListener('click', () => setView('settings'))
  byButton('pasteBtn')?.addEventListener('click', () => openPaste())
  byButton('exportBtn')?.addEventListener('click', () => openExport())
  byButton('pendingStripGo')?.addEventListener('click', () => setView('pending'))
  byButton('pendingLink')?.addEventListener('click', () => setView('pending'))
  byButton('queueBack')?.addEventListener('click', () => setView('list'))
  byButton('queueGoList')?.addEventListener('click', () => setView('list'))
  byButton('queueRetainLink')?.addEventListener('click', () => setView('settings'))
  byButton('settingsBack')?.addEventListener('click', () => setView('list'))
  byButton('batchExport')?.addEventListener('click', () => openExport())
  byButton('batchClear')?.addEventListener('click', () => clearSelectionAndRender())
  byButton('batchMatch')?.addEventListener('click', () => {
    void computeMatch([...ui.selected])
  })

  const resetButton = byButton('resetFilters')
  if (resetButton) {
    resetButton.addEventListener('click', () => {
      resetFilters()
      renderList()
    })
  }

  const search = byInput('searchInput')
  if (search) {
    search.addEventListener('input', () => {
      ui.search = search.value
      renderList()
    })
  }

  const city = bySelect('cityFilter')
  if (city) {
    city.addEventListener('change', () => {
      ui.city = city.value
      renderList()
    })
  }

  const source = bySelect('sourceFilter')
  if (source) {
    source.addEventListener('change', () => {
      ui.source = source.value
      renderList()
    })
  }

  const sort = bySelect('sortFilter')
  if (sort) {
    sort.addEventListener('change', () => {
      ui.sort = toSort(sort.value)
      renderList()
    })
  }

  const chips = byId('activeFilters')
  if (chips) {
    chips.addEventListener('click', (event) => {
      const target = event.target
      if (!(target instanceof Element)) return
      const key = target.closest<HTMLElement>('[data-clear]')?.dataset.clear
      if (key) clearFilter(key)
    })
  }

  wireCollectionNav()
  wireStatusNav()

  const batchStatus = bySelect('batchStatus')
  if (batchStatus) {
    batchStatus.addEventListener('change', () => {
      void applyBatchStatus(batchStatus.value)
    })
  }
  const batchCollection = bySelect('batchCollection')
  if (batchCollection) {
    batchCollection.addEventListener('change', () => {
      void applyBatchCollection(batchCollection.value)
    })
  }

  byButton('pasteSubmit')?.addEventListener('click', () => {
    void submitPaste()
  })
  const pasteText = byTextarea('pasteText')
  if (pasteText) {
    pasteText.addEventListener('input', () => {
      const length = pasteText.value.length
      const count = byId('pasteCount')
      if (count) count.textContent = `${fmtNum(length)} 字符${length > 12000 ? ' · 将按关键词截断' : ''}`
      const submit = byButton('pasteSubmit')
      if (submit) submit.disabled = pasteText.value.trim().length < 20
    })
  }

  byButton('collSubmit')?.addEventListener('click', () => {
    void submitCollection()
  })
  const collName = byInput('collName')
  if (collName) {
    collName.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      void submitCollection()
    })
  }
  byButton('collDelSubmit')?.addEventListener('click', () => {
    void confirmCollectionDelete()
  })
  byButton('deleteSubmit')?.addEventListener('click', () => {
    void confirmDelete()
  })
  byButton('exportSubmit')?.addEventListener('click', () => {
    void doExport()
  })

  bindExportDefault('exportRawTextModal', 'includeRawText')
  bindExportDefault('exportEvidenceModal', 'includeEvidence')
  bindExportDefault('exportConfidenceModal', 'includeConfidence')

  const menu = byId('collMenu')
  if (menu) {
    menu.addEventListener('click', (event) => {
      const target = event.target
      if (!(target instanceof Element)) return
      const action = target.closest<HTMLElement>('[data-coll-action]')?.dataset.collAction
      const id = menuCollection
      closeCollectionMenu()
      if (!id || !action) return
      if (action === 'rename') openCollectionModal(id)
      else if (action === 'delete') openCollectionDelete(id)
    })
  }

  document.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('[data-close]')) {
      closeModals()
      return
    }
    if (target.id === 'scrim') {
      closeModals()
      return
    }
    if (!target.closest('#collMenu') && !target.closest('[data-coll-more]')) closeCollectionMenu()
  })

  // 拖文件到窗口任意位置都不该让页面跳到 file://（跳走就白屏了）；简历拖拽区自己处理导入
  document.addEventListener('dragover', (event) => event.preventDefault())
  document.addEventListener('drop', (event) => event.preventDefault())

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      const collMenu = byId('collMenu')
      if (collMenu && !collMenu.hidden) {
        closeCollectionMenu()
        return
      }
      if (document.querySelector('.modal.is-open')) closeModals()
      return
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault()
      if (ui.view !== 'list') {
        ui.view = 'list'
        render()
      }
      byInput('searchInput')?.focus()
    }
  })
}

function wireCollectionNav(): void {
  const nav = byId('collNav')
  if (!nav) return
  nav.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const more = target.closest<HTMLElement>('[data-coll-more]')
    if (more) {
      const id = more.dataset.collMore
      if (id) {
        const box = more.getBoundingClientRect()
        openCollectionMenu(id, { left: box.left, top: box.bottom + 4 })
      }
      return
    }
    const item = target.closest<HTMLElement>('[data-coll]')
    if (!item) return
    ui.collection = item.dataset.coll ?? 'all'
    ui.view = 'list'
    render()
  })
  nav.addEventListener('contextmenu', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const item = target.closest<HTMLElement>('[data-coll]')
    if (!item) return
    const id = item.dataset.coll
    if (!id || id === 'all' || id === 'none') return
    event.preventDefault()
    const box = item.getBoundingClientRect()
    openCollectionMenu(id, { left: box.left + 16, top: box.top + 4 })
  })
}

function wireStatusNav(): void {
  const nav = byId('statusNav')
  if (!nav) return
  nav.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const item = target.closest<HTMLElement>('[data-status]')
    if (!item) return
    const value = item.dataset.status ?? 'all'
    ui.status = value === 'all' ? 'all' : (toStatus(value) ?? 'all')
    ui.view = 'list'
    render()
  })
}

function bindExportDefault(
  id: string,
  key: 'includeRawText' | 'includeEvidence' | 'includeConfidence',
): void {
  const node = byInput(id)
  if (!node) return
  node.addEventListener('change', () => {
    ui.exportDefaults[key] = node.checked
  })
}

/* ---------- 启动 ---------- */

function showNoApi(): void {
  const banner = byId('noApiBanner')
  if (banner) banner.hidden = false
}

const context: RendererContext = {
  refresh,
  render,
  toast,
  setView,
  openDetail,
  openExport,
  openModal,
  closeModals,
  openCollectionModal,
  openCollectionDelete,
  openDeleteModal,
}

async function boot(): Promise<void> {
  installContext(context)
  wire()
  wireSettings()

  const bridge = api()
  if (!bridge) {
    showNoApi()
    render()
    return
  }

  bridge.onChange(() => {
    void refresh()
  })
  bridge.onToast((message) => {
    toast(message, /失败|错误|无法|过期|未能|不存在/.test(message) ? 'error' : 'ok')
  })

  render()
  await refresh()
}

void boot()
