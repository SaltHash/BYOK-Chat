import test from 'node:test'
import assert from 'node:assert/strict'
import { htmlToText, isPublicHttp, fetchPageText, fetchPageViaProvider } from './extract.mjs'

test('SSRF guard: table of blocked private/non-http/non-standard-port literals and allowed public ones', () => {
  const blocked = [
    'http://localhost:8080/', 'http://127.0.0.1/', 'http://10.0.0.1/', 'http://192.168.1.1/', 'http://169.254.169.254/',
    'file:///etc/passwd', 'javascript:alert(1)', 'http://[::1]/',
    'http://example.com:8443/', 'https://example.com:8443/', 'http://example.com:3000/', 'http://example.com:8080/',
    'http://127.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://0177.0.0.1/', 'http://0/',
    'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://[0:0:0:0:0:ffff:7f00:1]/',
    'http://[fec0::1]/', 'http://[fe80::1]/', 'http://[fd00::1]/', 'http://[ff02::1]/',
    'http://[2001:db8::1]/', 'http://[100::1]/', 'http://[64:ff9b::7f00:1]/', 'http://[2002:7f00:1::]/',
    'http://[::ffff:10.0.0.1]/', 'http://[64:ff9b::a00:1]/', 'http://198.18.0.1/', 'http://192.0.2.5/',
  ]
  for (const u of blocked) assert.equal(isPublicHttp(u), false, u)
  for (const u of ['https://example.com/a', 'http://example.com/', 'http://example.com:80/', 'https://example.com:443/', 'http://[2606:4700::1111]/', 'http://[64:ff9b::808:808]/', 'http://[2002:808:808::]/', 'http://8.8.8.8/']) {
    assert.equal(isPublicHttp(u), true, u)
  }
})

test('strips scripts and boilerplate, keeps title and text, decodes entities safely', () => {
  const { title, text } = htmlToText('<html><head><title>  Hello  World </title></head><body><script>evil()</script><nav>Menu</nav><p>Hello <b>there</b></p><p>Second line</p></body></html>')
  assert.equal(title, 'Hello World')
  assert.match(text, /Hello there/)
  assert.match(text, /Second line/)
  assert.doesNotMatch(text, /evil/)
  const decoded = htmlToText('<p>a &#128512; b &#x1F600; c &#xD800; d &#1114112; e &hellip;</p>').text
  assert.match(decoded, /a 😀 b 😀 c .*d .*e/)
  assert.ok(!decoded.includes('\uFFFD') && !/&#/.test(decoded))
})

test('fetchPageText stops on a stalled body, cancels at the cap, retries transient failures and caps text', async () => {
  const stalling = (_url, init = {}) => new Response(new ReadableStream({
    start(controller) {
      init.signal?.addEventListener('abort', () => {
        const error = new Error('aborted')
        error.name = 'AbortError'
        controller.error(error)
      })
    },
  }), { headers: { 'content-type': 'text/html' } })
  await assert.rejects(
    () => fetchPageText('https://stall.example/page', { timeoutMs: 20, fetchFn: stalling }),
    (e) => e.code === 'timeout' && e.retryable === true,
  )

  let cancelled = false
  const big = () => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new TextEncoder().encode('<p>' + 'x'.repeat(200_000) + '</p>')) },
    cancel() { cancelled = true },
  }), { headers: { 'content-type': 'text/html' } })
  const capped = await fetchPageText('https://big.example/page', { fetchFn: big })
  assert.ok(capped.text.length > 0)
  assert.equal(cancelled, true)

  let calls = 0
  const html = `<html><head><title>Retry</title></head><body><p>${'word '.repeat(5000)}</p></body></html>`
  const flaky = async () => {
    calls++
    if (calls === 1) throw Object.assign(Error('temporary network error'), { code: 'network', retryable: true })
    return new Response(html, { headers: { 'content-type': 'text/html' } })
  }
  const page = await fetchPageText('https://retry.example/page', { fetchFn: flaky, maxChars: 2000, maxRetries: 1, retryBaseMs: 50 })
  assert.equal(calls, 2)
  assert.equal(page.text.length, 2000)
  assert.equal(page.truncated, true)

  const long = `<html><head><title>T</title></head><body><p>${'x '.repeat(20000)}</p></body></html>`
  const ok = await fetchPageText('https://example.com/a', { fetchFn: async () => new Response(long, { headers: { 'content-type': 'text/html' } }) })
  assert.equal(ok.title, 'T')
  assert.ok(ok.text.length <= 12000 && ok.truncated)
  await assert.rejects(() => fetchPageText('https://example.com/f.png', { fetchFn: async () => new Response('x', { headers: { 'content-type': 'image/png' } }) }), /not a readable page/)
  await assert.rejects(() => fetchPageText('http://10.0.0.1/'), /public http/)
})

test('a failing reader API falls back to the direct reader, and fallback-off surfaces the error', async () => {
  const fetchFn = async (url) => {
    if (String(url).includes('r.jina.ai')) return new Response('nope', { status: 401 })
    return new Response('<html><head><title>Fallback</title></head><body><p>Fallback body</p></body></html>', { headers: { 'content-type': 'text/html' } })
  }
  const page = await fetchPageViaProvider('https://example.com/fallback', { provider: 'jina', fetchFn })
  assert.equal(page.title, 'Fallback')
  assert.equal(page.fallbackUsed, true)
  await assert.rejects(
    () => fetchPageViaProvider('https://example.com/fallback-off', { provider: 'jina', fallback: false, fetchFn }),
    (e) => e.code === 'upstream_auth',
  )
  await assert.rejects(() => fetchPageViaProvider('http://127.0.0.1/', { provider: 'jina', fetchFn: async () => new Response('x') }), /public http/)
})

test('every extraction reader sends its documented request and returns text', async () => {
  const cases = [
    ['jina', 'https://r.jina.ai/https://example.com/page', null, null, null, 'Title: Jina Page\nURL Source: https://example.com/page\nMarkdown Content:\n\n# Heading\n\nBody text.', 'Jina Page', '# Heading'],
    ['tavily', 'https://api.tavily.com/extract', 'authorization', 'Bearer key', (body) => body.urls[0] === 'https://example.com/page', { results: [{ url: 'https://example.com/page', raw_content: 'tavily text' }] }, null, 'tavily text'],
        ['firecrawl', 'https://api.firecrawl.dev/v2/scrape', 'authorization', 'Bearer key', (body) => body.url === 'https://example.com/page', { data: { markdown: '# Firecrawl', metadata: { title: 'FC Page' } } }, 'FC Page', '# Firecrawl'],
    ['exa', 'https://api.exa.ai/contents', 'x-api-key', 'key', (body) => body.urls[0] === 'https://example.com/page', { results: [{ title: 'Exa Page', text: 'exa text' }] }, 'Exa Page', 'exa text'],
    ['parallel', 'https://api.parallel.ai/v1/extract', 'x-api-key', 'key', (body) => body.urls[0] === 'https://example.com/page', { results: [{ title: 'Parallel Page', full_content: 'parallel text' }] }, 'Parallel Page', 'parallel text'],
    ['valyu', 'https://api.valyu.ai/v1/contents', 'x-api-key', 'key', (body) => body.urls[0] === 'https://example.com/page', { results: [{ title: 'Valyu Page', content: 'valyu text' }] }, 'Valyu Page', 'valyu text'],
    ['tinyfish', 'https://api.fetch.tinyfish.ai', 'x-api-key', 'key', (body) => body.urls[0] === 'https://example.com/page' && body.format === 'markdown', { results: [{ title: 'TinyFish Page', text: 'tinyfish text' }] }, 'TinyFish Page', 'tinyfish text'],
    ['linkup', 'https://api.linkup.so/v1/fetch', 'authorization', 'Bearer key', (body) => body.url === 'https://example.com/page', { markdown: 'linkup text' }, null, 'linkup text'],
    ['octen', 'https://api.octen.ai/extract', 'authorization', 'Bearer key', (body) => body.urls[0] === 'https://example.com/page', { data: { results: [{ title: 'Octen Page', full_content: 'octen text' }] } }, 'Octen Page', 'octen text'],
  ]
  for (const [provider, endpoint, header, expectedHeader, bodyCheck, payload, expectedTitle, expectedText] of cases) {
    const fetchFn = async (url, init) => {
      if (endpoint) assert.equal(String(url), endpoint, provider)
      else assert.match(String(url), /^https?:\/\/[^/]+/)
      if (header) assert.equal(init.headers[header], expectedHeader, provider)
      if (bodyCheck) assert.equal(bodyCheck(JSON.parse(init.body)), true, provider)
      const isText = typeof payload === 'string'
      return new Response(isText ? payload : JSON.stringify(payload), { headers: { 'content-type': isText ? 'text/plain' : 'application/json' } })
    }
    const page = await fetchPageViaProvider('https://example.com/page', { provider, apiKey: 'key', fallback: false, fetchFn })
    assert.match(page.text, new RegExp(expectedText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), provider)
    if (expectedTitle) assert.equal(page.title, expectedTitle, provider)
  }
  await assert.rejects(
    () => fetchPageViaProvider('https://example.com/exa-nokey', { provider: 'exa', fallback: false, fetchFn: async () => new Response('{}') }),
    (e) => e.code === 'missing_key',
  )
})
test('TinyFish per-URL errors surface, the direct reader works, old builtin settings map to direct, and a stalling reader times out', async () => {
  const fetchFn = async () => new Response(JSON.stringify({ results: [], errors: [{ error: 'bot_blocked', status: 403 }] }), { headers: { 'content-type': 'application/json' } })
  await assert.rejects(
    () => fetchPageViaProvider('https://example.com/blocked', { provider: 'tinyfish', apiKey: 'key', fallback: false, fetchFn }),
    (e) => e.code === 'bad_response' && /bot_blocked/.test(e.message),
  )
  const directFetch = async () => new Response('<html><head><title>Direct</title></head><body><p>direct text</p></body></html>', { headers: { 'content-type': 'text/html' } })
  const direct = await fetchPageViaProvider('https://example.com/direct', { provider: 'direct', fetchFn: directFetch })
  assert.equal(direct.title, 'Direct')
  assert.match(direct.text, /direct text/)
  assert.equal((await import('./extract.mjs')).normalizeReaderProvider('builtin'), 'direct')
  const stalling = async (_url, init) => new Response(new ReadableStream({
    start(controller) {
      init.signal?.addEventListener('abort', () => {
        const e = Error('aborted')
        e.name = 'AbortError'
        controller.error(e)
      })
    },
  }), { headers: { 'content-type': 'text/plain' } })
  await assert.rejects(
    () => fetchPageViaProvider('https://example.com/stall', { provider: 'jina', timeoutMs: 1000, maxRetries: 0, fallback: false, fetchFn: stalling }),
    (e) => e.code === 'timeout' || e.code === 'network',
  )
})
