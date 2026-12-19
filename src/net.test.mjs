import test from 'node:test'
import assert from 'node:assert/strict'
const { providerFetch, isProxyable, setProxyMode, ProxyUnavailableError } = await import('./net.ts')

const realLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
const realFetch = globalThis.fetch
const setLocation = (href) => Object.defineProperty(globalThis, 'location', { configurable: true, value: { href, origin: new URL(href).origin } })

test.afterEach(() => {
  if (realLocation) Object.defineProperty(globalThis, 'location', realLocation)
  else delete globalThis.location
  globalThis.fetch = realFetch
  setProxyMode('auto')
})

test('relay modes: auto retries via relay on block, always relays, off never does', async () => {
  setLocation('http://localhost:5173/')
  assert.equal(isProxyable('https://api.llmtech.eu/v1/chat/completions'), true)
  assert.equal(isProxyable('/api/search'), false)
  assert.equal(isProxyable('ftp://example.com/x'), false)

  const calls = []
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    if (calls.length === 1) throw new TypeError('Failed to fetch')
    return new Response('relayed', { headers: { 'content-type': 'application/json' } })
  }
  assert.equal(await (await providerFetch('https://api.llmtech.eu/v1/chat/completions', { method: 'POST', body: '{}' })).text(), 'relayed')
  assert.deepEqual(calls, [
    'https://api.llmtech.eu/v1/chat/completions',
    '/api/proxy?url=https%3A%2F%2Fapi.llmtech.eu%2Fv1%2Fchat%2Fcompletions',
  ])

  calls.length = 0
  globalThis.fetch = async (url) => { calls.push(String(url)); return new Response('ok') }
  setProxyMode('always')
  await providerFetch('https://api.example.com/v1/models')
  assert.deepEqual(calls, ['/api/proxy?url=https%3A%2F%2Fapi.example.com%2Fv1%2Fmodels'])
  calls.length = 0
  setProxyMode('off')
  await providerFetch('https://api.example.com/v1/models')
  assert.deepEqual(calls, ['https://api.example.com/v1/models'])
})

test('no proxy deployment surfaces a clear error; same-origin and aborted calls never relay', async () => {
  setLocation('http://localhost:5173/')
  let call = 0
  globalThis.fetch = async () => (++call === 1
    ? Promise.reject(new TypeError('Failed to fetch'))
    : new Response('<html>not found</html>', { status: 404, headers: { 'content-type': 'text/html' } }))
  await assert.rejects(providerFetch('https://api.example.com/v1/chat/completions', { method: 'POST', body: '{}' }),
    (e) => e instanceof ProxyUnavailableError && /no request proxy/i.test(e.message))

  const calls = []
  globalThis.fetch = async (url) => { calls.push(String(url)); return new Response('ok') }
  await providerFetch('/api/health')
  assert.deepEqual(calls, ['/api/health'])

  const ac = new AbortController(); ac.abort()
  globalThis.fetch = async (url) => { calls.push(String(url)); throw Object.assign(Error('aborted'), { name: 'AbortError' }) }
  await assert.rejects(providerFetch('https://api.example.com/v1/models', { signal: ac.signal }), /aborted/)
  assert.deepEqual(calls.filter((u) => u.startsWith('/api/proxy')), [])
})


test('a provider HTML error relayed through a working proxy is not a missing proxy', async () => {
  setLocation('http://localhost:5173/')
  let direct = 0
  globalThis.fetch = async () => {
    direct++
    if (direct === 1) throw new TypeError('Failed to fetch')
    return new Response('<html>Cloudflare challenge</html>', { status: 403, headers: { 'content-type': 'text/html' } })
  }
  const res = await providerFetch('https://api.example.com/v1/chat/completions', { method: 'POST', body: '{}' })
  assert.equal(res.status, 403)
  assert.match(await res.text(), /Cloudflare challenge/)

  direct = 0
  globalThis.fetch = async () => {
    direct++
    if (direct === 1) throw new TypeError('Failed to fetch')
    return new Response('<html>not found</html>', { status: 404, headers: { 'content-type': 'text/html' } })
  }
  await assert.rejects(
    providerFetch('https://api.example.com/v1/chat/completions', { method: 'POST', body: '{}' }),
    (e) => e instanceof ProxyUnavailableError && /no request proxy/i.test(e.message),
  )
})

test('a relayed provider HTML 200 page stays a provider answer, not a missing proxy', async () => {
  setLocation('http://localhost:5173/')
  let direct = 0
  globalThis.fetch = async () => {
    direct++
    if (direct === 1) throw new TypeError('Failed to fetch')
    return new Response('<html>Sign in to the gateway</html>', {
      status: 200,
      headers: { 'content-type': 'text/html', 'x-byok-relay': '1' },
    })
  }
  const res = await providerFetch('https://api.example.com/v1/chat/completions', { method: 'POST', body: '{}' })
  assert.equal(res.status, 200)
  assert.match(await res.text(), /Sign in to the gateway/)

  // Without the relay marker, a 200 HTML static host shell is still no proxy.
  direct = 0
  globalThis.fetch = async () => {
    direct++
    if (direct === 1) throw new TypeError('Failed to fetch')
    return new Response('<html>app shell</html>', { status: 200, headers: { 'content-type': 'text/html' } })
  }
  await assert.rejects(
    providerFetch('https://api.example.com/v1/chat/completions', { method: 'POST', body: '{}' }),
    (e) => e instanceof ProxyUnavailableError && /no request proxy/i.test(e.message),
  )
})
