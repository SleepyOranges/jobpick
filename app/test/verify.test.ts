import { describe, expect, it } from 'vitest'
import { verify } from '../lib/verify'

const rawText = `高级前端工程师
公司：星野科技  地点：杭州 西湖区
薪资：15-25K·14薪
岗位职责：负责控制台前端开发与服务端渲染。

任职要求：五年以上经验，熟悉 TypeScript。`

describe('verify', () => {
  it('原文能找到的引文判 high（忽略空白与标点）', () => {
    const out = verify(
      {
        company: '公司：星野科技',
        city: '杭州  西湖区',
        salaryRaw: '15-25K·14薪',
      },
      rawText,
    )
    expect(out).toEqual({ company: 'high', city: 'high', salaryRaw: 'high' })
  })

  it('改写过的引文判 low', () => {
    const out = verify({ company: '星野科技有限公司', title: '资深前端工程师' }, rawText)
    expect(out).toEqual({ company: 'low', title: 'low' })
  })

  it('过短的引文不算证据', () => {
    expect(verify({ city: '杭州' }, rawText)).toEqual({ city: 'low' })
  })

  it('空正文全部 low，空 evidence 返回空表', () => {
    expect(verify({ city: '杭州西湖区' }, '')).toEqual({ city: 'low' })
    expect(verify({}, rawText)).toEqual({})
  })
})
