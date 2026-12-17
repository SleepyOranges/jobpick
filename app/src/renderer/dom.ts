/**
 * 原生 DOM 小工具。
 *
 * 全部用 createElement / createTextNode 构建，任何来自数据或用户输入的文本都走
 * textContent —— 渲染层不出现 innerHTML（§9 第 9 条）。
 */

export type Child = Node | string | null | undefined | false

export interface ElOptions {
  cls?: string
  text?: string
  title?: string
  attrs?: Record<string, string | number | boolean | null | undefined>
  on?: Record<string, (event: Event) => void>
  children?: readonly Child[]
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  opts: ElOptions = {},
  children?: readonly Child[],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (opts.cls) node.className = opts.cls
  if (opts.text !== undefined) node.textContent = opts.text
  if (opts.title !== undefined) node.title = opts.title
  if (opts.attrs) {
    for (const [name, value] of Object.entries(opts.attrs)) {
      if (value === null || value === undefined || value === false) continue
      node.setAttribute(name, value === true ? '' : String(value))
    }
  }
  if (opts.on) {
    for (const [name, handler] of Object.entries(opts.on)) node.addEventListener(name, handler)
  }
  if (opts.children) fill(node, opts.children)
  if (children) fill(node, children)
  return node
}

/** 追加子节点；字符串一律变成 Text 节点，不做 HTML 解析。 */
export function fill(parent: Node, children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    parent.appendChild(typeof child === 'string' ? document.createTextNode(child) : child)
  }
}

export function clear(node: Element): void {
  while (node.firstChild) node.removeChild(node.firstChild)
}

const SVG_NS = 'http://www.w3.org/2000/svg'

/** 引用 index.html 里的 sprite 符号。 */
export function icon(name: string, cls = 'ico'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  if (cls) svg.setAttribute('class', cls)
  svg.setAttribute('aria-hidden', 'true')
  const use = document.createElementNS(SVG_NS, 'use')
  use.setAttribute('href', `#i-${name}`)
  svg.appendChild(use)
  return svg
}

export interface ButtonOptions {
  cls?: string
  text?: string
  iconName?: string
  title?: string
  ariaLabel?: string
  disabled?: boolean
  onClick?: (event: MouseEvent) => void
}

export function button(opts: ButtonOptions = {}): HTMLButtonElement {
  const node = document.createElement('button')
  node.type = 'button'
  node.className = opts.cls ?? 'btn'
  if (opts.iconName) node.appendChild(icon(opts.iconName))
  if (opts.text) node.appendChild(document.createTextNode(opts.text))
  if (opts.title) node.title = opts.title
  if (opts.ariaLabel) node.setAttribute('aria-label', opts.ariaLabel)
  if (opts.disabled) node.disabled = true
  if (opts.onClick) node.addEventListener('click', opts.onClick)
  return node
}

export interface InputOptions {
  cls?: string
  type?: 'text' | 'search' | 'number' | 'date' | 'url' | 'password'
  value?: string
  placeholder?: string
  ariaLabel?: string
  maxLength?: number
  spellcheck?: boolean
  onInput?: (value: string) => void
  onChange?: (value: string) => void
}

export function inputEl(opts: InputOptions = {}): HTMLInputElement {
  const node = document.createElement('input')
  node.className = opts.cls ?? 'input'
  node.type = opts.type ?? 'text'
  if (opts.value !== undefined) node.value = opts.value
  if (opts.placeholder !== undefined) node.placeholder = opts.placeholder
  if (opts.ariaLabel) node.setAttribute('aria-label', opts.ariaLabel)
  if (opts.maxLength !== undefined) node.maxLength = opts.maxLength
  if (opts.spellcheck === false) node.spellcheck = false
  if (opts.onInput) node.addEventListener('input', () => opts.onInput?.(node.value))
  if (opts.onChange) node.addEventListener('change', () => opts.onChange?.(node.value))
  return node
}

export interface TextareaOptions {
  cls?: string
  value?: string
  placeholder?: string
  ariaLabel?: string
  onInput?: (value: string) => void
}

export function textareaEl(opts: TextareaOptions = {}): HTMLTextAreaElement {
  const node = document.createElement('textarea')
  node.className = opts.cls ?? 'textarea'
  node.value = opts.value ?? ''
  if (opts.placeholder !== undefined) node.placeholder = opts.placeholder
  if (opts.ariaLabel) node.setAttribute('aria-label', opts.ariaLabel)
  if (opts.onInput) node.addEventListener('input', () => opts.onInput?.(node.value))
  return node
}

export interface SelectOption {
  value: string
  label: string
}

export interface SelectOptions {
  cls?: string
  ariaLabel?: string
  title?: string
  options: readonly SelectOption[]
  value?: string
  onChange?: (value: string) => void
}

export function fillOptions(node: HTMLSelectElement, options: readonly SelectOption[]): void {
  clear(node)
  for (const opt of options) {
    const item = document.createElement('option')
    item.value = opt.value
    item.textContent = opt.label
    node.appendChild(item)
  }
}

export function selectEl(opts: SelectOptions): HTMLSelectElement {
  const node = document.createElement('select')
  node.className = opts.cls ?? 'select'
  if (opts.ariaLabel) node.setAttribute('aria-label', opts.ariaLabel)
  if (opts.title) node.title = opts.title
  fillOptions(node, opts.options)
  if (opts.value !== undefined) node.value = opts.value
  if (opts.onChange) node.addEventListener('change', () => opts.onChange?.(node.value))
  return node
}

/* ---------- 取节点 ---------- */

export function byId(id: string): HTMLElement | null {
  const node = document.getElementById(id)
  return node instanceof HTMLElement ? node : null
}

export function byInput(id: string): HTMLInputElement | null {
  const node = document.getElementById(id)
  return node instanceof HTMLInputElement ? node : null
}

export function bySelect(id: string): HTMLSelectElement | null {
  const node = document.getElementById(id)
  return node instanceof HTMLSelectElement ? node : null
}

export function byTextarea(id: string): HTMLTextAreaElement | null {
  const node = document.getElementById(id)
  return node instanceof HTMLTextAreaElement ? node : null
}

export function byButton(id: string): HTMLButtonElement | null {
  const node = document.getElementById(id)
  return node instanceof HTMLButtonElement ? node : null
}

/* ---------- 格式化 ---------- */

/** 2025-03-11T14:31:00Z → 03-11 14:31 */
export function fmtDate(iso: string): string {
  if (!iso) return '—'
  return iso.replace('T', ' ').slice(5, 16)
}

/** 2025-03-11T14:31:00Z → 2025-03-11 14:31 */
export function fmtDateTime(iso: string): string {
  if (!iso) return '—'
  return iso.replace('T', ' ').slice(0, 16)
}

/**
 * 发布时间：统一成 2026-10-26。
 * 模型/JSON-LD 给过来的可能是 ISO 带时间、2026年6月4日，也可能本来就是「3天前」这类原文，
 * 认得出就归一，认不出原样截短给出去，不猜。
 */
export function fmtPublishDate(value: string | null): string {
  const text = (value ?? '').trim()
  if (!text) return '—'
  const plain = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(text)
  if (plain) return `${plain[1]}-${plain[2].padStart(2, '0')}-${plain[3].padStart(2, '0')}`
  const cn = /^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})/.exec(text)
  if (cn) return `${cn[1]}-${cn[2].padStart(2, '0')}-${cn[3].padStart(2, '0')}`
  return text.length > 12 ? `${text.slice(0, 12)}…` : text
}

export function fmtK(value: number): string {
  const k = value / 1000
  return Number.isInteger(k) ? String(k) : k.toFixed(1)
}

/** 15–25K / 15K / 15K 起 / 至 25K；解析不出数值时返回空串。 */
export function salaryText(min: number | null, max: number | null): string {
  if (min !== null && max !== null) return min === max ? `${fmtK(min)}K` : `${fmtK(min)}–${fmtK(max)}K`
  if (min !== null) return `${fmtK(min)}K 起`
  if (max !== null) return `至 ${fmtK(max)}K`
  return ''
}

/** 列表里薪资刻度的统一基线：0–60K/月（设计稿口径）。 */
export const SALARY_SCALE = 60_000

export function salaryPct(value: number): number {
  return Math.max(0, Math.min(100, (value / SALARY_SCALE) * 100))
}

export function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function fmtNum(value: number): string {
  return value.toLocaleString('zh-CN')
}

/** 采集 ID 简写：前 8 位加省略号。 */
export function shortId(id: string): string {
  return id.length > 8 ? `${id.slice(0, 8)}…` : id
}

/** 复制到剪贴板；不可用时退回 execCommand，仍失败返回 false。 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    area.remove()
    return ok
  }
}
