import { type ModelOutput, parseModelOutput } from '../../lib/schema'

export interface LlmConfig {
  baseURL: string
  apiKey: string
  modelName: string
}

const KEYWORDS = /薪资|待遇|招聘|岗位|职责|任职|要求|条件|报名|截止|投递|联系|学历|经验/

export const PROMPT = `你是招聘信息结构化抽取器。输入是一个网页的正文纯文本，输出严格 JSON。

规则：
1. 只抽取文本中明确出现的信息。找不到的字段填 null，不要推测、不要用常识补全。
2. 每个非 null 字段必须在 evidence 中给出原文片段：从输入文本原样复制，10~60 字，不要改写。
3. 若一页包含多个可分离的岗位，按岗位输出多条；无法分离则合并为一条，并在 notes 说明。
4. salaryRaw 保留原文，不要自行换算数值。
5. description 与 requirements 照抄原文的分条结构，每一条单独一行，不要压成一段。
6. 只输出一个 JSON 对象，不要解释文字，不要用代码块包起来。
7. 输入开头的「页面标题 / 站点名称 / 页面简介」是页面元信息，和正文一样算文本：公司名只写在标题里时（如「测试开发实习生 - 小米实习生招聘」），company 填标题里的品牌（小米），evidence 抄这段标题原文。
8. BOSS直聘、猎聘、智联招聘、前程无忧、拉勾这类招聘平台不是公司，别把平台名填进 company。

字段：company, title, jobType, city, district, workplace, salaryRaw,
experience, education, headcount, publishDate, deadline, skills[],
description, requirements, contact, applyUrl, notes, evidence{}

输出样例（结构照这个来，值换成文本里的；找不到的填 null）：
{"jobs":[{"company":"某某科技","title":"高级前端工程师","jobType":"全职","city":"上海","district":"浦东新区","workplace":null,"salaryRaw":"25-40K·14薪","experience":"3-5年","education":"本科","headcount":2,"publishDate":"2025-03-11","deadline":null,"skills":["Vue","TypeScript"],"description":"1、负责控制台前端开发。","requirements":"1、本科及以上学历。","contact":null,"applyUrl":"https://example.com/job/1","notes":"","evidence":{"company":"某某科技","title":"高级前端工程师","city":"上海","salaryRaw":"25-40K·14薪"}}]}`

/** §6.4 截断：含关键词的段落优先，直到预算用尽。 */
export function truncateForModel(rawText: string, budget: number): { text: string; truncated: boolean } {
  if (rawText.length <= budget) return { text: rawText, truncated: false }
  const paragraphs = rawText
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
  const hot = paragraphs.filter((p) => KEYWORDS.test(p))
  const rest = paragraphs.filter((p) => !KEYWORDS.test(p))
  const picked: string[] = []
  let used = 0
  for (const paragraph of [...hot, ...rest]) {
    const cost = paragraph.length + 1
    if (used + cost > budget) continue
    picked.push(paragraph)
    used += cost
  }
  return { text: picked.join('\n').slice(0, budget), truncated: true }
}

/** 非严格 JSON 模式兜底：提取首个配平的花括号块（§6.5）。 */
export function extractJsonObject(text: string): unknown {
  const start = text.indexOf('{')
  if (start < 0) throw new Error('模型输出中没有 JSON')
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i += 1) {
    const char = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return JSON.parse(text.slice(start, i + 1))
    }
  }
  throw new Error('模型输出的 JSON 不完整')
}

function endpoint(baseURL: string): string {
  const base = baseURL.trim().replace(/\/+$/, '')
  return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`
}

/**
 * 从 chat/completions 的响应里取出正文与结束原因。
 *
 * 注意 content 可能是「一堆空格」：JSON Output 模式下，模型写出非 JSON 内容会被 API
 * 整体替换成空格（官方文档明说 finish_reason 仍可能是 stop），看起来就像空输出。
 */
export function readChatContent(raw: string): { content: string; finish: string } {
  try {
    const parsed = JSON.parse(raw) as {
      choices?: { message?: { content?: string | null }; finish_reason?: string }[]
    }
    const choice = parsed.choices?.[0]
    const content = choice?.message?.content
    if (typeof content === 'string') return { content, finish: String(choice?.finish_reason ?? '?') }
    return { content: raw, finish: String(choice?.finish_reason ?? '?') }
  } catch {
    return { content: raw, finish: '?' } // 非标准响应：整段当正文
  }
}

/** 没有 JSON 时的错误说明：把 finish_reason 与模型开头几句带上，别再只说「没有 JSON」。 */
export function noJsonReason(content: string, finish: string): string {
  const text = content.replace(/\s+/g, ' ').trim()
  if (!text) {
    return `模型输出为空（finish_reason=${finish}）：JSON 模式下模型跑题时 API 会把内容抹成空格，重试一般能过；总是这样就把 max_tokens 调大，或换个模型`
  }
  return `模型没给 JSON（finish_reason=${finish}）：${text.slice(0, 120)}`
}

async function once(config: LlmConfig, text: string, plain = false): Promise<ModelOutput> {
  return parseModelOutput(await chatJsonOnce(config, PROMPT, text, plain))
}

/**
 * 取一次 chat/completions 的 JSON：任何 prompt 都能复用这一段（抽取与匹配各一套提示词）。
 * 非 JSON 模式下再从解释文字里捞首个配平的花括号（§6.5）。
 */
export async function chatJsonOnce(
  config: LlmConfig,
  system: string,
  user: string,
  plain = false,
  maxTokens = 4096,
): Promise<unknown> {
  if (!config.baseURL.trim()) throw new Error('还没有配置模型 Base URL（设置页）')
  if (!config.modelName.trim()) throw new Error('还没有配置模型名（设置页）')
  const res = await fetch(endpoint(config.baseURL), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.modelName,
      temperature: 0,
      max_tokens: maxTokens,
      // 第二次不带 JSON 模式：那一轮是模型跑题，硬要 JSON 只会再被抹成空格
      ...(plain ? {} : { response_format: { type: 'json_object' } }),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: plain ? `${user}\n\n只输出一个 JSON 对象，不要任何解释。` : user },
      ],
    }),
    signal: AbortSignal.timeout(120_000),
  })
  const raw = await res.text()
  if (!res.ok) throw new Error(`模型返回 ${res.status}：${raw.slice(0, 300)}`)

  const { content, finish } = readChatContent(raw)
  if (!content.includes('{')) throw new Error(noJsonReason(content, finish))
  // 先按整段 JSON 解析，坏了再从解释文字里捞花括号；两条路都走完才交给调用方校验，
  // 免得字段类型不对时又白解析一遍、还把真正的报错盖掉
  try {
    return JSON.parse(content)
  } catch {
    return extractJsonObject(content)
  }
}

/**
 * 失败重试 1 次（§6.5），两次都失败再抛。
 * 两次不能用同样的参数：JSON 模式下同样的输入大概率得到同样的空输出。
 */
export async function retryOnce<T>(run: (plain: boolean) => Promise<T>): Promise<T> {
  try {
    return await run(false)
  } catch (first) {
    try {
      return await run(true)
    } catch (second) {
      throw new Error(`${String(first)} / 重试：${String(second)}`)
    }
  }
}

export async function callModel(config: LlmConfig, text: string): Promise<ModelOutput> {
  return retryOnce((plain) => once(config, text, plain))
}

export async function testModelConnection(config: LlmConfig): Promise<{ ok: boolean; message: string }> {
  if (!config.baseURL.trim()) return { ok: false, message: 'Base URL 为空' }
  try {
    const res = await fetch(endpoint(config.baseURL).replace(/\/chat\/completions$/, '/models'), {
      headers: { Authorization: `Bearer ${config.apiKey}` },
      signal: AbortSignal.timeout(10_000),
    })
    return res.ok
      ? { ok: true, message: `连接正常（${res.status}）` }
      : { ok: false, message: `HTTP ${res.status}` }
  } catch (error) {
    return { ok: false, message: String(error) }
  }
}
