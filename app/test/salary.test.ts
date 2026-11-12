import { describe, expect, it } from 'vitest'
import { annualRange, parseSalary } from '../lib/salary'

/** §6.7 全部 12 个用例 */
const cases: [string, number | null, number | null, string | null, number | null][] = [
  ['15-25K·14薪', 15000, 25000, 'month', 14],
  ['15k-25k', 15000, 25000, 'month', null],
  ['1.5-2.5万/月', 15000, 25000, 'month', null],
  ['8千-1.2万', 8000, 12000, 'month', null],
  ['6K-8K·13薪', 6000, 8000, 'month', 13],
  ['年薪20-30万', 16667, 25000, 'month', 12],
  ['综合年薪18万', 15000, 15000, 'month', 12],
  ['月薪5000元', 5000, 5000, 'month', null],
  ['200元/天', 200, 200, 'day', null],
  ['25元/小时', 25, 25, 'hour', null],
  ['面议', null, null, 'negotiable', null],
  ['按国家规定执行', null, null, 'negotiated-by-policy', null],
]

describe('parseSalary', () => {
  for (const [raw, min, max, type, months] of cases) {
    it(raw, () => {
      expect(parseSalary(raw)).toEqual({ min, max, type, months })
    })
  }

  it('空值与无法解析时不猜', () => {
    expect(parseSalary('')).toEqual({ min: null, max: null, type: null, months: null })
    expect(parseSalary('薪资优厚')).toEqual({ min: null, max: null, type: null, months: null })
    expect(parseSalary(null)).toEqual({ min: null, max: null, type: null, months: null })
  })

  it('年度区间按薪月数折算', () => {
    expect(annualRange(parseSalary('15-25K·14薪'))).toEqual({ annualMin: 210000, annualMax: 350000 })
    expect(annualRange(parseSalary('15-25K'))).toEqual({ annualMin: 180000, annualMax: 300000 })
  })
})
