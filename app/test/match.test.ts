import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildMatchInput,
  clipText,
  MATCH_DIMENSIONS,
  MATCH_PRIORITY_LABELS,
  MATCH_RECOMMENDATION_LABELS,
  matchBand,
  parseMatchOutput,
  recommendationFor,
  recommendationOf,
  type MatchJobInput,
} from '../lib/match'
import { callMatch, MATCH_PROMPT, resumeHash } from '../src/main/match'

const envelope = (content: string, finish = 'stop'): string =>
  JSON.stringify({ id: 'x', choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', content } }] })

const config = { baseURL: 'https://api.example.com/v1', apiKey: 'k', modelName: 'm' }

const job: MatchJobInput = {
  company: '星野科技',
  title: '高级前端工程师',
  jobType: '全职',
  city: '杭州',
  district: '西湖区',
  workplace: null,
  salaryRaw: '25-40K',
  experience: '3-5 年',
  education: '本科',
  skills: ['React', 'TypeScript'],
  description: '负责控制台前端',
  requirements: '3 年以上前端，带过小组',
}

/** 五维合计 74 → 推荐（65~79）。 */
const dimensions = [
  { key: 'screening', label: '硬性门槛', score: 18, note: '本科在读；未写实习时长' },
  { key: 'relevance', label: '经历相关性', score: 26, note: '接口与 UI 自动化都在岗位上用得到' },
  { key: 'evidence', label: '成果与量化', score: 14, note: '有耗时与覆盖率数字' },
  { key: 'competitiveness', label: '竞争力', score: 9, note: '一段对口实习' },
  { key: 'presentation', label: '简历质量与动机', score: 7, note: '未写求职意向' },
]

const analysisJson = JSON.stringify({
  verdict: '实习经历对口，硬性信息缺到岗时间',
  recommendation: '推荐',
  hrComment: '测试开发实习与岗位职责基本重合，用人经理会愿意聊。但没写可实习时长，初筛时会被先放到待定。',
  dimensions,
  checks: [
    { label: '本科及以上', status: '通过', note: '杭州电子科技大学 本科在读' },
    { label: '每周到岗 4 天', status: '未知', note: '简历未写' },
    { label: '硕士', status: '不满足', note: '简历写的是本科' },
  ],
  matched: ['React', 'TypeScript'],
  missing: ['Golang'],
  highlights: ['回归时间从 4 小时压到 25 分钟'],
  gaps: ['岗位要求 Golang，简历只有 Python'],
  risks: ['未写可实习时长，无法判断能否满足 3 个月'],
  suggestions: [
    { target: '实习经历 · 第一段', action: '把两条职责合并成一条带数字的结果', example: '回归时间缩短到 25 分钟', priority: '建议改' },
    { target: '基本信息', action: '补所在城市、可实习时长、每周到岗天数', example: '杭州 · 6 个月 · 每周 5 天', priority: '必须' },
  ],
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('parseMatchOutput', () => {
  it('总分按维度加总，结论由分数决定而不是听模型的', () => {
    const parsed = parseMatchOutput({
      verdict: '实习经历对口',
      recommendation: '强烈推荐', // 74 分只能是「推荐」，模型这句要被纠正
      dimensions,
    })
    expect(parsed.score).toBe(74)
    expect(parsed.recommendation).toBe('yes')
    expect(parsed.dimensions).toHaveLength(5)
    expect(parsed.dimensions[0]).toMatchObject({ key: 'screening', label: '硬性门槛', score: 18, max: 25 })
  })

  it('维度分容错：字符串分数认得出，超上限截断、负分归零', () => {
    const parsed = parseMatchOutput({
      dimensions: [
        { key: 'screening', score: '30 分' },
        { key: 'relevance', score: 99 },
        { key: 'evidence', score: -5 },
      ],
    })
    expect(parsed.dimensions[0].score).toBe(25)
    expect(parsed.dimensions[1].score).toBe(30)
    expect(parsed.dimensions[2].score).toBe(0)
    expect(parsed.score).toBe(55)
    expect(parsed.recommendation).toBe('maybe')
  })

  it('没有维度分时退回模型给的 score，再按分数定结论', () => {
    const parsed = parseMatchOutput({ score: 82, verdict: '还行' })
    expect(parsed.score).toBe(82)
    expect(parsed.recommendation).toBe('strong')
  })

  it('HR 评语、亮点、风险都收得住', () => {
    const parsed = parseMatchOutput(JSON.parse(analysisJson))
    expect(parsed.hrComment).toContain('用人经理')
    expect(parsed.highlights).toEqual(['回归时间从 4 小时压到 25 分钟'])
    expect(parsed.risks).toEqual(['未写可实习时长，无法判断能否满足 3 个月'])
  })

  it('硬性条件核对：状态文字映射成 pass / fail / unknown，缺 label 的丢掉', () => {
    const parsed = parseMatchOutput(JSON.parse(analysisJson))
    expect(parsed.checks).toEqual([
      { label: '本科及以上', status: 'pass', note: '杭州电子科技大学 本科在读' },
      { label: '每周到岗 4 天', status: 'unknown', note: '简历未写' },
      { label: '硕士', status: 'fail', note: '简历写的是本科' },
    ])
    const cleaned = parseMatchOutput({
      verdict: 'x',
      checks: [{ status: 'pass' }, { label: '杭州', status: '符合' }],
    })
    expect(cleaned.checks).toHaveLength(1)
    expect(cleaned.checks?.[0]).toMatchObject({ label: '杭州', status: 'pass' })
  })

  it('建议按优先级从重到轻排，认中文等级', () => {
    const parsed = parseMatchOutput(JSON.parse(analysisJson))
    expect(parsed.suggestions.map((item) => item.priority)).toEqual(['must', 'should'])
    expect(parsed.suggestions[0].target).toBe('基本信息')
    expect(parsed.suggestions[0].example).toContain('杭州')
  })

  it('建议写成纯字符串也收，给默认优先级', () => {
    const parsed = parseMatchOutput({ verdict: 'x', suggestions: '把参与改成负责' })
    expect(parsed.suggestions).toEqual([{ target: '简历', action: '把参与改成负责', example: '', priority: 'should' }])
  })

  it('结论被包一层 {"match":{…}} 也能读', () => {
    const parsed = parseMatchOutput({ match: { verdict: '可以一试', dimensions: [{ key: 'screening', score: 20 }] } })
    expect(parsed.score).toBe(20)
    expect(parsed.verdict).toBe('可以一试')
  })

  it('什么都没给时抛错，交给上层换参数重试', () => {
    expect(() => parseMatchOutput({})).toThrow(/没有匹配结论/)
    expect(() => parseMatchOutput(null)).toThrow(/没有匹配结论/)
  })

  it('维度与提示词的上限一致', () => {
    for (const dimension of MATCH_DIMENSIONS) {
      expect(MATCH_PROMPT).toContain(dimension.key)
      expect(MATCH_PROMPT).toContain(`（上限 ${dimension.max}）`)
    }
  })

  it('结论与分数一一对应：80 / 65 / 50 是三条线', () => {
    expect(recommendationFor(80)).toBe('strong')
    expect(recommendationFor(79)).toBe('yes')
    expect(recommendationFor(65)).toBe('yes')
    expect(recommendationFor(64)).toBe('maybe')
    expect(recommendationFor(50)).toBe('maybe')
    expect(recommendationFor(49)).toBe('no')
    expect(MATCH_RECOMMENDATION_LABELS[recommendationFor(82)]).toBe('强烈推荐')
    expect(MATCH_PRIORITY_LABELS.must).toBe('必须改')
  })

  it('分档只决定颜色，80 / 65 / 50 三条线一致', () => {
    expect(matchBand(80)).toBe('high')
    expect(matchBand(64)).toBe('fair')
    expect(matchBand(49)).toBe('low')
  })

  it('旧结果没有 recommendation 时按分数推', () => {
    expect(recommendationOf({ score: 82 })).toBe('strong')
    expect(recommendationOf({ score: 55, recommendation: 'maybe' })).toBe('maybe')
  })
})

describe('buildMatchInput', () => {
  it('简历在前、岗位字段在后，空字段不出现', () => {
    const text = buildMatchInput(job, '五年 React，杭州')
    expect(text.startsWith('【候选人简历】')).toBe(true)
    expect(text).toContain('五年 React，杭州')
    expect(text).toContain('杭州 · 西湖区')
    expect(text).toContain('技能标签：React、TypeScript')
    expect(text).toContain('任职要求：')
    expect(text).not.toContain('工作地点：')
  })

  it('简历超长时截断并标注', () => {
    const text = buildMatchInput(job, '字'.repeat(13_000), { resume: 100, field: 50 })
    expect(text).toContain('已截断 12900 字')
    expect(text).toContain('（原文 13000 字')
  })

  it('clipText 只裁不补', () => {
    expect(clipText('abc', 10)).toBe('abc')
    expect(clipText('abcdef', 3)).toContain('abc')
  })
})

describe('resumeHash', () => {
  it('忽略首尾空白，空简历没有指纹', () => {
    expect(resumeHash(' 简历 ')).toBe(resumeHash('简历'))
    expect(resumeHash('简历')).not.toBe(resumeHash('简历 2'))
    expect(resumeHash('   ')).toBe('')
  })
})

describe('callMatch', () => {
  it('JSON 模式跑题时，第二次不带 response_format 把评定拿回来', async () => {
    const sent: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as Record<string, unknown>
      sent.push(body)
      if (body.response_format) return new Response(envelope('   '), { status: 200 })
      return new Response(envelope(`好的，评定如下：${analysisJson}`), { status: 200 })
    })

    const result = await callMatch(config, job, '五年 React')
    expect(result.score).toBe(74)
    expect(result.recommendation).toBe('yes')
    expect(result.checks).toHaveLength(3)
    expect(sent).toHaveLength(2)
    expect(sent[0].response_format).toEqual({ type: 'json_object' })
    expect(sent[1].response_format).toBeUndefined()
    expect(JSON.stringify(sent[0].messages)).toContain('招聘 HR')
  })

  it('两次都拿不到 JSON 时，错误里说明原因', async () => {
    vi.stubGlobal('fetch', async () => new Response(envelope('   ', 'length'), { status: 200 }))
    await expect(callMatch(config, job, '简历')).rejects.toThrow(/重试/)
  })
})
