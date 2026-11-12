/**
 * 注入页面的采集函数（§5.3）。
 *
 * 注意：collectFromPage 会被 chrome.scripting.executeScript({ func }) 序列化后
 * 单独注入到页面上下文执行，模块作用域里的任何绑定都拿不到。所以所有常量、
 * 辅助函数必须写在函数体内部，返回值只能是可结构化克隆的纯数据。
 *
 * 依赖：vendor/readability.js 先由 sw.js 以 files 方式注入到同一个 world，
 * 这里通过 globalThis.Readability 取到。取不到就退化为 document.body.innerText。
 * 返回值视为不可信内容：全部截断，不 eval、不 innerHTML。
 */

export async function collectFromPage() {
  const MAX_TEXT = 200_000 // 正文上限（§4.1）
  const MAX_JSONLD_CHARS = 100_000 // jsonLd 序列化后上限
  const MAX_ATTACHMENTS = 20
  const MAX_TITLE = 300
  const MAX_META = 1000
  const MAX_LINK = 2048
  const MAX_CLICKS = 60
  const MAX_LD_SCRIPTS = 30
  const EXPAND_RE = /展开(全文|更多|详情)|显示全部|更多详情|查看完整/

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  /** §5.3 normalize：换 \u00a0、压行内空格、连续空行压成一个空行、去首尾空白。 */
  const normalize = (input) => {
    const text = typeof input === 'string' ? input : String(input == null ? '' : input)
    return text
      .replace(/\r\n?/g, '\n')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t\u3000]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }

  /** 展开「展开全文 / 更多」这类折叠内容；不点会导航离开当前页的链接。 */
  const expandCollapsed = () => {
    const nodes = document.querySelectorAll('a,button,[role="button"],summary')
    let clicked = 0
    for (const el of nodes) {
      if (clicked >= MAX_CLICKS) break
      const label = (el.textContent || '').trim()
      if (!label || label.length > 40 || !EXPAND_RE.test(label)) continue
      if (el.disabled) continue
      if (el.tagName.toLowerCase() === 'a') {
        const href = el.getAttribute('href') || ''
        if (href && !href.startsWith('#') && !/^javascript:/i.test(href)) {
          // 同文档锚点之外一律不点：采集中途跳走会拿到空正文
          try {
            const target = new URL(href, location.href)
            if (target.href.split('#')[0] !== location.href.split('#')[0]) continue
          } catch {
            continue
          }
        }
      }
      try {
        el.click()
        clicked += 1
      } catch {
        // 个别元素 click() 会抛，忽略即可
      }
    }
    return clicked
  }

  const typeMatchesJobPosting = (node) => {
    const type = node['@type']
    const types = Array.isArray(type) ? type : [type]
    return types.some((t) => typeof t === 'string' && t.toLowerCase() === 'jobposting')
  }

  /** 展开 @graph / 数组，深度兜底防止病态结构递归。 */
  const findJobPosting = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 6) return null
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = findJobPosting(item, depth + 1)
        if (hit) return hit
      }
      return null
    }
    if (typeMatchesJobPosting(node)) return node
    if (node['@graph']) {
      const hit = findJobPosting(node['@graph'], depth + 1)
      if (hit) return hit
    }
    if (Array.isArray(node.itemListElement)) {
      const hit = findJobPosting(node.itemListElement, depth + 1)
      if (hit) return hit
    }
    return null
  }

  /** 遍历 script[type=application/ld+json]：parse 容错，取首个 JobPosting。 */
  const findJobPostingJsonLd = () => {
    const scripts = document.querySelectorAll('script[type="application/ld+json"]')
    let seen = 0
    for (const script of scripts) {
      if (seen >= MAX_LD_SCRIPTS) break
      seen += 1
      const raw = script.textContent || ''
      if (!raw.trim()) continue
      let parsed = null
      try {
        parsed = JSON.parse(raw)
      } catch {
        continue // 容错：这条坏了就看下一条
      }
      const hit = findJobPosting(parsed, 0)
      if (hit) return hit
    }
    return null
  }

  /** jsonLd 序列化后 ≤ 100KB：超了先精简（丢掉超长字符串），再不行就整体放弃。 */
  const fitJsonLd = (node) => {
    if (!node || typeof node !== 'object') return null
    let serialized = ''
    try {
      serialized = JSON.stringify(node)
    } catch {
      return null
    }
    if (serialized.length <= MAX_JSONLD_CHARS) return node

    const slim = {}
    for (const key of Object.keys(node)) {
      if (key.length > 64) continue
      const value = node[key]
      if (typeof value === 'string') {
        if (value.length <= 4000) slim[key] = value
      } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
        slim[key] = value
      }
    }
    try {
      if (JSON.stringify(slim).length <= MAX_JSONLD_CHARS) return slim
    } catch {
      // 落到放弃
    }
    return null
  }

  const pickMeta = () => {
    const read = (selectors) => {
      for (const selector of selectors) {
        let el = null
        try {
          el = document.querySelector(selector)
        } catch {
          continue
        }
        const value = el && el.getAttribute('content')
        if (value && value.trim()) return value.trim().slice(0, MAX_META)
      }
      return ''
    }
    return {
      ogTitle: read([
        'meta[property="og:title"]',
        'meta[name="og:title"]',
        'meta[name="twitter:title"]',
      ]),
      description: read([
        'meta[property="og:description"]',
        'meta[name="description"]',
        'meta[name="twitter:description"]',
      ]),
      siteName: read(['meta[property="og:site_name"]', 'meta[name="application-name"]']),
    }
  }

  /** 附件链接：href 的 pathname 匹配 /\.(xlsx?|pdf|docx?|zip)$/i，绝对化后去重。 */
  const findAttachmentLinks = () => {
    const pattern = /\.(xlsx?|pdf|docx?|zip)$/i
    const out = []
    const seen = new Set()
    for (const a of document.querySelectorAll('a[href]')) {
      if (out.length >= MAX_ATTACHMENTS) break
      const raw = a.getAttribute('href') || ''
      if (!raw || raw.startsWith('#')) continue
      if (/^(javascript|mailto|tel|data|blob):/i.test(raw)) continue
      let url = null
      try {
        url = new URL(raw, location.href)
      } catch {
        continue
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue
      if (!pattern.test(url.pathname)) continue
      const href = url.href.slice(0, MAX_LINK)
      if (seen.has(href)) continue
      seen.add(href)
      out.push(href)
    }
    return out
  }

  // 1) 先点开折叠内容，等约 300ms 让 DOM 稳定
  if (expandCollapsed() > 0) await sleep(300)

  // 2) JSON-LD 快路径
  const jsonLd = fitJsonLd(findJobPostingJsonLd())

  // 3) 正文：复制一份文档，只在 clone 上删节点（§10：别动活页面）
  const clone = document.cloneNode(true)
  clone
    .querySelectorAll('script,style,nav,footer,aside,iframe,form,button,noscript')
    .forEach((node) => node.remove())

  let text = ''
  try {
    const Ctor = typeof globalThis.Readability === 'function' ? globalThis.Readability : null
    if (Ctor) {
      const article = new Ctor(clone).parse()
      text = article && typeof article.textContent === 'string' ? article.textContent : ''
    }
  } catch {
    text = ''
  }
  if (text.length < 200) {
    try {
      text = (document.body && document.body.innerText) || ''
    } catch {
      text = ''
    }
  }

  const normalized = normalize(text)

  return {
    url: location.href,
    pageTitle: (document.title || '').slice(0, MAX_TITLE),
    sourceName: (location.hostname || '').slice(0, 200),
    rawText: normalized.slice(0, MAX_TEXT),
    truncated: normalized.length > MAX_TEXT,
    jsonLd,
    meta: pickMeta(),
    attachments: findAttachmentLinks(),
  }
}
