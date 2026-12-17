import { afterEach, describe, expect, it, vi } from 'vitest'
import { callModel, noJsonReason, readChatContent } from '../src/main/llm'

const envelope = (content: string, finish = 'stop'): string =>
  JSON.stringify({ id: 'x', choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', content } }] })

describe('readChatContent', () => {
  it('标准响应取出 content 与 finish_reason', () => {
    expect(readChatContent(envelope('{"jobs":[]}'))).toEqual({ content: '{"jobs":[]}', finish: 'stop' })
  })

  it('JSON 模式抹掉的空白 content 原样返回（交给上层判空）', () => {
    const { content, finish } = readChatContent(envelope('   '))
    expect(content.trim()).toBe('')
    expect(finish).toBe('stop')
  })

  it('content 为 null 时退回整段响应，不把 null 当正文', () => {
    const raw = JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: null } }] })
    expect(readChatContent(raw)).toEqual({ content: raw, finish: 'length' })
  })

  it('非标准响应整段当正文', () => {
    expect(readChatContent('not json at all')).toEqual({ content: 'not json at all', finish: '?' })
  })
})

describe('noJsonReason', () => {
  it('空输出时说明 JSON 模式会把跑题内容抹成空格', () => {
    const message = noJsonReason('   ', 'stop')
    expect(message).toContain('模型输出为空')
    expect(message).toContain('finish_reason=stop')
    expect(message).toContain('max_tokens')
  })

  it('有内容时带上开头几句，且不超过 120 字', () => {
    const message = noJsonReason('这是一段解释'.repeat(40), 'stop')
    expect(message).toContain('模型没给 JSON')
    expect(message.length).toBeLessThan(200)
  })
})

const oneJob = JSON.stringify({
  jobs: [
    {
      company: '星野科技', title: '前端工程师', jobType: null, city: null, district: null,
      workplace: null, salaryRaw: null, experience: null, education: null, headcount: null,
      publishDate: null, deadline: null, skills: [], description: null, requirements: null,
      contact: null, applyUrl: null, notes: '', evidence: {},
    },
  ],
})

const config = { baseURL: 'https://api.example.com/v1', apiKey: 'k', modelName: 'm' }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('callModel 的重试', () => {
  it('JSON 模式把跑题内容抹成空格时，第二次不带 response_format 把 JSON 拿回来', async () => {
    const sent: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as Record<string, unknown>
      sent.push(body)
      // 第一次：模型跑题，JSON 模式把内容抹成空格
      if (body.response_format) return new Response(envelope('   '), { status: 200 })
      return new Response(envelope(`好的，结果如下：${oneJob}`), { status: 200 })
    })

    const output = await callModel(config, '星野科技 前端工程师')
    expect(output.jobs[0].company).toBe('星野科技')
    expect(sent).toHaveLength(2)
    expect(sent[0].response_format).toEqual({ type: 'json_object' })
    expect(sent[1].response_format).toBeUndefined()
  })

  it('两次都拿不到 JSON 时，错误里说明 finish_reason 与空输出的原因', async () => {
    vi.stubGlobal('fetch', async () => new Response(envelope('   ', 'length'), { status: 200 }))
    await expect(callModel(config, '文本')).rejects.toThrow(/模型输出为空.*finish_reason=length.*重试/s)
  })
})
