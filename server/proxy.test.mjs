import test from 'node:test'
import assert from 'node:assert/strict'
import { proxyRoute, proxyTargetOf, proxyTargetAllowed, proxyAllowlist, proxyOpenRelayWarning } from './proxy.mjs'

const CHAT = 'https://api.llmtech.eu/v1/chat/completions'
let ipCounter = 0
const relayReq = (target, init = {}, host = 'app.example.com') => {
  const headers = new Headers(init.headers || {})
  headers.set('cf-connecting-ip', `proxy-test-${++ipCounter}`)
  return new Request(`https://${host}/api/proxy?url=${encodeURIComponent(target)}`, { ...init, headers })
}
const never = async () => { throw Error('must not be called') }

test('an open relay warns on a public bind without an allowlist (F11)', () => {
  for (const bind of ['127.0.0.1', '::1', 'localhost']) assert.equal(proxyOpenRelayWarning({}, bind), null)
  assert.match(proxyOpenRelayWarning({}, '0.0.0.0'), /PROXY_ALLOWED_HOSTS/)
  assert.match(proxyOpenRelayWarning({}, '192.168.1.5'), /open|relay/i)
  assert.equal(proxyOpenRelayWarning({ PROXY_ALLOWED_HOSTS: 'api.example.com' }, '0.0.0.0'), null)
})

test('only absolute http(s) targets are accepted', () => {
  for (const q of ['url=%2Fv1%2Fmodels', '', 'url=javascript%3Aalert(1)']) {
    assert.equal(proxyTargetOf(new URL(`https://app.example.com/api/proxy?${q}`)), null, q)
  }
  assert.equal(proxyTargetOf(new URL(`https://app.example.com/api/proxy?url=${encodeURIComponent(CHAT)}`)).href, CHAT)
})

test('SSRF policy: table of public, internal, local-app and allowlist decisions', () => {
  const allowed = (raw, env = {}, appHost = 'app.example.com') => proxyTargetAllowed(new URL(raw), env, appHost)
  for (const u of ['https://api.llmtech.eu/v1', 'https://router.requesty.ai/v1']) {
    assert.equal(allowed(u, u.includes('requesty') ? { PROXY_ALLOWED_HOSTS: '*.requesty.ai' } : {}), true, u)
  }
  for (const u of ['http://127.0.0.1:4000/v1', 'http://localhost:4000/v1', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/v1', 'http://metadata.google.internal/', 'https://user:pass@api.example.com/v1', 'file:///etc/passwd']) {
    assert.equal(allowed(u), false, u)
  }
  assert.equal(allowed('http://127.0.0.1:4000/v1', {}, 'localhost:8787'), true, 'a local app host may reach local gateways')
  assert.equal(allowed('http://192.168.1.9:8080/v1', { PROXY_ALLOW_PRIVATE: '1' }), true)
  assert.equal(allowed('http://127.0.0.1:4000/v1', { PROXY_ALLOWED_HOSTS: '127.0.0.1' }), true, 'an explicit allowlist wins')
  assert.equal(allowed('https://api.llmtech.eu/v1', { PROXY_ALLOWED_HOSTS: 'openrouter.ai' }), false)
  assert.deepEqual(proxyAllowlist({ PROXY_ALLOWED_HOSTS: ' A.example , .b.example ' }), ['a.example', '*.b.example'])
})

test('request validation refusals: missing url, oversized body, method, cross-origin, allowlist and internal targets', async () => {
  const cases = [
    [new Request('https://app.example.com/api/proxy', { headers: { 'cf-connecting-ip': 'missing-url' } }), {}, never, 400],
    [relayReq(CHAT, { method: 'POST', headers: { 'content-length': String(64 * 1024 * 1024) }, body: '{}' }), {}, never, 413],
    [relayReq(CHAT, { method: 'OPTIONS' }), {}, never, 405],
    [relayReq(CHAT, { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{}' }), {}, never, 403],
    [relayReq(CHAT, { method: 'POST', body: '{}' }), { PROXY_ALLOWED_HOSTS: 'openrouter.ai' }, never, 403],
    [relayReq('http://127.0.0.1:4000/v1/models'), {}, never, 403],
  ]
  for (const [req, env, fetchFn, status] of cases) assert.equal((await proxyRoute(req, env, { fetchFn })).status, status)
  const local = await proxyRoute(relayReq('http://127.0.0.1:4000/v1/models', {}, 'localhost:8787'), {}, {
    fetchFn: async () => new Response('{"data":[]}', { status: 200, headers: { 'content-type': 'application/json' } }),
  })
  assert.equal(local.status, 200)
  assert.equal(await local.text(), '{"data":[]}')
})

test('forwards method, auth and body; strips browser-only headers both ways', async () => {
  let seen = null
  const fetchFn = async (url, init) => {
    seen = { url: String(url), init }
    return new Response('data: {"ok":true}\n\n', {
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'set-cookie': 'a=b', 'access-control-allow-origin': '*', 'x-ratelimit-remaining': '9' },
    })
  }
  const res = await proxyRoute(relayReq(CHAT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer secret-key', 'anthropic-version': '2023-06-01', origin: 'https://app.example.com', cookie: 'session=1', 'x-custom': 'kept' },
    body: '{"a":1}',
  }), {}, { fetchFn })
  assert.equal(seen.url, CHAT)
  assert.equal(seen.init.method, 'POST')
  assert.equal(seen.init.headers.authorization, 'Bearer secret-key')
  assert.equal(seen.init.headers['anthropic-version'], '2023-06-01')
  assert.equal(seen.init.headers['x-custom'], 'kept')
  assert.equal(seen.init.headers['content-length'], '7')
  assert.equal(seen.init.headers.origin, undefined)
  assert.equal(seen.init.headers.cookie, undefined)
  assert.equal(seen.init.headers.host, undefined)
  assert.equal(Buffer.from(seen.init.body).toString(), '{"a":1}')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'text/event-stream')
  assert.equal(res.headers.get('x-ratelimit-remaining'), '9')
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.headers.get('x-byok-relay'), '1')
  assert.equal(res.headers.get('access-control-allow-origin'), null)
  assert.equal(res.headers.get('set-cookie'), null)
  assert.equal(await res.text(), 'data: {"ok":true}\n\n')
})

test('streams the upstream body instead of buffering it', async () => {
  let closed = false
  const fetchFn = async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('data: one\n\n')) },
    cancel() { closed = true },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
  const res = await proxyRoute(relayReq(CHAT, { method: 'POST', body: '{}' }), {}, { fetchFn })
  const reader = res.body.getReader()
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: one\n\n')
  await reader.cancel()
  assert.equal(closed, true)
})

test('a claimed localhost Host does not grant private access from a remote socket, but a loopback socket may (F1)', async () => {
  let called = false
  const spoofed = await proxyRoute({
    method: 'GET',
    url: 'http://localhost:8787/api/proxy?url=' + encodeURIComponent('http://169.254.169.254/latest/meta-data/'),
    headers: { host: 'localhost:8787' },
    socket: { remoteAddress: '203.0.113.9' },
  }, {}, { fetchFn: async () => { called = true; return new Response('secret') } })
  assert.equal(spoofed.status, 403)
  assert.equal(called, false)
  const loopback = await proxyRoute({
    method: 'GET',
    url: 'https://app.example.com/api/proxy?url=' + encodeURIComponent('http://127.0.0.1:4000/v1/models'),
    headers: { host: 'app.example.com' },
    socket: { remoteAddress: '127.0.0.1' },
  }, {}, { fetchFn: async () => new Response('ok', { status: 200 }) })
  assert.equal(loopback.status, 200)
})

test('redirects to disallowed hosts are refused; allowed ones are followed and recorded', async () => {
  const blocked = await proxyRoute(relayReq(CHAT, { method: 'POST', body: '{}' }), {}, {
    fetchFn: async () => new Response(null, { status: 307, headers: { location: 'http://169.254.169.254/latest/meta-data' } }),
  })
  assert.equal(blocked.status, 403)
  assert.equal((await blocked.json()).code, 'target_not_allowed')
  const fetchFn = async (url) => String(url) === CHAT
    ? new Response(null, { status: 307, headers: { location: 'https://eu.api.llmtech.eu/v1/chat/completions' } })
    : new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } })
  const res = await proxyRoute(relayReq(CHAT, { method: 'POST', body: '{}' }), {}, { fetchFn })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('x-proxy-final-url'), 'https://eu.api.llmtech.eu/v1/chat/completions')
  assert.equal(await res.text(), 'ok')
})

test('maps upstream failures to a structured 502 without echoing them', async () => {
  const res = await proxyRoute(relayReq(CHAT, { method: 'POST', body: '{}' }), {}, {
    fetchFn: async () => { throw Error('secret-key leaked in this message') },
  })
  assert.equal(res.status, 502)
  const body = await res.json()
  assert.equal(body.code, 'proxy_failed')
  assert.doesNotMatch(body.error, /secret-key/)
})

test('the relay forwards Cloudflare AI Gateway headers while dropping edge headers', async () => {
  let seen = null
  const fetchFn = async (_url, init) => { seen = init; return new Response('ok', { status: 200 }) }
  const res = await proxyRoute(relayReq(CHAT, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer cf-token',
      'cf-aig-gateway-id': 'gw-456',
      'cf-ray': 'ray-1',
      'cf-connecting-ip': '203.0.113.7',
    },
    body: '{}',
  }), { PROXY_ALLOWED_HOSTS: 'api.llmtech.eu' }, { fetchFn })
  assert.equal(res.status, 200)
  assert.equal(seen.headers['cf-aig-gateway-id'], 'gw-456', 'the provider-selected gateway id reaches Cloudflare')
  assert.equal(seen.headers.authorization, 'Bearer cf-token')
  assert.equal(seen.headers['cf-ray'], undefined, 'Cloudflare edge headers stay on the relay hop')
  assert.equal(seen.headers['cf-connecting-ip'], undefined)
})

test('a cross-origin redirect drops provider credentials; a same-origin redirect keeps them', async () => {
  const redirects = [
    ['https://redirect.example/v1/chat/completions', 307],
    ['https://eu.api.llmtech.eu/v1/chat/completions', 307],
  ]
  for (const [location, status] of redirects) {
    const seen = []
    const fetchFn = async (url, init) => {
      seen.push({ url: String(url), headers: init.headers })
      return String(url) === CHAT
        ? new Response(null, { status, headers: { location } })
        : new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } })
    }
    const res = await proxyRoute(relayReq(CHAT, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer secret-key',
        'api-key': 'secret-api-key',
        'x-portkey-api-key': 'secret-portkey-key',
        'x-custom': 'kept',
      },
      body: '{}',
    }), {}, { fetchFn })
    assert.equal(res.status, 200)
    assert.equal(seen.length, 2)
    assert.equal(seen[0].headers.authorization, 'Bearer secret-key')
    assert.equal(seen[1].headers.authorization, undefined, 'Authorization does not follow a cross-origin redirect')
    assert.equal(seen[1].headers['api-key'], undefined)
    assert.equal(seen[1].headers['x-portkey-api-key'], undefined)
    assert.equal(seen[1].headers['x-custom'], 'kept')
    assert.equal(seen[1].headers['content-type'], 'application/json')
  }
  // Same-origin redirect from the same host is still the same trusted API.
  const seen = []
  const fetchFn = async (url, init) => {
    seen.push({ url: String(url), headers: init.headers, method: init.method })
    return String(url) === CHAT
      ? new Response(null, { status: 307, headers: { location: '/v1/router/chat/completions' } })
      : new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } })
  }
  const res = await proxyRoute(relayReq(CHAT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer secret-key' },
    body: '{}',
  }), {}, { fetchFn })
  assert.equal(res.status, 200)
  assert.equal(seen[1].headers.authorization, 'Bearer secret-key')
  assert.equal(seen[1].method, 'POST')
})
