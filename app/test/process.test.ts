import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Capture, type Settings } from '../lib/schema'
import { processCapture } from '../src/main/process'
import { Store } from '../src/main/store'

const baseDir = mkdtempSync(join(process.cwd(), 'test', '.tmp-process-'))
let dir = baseDir

const settings: Settings = {
  port: 17890, token: 't', baseURL: '', modelName: '',
  retainCaptureDays: 180, textBudget: 12_000, enableJsonLd: true,
}

const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'JobPosting',
  title: '高级前端工程师',
  hiringOrganization: { '@type': 'Organization', name: '星野科技' },
  jobLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', addressLocality: '杭州', addressRegion: '西湖区' } },
  baseSalary: { '@type': 'MonetaryAmount', currency: 'CNY', value: { '@type': 'QuantitativeValue', minValue: 15000, maxValue: 25000, unitText: 'MONTH' } },
  employmentType: 'FULL_TIME',
  description: '<p>负责控制台前端开发</p>',
  datePosted: '2025-01-01',
}

const deps = {
  store: null as unknown as Store,
  getSettings: () => settings,
  getApiKey: () => '',
}

beforeEach(() => {
  // 每个用例一个干净目录：jobs.json 会被上一个用例 flush 出来
  dir = mkdtempSync(join(baseDir, 'case-'))
  deps.store = new Store(dir)
  deps.store.load()
  Object.assign(settings, { baseURL: '', modelName: '' })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

afterAll(() => {
  rmSync(baseDir, { recursive: true, force: true })
})

describe('processCapture · JSON-LD 快路径（不需要模型）', () => {
  it('产出记录、算好薪资、正文不进 jobs.json', async () => {
    const capture = Capture.parse({
      id: crypto.randomUUID(),
      client: { name: 'jobpick-ext', version: '1.0.0' },
      capturedAt: new Date().toISOString(),
      url: 'https://example.com/job/9',
      pageTitle: '高级前端工程师',
      sourceName: 'example.com',
      rawText: '高级前端工程师 星野科技 杭州 西湖区 月薪15000-25000元/月 负责控制台前端开发',
      jsonLd,
    })
    deps.store.appendCapture(capture)
    const jobs = await processCapture(capture.id, deps)

    expect(jobs).toHaveLength(1)
    const job = jobs![0]
    expect(job.company).toBe('星野科技')
    expect(job.city).toBe('杭州')
    expect(job.salaryMin).toBe(15000)
    expect(job.salaryMax).toBe(25000)
    expect(job.confidence.company).toBe('high')
    expect(job.status).toBe('new')
    expect(job.origin).toBe('extension')

    deps.store.flushSync()
    const saved = readFileSync(join(dir, 'jobs.json'), 'utf8')
    expect(saved).toContain('星野科技')
    expect(saved).not.toContain('负责控制台前端开发 星野科技') // 正文不落 jobs.json
    expect(JSON.parse(saved).records[0].rawText).toBeUndefined()
  })

  it('同 url 二次处理：覆盖原记录、保留用户状态与匹配度，条数不变', async () => {
    const capture = Capture.parse({
      id: crypto.randomUUID(),
      client: { name: 'jobpick-ext', version: '1.0.0' },
      capturedAt: new Date().toISOString(),
      url: 'https://example.com/job/10',
      pageTitle: 'x', rawText: '星野科技 杭州 月薪15000-25000元/月', jsonLd,
    })
    deps.store.appendCapture(capture)
    const [first] = await processCapture(capture.id, deps) as NonNullable<Awaited<ReturnType<typeof processCapture>>>
    deps.store.updateRecord(first.id, {
      status: 'applied',
      notes: '已联系',
      match: {
        score: 77, verdict: '技能对口', dimensions: [], matched: [], missing: [], gaps: [], suggestions: [],
        at: '2025-01-01T00:00:00.000Z', model: 'm', resumeHash: 'h',
      },
    })
    const again = await processCapture(capture.id, deps)
    expect(again).toHaveLength(1)
    expect(deps.store.getRecords()).toHaveLength(1)
    expect(again![0].id).toBe(first.id)
    expect(again![0].status).toBe('applied')
    expect(again![0].notes).toBe('已联系')
    // 重新抽取不该把算过的匹配度冲掉
    expect(again![0].match?.score).toBe(77)
  })

  it('JSON-LD 的薪资是格式化出来的引文，正文对不上也不能丢', async () => {
    const capture = Capture.parse({
      id: crypto.randomUUID(),
      client: { name: 'jobpick-ext', version: '1.0.0' },
      capturedAt: new Date().toISOString(),
      url: 'https://www.zhipin.com/job_detail/11',
      pageTitle: '高级前端工程师',
      // 正文里写的是 15-25K，JSON-LD 里是 15000/25000，两者的字符串对不上
      rawText: '高级前端工程师 星野科技 杭州 15-25K·14薪 负责控制台前端开发',
      jsonLd,
    })
    deps.store.appendCapture(capture)
    const [job] = await processCapture(capture.id, deps) as NonNullable<Awaited<ReturnType<typeof processCapture>>>
    expect(job.salaryRaw).toBe('15000-25000元/月')
    expect(job.salaryMin).toBe(15000)
    expect(job.salaryMax).toBe(25000)
    expect(job.salaryType).toBe('month')
    expect(job.annualMin).toBe(180000)
  })

  it('无原文的捕获返回 null（过期路径）', async () => {
    expect(await processCapture('missing-capture', deps)).toBeNull()
  })
})

describe('processCapture · 模型路径（公司名不在正文里）', () => {
  const reply = (jobs: unknown[]) =>
    new Response(
      JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ jobs }) } }] }),
      { status: 200 },
    )

  it('公司名只在标题里时也抽得出来，且不被 verify 置空', async () => {
    Object.assign(settings, { baseURL: 'https://api.example.com/v1', modelName: 'm' })
    const sent: string[] = []
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { messages: { content: string }[] }
      sent.push(body.messages[1].content)
      return reply([
        {
          company: '小米',
          title: '测试开发实习生',
          description: '负责电视端三方应用及小游戏的功能测试。',
          evidence: { company: '小米实习生招聘', title: '测试开发实习生', description: '负责电视端三方应用及小游戏的功能测试。' },
        },
      ])
    })

    // 取自真实页面（https://xiaomi.jobs.f.mioffice.cn/…/7675701605270161706）：
    // 正文 358 字里一个「小米」都没有，公司只在标题和 description 里
    const capture = Capture.parse({
      id: crypto.randomUUID(),
      client: { name: 'jobpick-ext', version: '1.0.0' },
      capturedAt: new Date().toISOString(),
      url: 'https://xiaomi.jobs.f.mioffice.cn/internship/position/7675701605270161706/detail',
      pageTitle: '测试开发实习生 - 小米实习生招聘',
      sourceName: 'xiaomi.jobs.f.mioffice.cn',
      meta: { ogTitle: '', description: '到小米科技，开启你的新工作', siteName: '' },
      rawText:
        '登录测试开发实习生南京校招实习测试类职位描述1. 负责电视端三方应用及小游戏的功能测试、稳定性测试、安全隐私测试工作。\n' +
        '2. 负责维护自动化测试框架，能完成简单脚本开发。\n' +
        '3. 负责与三方合作方进行沟通，协调解决应用接入及测试过程中的问题。\n' +
        '4. 探索AI辅助测试的应用，提升测试智能化水平。职位要求1. 本科或硕士在读学生，计算机科学与技术、软件工程等相关专业。\n' +
        '2. 熟练掌握Python语言，具备脚本开发能力。\n' +
        '3. 了解Java语言，有Java开发或测试经验者优先。\n' +
        '4. 了解常用Linux命令。\n' +
        '5. 对AI/大模型有基础了解，有AI应用或Prompt工程经验者优先。\n' +
        '6. 熟悉自动化测试工具者优先。\n' +
        '7. 有较强的学习能力和动手能力，良好的语言表达能力和沟通协调能力。\n' +
        '8. 需长期实习，至少六个月。',
    })
    expect(capture.rawText).not.toContain('小米')
    deps.store.appendCapture(capture)
    const [job] = (await processCapture(capture.id, deps)) as NonNullable<Awaited<ReturnType<typeof processCapture>>>

    expect(sent[0]).toContain('页面标题：测试开发实习生 - 小米实习生招聘')
    expect(sent[0]).toContain('页面简介：到小米科技，开启你的新工作')
    expect(job.company).toBe('小米')
    expect(job.confidence.company).toBe('high')
  })
})
