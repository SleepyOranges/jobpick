import { describe, expect, it } from 'vitest'
import type { Collection, JobRecord } from '../lib/schema'
import { buildCsv } from '../src/main/export'

const collections: Collection[] = [{ id: 'c-1', name: '前端开发', order: 0 }]

const record = (over: Partial<JobRecord> = {}): JobRecord => ({
  id: 'r1', captureId: 'cap-1', collectionId: 'c-1', origin: 'extension',
  url: 'https://example.com/job/1', sourceName: 'BOSS直聘', pageTitle: '高级前端工程师',
  capturedAt: '2025-01-01T10:00:00.000Z',
  company: '星野科技', title: '高级前端工程师, 兼架构', jobType: '全职',
  city: '杭州', district: '西湖区', workplace: null,
  salaryRaw: '15-25K·14薪', salaryMin: 15000, salaryMax: 25000, salaryType: 'month',
  salaryMonths: 14, annualMin: 210000, annualMax: 350000,
  experience: '5 年', education: '本科', headcount: 2,
  publishDate: '2024-12-01', deadline: null, skills: ['TypeScript', 'React'],
  description: '负责控制台前端\n以及 SSR', requirements: null, contact: null,
  applyUrl: null, attachmentUrls: [], evidence: { company: '星野科技' },
  confidence: { company: 'high' }, truncated: false, status: 'new', notes: '', tags: [],
  ...over,
})

describe('buildCsv', () => {
  it('带 BOM、首列是目录名、含逗号与换行的单元格被正确转义', () => {
    const { csv } = buildCsv([record()], collections, { includeRawText: false, includeEvidence: false, includeConfidence: false })
    expect(csv.startsWith('\uFEFF目录,公司,岗位')).toBe(true)
    expect(csv).toContain('前端开发,星野科技,"高级前端工程师, 兼架构"')
    expect(csv).toContain('"负责控制台前端\n以及 SSR"')
    expect(csv).toContain('TypeScript / React')
  })

  it('未归类记录目录列为空；正文过期时计入 expired', () => {
    const { csv, expired } = buildCsv(
      [record({ collectionId: null })],
      collections,
      { includeRawText: true, includeEvidence: false, includeConfidence: false, getRawText: () => null },
    )
    expect(csv.split('\r\n')[1].startsWith(',星野科技')).toBe(true)
    expect(expired).toBe(1)
  })
})
