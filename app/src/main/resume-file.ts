import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, extname } from 'node:path'

/**
 * 简历文件 → 纯文本。
 *
 * 只做「把文档里的字拿出来」，不做排版还原：拿到的是给人看、也给模型看的正文，
 * 后面用户还能在设置页里手工修。
 *
 * - PDF：pdfjs-dist（legacy 构建，Node 下直接跑，不需要 worker）
 * - Word：word-extractor，.docx 与老 .doc 都是一个入口
 * - 纯文本：UTF-8（带不带 BOM 都行）与 UTF-16（Word「Unicode 文本」导出的那种）
 */

export const RESUME_EXTENSIONS = ['pdf', 'docx', 'doc', 'txt', 'md'] as const
export type ResumeFileKind = 'pdf' | 'docx' | 'doc' | 'txt'

/** 单个文件上限：简历不该有这么大，超过基本是拖错了文件。 */
export const RESUME_FILE_LIMIT = 10 * 1024 * 1024

/** 抽取结果的字符上限：再往上就不是简历了，别让一次导入吃掉整份上下文。 */
const EXTRACT_LIMIT = 200_000

/** 少于这么多字就认定「没读到文字」：扫描件、图片版 PDF 会走到这里。 */
const MIN_TEXT_LENGTH = 20

const KIND_BY_EXT: Record<string, ResumeFileKind> = {
  pdf: 'pdf',
  docx: 'docx',
  doc: 'doc',
  txt: 'txt',
  md: 'txt',
}

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g
const INVISIBLE_CHARS = /[\u200B-\u200D\uFEFF]/g

export function kindOfFile(name: string): ResumeFileKind | null {
  const ext = extname(name).replace(/^\./, '').toLowerCase()
  return KIND_BY_EXT[ext] ?? null
}

/**
 * 文档抽取出来的文本一律过这里：PDF 每行一个视觉行，Word 会带缩进和成片空行。
 * 收成「一行一段、空行最多一行、去掉首尾空白」的形态，后面的分点与匹配都按这个读。
 */
export function normalizeResumeText(raw: string): string {
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS, '')
    .replace(INVISIBLE_CHARS, '')
    .split('\n')

  const out: string[] = []
  for (const line of lines) {
    // 全角空格、不换行空格都当普通空格，否则「杭州电子科技大学　计算机」会粘成一片
    const text = line.replace(/[\t\u00A0\u3000 ]+/g, ' ').trim()
    if (!text) {
      if (out.length && out[out.length - 1] !== '') out.push('')
      continue
    }
    out.push(text)
  }
  while (out.length && out[out.length - 1] === '') out.pop()
  return out.join('\n')
}

export interface ParsedResume {
  text: string
  kind: ResumeFileKind
  name: string
}

export async function parseResumeFile(name: string, data: Uint8Array): Promise<ParsedResume> {
  const kind = kindOfFile(name)
  if (!kind) {
    throw new Error(
      `不支持的简历文件：${extname(name) || basename(name)}。支持 PDF、Word（.docx / .doc）、TXT、Markdown。`,
    )
  }
  if (!data.byteLength) throw new Error('文件是空的')
  if (data.byteLength > RESUME_FILE_LIMIT) {
    throw new Error(`文件超过 ${Math.round(RESUME_FILE_LIMIT / 1024 / 1024)} MB，换一份精简版的简历再试。`)
  }

  const raw =
    kind === 'pdf'
      ? await readPdf(data)
      : kind === 'docx' || kind === 'doc'
        ? await readWord(data, kind)
        : decodeText(data)

  const text = normalizeResumeText(raw)
  if (text.length < MIN_TEXT_LENGTH) {
    throw new Error(
      '没从这份文件里读到文字，多半是扫描件或图片版 PDF。请换一份能选中文字的 PDF / Word，或直接把简历粘贴到文本框。',
    )
  }
  return { text: text.slice(0, EXTRACT_LIMIT), kind, name: basename(name) }
}

/* ── PDF ───────────────────────────────────────────────────────── */

type Pdfjs = typeof import('pdfjs-dist/legacy/build/pdf.mjs')

let pdfjsModule: Promise<Pdfjs> | null = null

function loadPdfjs(): Promise<Pdfjs> {
  pdfjsModule ??= import('pdfjs-dist/legacy/build/pdf.mjs')
  return pdfjsModule
}

/**
 * cmaps / standard_fonts / wasm 只对缺 ToUnicode 的老 PDF 有用。
 * 目录找不到就干脆不传：宁可少认几个字，也不要让导入整条挂掉。
 */
function pdfAssetUrls(): { cMapUrl?: string; standardFontDataUrl?: string; wasmUrl?: string } {
  try {
    const packageJson = createRequire(__filename).resolve('pdfjs-dist/package.json')
    const dir = dirname(packageJson).replace(/\\/g, '/')
    const urls: { cMapUrl?: string; standardFontDataUrl?: string; wasmUrl?: string } = {}
    if (existsSync(`${dir}/cmaps`)) urls.cMapUrl = `${dir}/cmaps/`
    if (existsSync(`${dir}/standard_fonts`)) urls.standardFontDataUrl = `${dir}/standard_fonts/`
    if (existsSync(`${dir}/wasm`)) urls.wasmUrl = `${dir}/wasm/`
    return urls
  } catch {
    return {}
  }
}

async function readPdf(input: Uint8Array): Promise<string> {
  const pdfjs = await loadPdfjs()
  // pdfjs 明确拒绝 Node Buffer（它的底层 ArrayBuffer 常是共享池），要求独立的 Uint8Array。
  // 复制一份（≤10 MB）比猜底层内存布局可靠。
  const data = new Uint8Array(input)
  const task = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    useWorkerFetch: false,
    cMapPacked: true,
    ...pdfAssetUrls(),
  })
  try {
    const doc = await task.promise
    const parts: string[] = []
    let length = 0
    // 简历最多几页：超过上限或字数够多就停，别为一份 100 页的 PDF 卡住主进程
    for (let pageNo = 1; pageNo <= doc.numPages && length < EXTRACT_LIMIT; pageNo += 1) {
      const page = await doc.getPage(pageNo)
      const content = await page.getTextContent()
      for (const item of content.items) {
        if (!('str' in item) || typeof item.str !== 'string') continue
        parts.push(item.str, item.hasEOL ? '\n' : '')
        length += item.str.length
      }
      parts.push('\n')
      page.cleanup()
    }
    return parts.join('')
  } catch (error) {
    throw new Error(`PDF 解析失败：${String(error).slice(0, 160)}`)
  } finally {
    await task.destroy()
  }
}

/* ── Word ──────────────────────────────────────────────────────── */

async function readWord(data: Uint8Array, kind: 'docx' | 'doc'): Promise<string> {
  const { default: WordExtractor } = await import('word-extractor')
  try {
    const doc = await new WordExtractor().extract(Buffer.from(data))
    return doc.getBody()
  } catch (error) {
    throw new Error(
      kind === 'doc'
        ? `老版 .doc 读不出来：在 Word 里另存为 .docx 再导入（${String(error).slice(0, 80)}）`
        : `Word 解析失败：${String(error).slice(0, 120)}`,
    )
  }
}

/* ── 纯文本 ────────────────────────────────────────────────────── */

/** Word「Unicode 文本」导出的是 UTF-16LE，老编辑器可能给 UTF-8 带 BOM。 */
function decodeText(data: Uint8Array): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data)
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data)
  return new TextDecoder('utf-8').decode(data).replace(/^\uFEFF/, '')
}
