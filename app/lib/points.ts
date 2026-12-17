/**
 * 长文本「分点」与「技能词」。
 *
 * 模型把「工作职责 / 任职要求」抽回来时经常把多点压成一行（途牛那条就是
 * `1、…；2、…；3、…` 一整段），网页原文又「1、」「（2）」「①」混着用。详情页
 * 要能一条一行地扫，就得先把编号认出来、切开，编号交给列表自己排。
 *
 * 纯函数，不碰 DOM，方便单测。
 */

export interface ParsedPoints {
  points: string[]
  /** 原文出现过编号（1、/（2）/①）。没有编号就按段落排，界面不加序号。 */
  numbered: boolean
}

/** 行内编号：前面是句末标点或空白时，从这里切开（「…适配；2、熟练…」→ 两条）。 */
const INLINE_SPLIT =
  /(?<=[。；;！!？?：:\s])\s*(?=\d{1,2}[、)）]|\d{1,2}[.．](?!\d)|[（(]\d{1,2}[)）]|[①-⑳])/

/** 行首编号/项目符号：显示时去掉，序号由列表自己给。 */
const LINE_MARKER = /^\s*(?:[（(]\d{1,2}[)）]|\d{1,2}[、.．)）]|[①-⑳]|[-–—•·*])\s*/

/** 句末标点前的多余空格（「…适配 。」→「…适配。」）。 */
const LOOSE_SPACE = /\s+([。，；：！？])/g

/** 尾部的连接符在列表里没有意义（「…学历；」→「…学历」）。 */
const TRAILING_SEP = /[；;，,\s]+$/

export function splitPoints(input: string): ParsedPoints {
  const text = String(input ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')

  const points: string[] = []
  let numbered = false

  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    for (const piece of trimmed.split(INLINE_SPLIT)) {
      let body = piece.trim()
      if (!body) continue
      const marker = LINE_MARKER.exec(body)
      if (marker) {
        numbered = true
        body = body.slice(marker[0].length)
      }
      body = body.replace(LOOSE_SPACE, '$1').replace(TRAILING_SEP, '').trim()
      if (!body) continue
      if (points[points.length - 1] === body) continue
      points.push(body)
    }
  }

  return { points, numbered }
}

/**
 * 技能词表：整条算一个，再按 / 、 , ; | · + 拆开（「HTML/CSS/JavaScript」→ 三个）。
 * 按长度倒序，长词先匹配，「Node.js」不会被「Node」抢走。
 */
const SKILL_SPLIT = /[/、,，;；|·•+＋]/

export function skillNeedles(skills: readonly string[]): string[] {
  const out = new Set<string>()
  for (const skill of skills) {
    const whole = String(skill ?? '').trim()
    if (whole.length >= 2) out.add(whole)
    for (const part of whole.split(SKILL_SPLIT)) {
      const token = part.replace(/^[、，,;；·\s]+|[、，,;；·\s]+$/g, '')
      if (token.length >= 2) out.add(token)
    }
  }
  return [...out].sort((a, b) => b.length - a.length || a.localeCompare(b, 'zh-CN'))
}

/** ASCII 词按词边界匹配，避免「Git」命中「GitHub」以外的词内片段；中文按子串。 */
export function skillPattern(token: string): RegExp {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (!/^[\x20-\x7E]+$/.test(token)) return new RegExp(escaped, 'g')
  return new RegExp(`(?<![A-Za-z0-9#+.])${escaped}(?![A-Za-z0-9#])`, 'gi')
}
