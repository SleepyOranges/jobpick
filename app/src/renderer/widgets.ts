/** 两个被多个视图共用的小控件：行内状态下拉、标签编辑器。 */

import { STATUSES, STATUS_LABELS, type Status } from '../../lib/schema'
import { button, el } from './dom'

/** 状态色点：与印章、行内下拉共用一套颜色（§6.3）。 */
const STATUS_DOT: Record<Status, string> = {
  new: '#A7AFBB',
  applied: '#2A5784',
  interview: '#B27C16',
  offer: '#1B6248',
  rejected: '#B93A24',
  archived: '#C2C8D2',
}

export function toStatus(value: string): Status | null {
  const hit = STATUSES.find((status) => status === value)
  return hit ?? null
}

export function statusLabel(status: Status): string {
  return STATUS_LABELS[status]
}

/** 侧栏用的状态色点。 */
export function statusDot(status: Status): HTMLElement {
  const dot = el('span', { cls: 'nav-dot' })
  dot.style.background = STATUS_DOT[status]
  return dot
}

/** 表格行内与详情右栏共用的「无边框状态下拉」。 */
export function statusControl(status: Status, onChange: (next: Status) => void): HTMLElement {
  const box = el('div', { cls: 'status-cell', attrs: { 'data-status': status } })
  box.appendChild(el('span', { cls: 'dot' }))
  const select = el('select', { attrs: { 'aria-label': '修改状态' } })
  for (const value of STATUSES) {
    const option = document.createElement('option')
    option.value = value
    option.textContent = STATUS_LABELS[value]
    select.appendChild(option)
  }
  select.value = status
  select.addEventListener('change', () => {
    const next = toStatus(select.value)
    if (!next) return
    box.setAttribute('data-status', next)
    onChange(next)
  })
  box.appendChild(select)
  return box
}

export interface TagEditorOptions {
  /** 保存时按这个键读回值（skills / tags）。 */
  fieldKey: string
  ariaLabel: string
  /** 用户确实改动过标签时回调，用于标记「有未保存改动」。 */
  onDirty?: () => void
}

/**
 * 标签编辑器：回车或失焦提交输入框里的词，点 ✕ 删除。
 * 每个标签是 textContent + data-tag，不做 HTML 拼接。
 */
export function tagEditor(initial: readonly string[], opts: TagEditorOptions): HTMLElement {
  const wrap = el('div', {
    cls: 'tag-editor',
    attrs: {
      'data-field': opts.fieldKey,
      'data-type': 'tags',
      role: 'group',
      'aria-label': opts.ariaLabel,
    },
  })

  const input = el('input', {
    attrs: { type: 'text', placeholder: '添加后回车', 'aria-label': `添加${opts.ariaLabel}` },
  })

  const add = (value: string, markDirty: boolean): void => {
    const text = value.trim()
    if (!text) return
    if ([...wrap.querySelectorAll<HTMLElement>('.tag')].some((chip) => chip.dataset.tag === text)) return
    const chip = el('span', { cls: 'tag', attrs: { 'data-tag': text } })
    chip.appendChild(document.createTextNode(text))
    chip.appendChild(
      button({
        cls: 'tag-remove',
        text: '✕',
        ariaLabel: `移除 ${text}`,
        onClick: () => {
          chip.remove()
          opts.onDirty?.()
        },
      }),
    )
    wrap.insertBefore(chip, input)
    if (markDirty) opts.onDirty?.()
  }

  // 输入框先入 DOM，标签用 insertBefore 插在它前面；顺序即「标签… 输入框」
  wrap.appendChild(input)
  for (const value of initial) add(value, false)

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      add(input.value, true)
      input.value = ''
      return
    }
    if (event.key === 'Backspace' && !input.value) {
      const chips = wrap.querySelectorAll<HTMLElement>('.tag')
      const last = chips[chips.length - 1]
      if (last) {
        last.remove()
        opts.onDirty?.()
      }
    }
  })
  input.addEventListener('blur', () => {
    if (!input.value.trim()) return
    add(input.value, true)
    input.value = ''
  })

  return wrap
}

/** 从标签编辑器读回标签值。 */
export function readTags(editor: Element): string[] {
  return [...editor.querySelectorAll<HTMLElement>('.tag')]
    .map((chip) => chip.dataset.tag ?? '')
    .filter((tag) => tag.length > 0)
}
