import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { Capture as CaptureSchema, type Settings } from '../../lib/schema'
import type { Store } from './store'

export const CONTRACT_VERSION = 1
export const APP_VERSION = '1.0.0'

const MAX_BODY = 2 * 1024 * 1024
const RATE_LIMIT_PER_MINUTE = 60

export interface ServerOptions {
  getSettings: () => Settings
  store: Store
  /** 入队处理（§6.2） */
  onCapture: (captureId: string) => void
  log?: (message: string) => void
}

export interface RunningServer {
  server: Server
  port: number
  close: () => Promise<void>
}

function corsHeaders(origin: string): Record<string, string> {
  // 缺 Allow-Private-Network 的预检会被 Chrome 直接拦掉（§3.5）
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Auth-Token',
    'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  }
}

function isExtensionOrigin(origin: string | undefined): origin is string {
  return !!origin && /^chrome-extension:\/\/[a-p]{32}$/i.test(origin)
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    ...headers,
  })
  res.end(payload)
}

function readBody(req: IncomingMessage, limit: number): Promise<{ ok: true; text: string } | { ok: false; tooLarge: boolean }> {
  return new Promise((resolve) => {
    let size = 0
    const chunks: Buffer[] = []
    let settled = false
    req.on('data', (chunk: Buffer) => {
      if (settled) return
      size += chunk.length
      if (size > limit) {
        settled = true
        // 不缓冲超限内容，但也不掐死连接：让客户端把请求发完再回 413
        chunks.length = 0
        req.resume()
        resolve({ ok: false, tooLarge: true })
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      resolve({ ok: true, text: Buffer.concat(chunks).toString('utf8') })
    })
    req.on('error', () => {
      if (settled) return
      settled = true
      resolve({ ok: false, tooLarge: false })
    })
  })
}

export function createCaptureServer(options: ServerOptions): Server {
  const hits = new Map<string, number[]>()

  const rateLimited = (ip: string): boolean => {
    const now = Date.now()
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000)
    recent.push(now)
    hits.set(ip, recent)
    return recent.length > RATE_LIMIT_PER_MINUTE
  }

  return createServer(async (req, res) => {
    const origin = req.headers.origin
    const cors = isExtensionOrigin(origin) ? corsHeaders(origin) : {}

    // 1. 预检：只回 CORS 头，不鉴权、不落盘
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...corsHeaders(isExtensionOrigin(origin) ? origin : '*'), 'Content-Length': '0' })
      res.end()
      return
    }

    const path = (req.url ?? '/').split('?')[0]

    if (req.method === 'GET' && path === '/api/health') {
      send(res, 200, {
        ok: true,
        appVersion: APP_VERSION,
        contractVersion: CONTRACT_VERSION,
        authRequired: true,
      }, cors)
      return
    }

    // 2. 鉴权：Origin 形态 + Token，缺一即 401
    const settings = options.getSettings()
    const token = req.headers['x-auth-token']
    if (!isExtensionOrigin(origin) || !settings.token || token !== settings.token) {
      send(res, 401, { error: 'unauthorized' }, cors)
      return
    }

    const ip = req.socket.remoteAddress ?? 'local'
    if (rateLimited(ip)) {
      send(res, 429, { error: 'rate_limited' }, cors)
      return
    }

    if (req.method === 'GET' && path === '/api/collections') {
      // 只给扩展建菜单用：id / name / order，计数是桌面端自己算的（§3.8）
      const collections = options.store.getCollections().map((c) => ({ id: c.id, name: c.name, order: c.order }))
      send(res, 200, { collections }, cors)
      return
    }

    if (req.method === 'POST' && path === '/api/captures') {
      if (Number(req.headers['content-length'] ?? 0) > MAX_BODY) {
        send(res, 413, { error: 'payload_too_large' }, cors)
        return
      }
      const body = await readBody(req, MAX_BODY)
      if (!body.ok) {
        send(res, body.tooLarge ? 413 : 400, { error: body.tooLarge ? 'payload_too_large' : 'invalid_payload' }, cors)
        return
      }
      let json: unknown
      try {
        json = JSON.parse(body.text)
      } catch {
        send(res, 400, { error: 'invalid_payload', detail: '不是合法 JSON' }, cors)
        return
      }
      const parsed = CaptureSchema.safeParse(json)
      if (!parsed.success) {
        send(res, 400, { error: 'invalid_payload', detail: parsed.error.issues[0]?.message ?? '' }, cors)
        return
      }
      const capture = parsed.data
      if (!capture.rawText && !capture.jsonLd) {
        send(res, 400, { error: 'invalid_payload', detail: 'rawText 与 jsonLd 不能都为空' }, cors)
        return
      }
      if (JSON.stringify(capture.jsonLd ?? null).length > 100 * 1024) {
        send(res, 400, { error: 'invalid_payload', detail: 'jsonLd 过大' }, cors)
        return
      }
      if (options.store.getCapture(capture.id)) {
        send(res, 202, { accepted: true, captureId: capture.id, duplicate: true }, cors)
        return
      }
      // 目录已被删：静默落到未归类，不丢这次采集（§3.4 第 7 步）
      if (!options.store.hasCollection(capture.collectionId)) capture.collectionId = null

      options.store.appendCapture(capture)
      options.onCapture(capture.id)
      send(res, 202, { accepted: true, captureId: capture.id, duplicate: false }, cors)
      return
    }

    send(res, 404, { error: 'not_found' }, cors)
  })
}

export function startServer(options: ServerOptions, port: number, host = '127.0.0.1'): Promise<RunningServer> {
  const server = createCaptureServer(options)
  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') reject(new Error(`端口 ${port} 被占用，请在设置页换一个端口`))
      else reject(error)
    })
    server.listen(port, host, () => {
      const address = server.address()
      const actual = typeof address === 'object' && address ? address.port : port
      options.log?.(`采集服务运行中 · ${host}:${actual}`)
      resolve({
        server,
        port: actual,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done())
          }),
      })
    })
  })
}
