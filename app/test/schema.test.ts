import { describe, expect, it } from 'vitest'
import { parseModelOutput } from '../lib/schema'

/** 模型回来的一份「不太守规矩」的 JSON：数量写「若干」、技能给字符串、notes/evidence 给 null。 */
function looseJob(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    company: '海康威视',
    title: '【2027超新星实习生招聘】测试工程师',
    jobType: '实习',
    city: '杭州市',
    district: null,
    workplace: null,
    salaryRaw: '面议',
    experience: null,
    education: '本科',
    headcount: '若干',
    publishDate: '2026-09-08',
    deadline: null,
    skills: 'Vue/React、TypeScript',
    description: '1、参与产品测试。',
    requirements: '1、本科及以上学历。',
    contact: null,
    applyUrl: null,
    notes: null,
    evidence: null,
    ...over,
  }
}

describe('parseModelOutput 的类型兜底', () => {
  it('headcount 写「若干」按 null，写「2 人」读成 2', () => {
    expect(parseModelOutput({ jobs: [looseJob()] }).jobs[0].headcount).toBeNull()
    expect(parseModelOutput({ jobs: [looseJob({ headcount: '2 人' })] }).jobs[0].headcount).toBe(2)
    expect(parseModelOutput({ jobs: [looseJob({ headcount: 3 })] }).jobs[0].headcount).toBe(3)
    expect(parseModelOutput({ jobs: [looseJob({ headcount: 2.7 })] }).jobs[0].headcount).toBe(2)
  })

  it('skills 给字符串也能拆成数组', () => {
    expect(parseModelOutput({ jobs: [looseJob()] }).jobs[0].skills).toEqual(['Vue', 'React', 'TypeScript'])
  })

  it('notes / evidence 给 null 时按空处理', () => {
    const job = parseModelOutput({ jobs: [looseJob()] }).jobs[0]
    expect(job.notes).toBe('')
    expect(job.evidence).toEqual({})
  })

  it('缺字段的按 null / 空数组补齐', () => {
    const job = parseModelOutput({ jobs: [{ title: '前端工程师' }] }).jobs[0]
    expect(job.company).toBeNull()
    expect(job.headcount).toBeNull()
    expect(job.skills).toEqual([])
  })

  it('真解析不了时给一句能看懂的报错，不是 zod 的英文 JSON', () => {
    expect(() => parseModelOutput({ jobs: [looseJob({ title: 123 })] })).toThrow(/模型输出不符合字段结构（jobs\.0\.title：/)
  })

  it('jobs 为空也报同一句结构错，而不是抛原生 ZodError', () => {
    expect(() => parseModelOutput({ jobs: [] })).toThrow(/模型输出不符合字段结构/)
  })
})
