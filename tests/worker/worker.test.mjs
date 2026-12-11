import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import worker from '../../worker/index.mjs'

let lastProviderRequest = null
const json = (res, status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)) }
const mock = createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  lastProviderRequest = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() }
  if (new URL(req.url || '/', 'http://mock').pathname === '/search-ok') return json(res, 200, { results: [{ title: 'Mock result', url: 'https://example.com/mock', snippet: 'Mock snippet text' }] })
  return json(res, 404, { error: 'no mock route' })
})
await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve))
const mockOrigin = `http://127.0.0.1:${mock.address().port}`
test.after(() => { mock.close() })

let ipCounter = 0
function call(path, init = {}, env = {}) {
  const headers = new Headers(init.headers || {})
  if (!headers.has('cf-connecting-ip')) headers.set('cf-connecting-ip', `worker-test-${++ipCounter}`)
  return worker.fetch(new Request(`https://app.example.com${path}`, { ...init, headers }), env)
}
const post = (path, body, env = {}) => call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) }, env)
const isJson = (res) => assert.match(res.headers.get('content-type') || '', /^application\/json/)

test('health returns provider status from worker bindings', async () => {
  const data = await (await call('/api/health')).json()
  assert.equal(data.ok, true)
  assert.equal(data.searchConfigured, true)
  assert.equal(data.apiConfigured, false)
  const configured = await (await call('/api/health', {}, { EXA_API_KEY: 'secret-exa' })).json()
  assert.equal(configured.apiConfigured, true)
  assert.equal(configured.apiProviders.exa.configured, true)
})

test('unknown API paths return JSON 404, never the SPA HTML', async () => {
  const res = await call('/api/definitely-not-real')
  assert.equal(res.status, 404)
  isJson(res)
  assert.equal((await res.json()).error, 'Not found')
})

test('search happy path through the worker matches the frontend contract; missing key is reported, not an outage', async () => {
  const missing = await post('/api/search', { query: 'returns missing key' }, { SEARCH_API_URL: `${mockOrigin}/search-ok` })
  assert.equal(missing.status, 400)
  assert.equal((await missing.json()).code, 'missing_key')

  const env = { SEARCH_API_URL: `${mockOrigin}/search-ok`, TINYFISH_API_KEY: 'server-side-key' }
  const res = await post('/api/search', { query: 'worker search contract', provider: 'tinyfish', count: 3 }, env)
  assert.equal(res.status, 200)
  const data = await res.json()
  assert.equal(data.query, 'worker search contract')
  assert.equal(data.provider, 'tinyfish')
  assert.equal(data.mode, 'api')
  assert.deepEqual(data.results.map((x) => x.id), ['S1'])
  assert.equal(lastProviderRequest.headers['x-api-key'], 'server-side-key')
  assert.ok(!JSON.stringify(data).includes('server-side-key'), 'the key must never echo back')
})

test('extract reads a public page through the worker', async () => {
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('example.com')) {
      return new Response('<html><head><title>Mock Article</title></head><body><p>First paragraph of the mock article.</p></body></html>', { headers: { 'content-type': 'text/html' } })
    }
    return realFetch(url, init)
  }
  try {
    const res = await call(`/api/extract?url=${encodeURIComponent('https://example.com/article')}`)
    assert.equal(res.status, 200)
    const data = await res.json()
    assert.equal(data.title, 'Mock Article')
    assert.match(data.text, /First paragraph/)
  } finally { globalThis.fetch = realFetch }
})

test('sync status reports the memory backend without DATABASE_URL', async () => {
  const res = await call('/api/sync/status')
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { ok: true, backend: 'memory', configured: false, neonConfigured: false, shared: false })
})

test('sync push then pull round-trips through the worker; wrong secret and URL tokens are refused', async () => {
  const id = randomBytes(12).toString('base64url').slice(0, 16).padEnd(16, 'A')
  const secret = randomBytes(33).toString('base64url').slice(0, 43).padEnd(43, 'a')
  const token = `byok1-${id}-${secret}`
  const sealed = { encrypted: Buffer.from(JSON.stringify({ v: 4, storeVersion: 18, settings: { themeMode: 'dark' }, chats: [], workspaces: {}, selectedRevision: {} }), 'utf8').toString('base64') }
  assert.equal((await (await post('/api/sync/push', { token, payload: sealed })).json()).ok, true)
  const pulled = await call('/api/sync/pull', { headers: { authorization: `Bearer ${token}` } })
  assert.equal(pulled.status, 200)
  assert.deepEqual(JSON.parse(Buffer.from((await pulled.json()).payload.encrypted, 'base64').toString('utf8')).settings, { themeMode: 'dark' })
  assert.equal((await call('/api/sync/pull', { headers: { authorization: `Bearer byok1-${id}-${'x'.repeat(43)}` } })).status, 401)
  assert.equal((await call(`/api/sync/pull?token=${encodeURIComponent(token)}`)).status, 401, 'tokens in the URL never reach access logs')
})

test('proxy relays through the Worker for providers without CORS', async () => {
  const res = await call(`/api/proxy?url=${encodeURIComponent(`${mockOrigin}/search-ok`)}`, {}, { PROXY_ALLOWED_HOSTS: '127.0.0.1' })
  assert.equal(res.status, 200)
  assert.equal((await res.json()).results[0].title, 'Mock result')
  assert.equal(lastProviderRequest.url, '/search-ok')
  const refused = await call(`/api/proxy?url=${encodeURIComponent(`${mockOrigin}/search-ok`)}`, {}, { PROXY_ALLOWED_HOSTS: 'openrouter.ai' })
  assert.equal(refused.status, 403)
  assert.equal((await refused.json()).code, 'target_not_allowed')
})

test('non-API requests fall back to the ASSETS binding with hardening headers', async () => {
  const env = { ASSETS: { fetch: async () => new Response('<div id="root"></div>', { headers: { 'content-type': 'text/html; charset=utf-8' } }) } }
  const res = await call('/some/spa/route', {}, env)
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-security-policy') || '', /frame-ancestors 'none'|object-src 'none'/)
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin')
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.match(await res.text(), /id="root"/)
})

test('a missing asset-like path 404s as JSON while extensionless paths get the shell', async () => {
  const env = {
    ASSETS: {
      fetch: async (req) => {
        const path = new URL(req.url).pathname
        if (path === '/index.html') return new Response('<div id="root"></div>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
        return new Response('not found', { status: 404 })
      },
    },
  }
  const asset = await call('/assets/missing.js', {}, env)
  assert.equal(asset.status, 404)
  isJson(asset)
  const route = await call('/some/spa/route', {}, env)
  assert.equal(route.status, 200)
  assert.match(await route.text(), /id="root"/)
})

test('per-IP rate limit eventually answers 429 through the worker', async () => {
  const headers = { 'content-type': 'application/json', 'cf-connecting-ip': 'rate-limit-squad' }
  const env = { SEARCH_API_URL: `${mockOrigin}/search-ok`, TINYFISH_API_KEY: 'server-side-key' }
  for (let i = 0; i < 30; i++) {
    const res = await worker.fetch(new Request('https://app.example.com/api/search', { method: 'POST', headers, body: JSON.stringify({ query: `rate limit ${i}`, provider: 'tinyfish' }) }), env)
    assert.equal(res.status, 200)
  }
  const blocked = await worker.fetch(new Request('https://app.example.com/api/search', { method: 'POST', headers, body: JSON.stringify({ query: 'rate limit final', provider: 'tinyfish' }) }), env)
  assert.equal(blocked.status, 429)
  assert.equal(blocked.headers.get('retry-after'), '60')
})
