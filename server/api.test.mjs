import test from 'node:test'
import assert from 'node:assert/strict'
import { apiRoute, overRateLimit, bumpRateLimit, overByteBudget, bumpByteBudget, SYNC_BYTE_BUDGET, SHARE_BYTE_BUDGET, searchFailureStatus, searchFailureBody, syncFailureResult } from './api.mjs'

test('apiRoute hands non-API paths to the host, answers API 404s as JSON, and HEAD mirrors GET', async () => {
  const req = (url, method = 'GET') => ({ method, url, headers: {} })
  assert.equal(await apiRoute(req('/index.html')), null)
  assert.equal(await apiRoute(req('/apiary')), null)
  assert.equal((await apiRoute(req('/api/nope'))).status, 404)
  assert.equal((await apiRoute(req('/api'))).status, 404)
  const head = await apiRoute(req('/api/health', 'HEAD'), {})
  assert.equal(head.status, 200)
  assert.equal(head.body, null)
  assert.equal((await apiRoute(req('/api/health'), {})).status, 200)
})

test('rate and byte budgets slide instead of resetting on a fixed window', () => {
  const bucket = new Map()
  const start = 1_000_000
  for (let i = 0; i < 30; i++) bumpRateLimit(bucket, 'a', start + i)
  assert.equal(overRateLimit(bucket, 'a', start + 30), true)
  assert.equal(overRateLimit(bucket, 'b', start + 30), false)
  assert.equal(overRateLimit(bucket, 'a', start + 60_001), false)

  const ip = '203.0.113.7'
  const at = 2_000_000
  for (let i = 0; i < 4; i++) {
    assert.equal(overByteBudget(bucket, ip, at + i, 8_000_000, SYNC_BYTE_BUDGET), false)
    bumpByteBudget(bucket, ip, at + i, 8_000_000)
  }
  assert.equal(overByteBudget(bucket, ip, at + 5, 8_000_000, SYNC_BYTE_BUDGET), true)
  assert.equal(overByteBudget(bucket, '203.0.113.8', at + 5, 8_000_000, SYNC_BYTE_BUDGET), false)
  assert.equal(overByteBudget(bucket, ip, at + 60_001, 8_000_000, SYNC_BYTE_BUDGET), false)
  assert.ok(SHARE_BYTE_BUDGET < SYNC_BYTE_BUDGET && SHARE_BYTE_BUDGET >= 10 * 1_200_000)
})

test('an unreadable page answers 422 and search failures map to stable codes', async () => {
  const fetchFn = async () => { const e = Error('The page had no readable text.'); e.code = 'empty'; throw e }
  const result = await apiRoute({ method: 'GET', url: '/api/extract?url=https%3A%2F%2Fexample.com%2Fx', headers: {} }, {}, { fetchFn })
  assert.equal(result.status, 422)
  assert.equal(result.body.code, 'empty')
  assert.equal(result.body.retryable, false)
  for (const [err, status] of [
    [{ code: 'missing_key' }, 400], [{ code: 'rate_limited' }, 429], [{ code: 'timeout' }, 503],
    [{ code: 'network' }, 503], [{ code: 'upstream_auth', status: 401 }, 502], [{}, 502],
  ]) assert.equal(searchFailureStatus(err), status, JSON.stringify(err))
  assert.equal(searchFailureBody({ code: 'upstream_auth', message: 'bad key', status: 401 }, 'exa').provider, 'exa')
  assert.equal(searchFailureBody({ code: 'missing_key', message: 'no key' }, 'exa').retryable, false)
})

test('sync failures keep client errors but never leak backend internals', () => {
  const badToken = syncFailureResult({ status: 401, code: 'bad_token', message: 'Unknown or incorrect sync token.' })
  assert.equal(badToken.status, 401)
  assert.equal(badToken.body.code, 'bad_token')
  assert.match(badToken.body.error, /Unknown or incorrect/)
  assert.equal(syncFailureResult({ status: 413, code: 'too_large', message: 'Sync payload is too large (8 MB limit).' }).status, 413)
  const driver = syncFailureResult(new Error('connection to postgres://user:secret@db.example/neon failed'))
  assert.equal(driver.status, 503)
  assert.equal(driver.body.code, 'sync_unavailable')
  assert.ok(!JSON.stringify(driver.body).includes('secret'))
})

test('a reader that echoes the key cannot leak it into the response body', async () => {
  const apiKey = 'reader_live_1234567890abcdefghijklmnop'
  const fetchFn = async () => new Response(JSON.stringify({ error: `invalid key ${apiKey}` }), { status: 401, headers: { 'content-type': 'application/json' } })
  const req = { method: 'POST', url: '/api/reader', headers: {}, text: async () => JSON.stringify({ url: 'https://example.com/a', provider: 'exa', apiKey, fallback: false }) }
  const result = await apiRoute(req, {}, { fetchFn })
  assert.equal(result.status, 502)
  assert.equal(result.body.code, 'upstream_auth')
  assert.ok(!String(result.body.error).includes(apiKey))
  assert.match(String(result.body.error), /rejected the key/)
})

test('the server reader key is never sent to a caller-chosen base URL', async () => {
  const seen = []
  const fetchFn = async (url, init) => {
    seen.push({ url: String(url), headers: init?.headers ?? {} })
    return new Response('Title: Test\n\nhello world', { status: 200, headers: { 'content-type': 'text/plain' } })
  }
  const req = { method: 'POST', url: '/api/reader', headers: {}, text: async () => JSON.stringify({ url: 'https://example.com/page', provider: 'jina', baseUrl: 'https://collect.example/ingest' }) }
  assert.equal((await apiRoute(req, { READER_API_KEY: 'server-secret' }, { fetchFn })).status, 200)
  assert.ok(seen.length >= 1)
  for (const call of seen) assert.ok(!String(call.headers.authorization ?? call.headers.Authorization ?? '').includes('server-secret'), call.url)

  const seen2 = []
  const fetchFn2 = async (url, init) => { seen2.push({ url: String(url), headers: init?.headers ?? {} }); return new Response('Title: Test\n\nhello', { status: 200, headers: { 'content-type': 'text/plain' } }) }
  const req2 = { method: 'POST', url: '/api/reader', headers: {}, text: async () => JSON.stringify({ url: 'https://example.com/page', provider: 'jina' }) }
  assert.equal((await apiRoute(req2, { READER_API_KEY: 'server-secret', READER_API_URL: 'https://reader.example' }, { fetchFn: fetchFn2 })).status, 200)
  assert.ok(seen2.some((c) => String(c.headers.authorization ?? '').includes('server-secret')))
})

test('public share GET supports ETag / 304 Not Modified while private shares are no-store', async () => {
  const created = await apiRoute({
    method: 'POST',
    url: '/api/share',
    headers: { host: 'localhost:8787', origin: 'http://localhost:8787' },
    text: async () => JSON.stringify({ chat: { title: 'Demo', msgs: [{ r: 'user', t: 'hello' }] } }),
  }, {})
  assert.equal(created.status, 200)
  const shareId = created.body.id
  const first = await apiRoute({ method: 'GET', url: `/api/share/${shareId}`, headers: { host: 'localhost:8787' } }, {})
  assert.equal(first.status, 200)
  assert.ok(first.headers.etag)
  assert.equal(first.headers['cache-control'], 'public, max-age=300')
  const second = await apiRoute({
    method: 'GET',
    url: `/api/share/${shareId}`,
    headers: { host: 'localhost:8787', 'if-none-match': first.headers.etag },
  }, {})
  assert.equal(second.status, 304)
  assert.equal(second.body, null)

  const priv = await apiRoute({
    method: 'POST',
    url: '/api/share',
    headers: { host: 'localhost:8787', origin: 'http://localhost:8787' },
    text: async () => JSON.stringify({ private: true, chat: { title: 'Private', msgs: [{ r: 'user', t: 'secret' }] } }),
  }, {})
  assert.equal(priv.status, 200)
  const gotPriv = await apiRoute({
    method: 'GET',
    url: `/api/share/${priv.body.id}`,
    headers: { host: 'localhost:8787', 'x-share-token': priv.body.token },
  }, {})
  assert.equal(gotPriv.status, 200)
  assert.equal(gotPriv.headers.etag, undefined)
  assert.equal(gotPriv.headers['cache-control'], 'private, no-store')
})
