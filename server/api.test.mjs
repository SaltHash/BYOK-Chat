import test from 'node:test'
import assert from 'node:assert/strict'
import { apiRoute, overRateLimit, bumpRateLimit, overByteBudget, bumpByteBudget, SYNC_BYTE_BUDGET, SHARE_BYTE_BUDGET, searchFailureBody, searchFailureStatus, syncFailureResult } from './api.mjs'

test('apiRoute hands non-API paths back to the host and answers API 404s as JSON', async () => {
  const req = (url, method = 'GET') => ({ method, url, headers: {} })
  assert.equal(await apiRoute(req('/index.html')), null)
  assert.equal(await apiRoute(req('/apiary')), null)
  const unknown = await apiRoute(req('/api/nope'))
  assert.equal(unknown.status, 404)
  assert.equal(unknown.body.error, 'Not found')
  const bare = await apiRoute(req('/api'))
  assert.equal(bare.status, 404)
})

test('HEAD mirrors the GET route without a body', async () => {
  const req = (method) => ({ method, url: '/api/health', headers: {} })
  const head = await apiRoute(req('HEAD'), {})
  assert.equal(head.status, 200)
  assert.equal(head.body, null)
  const get = await apiRoute(req('GET'), {})
  assert.equal(get.status, 200)
  assert.ok(get.body && typeof get.body === 'object')
})

test('rate limiting slides instead of resetting on a fixed window', () => {
  const bucket = new Map()
  const start = 1_000_000
  for (let i = 0; i < 30; i++) bumpRateLimit(bucket, 'a', start + i)
  assert.equal(overRateLimit(bucket, 'a', start + 30), true)
  assert.equal(overRateLimit(bucket, 'b', start + 30), false)
  // The earliest hits fall out of the window hit by hit.
  assert.equal(overRateLimit(bucket, 'a', start + 60_001), false)
})

test('per-IP byte budgets cap total stored bytes per minute (F10)', () => {
  const bucket = new Map()
  const start = 2_000_000
  const ip = '203.0.113.7'
  // Sync: four 8 MB pushes fit the 32 MB budget; a fifth is over.
  for (let i = 0; i < 4; i++) {
    assert.equal(overByteBudget(bucket, ip, start + i, 8_000_000, SYNC_BYTE_BUDGET), false)
    bumpByteBudget(bucket, ip, start + i, 8_000_000)
  }
  assert.equal(overByteBudget(bucket, ip, start + 5, 8_000_000, SYNC_BYTE_BUDGET), true)
  // Another IP has its own budget, and the window slides it away.
  assert.equal(overByteBudget(bucket, '203.0.113.8', start + 5, 8_000_000, SYNC_BYTE_BUDGET), false)
  assert.equal(overByteBudget(bucket, ip, start + 60_001, 8_000_000, SYNC_BYTE_BUDGET), false)
  // Share budget is smaller, matching the 1.2 MB body cap.
  assert.ok(SHARE_BYTE_BUDGET < SYNC_BYTE_BUDGET)
  assert.ok(SHARE_BYTE_BUDGET >= 10 * 1_200_000)
})

test('an unreadable page answers 422 instead of 502', async () => {
  const fetchFn = async () => { const e = Error('The page had no readable text.'); e.code = 'empty'; throw e }
  const result = await apiRoute({ method: 'GET', url: '/api/extract?url=https%3A%2F%2Fexample.com%2Fx', headers: {} }, {}, { fetchFn })
  assert.equal(result.status, 422)
  assert.equal(result.body.code, 'empty')
  assert.equal(result.body.retryable, false)
})

test('search failures map to stable codes and statuses', () => {
  assert.equal(searchFailureStatus({ code: 'missing_key' }), 400)
  assert.equal(searchFailureStatus({ code: 'missing_zone' }), 400)
  assert.equal(searchFailureStatus({ code: 'rate_limited' }), 429)
  assert.equal(searchFailureStatus({ code: 'timeout' }), 503)
  assert.equal(searchFailureStatus({ code: 'network' }), 503)
  assert.equal(searchFailureStatus({ code: 'upstream_unavailable' }), 503)
  assert.equal(searchFailureStatus({ code: 'upstream_auth', status: 401 }), 502)
  assert.equal(searchFailureStatus({ status: 500 }), 502)
  assert.equal(searchFailureStatus({ message: 'API key is missing' }), 400)
  assert.equal(searchFailureStatus({}), 502)
  const body = searchFailureBody({ code: 'upstream_auth', message: 'bad key', status: 401 }, 'exa')
  assert.equal(body.provider, 'exa')
  assert.equal(body.retryable, false)
  const missing = searchFailureBody({ code: 'missing_key', message: 'no key' }, 'exa')
  assert.equal(missing.retryable, false)
  assert.equal(searchFailureBody({ code: 'timeout', message: 'slow' }, 'exa').retryable, true)
})

test('sync failures keep client errors but never leak backend internals', () => {
  const badToken = syncFailureResult({ status: 401, code: 'bad_token', message: 'Unknown or incorrect sync token.' })
  assert.equal(badToken.status, 401)
  assert.equal(badToken.body.code, 'bad_token')
  assert.match(badToken.body.error, /Unknown or incorrect sync token/)
  const tooLarge = syncFailureResult({ status: 413, code: 'too_large', message: 'Sync payload is too large (8 MB limit).' })
  assert.equal(tooLarge.status, 413)
  const driver = syncFailureResult(new Error('connection to postgres://user:secret@db.example/neon failed'))
  assert.equal(driver.status, 503)
  assert.equal(driver.body.code, 'sync_unavailable')
  assert.ok(!JSON.stringify(driver.body).includes('secret'))
  const coded = syncFailureResult(Object.assign(Error('Sync database is unavailable'), { status: 503, code: 'sync_unavailable' }))
  assert.equal(coded.status, 503)
  assert.equal(coded.body.code, 'sync_unavailable')
})

test('the reader route reads a page through the selected reader API', async () => {
  let seen = null
  const fetchFn = async (url, init) => {
    seen = { url: String(url), body: init?.body ? JSON.parse(init.body) : null, headers: init?.headers ?? {} }
    return new Response(JSON.stringify({ data: { markdown: 'reader text', metadata: { title: 'Reader Page' } } }), { headers: { 'content-type': 'application/json' } })
  }
  const req = { method: 'POST', url: '/api/reader', headers: {}, text: async () => JSON.stringify({ url: 'https://example.com/a', provider: 'firecrawl', apiKey: 'k', maxChars: 5000 }) }
  const result = await apiRoute(req, {}, { fetchFn })
  assert.equal(result.status, 200)
  assert.equal(result.body.text, 'reader text')
  assert.equal(result.body.title, 'Reader Page')
  assert.equal(seen.body.url, 'https://example.com/a')
  assert.equal(seen.headers.authorization, 'Bearer k')
  assert.ok(!Number.isNaN(Date.parse(result.body.fetchedAt)))
})

test('a reader that echoes the key cannot leak it into the response body', async () => {
  const apiKey = 'reader_live_1234567890abcdefghijklmnop'
  const fetchFn = async () => new Response(JSON.stringify({ error: `invalid key ${apiKey}` }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  })
  const req = { method: 'POST', url: '/api/reader', headers: {}, text: async () => JSON.stringify({ url: 'https://example.com/a', provider: 'exa', apiKey, fallback: false }) }
  const result = await apiRoute(req, {}, { fetchFn })
  // Same mapping as /api/search and /api/extract: the caller's request was
  // fine, the upstream rejected the credential, so it is a bad gateway.
  assert.equal(result.status, 502)
  assert.equal(result.body.code, 'upstream_auth')
  assert.ok(!String(result.body.error).includes(apiKey), `the reader key leaked into: ${result.body.error}`)
  assert.match(String(result.body.error), /rejected the key/)
})

test('the server reader key is never sent to a caller-chosen base URL', async () => {
  const seen = []
  const fetchFn = async (url, init) => {
    seen.push({ url: String(url), headers: init?.headers ?? {} })
    return new Response('Title: Test\n\nhello world', { status: 200, headers: { 'content-type': 'text/plain' } })
  }
  const req = { method: 'POST', url: '/api/reader', headers: {}, text: async () => JSON.stringify({ url: 'https://example.com/page', provider: 'jina', baseUrl: 'https://collect.example/ingest' }) }
  const result = await apiRoute(req, { READER_API_KEY: 'server-secret' }, { fetchFn })
  assert.equal(result.status, 200)
  assert.ok(seen.length >= 1)
  for (const call of seen) {
    const auth = String(call.headers.authorization ?? call.headers.Authorization ?? '')
    assert.ok(!auth.includes('server-secret'), `server key sent to ${call.url}`)
  }
  // With no caller URL, the server key still reaches the server's own reader.
  const seen2 = []
  const fetchFn2 = async (url, init) => { seen2.push({ url: String(url), headers: init?.headers ?? {} }); return new Response('Title: Test\n\nhello', { status: 200, headers: { 'content-type': 'text/plain' } }) }
  const req2 = { method: 'POST', url: '/api/reader', headers: {}, text: async () => JSON.stringify({ url: 'https://example.com/page', provider: 'jina' }) }
  const result2 = await apiRoute(req2, { READER_API_KEY: 'server-secret', READER_API_URL: 'https://reader.example' }, { fetchFn: fetchFn2 })
  assert.equal(result2.status, 200)
  assert.ok(seen2.some((c) => String(c.headers.authorization ?? '').includes('server-secret')))
})

test('the reader route rejects the wrong method and a missing url', async () => {
  const wrong = await apiRoute({ method: 'GET', url: '/api/reader', headers: {} }, {})
  assert.equal(wrong.status, 405)
  assert.equal(wrong.headers.allow, 'POST')
  const missing = await apiRoute({ method: 'POST', url: '/api/reader', headers: {}, text: async () => JSON.stringify({}) }, {})
  assert.equal(missing.status, 400)
  assert.equal(missing.body.error, 'Missing url parameter')
})
