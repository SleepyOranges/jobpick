import type { SalaryType } from './schema'

export interface ParsedSalary {
  min: number | null
  max: number | null
  type: SalaryType | null
  months: number | null
}

const NONE: ParsedSalary = { min: null, max: null, type: null, months: null }

const CN_NUM: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
  十一: 11, 十二: 12, 十三: 13, 十四: 14, 十五: 15, 十六: 16, 十七: 17, 十八: 18,
}

/** 中文薪资归一（§6.7）：统一折算到元/月，salaryRaw 原样保留由调用方负责。 */
export function parseSalary(raw: string | null | undefined): ParsedSalary {
  if (!raw) return NONE
  let text = String(raw)
    .replace(/[\s\u00a0]+/g, '')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[．]/g, '.')
    .toLowerCase()

  if (/面议|面谈|面聊/.test(text)) return { ...NONE, type: 'negotiable' }
  if (/按国家规定|按规定|国家规定/.test(text)) return { ...NONE, type: 'negotiated-by-policy' }

  // 先摘掉「14薪」这类薪月数，否则 14 会被当成薪资数字
  let months: number | null = null
  text = text.replace(/(\d{1,2}|[一二三四五六七八九十]{1,3})\s*薪/g, (_m, n: string) => {
    months = CN_NUM[n] ?? Number.parseInt(n, 10) ?? null
    return ''
  })
  if (months !== null && (!Number.isFinite(months) || months < 12 || months > 24)) months = null

  const type: SalaryType = /小时|时薪|\/h|每小时/.test(text)
    ? 'hour'
    : /\/天|每天|日薪|perday/.test(text)
      ? 'day'
      : 'month'
  const perYear = /年薪|年包|年收入|每年|按年/.test(text) && type === 'month'

  const found: { value: number; mult: number }[] = []
  const re = /(\d+(?:\.\d+)?)([kw千万])?/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const unit = m[2]
    const mult = unit === '万' || unit === 'w' ? 10_000 : unit === 'k' || unit === '千' ? 1_000 : 1
    const value = Number.parseFloat(m[1])
    if (Number.isFinite(value) && value > 0) found.push({ value, mult })
    if (found.length >= 2) break
  }
  if (found.length === 0) return NONE

  // “15-25K”“1.5-2.5万”：单位只写在后面那个数上，要补给前面
  if (found.length === 2 && found[0].mult === 1 && found[1].mult > 1) found[0].mult = found[1].mult
  let min = found[0].value * found[0].mult
  let max = (found[1] ?? found[0]).value * (found[1] ?? found[0]).mult
  if (max < min) [min, max] = [max, min]
  if (max >= 100_000_000) return NONE

  if (perYear) {
    // 年薪换月：÷12，四舍五入取整
    return { min: Math.round(min / 12), max: Math.round(max / 12), type: 'month', months: months ?? 12 }
  }
  return { min, max, type, months }
}

/** 年薪区间（§6.7）：annualMin = min × (months ?? 12) */
export function annualRange(parsed: ParsedSalary): { annualMin: number | null; annualMax: number | null } {
  const months = parsed.months ?? 12
  return {
    annualMin: parsed.min === null ? null : parsed.min * months,
    annualMax: parsed.max === null ? null : parsed.max * months,
  }
}
