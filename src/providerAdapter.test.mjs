import test from 'node:test'
import assert from 'node:assert/strict'

const {
  resolveProvider, providerBaseUrl, providerHeaders, providerModelsUrl,
  createSseParser, parseSseData, readChatStream, streamChatCompletion, chatCompletion,
  buildChatRequest, mapProviderError, mapNetworkError, errorMessageFromBody,
  discoverProviderModels, clearProviderDiscoveryCache,
} = await import('./providerAdapter.ts')
const { buildStreamRequest } = await import('./streamRequest.ts')
const { appendHint } = await import('./errors.ts')

const json = (value, init = {}) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' }, ...init })
const sseResponse = (chunks, init = {}) => new Response(new ReadableStream({
  start(controller) { for (const c of chunks) controller.enqueue(new TextEncoder().encode(c)); controller.close() },
}), { headers: { 'content-type': 'text/event-stream' }, ...init })
const chunk = (id, text) => `data: ${JSON.stringify({ id, choices: [{ delta: { content: text } }] })}\n\n`

test('resolveProvider understands ids, labels and hosts; unknown hosts stay unresolved', () => {
  for (const [input, id] of [
    ['openrouter', 'openrouter'], ['The Grid', 'thegrid'], [{ preset: 'CompactifAI' }, 'compactifai'],
    [{ url: 'https://api.aimlapi.com/v1' }, 'aimlapi'],
    [{ url: 'https://router.eu.requesty.ai/v1' }, 'requesty'],
    [{ url: 'https://api.cloudflare.com/client/v4/accounts/abc123/ai/v1' }, 'cloudflare'],
    ['LM Studio (local)', 'lmstudio'], ['FreeToken (local)', 'freetoken'],
    [{ url: 'http://127.0.0.1:1919/v1' }, 'freetoken'], [{ url: 'http://127.0.0.1:1337/v1' }, 'jan'],
    [{ url: 'http://localhost:12434/engines/v1' }, 'docker'],
  ]) assert.equal(resolveProvider(input)?.id, id, JSON.stringify(input))
  assert.equal(resolveProvider({ url: 'https://example.com/v1' }), undefined)
})

test('auth wire formats: bearer by default, Portkey x-key, Cloudflare account + gateway, local keyless', () => {
  const portkey = resolveProvider('portkey')
  assert.equal(providerHeaders(portkey, { key: 'pk' })['x-portkey-api-key'], 'pk')
  assert.equal(providerHeaders(portkey, { key: 'pk' }).authorization, undefined)
  const pkReq = buildChatRequest(portkey, { endpoint: { key: 'pk-secret' }, model: 'gpt-4o', messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(pkReq.url, 'https://api.portkey.ai/v1/chat/completions')

  const cf = resolveProvider('cloudflare')
  const cfReq = buildChatRequest(cf, { endpoint: { key: 'cf-token', accountId: 'acct-123', gatewayId: 'gw-456' }, model: '@cf/meta/llama', messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(cfReq.url, 'https://api.cloudflare.com/client/v4/accounts/acct-123/ai/v1/chat/completions')
  assert.equal(cfReq.init.headers['cf-aig-gateway-id'], 'gw-456')
  assert.equal(providerBaseUrl(cf, { url: 'https://api.cloudflare.com/client/v4/accounts/from-url/ai/v1' }), 'https://api.cloudflare.com/client/v4/accounts/from-url/ai/v1')

  const lm = resolveProvider('lmstudio')
  assert.deepEqual(providerHeaders(lm, {}), {})
  assert.equal(providerModelsUrl(lm), 'http://localhost:1234/v1/models')
  assert.equal(resolveProvider('Unsloth (local)').authRequired, true, 'Unsloth is the local server that still needs a key')

  // The real send flow carries the same decisions, and refuses a Cloudflare
  // endpoint with no account id instead of sending to a literal placeholder.
  const ep = (patch) => ({ id: 'e', name: 'E', type: 'openai', url: '', key: '', model: 'm', on: true, ...patch })
  const msgs = [{ role: 'user', content: 'hi' }]
  const grid = buildStreamRequest(ep({ preset: 'The Grid', url: 'https://api.thegrid.ai/v1', key: 'gk', model: 'text-prime' }), '', msgs)
  assert.equal(grid.redirect, 'follow')
  assert.throws(() => buildStreamRequest(ep({ preset: 'Cloudflare Workers AI', url: 'https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1', key: 'cf-token' }), '', msgs), /needs an Account ID/)
})

test('SSE parser handles split chunks, CRLF, DONE and malformed data', () => {
  const parser = createSseParser()
  assert.deepEqual(parser.push('data: {"a"'), [])
  assert.deepEqual(parser.push(':1}\r\ndata: [DONE\r\n').map((e) => e.data), ['{"a":1}', '[DONE'])
  assert.deepEqual(parseSseData('[DONE]'), { done: true })
  assert.equal(parseSseData('{not json').malformed, true)
})

test('readChatStream streams deltas, survives malformed chunks, and flags truncation', async () => {
  const provider = resolveProvider('openrouter')
  let seen = ''
  const normal = await readChatStream(provider, sseResponse([
    chunk('1', 'Hel'), chunk('2', 'lo'),
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n', 'data: [DONE]\n\n',
  ]), (t) => { seen += t })
  assert.equal(normal.text, 'Hello'); assert.equal(seen, 'Hello')
  assert.deepEqual([normal.done, normal.truncated, normal.finish], [true, false, 'stop'])

  const malformed = await readChatStream(provider, sseResponse(['data: {broken json\n\n', chunk('1', 'still here')]), () => {})
  assert.equal(malformed.malformed, 1); assert.equal(malformed.text, 'still here')
  assert.equal(malformed.truncated, true, 'no DONE means truncated, partial text kept')
})

test('streamChatCompletion falls back to a non-streaming request when no text arrived', async () => {
  const bodies = []
  const fetchFn = async (_u, init) => {
    bodies.push(JSON.parse(init.body))
    return bodies.length === 1
      ? sseResponse(['data: {not json\n\n'])
      : json({ choices: [{ message: { content: 'from fallback' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 2 } })
  }
  const result = await streamChatCompletion(resolveProvider('openrouter'),
    { endpoint: { key: 'sk' }, model: 'openai/gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }] }, () => {}, fetchFn)
  assert.equal(result.text, 'from fallback'); assert.equal(result.fallback, true)
  assert.deepEqual(bodies.map((b) => b.stream), [true, false])
})

test('error mapping names the provider, classifies, and never leaks the key', () => {
  const auth = mapProviderError(resolveProvider('cloudflare'), 401, JSON.stringify({ errors: [{ code: 10000, message: 'Authentication error' }] }), { hasKey: true, key: 'cf-secret' })
  assert.equal(auth.code, 'upstream_auth')
  assert.match(auth.message, /Cloudflare Workers AI/); assert.doesNotMatch(auth.message, /cf-secret/)

  const rate = mapProviderError(resolveProvider('requesty'), 429, '', { headers: { 'retry-after': '7' } })
  assert.deepEqual([rate.code, rate.retryable], ['rate_limited', false])
  assert.match(rate.message, /7 seconds/)

  const server = mapProviderError(resolveProvider('thegrid'), 503, 'upstream down')
  assert.deepEqual([server.code, server.retryable], ['upstream_unavailable', true])
  assert.equal(mapProviderError(resolveProvider('aimlapi'), 400, '{"error":{"message":"bad model"}}').code, 'bad_request')
  assert.equal(mapProviderError(resolveProvider('thegrid'), 307, '').code, 'bad_response')

  const noKey = mapProviderError(resolveProvider('portkey'), 403, '', { hasKey: false })
  assert.match(noKey.message, /no API key/)
  assert.equal(errorMessageFromBody(JSON.stringify({ error: { message: 'The API key was rejected.' } })), 'The API key was rejected.')

  const cors = mapNetworkError(resolveProvider('cloudflare'), 'https://api.cloudflare.com/x')
  assert.equal(cors.code, 'cors'); assert.match(cors.message, /proxy/)

  const log = [{ err: 'The key was rejected. Check it in Settings → Endpoints.', errCode: 'upstream_auth' }]
  const once = 'OpenAI-compatible: the API key was rejected (HTTP 403). The key was rejected. Check it in Settings → Endpoints.'
  assert.equal(appendHint(once, log), once, 'a hint already in the message is not repeated')
})

test('chatCompletion maps non-OK responses through the provider mapper', async () => {
  await assert.rejects(
    () => chatCompletion(resolveProvider('portkey'), { endpoint: { key: 'pk' }, model: 'm', messages: [{ role: 'user', content: 'hi' }] },
      async () => new Response('{"error":{"message":"Invalid API Key"}}', { status: 401 })),
    /Portkey.*API key/s)
})

test('discovery filters non-chat models, dedupes ids, and prefixes provider ids', async () => {
  clearProviderDiscoveryCache()
  const compact = await discoverProviderModels(resolveProvider('compactifai'), { key: 'c' }, async () => json({ data: [
    { id: 'chat-model', capabilities: { supports_messages: true } },
    { id: 'image-only', capabilities: { supports_messages: false } },
    { id: 'unknown-caps' },
  ] }))
  assert.deepEqual(compact.entries.map((x) => x.id), ['chat-model', 'unknown-caps'])

  clearProviderDiscoveryCache()
  const vercel = await discoverProviderModels(resolveProvider('vercel'), {}, async () => json({ data: [
    { id: 'openai/gpt-6', type: 'language' }, { id: 'openai/embed', type: 'embedding' }, { id: 'untyped' },
  ] }))
  assert.deepEqual(vercel.entries.map((x) => x.id), ['openai/gpt-6', 'untyped'])

  clearProviderDiscoveryCache()
  const inworld = await discoverProviderModels(resolveProvider('inworld'), { key: 'b64' }, async () => json({ models: [
    { model: 'gemini-2.5-flash', provider: 'google', pricing: { promptToken: 3e-7, completionToken: 2.5e-6 }, spec: { contextLength: 1048576 } },
  ] }))
  assert.deepEqual(inworld.entries.map((x) => x.id), ['auto', 'google/gemini-2.5-flash'])
  assert.equal(inworld.entries[1].inputPrice, 0.3)
})

test('discovery caches by ETag and serves the last list (stale) when a refresh fails', async () => {
  clearProviderDiscoveryCache()
  const provider = resolveProvider('aimlapi')
  const calls = []
  const fetchFn = async (_u, init) => {
    calls.push(init.headers)
    return calls.length === 1
      ? json({ data: [{ id: 'gpt-4o-mini' }] }, { headers: { etag: '"abc"' } })
      : new Response(null, { status: 304, headers: { etag: '"abc"' } })
  }
  await discoverProviderModels(provider, { key: 'k' }, fetchFn)
  const second = await discoverProviderModels(provider, { key: 'k' }, fetchFn)
  assert.equal(second.cached, true)
  assert.equal(calls[1]['if-none-match'], '"abc"')

  clearProviderDiscoveryCache()
  const grid = resolveProvider('thegrid')
  let ok = true
  const flaky = async () => (ok ? json({ data: [{ id: 'text-prime' }] }) : new Response('nope', { status: 500 }))
  await discoverProviderModels(grid, { key: 'g' }, flaky)
  ok = false
  const stale = await discoverProviderModels(grid, { key: 'g' }, flaky)
  assert.equal(stale.stale, true)
  assert.deepEqual(stale.entries.map((x) => x.id), ['text-prime'])

  const manual = await discoverProviderModels(resolveProvider('cloudflare'), { accountId: 'a' })
  assert.deepEqual(manual.entries, [])
  assert.match(manual.error, /manually/)
})


test('discovery cache is scoped to the API key, so a changed key never sees the previous list', async () => {
  clearProviderDiscoveryCache()
  const provider = resolveProvider('aimlapi')
  let calls = 0
  const fetchFn = async () => {
    calls++
    if (calls === 1) return json({ data: [{ id: 'model-1' }] })
    throw new TypeError('Failed to fetch')
  }
  const first = await discoverProviderModels(provider, { key: 'key-one' }, fetchFn)
  assert.deepEqual(first.entries.map((x) => x.id), ['model-1'])
  const rotated = await discoverProviderModels(provider, { key: 'key-two' }, fetchFn)
  assert.equal(calls, 2)
  assert.deepEqual(rotated.entries, [], 'the changed key does not inherit the old key\'s cached list')
  assert.ok(rotated.error)
  const same = await discoverProviderModels(provider, { key: 'key-one' }, fetchFn)
  assert.deepEqual(same.entries.map((x) => x.id), ['model-1'], 'the same key still has its own cached list')
  assert.equal(same.stale, true)
  clearProviderDiscoveryCache()
})
