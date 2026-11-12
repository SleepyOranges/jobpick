import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CONTRACT_VERSION, startServer, type RunningServer } from '../src/main/server'
import { Store } from '../src/main/store'

const TOKEN = 'test-token-0123456789'
const ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
const OTHER_ORIGIN = 'https://evil.example.com'

let server: RunningServer
let store: Store
let dir: string
let base = ''

function capture(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: crypto.randomUUID(),
    contractVersion: CONTRACT_VERSION,
    collectionId: null,
    client: { name: 'jobpick-ext', version: '1.0.0' },
    capturedAt: new Date().toISOString(),
    url: 'https://example.com/job/1',
    pageTitle: '高级前端工程师',
    sourceName: 'example.com',
    rawText: '高级前端工程师，杭州，15-25K，负责控制台前端开发。',
    truncated: false,
    jsonLd: null,
    meta: {},
    attachments: [],
    ...over,
  }
}

function post(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${base}/api/captures`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Auth-Token': TOKEN, Origin: ORIGIN, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

beforeAll(async () => {
  dir = mkdtempSync(join(process.cwd(), 'test', '.tmp-'))
  store = new Store(dir)
  store.load()
  server = await startServer(
    {
      getSettings: () => ({
        port: 0, token: TOKEN, baseURL: '', modelName: '',
        retainCaptureDays: 180, textBudget: 12_000, enableJsonLd: true,
      }),
      store,
      onCapture: () => undefined,
    },
    0,
  )
  base = `http://127.0.0.1:${server.port}`
})

afterAll(async () => {
  await server.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('契约 §3.4', () => {
  it('OPTIONS 预检带全部 CORS 头（含 Allow-Private-Network）', async () => {
    const res = await fetch(`${base}/api/captures`, { method: 'OPTIONS', headers: { Origin: ORIGIN } })
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-private-network')).toBe('true')
    expect(res.headers.get('access-control-allow-headers')).toContain('X-Auth-Token')
    expect(res.headers.get('access-control-allow-methods')).toContain('POST')
  })

  it('health 无需鉴权', async () => {
    const res = await fetch(`${base}/api/health`)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, contractVersion: CONTRACT_VERSION, authRequired: true })
  })

  it('无 token 401', async () => {
    const res = await post(capture(), { 'X-Auth-Token': '' })
    expect(res.status).toBe(401)
  })

  it('Origin 不是扩展时 401', async () => {
    const res = await post(capture(), { Origin: OTHER_ORIGIN })
    expect(res.status).toBe(401)
  })

  it('正常提交 202 并落 captures.jsonl', async () => {
    const body = capture()
    const res = await post(body)
    expect(res.status).toBe(202)
    expect(await res.json()).toMatchObject({ accepted: true, duplicate: false, captureId: body.id })
    const lines = readFileSync(join(dir, 'captures.jsonl'), 'utf8').trim().split('\n')
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0]).id).toBe(body.id)
  })

  it('同 id 重发 202 duplicate', async () => {
    const body = capture()
    await post(body)
    const res = await post(body)
    expect(res.status).toBe(202)
    expect(await res.json()).toMatchObject({ duplicate: true })
  })

  it('未知 collectionId 静默落未归类，仍 202', async () => {
    const body = capture({ collectionId: 'c-已删除' })
    const res = await post(body)
    expect(res.status).toBe(202)
    expect(store.getCapture(String(body.id))?.collectionId).toBeNull()
  })

  it('非法 JSON 与空正文都 400', async () => {
    expect((await post('{oops')).status).toBe(400)
    expect((await post(capture({ rawText: '', jsonLd: null }))).status).toBe(400)
    expect((await post({ id: 'not-a-uuid' })).status).toBe(400)
  })

  it('超 2MB 413', async () => {
    const res = await post(capture({ rawText: 'x'.repeat(2_100_000) }))
    expect(res.status).toBe(413)
  })

  it('collections 需鉴权，且只返回 id/name/order', async () => {
    store.createCollection('前端开发')
    const unauth = await fetch(`${base}/api/collections`, { headers: { Origin: ORIGIN } })
    expect(unauth.status).toBe(401)
    const res = await fetch(`${base}/api/collections`, { headers: { Origin: ORIGIN, 'X-Auth-Token': TOKEN } })
    const body = (await res.json()) as { collections: Record<string, unknown>[] }
    expect(body.collections).toHaveLength(1)
    expect(Object.keys(body.collections[0]).sort()).toEqual(['id', 'name', 'order'])
  })
})
