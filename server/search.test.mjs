import test from 'node:test'
import assert from 'node:assert/strict'
import { selectResults, normalizeProvider, providerNeedsKey, classifyUpstream, buildApiRequest, parseApiResponse, runApiSearch, apiKeyFor, resolveApiKey, resolveZone, redactSecrets } from './search.mjs'

test('selectResults normalizes, deduplicates and favors distinct high-scoring sources', () => {
  const results = selectResults([
    { title: 'A', url: 'https://one.example/page?utm_source=x#part', content: 'one', score: 10 },
    { title: 'A duplicate', url: 'https://one.example/page', content: 'duplicate', score: 9 },
    { title: 'B', url: 'https://two.example/story', content: 'two', score: 8, engine: 'test' },
  ])
  assert.deepEqual(results.map((x) => x.id), ['S1', 'S2'])
  assert.deepEqual(results.map((x) => x.url), ['https://one.example/page', 'https://two.example/story'])
  assert.equal(results[1].engine, 'test')
  assert.deepEqual(selectResults(null), [])
  assert.deepEqual(selectResults([{ title: 'bad URL', url: 'javascript:alert(1)', content: 'x' }]), [])
})

// One entry per provider: the auth header or query the build must carry, a
// body check proving the query reached the wire, and a response payload that
// must parse back to the expected url/engine/content.
const PROVIDERS = [
  ['tinyfish', { header: ['X-API-Key', 'k'], url: /api\.search\.tinyfish\.ai.*query=hello/, parse: { results: [{ title: 'T', url: 'https://a.example/', snippet: 's' }] }, parsedUrl: 'https://a.example/' }],
  ['you', { header: ['X-API-Key', 'k'], body: (b) => b.count === 5, parse: { results: { web: [{ title: 'Y', url: 'https://b.example/', description: 'd', snippets: ['s1'] }] } }, engine: 'you.com', content: /s1/ }],
  ['exa', { header: ['X-API-Key', 'k'], body: (b) => b.numResults === 5, parse: { results: [{ title: 'E', url: 'https://c.example/', highlights: ['h1', 'h2'] }] }, content: /h1/ }],
  ['firecrawl', { header: ['Authorization', 'Bearer k'], parse: { success: true, data: { web: [{ title: 'F', url: 'https://d.example/', description: 'desc' }] } }, engine: 'firecrawl' }],
  ['brightdata', { header: null, body: (b) => /google\.com\/search\?q=hello/.test(b.url), parse: { organic: [{ title: 'B', link: 'https://e.example/', description: 'bd' }] }, parsedUrl: 'https://e.example/' }],
  ['jina', { keyless: true, url: /s\.jina\.ai\/\?q=hello/, parse: { code: 200, data: [{ title: 'J', url: 'https://j.example/', description: 'jd', content: 'jc' }] }, engine: 'jina.ai', content: /jd[\s\S]*jc/ }],
  ['tavily', { header: ['Authorization', 'Bearer k'], body: (b) => b.max_results === 5, parse: { results: [{ title: 'T', url: 'https://t.example/', content: 'tav' }] }, engine: 'tavily', content: /tav/ }],
  ['parallel', { header: ['X-API-Key', 'k'], body: (b) => b.search_queries[0] === 'hello world', parse: { results: [{ title: 'P', url: 'https://p.example/', excerpts: ['p1', 'p2'] }] }, content: /p1/ }],
  ['valyu', { header: ['X-API-Key', 'k'], body: (b) => b.max_num_results === 5, parse: { results: [{ title: 'V', url: 'https://v.example/', content: 'val' }] }, content: /val/ }],
  ['perplexity', { header: ['Authorization', 'Bearer k'], body: (b) => b.max_results === 5, parse: { results: [{ title: 'X', url: 'https://x.example/', snippet: 'px' }] }, content: /px/ }],
  ['serper', { header: ['X-API-Key', 'k'], body: (b) => b.num === 5, parse: { organic: [{ title: 'S', link: 'https://s.example/', snippet: 'serp' }] }, parsedUrl: 'https://s.example/' }],
  ['brave', { header: ['X-Subscription-Token', 'k'], url: /count=5/, parse: { web: { results: [{ title: 'B', url: 'https://b.example/', description: 'brave', extra_snippets: ['more'] }] } }, content: /more/ }],
  ['serpapi', { header: null, url: /api_key=k/, noAuth: true, parse: { organic_results: [{ title: 'A', link: 'https://a.example/', snippet: 'api' }] }, parsedUrl: 'https://a.example/' }],
  ['linkup', { header: ['Authorization', 'Bearer k'], body: (b) => b.outputType === 'searchResults', parse: { results: [{ name: 'L', url: 'https://l.example/', content: 'link' }] }, content: /link/ }],
  ['octen', { header: ['Authorization', 'Bearer k'], body: (b) => b.count === 5, parse: { data: { results: [{ title: 'O', url: 'https://o.example/', highlight: 'oct' }] } }, content: /oct/ }],
  ['google', { header: ['x-goog-api-key', 'k'], body: (b) => !!b.tools[0].google_search, parse: { candidates: [{ groundingMetadata: { groundingChunks: [{ web: { uri: 'https://g.example/', title: 'G' } }], groundingSupports: [{ groundingChunkIndices: [0], segment: { text: 'gemini evidence' } }] } }] }, content: /gemini evidence/ }],
  ['openai', { header: ['Authorization', 'Bearer k'], body: (b) => b.tools[0].type === 'web_search', parse: { output: [{ type: 'message', content: [{ type: 'output_text', text: 'openai answer', annotations: [{ type: 'url_citation', url: 'https://oa.example/', title: 'OA' }] }] }] }, content: /openai answer/ }],
  ['anthropic', { header: ['X-API-Key', 'k'], body: (b) => b.tools[0].type === 'web_search_20250305', extraHeader: ['anthropic-version', '2023-06-01'], parse: { content: [{ type: 'text', text: 'answer', citations: [{ url: 'https://cl.example/', title: 'CL', cited_text: 'claude evidence' }] }, { type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://cl2.example/', title: 'CL2' }] }] }, content: /claude evidence/ }],
  ['azure', { header: ['Ocp-Apim-Subscription-Key', 'k'], url: /responseFilter=Webpages/, parse: { webPages: { value: [{ name: 'AZ', url: 'https://az.example/', snippet: 'bing' }] } }, content: /bing/ }],
]

test('every provider builds an authenticated request and parses its response (parametrized)', () => {
  for (const [id, spec] of PROVIDERS) {
    const req = buildApiRequest(id, 'hello world', { apiKey: spec.keyless ? '' : 'k', count: 5, zone: 'z1' })
    if (spec.header) assert.equal(req.options.headers[spec.header[0]], spec.header[1], `${id} header`)
    if (spec.extraHeader) assert.equal(req.options.headers[spec.extraHeader[0]], spec.extraHeader[1], `${id} extra header`)
    if (spec.noAuth) assert.equal(req.options.headers.Authorization, undefined, id)
    if (spec.url) assert.match(req.url, spec.url, id)
    if (spec.body) assert.equal(spec.body(JSON.parse(req.options.body)), true, `${id} body`)
    const rows = parseApiResponse(id, spec.parse)
    assert.ok(rows.length >= 1, `${id} parse`)
    if (spec.parsedUrl) assert.equal(rows[0].url, spec.parsedUrl, id)
    if (spec.engine) assert.equal(rows[0].engine, spec.engine, id)
    if (spec.content) assert.match(rows[0].content, spec.content, id)
    assert.deepEqual(parseApiResponse(id, null), [], id)
  }
  // Jina also works keyed (Bearer) and keyless (no Authorization header).
  assert.equal(buildApiRequest('jina', 'hello', { apiKey: '' }).options.headers.Authorization, undefined)
  assert.match(String(buildApiRequest('jina', 'hello', { apiKey: 'jk' }).options.headers.Authorization), /^Bearer jk$/)
  assert.equal(normalizeProvider('Jina AI'), 'jina')
  assert.equal(normalizeProvider('Bright Data'), 'brightdata')
  assert.equal(providerNeedsKey('jina'), false)
  assert.equal(providerNeedsKey('firecrawl'), false)
  assert.equal(providerNeedsKey('tinyfish'), true)
})

test('missing keys and zones carry machine-readable codes', () => {
  assert.throws(() => buildApiRequest('tinyfish', 'x', { apiKey: '' }), (e) => e.code === 'missing_key')
  assert.throws(() => buildApiRequest('brightdata', 'x', { apiKey: 'k', zone: '' }), (e) => e.code === 'missing_zone')
  assert.throws(() => buildApiRequest('tinyfish', 'x', { apiKey: '' }), /API key is missing/)
})

test('classifies upstream failures instead of masking them as generic errors', () => {
  const auth = classifyUpstream('tinyfish', 401, 'bad key')
  assert.equal(auth.code, 'upstream_auth')
  assert.equal(auth.retryable, false)
  assert.equal(auth.status, 401)
  assert.match(auth.message, /rejected the API key/)
  assert.equal(classifyUpstream('you', 402, 'payment_required').code, 'billing')
  assert.equal(classifyUpstream('exa', 429, '').code, 'rate_limited')
  assert.equal(classifyUpstream('exa', 429, '').retryable, true)
  const down = classifyUpstream('tinyfish', 503, 'unavailable')
  assert.equal(down.code, 'upstream_unavailable')
  assert.equal(down.retryable, true)
  assert.equal(classifyUpstream('you', 400, '').code, 'bad_request')
  assert.equal(classifyUpstream('you', 400, '').retryable, false)
})

test('a provider that echoes the rejected key never leaks it into the error', async () => {
  const key = 'pf_live_1234567890abcdefghijklmnop'
  const echo = async () => new Response(`{"error":"invalid api key ${key} for this request"}`, { status: 401, headers: { 'content-type': 'application/json' } })
  await assert.rejects(
    () => runApiSearch('serper', 'q', { apiKey: key, timeoutMs: 5000, limits: { maxResults: 8, maxSnippetChars: 100 }, retry: { maxRetries: 0, baseMs: 1 }, fetchFn: echo }),
    (e) => {
      assert.match(e.message, /rejected the API key/)
      assert.ok(!e.message.includes(key))
      assert.equal(e.code, 'upstream_auth')
      return true
    },
  )
  assert.ok(!redactSecrets('bad sk-live-abcdefghijklmnop').includes('sk-live'))
})

test('retries transient failures with backoff but never permanent errors', async () => {
  const limits = { maxResults: 8, maxSnippetChars: 100 }
  let calls = 0
  const flaky = async () => (++calls <= 2
    ? new Response('busy', { status: 503 })
    : new Response(JSON.stringify({ results: [{ title: 'T', url: 'https://t.example/', snippet: 's' }] }), { headers: { 'content-type': 'application/json' } }))
  const out = await runApiSearch('tinyfish', 'q', { apiKey: 'k', timeoutMs: 5000, limits, retry: { maxRetries: 3, baseMs: 1 }, fetchFn: flaky })
  assert.equal(calls, 3)
  assert.equal(out[0].title, 'T')
  let authCalls = 0
  await assert.rejects(
    () => runApiSearch('tinyfish', 'q', { apiKey: 'bad', timeoutMs: 5000, limits, retry: { maxRetries: 3, baseMs: 1 }, fetchFn: async () => { authCalls++; return new Response('no', { status: 401 }) } }),
    (e) => e.code === 'upstream_auth',
  )
  assert.equal(authCalls, 1)
})

test('bounds a response body that stalls after the headers and retries it; timeouts are retryable', async () => {
  const stallingStream = (init) => new ReadableStream({
    start(controller) {
      init.signal?.addEventListener('abort', () => {
        const e = new Error('aborted')
        e.name = 'AbortError'
        controller.error(e)
      })
    },
  })
  let calls = 0
  const stalling = (_url, init = {}) => {
    calls++
    if (calls === 1) return new Response(stallingStream(init), { status: 200, headers: { 'content-type': 'application/json' } })
    return new Response(JSON.stringify({ results: [{ title: 'Recovered', url: 'https://recovered.example/', snippet: 's' }] }), { headers: { 'content-type': 'application/json' } })
  }
  const out = await runApiSearch('tinyfish', 'q', { apiKey: 'k', timeoutMs: 20, limits: { maxResults: 8, maxSnippetChars: 100 }, retry: { maxRetries: 2, baseMs: 1 }, fetchFn: stalling })
  assert.equal(calls, 2)
  assert.equal(out[0].title, 'Recovered')
  const hanging = (_url, { signal } = {}) => new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e) })
  })
  await assert.rejects(
    () => runApiSearch('tinyfish', 'q', { apiKey: 'k', timeoutMs: 20, limits: { maxResults: 8, maxSnippetChars: 100 }, retry: { maxRetries: 0 }, fetchFn: hanging }),
    (e) => e.code === 'timeout' && e.retryable === true,
  )
})

test('prefers browser BYOK keys and zones over server env, with shared fallback', () => {
  assert.equal(apiKeyFor('exa', { EXA_API_KEY: 'specific', SEARCH_API_KEY: 'shared' }), 'specific')
  assert.equal(apiKeyFor('exa', { SEARCH_API_KEY: 'shared' }), 'shared')
  assert.equal(apiKeyFor('exa', {}), '')
  assert.equal(resolveApiKey('exa', '  own  ', { EXA_API_KEY: 'server' }), 'own')
  assert.equal(resolveApiKey('exa', '', { EXA_API_KEY: 'server' }), 'server')
  assert.equal(resolveZone('my-zone', { SEARCH_API_ZONE: 'server-zone' }), 'my-zone')
  assert.equal(resolveZone('', { SEARCH_API_ZONE: 'server-zone' }), 'server-zone')
})

test('expands TinyFish search snippets through Fetch highlights', async () => {
  const calls = []
  const fetchFn = async (url, init) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null })
    if (String(url).includes('api.search.tinyfish.ai')) {
      return new Response(JSON.stringify({ results: [{ title: 'T', url: 'https://t.example/page', snippet: 'short' }] }), { headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({ results: [{ url: 'https://t.example/page', highlights: [{ text: 'x'.repeat(1000) }] }] }), { headers: { 'content-type': 'application/json' } })
  }
  const out = await runApiSearch('tinyfish', 'q', { apiKey: 'k', timeoutMs: 5000, limits: { maxResults: 8, maxSnippetChars: 1000 }, fetchFn })
  assert.equal(calls.length, 2)
  assert.match(calls[1].url, /api\.fetch\.tinyfish\.ai/)
  assert.equal(calls[1].body.highlights.max_chars, 1000)
  assert.deepEqual(calls[1].body.urls, ['https://t.example/page'])
  assert.equal(out[0].snippet, 'x'.repeat(1000))
})
