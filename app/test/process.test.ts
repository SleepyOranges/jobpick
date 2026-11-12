import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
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

  it('同 url 二次处理：覆盖原记录、保留用户状态，条数不变', async () => {
    const capture = Capture.parse({
      id: crypto.randomUUID(),
      client: { name: 'jobpick-ext', version: '1.0.0' },
      capturedAt: new Date().toISOString(),
      url: 'https://example.com/job/10',
      pageTitle: 'x', rawText: '星野科技 杭州 月薪15000-25000元/月', jsonLd,
    })
    deps.store.appendCapture(capture)
    const [first] = await processCapture(capture.id, deps) as NonNullable<Awaited<ReturnType<typeof processCapture>>>
    deps.store.updateRecord(first.id, { status: 'applied', notes: '已联系' })
    const again = await processCapture(capture.id, deps)
    expect(again).toHaveLength(1)
    expect(deps.store.getRecords()).toHaveLength(1)
    expect(again![0].id).toBe(first.id)
    expect(again![0].status).toBe('applied')
    expect(again![0].notes).toBe('已联系')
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
