export type Verdict = 'high' | 'low'

/** evidence 回溯（§6.6）：引文必须能在正文里找到。 */
export function normalizeForMatch(value: string): string {
  return value
    .replace(/[\s\u00a0]+/g, '')
    .replace(/[，。、；：""''“”‘’（）()【】\[\]·—\-…]/g, '')
    .toLowerCase()
}

export function verify(evidence: Record<string, string>, rawText: string): Record<string, Verdict> {
  const hay = normalizeForMatch(rawText ?? '')
  const out: Record<string, Verdict> = {}
  for (const [field, quote] of Object.entries(evidence ?? {})) {
    if (!quote || quote.length < 4) {
      out[field] = 'low'
      continue
    }
    out[field] = hay.includes(normalizeForMatch(quote)) ? 'high' : 'low'
  }
  return out
}
