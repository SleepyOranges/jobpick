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
5. 只输出 JSON，不要任何解释文字。

字段：company, title, jobType, city, district, workplace, salaryRaw,
experience, education, headcount, publishDate, deadline, skills[],
description, requirements, contact, applyUrl, notes, evidence{}

输出：{"jobs": [ ... ]}`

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

async function once(config: LlmConfig, text: string): Promise<ModelOutput> {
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
      max_tokens: 2048,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: PROMPT },
        { role: 'user', content: text },
      ],
    }),
    signal: AbortSignal.timeout(120_000),
  })
  const raw = await res.text()
  if (!res.ok) throw new Error(`模型返回 ${res.status}：${raw.slice(0, 300)}`)
  let content = raw
  try {
    const parsed = JSON.parse(raw) as {
      choices?: { message?: { content?: string } }[]
    }
    content = parsed.choices?.[0]?.message?.content ?? raw
  } catch {
    /* 兼容非标准响应 */
  }
  try {
    return parseModelOutput(JSON.parse(content))
  } catch {
    return parseModelOutput(extractJsonObject(content))
  }
}

/** 失败重试 1 次（§6.5），两次都失败再抛。 */
export async function callModel(config: LlmConfig, text: string): Promise<ModelOutput> {
  try {
    return await once(config, text)
  } catch (first) {
    try {
      return await once(config, text)
    } catch (second) {
      throw new Error(`${String(first)} / 重试：${String(second)}`)
    }
  }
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
