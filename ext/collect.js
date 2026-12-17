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
  /** 招聘正文的常见小节标题：Readability 只留一个内容区，靠这些标题判断它是不是丢了块。 */
  const JOB_SECTIONS = [
    '工作职责', '岗位职责', '职位描述', '工作内容',
    '任职要求', '任职资格', '岗位要求', '职位要求', '招聘要求', '任职条件',
  ]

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

  /** 正文里已经有的块就别再加；比较时抹掉空白，避免「同一段文字多个空格」判成新内容。 */
  const pickFrame = (blocks, bodyText) => {
    const haystack = String(bodyText || '').replace(/\s+/g, '')
    for (const block of blocks) {
      const squashed = String(block || '').replace(/\s+/g, '')
      if (squashed && !haystack.includes(squashed)) return block
    }
    return ''
  }

  /**
   * Readability 还会把「岗位名 + 信息栏」整块当边栏切掉（海康那条只剩职责/要求，
   * 岗位名、城市、招聘人数、学历、发布时间全丢），公司名则只写在页脚版权行里。
   * 这两块是岗位页的信息主干，各捞一小段补回来；正文里已经有的就不重复加。
   */
  const findFrame = (bodyText) => {
    const pageTitle = (document.title || '').trim()
    const headers = []
    const footers = []

    /** 第一个「职位描述 / 任职要求」这类小节标题节点。 */
    const sectionNode = () => {
      for (const node of document.querySelectorAll('h1,h2,h3,h4,h5,strong,b,div,span,p')) {
        const label = (node.innerText || '').trim()
        if (label.length > 12) continue
        if (JOB_SECTIONS.some((title) => label === title)) return node
      }
      return null
    }

    const commonAncestor = (a, b) => {
      const chain = new Set()
      let node = a
      while (node) {
        chain.add(node)
        node = node.parentElement
      }
      node = b
      while (node) {
        if (chain.has(node)) return node
        node = node.parentElement
      }
      return null
    }

    // 标题块 1：挑一个能对上 document.title 的 h1~h3，连同它那一小块父容器（一般还带城市/人数/日期）
    const headings = document.querySelectorAll('h1,h2,h3')
    const onlyH1 = document.querySelectorAll('h1').length === 1
    let seen = 0
    for (const heading of headings) {
      if (seen >= 10) break
      seen += 1
      const label = (heading.innerText || '').trim()
      if (label.length < 4 || label.length > 80) continue
      const matchesTitle = pageTitle && pageTitle.includes(label)
      if (!matchesTitle && !(heading.tagName === 'H1' && onlyH1)) continue
      const holder = heading.parentElement
      // 父容器里挂着一堆链接的，是导航/菜单（「校园招聘详情」这类站点标题会命中它们），不是标题栏
      if (holder && holder.querySelectorAll('a').length >= 3) continue
      const block = holder ? (holder.innerText || '').trim() : ''
      headers.push(block.length > label.length && block.length <= 300 ? block : label)
      break
    }

    // 标题块 2：岗位名不是 heading 的站点（海康 campus 用 div.content-right-title）退一步找：
    // 小节标题之前、class/id 带 title/name 的短文本里挑一个，再取「它 → 小节」之间那段
    // （一般就是岗位名 + 工作地点/招聘人数/职位类型）。
    // 挑谁（两个信号，都按常见结构定）：
    //   1. 与小节共享的容器越贴近正文越好（anchor 往上走到共同祖先的层数越少）。站点页眉里的
    //      「校园招聘」这类大字块在更外层容器里，去掉它才轮得到岗位名。
    //   2. 同一层容器里比字号。岗位名通常是标题栏里最大的那行（网易社招 32px，信息栏标签 14px）；
    //      只看「离小节最近」的话，信息栏的「工作年限/学历」更贴近正文，会把标题栏顶掉——
    //      网易那条就只剩一行「工作年限 0-3年」，岗位名、城市、发布时间、人数、学历全丢。
    // 两个信号都打平时取 DOM 里更靠后的一个（原来的行为，海康 campus 不变）。
    const anchor = sectionNode()
    if (anchor) {
      let titleNode = null
      let titleGap = Number.POSITIVE_INFINITY
      let titleSize = -1
      for (const node of document.querySelectorAll('[class*="title" i],[class*="name" i],[id*="title" i]')) {
        const label = (node.innerText || '').trim()
        if (label.length < 4 || label.length > 60) continue
        if (/[。；;]$/.test(label)) continue
        if (JOB_SECTIONS.some((section) => label.includes(section))) continue
        if (!(anchor.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING)) continue
        const holder = commonAncestor(node, anchor)
        let gap = 0
        for (let up = anchor; up && up !== holder; up = up.parentElement) gap += 1
        if (!holder) gap = Number.POSITIVE_INFINITY
        if (gap > titleGap) continue // 层数已经输了，不必再读样式
        let size = 0
        try {
          size = parseFloat(getComputedStyle(node).fontSize) || 0
        } catch {
          size = 0 // 隐藏或已摘下的节点拿不到样式，当最小字号处理
        }
        if (gap === titleGap && size < titleSize) continue
        titleNode = node
        titleGap = gap
        titleSize = size
      }
      if (titleNode) {
        const label = (titleNode.innerText || '').trim()
        const holder = commonAncestor(titleNode, anchor)
        const whole = holder ? holder.innerText || '' : label
        const from = whole.indexOf(label)
        const to = from >= 0 ? whole.indexOf((anchor.innerText || '').trim(), from + label.length) : -1
        const block = to > from ? whole.slice(from, to).trim() : label
        headers.push(block && block.length <= 300 ? block : label)
      }
    }

    // 页脚：公司主体通常只出现在版权行；弹层 footer 一类没有版权字样，靠正则滤掉
    for (const node of document.querySelectorAll('[class*="footer"],[class*="copyright"],footer')) {
      const label = (node.innerText || '').trim()
      if (!label || label.length > 300) continue
      if (!/©|版权|copyright|ICP/i.test(label)) continue
      footers.push(label)
      break
    }

    return {
      // 比较前把空白抹掉：同一个导航块在 innerText 里多几个空格，直接 includes 就判不出来
      header: pickFrame(headers, bodyText),
      footer: pickFrame(footers, bodyText),
    }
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

  // 整页可见正文，Readability 丢块时用它兜底
  let whole = ''
  try {
    whole = (document.body && document.body.innerText) || ''
  } catch {
    whole = ''
  }

  // Readability 只留一个内容区：招聘详情页常把「工作职责 / 任职资格」做成两个兄弟块，
  // 它只会挑中其中一个。抽出来的那半页又常常超过下面 200 字符的兜底门槛，于是一声不响地
  // 只存下半页（途牛那条：236 字符，只有任职资格，工作职责整段没了）。带小节的页面宁可多几条
  // 导航噪声，也不能少半页正文。
  if (text && JOB_SECTIONS.some((title) => whole.includes(title) && !text.includes(title))) {
    text = whole
  }
  if (text.length < 200) text = whole

  // 4) 标题块与页脚：Readability 删掉的那两块里装着岗位名、城市、人数、学历、日期和公司
  const frame = findFrame(text)
  if (frame.header) text = `${frame.header}\n${text}`
  if (frame.footer) text = `${text}\n${frame.footer}`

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
