import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { kindOfFile, normalizeResumeText, parseResumeFile } from '../src/main/resume-file'

/** 两份 fixture 是同一份中文简历：一份用浏览器打印成 PDF，一份是 Word 文档。 */
const fixture = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(join(process.cwd(), 'test', 'fixtures', name)))

describe('kindOfFile', () => {
  it('按扩展名认类型，大小写不敏感，.md 当纯文本', () => {
    expect(kindOfFile('简历.PDF')).toBe('pdf')
    expect(kindOfFile('a.docx')).toBe('docx')
    expect(kindOfFile('a.doc')).toBe('doc')
    expect(kindOfFile('a.md')).toBe('txt')
    expect(kindOfFile('a.rtf')).toBeNull()
    expect(kindOfFile('没有扩展名')).toBeNull()
  })
})

describe('normalizeResumeText', () => {
  it('压掉缩进、全角空格与连续空行，去掉控制字符', () => {
    const raw = '\r\n    张川\r\n\r\n\r\n教育经历　杭州电子科技大学\r\n\u0007技能\n\n'
    expect(normalizeResumeText(raw)).toBe('张川\n\n教育经历 杭州电子科技大学\n技能')
  })

  it('空文本归空', () => {
    expect(normalizeResumeText(' \n\t\n\u3000')).toBe('')
  })
})

describe('parseResumeFile · PDF', () => {
  it('抽得出中文正文', async () => {
    const parsed = await parseResumeFile('resume-zh.pdf', fixture('resume-zh.pdf'))
    expect(parsed.kind).toBe('pdf')
    expect(parsed.name).toBe('resume-zh.pdf')
    expect(parsed.text).toContain('张川')
    expect(parsed.text).toContain('杭州电子科技大学')
    expect(parsed.text).toContain('Playwright')
    expect(parsed.text).toContain('求职意向')
  })

  it('坏文件给出能看懂的错误，而不是抛原始异常', async () => {
    const broken = new TextEncoder().encode('%PDF-1.4 这不是真的 PDF')
    await expect(parseResumeFile('broken.pdf', broken)).rejects.toThrow(/PDF 解析失败/)
  })
})

describe('parseResumeFile · Word', () => {
  it('.docx 抽得出中文正文，且已归一化成一行一段', async () => {
    const parsed = await parseResumeFile('resume-zh.docx', fixture('resume-zh.docx'))
    expect(parsed.kind).toBe('docx')
    expect(parsed.text).toContain('杭州电子科技大学')
    expect(parsed.text).toContain('React 18')
    // 每行不允许留缩进，也不允许连续空行
    expect(parsed.text).not.toMatch(/^[ \t\u3000]/m)
    expect(parsed.text).not.toMatch(/\n\n\n/)
  })

  it('PDF 与 Word 读到的是同一份简历', async () => {
    const pdf = await parseResumeFile('a.pdf', fixture('resume-zh.pdf'))
    const docx = await parseResumeFile('a.docx', fixture('resume-zh.docx'))
    for (const needle of ['张川', '某电商公司', '校园二手交易小程序', 'Docker']) {
      expect(pdf.text).toContain(needle)
      expect(docx.text).toContain(needle)
    }
  })
})

describe('parseResumeFile · 纯文本与边界', () => {
  it('UTF-8 带 BOM 的 txt', async () => {
    const text = '张川\n前端工程师\n技能：TypeScript、React、Node.js'
    const data = new Uint8Array(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]))
    const parsed = await parseResumeFile('resume.txt', data)
    expect(parsed.kind).toBe('txt')
    expect(parsed.text.startsWith('张川')).toBe(true)
    expect(parsed.text).toContain('TypeScript')
  })

  it('Word 导出的 UTF-16LE「Unicode 文本」也能读', async () => {
    const text = '张川\n求职意向：测试开发\n技能：Python、Pytest'
    const body = Buffer.from(text, 'utf16le')
    const data = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), body]))
    const parsed = await parseResumeFile('resume.txt', data)
    expect(parsed.text).toContain('测试开发')
    expect(parsed.text).toContain('Python')
  })

  it('不支持的扩展名直接拒绝，并说明支持什么', async () => {
    await expect(parseResumeFile('resume.rtf', new Uint8Array([1, 2, 3]))).rejects.toThrow(
      /不支持.*PDF.*Word/,
    )
  })

  it('空文件与只有空白的文件都报错', async () => {
    await expect(parseResumeFile('a.txt', new Uint8Array())).rejects.toThrow(/文件是空的/)
    await expect(parseResumeFile('a.txt', new TextEncoder().encode('   \n\t\n'))).rejects.toThrow(
      /没从这份文件里读到文字/,
    )
  })
})
