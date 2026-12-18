import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

// Full-stack integration against the real server.mjs over real sockets.
// Only the behaviours unit and worker tests cannot prove stay here: the
// stdio bridge session relay, proxy SSE through a socket, and one
// health + sync smoke. Everything else is covered in server/*.test.mjs
// and tests/worker/worker.test.mjs.

const freePort = () => new Promise((resolve, reject) => {
  const s = createNetServer()
  s.once('error', reject)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) })
})
const staticDir = mkdtempSync(join(tmpdir(), 'byok-static-'))
writeFileSync(join(staticDir, 'index.html'), '<html><body>byok</body></html>')

const port = await freePort()
const base = `http://127.0.0.1:${port}`
const child = spawn(process.execPath, ['server.mjs'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(port), STATIC_DIR: staticDir, DATABASE_URL: '', TINYFISH_API_KEY: '', SEARCH_API_KEY: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
child.stderr.on('data', () => {})
test.after(() => { child.kill('SIGTERM') })

for (let waited = 0; ; waited += 100) {
  try { if ((await fetch(`${base}/api/health`)).ok) break } catch { /* not listening yet: retry until timeout */ }
  if (waited > 10_000) throw new Error('server did not become healthy in time')
  await new Promise((r) => setTimeout(r, 100))
}
const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

test('health + sync smoke over HTTP', async () => {
  const health = await (await fetch(`${base}/api/health`)).json()
  assert.equal(health.ok, true)
  const id = randomBytes(12).toString('base64url').slice(0, 16).padEnd(16, 'A')
  const token = `byok1-${id}-${randomBytes(33).toString('base64url').slice(0, 43).padEnd(43, 'a')}`
  const sealed = { encrypted: Buffer.from(JSON.stringify({ v: 4, storeVersion: 18, settings: { themeMode: 'dark' }, chats: [], workspaces: {}, selectedRevision: {} }), 'utf8').toString('base64') }
  assert.equal((await (await post('/api/sync/push', { token, payload: sealed })).json()).ok, true)
  const pulled = await fetch(`${base}/api/sync/pull`, { headers: { authorization: `Bearer ${token}` } })
  assert.equal(pulled.status, 200)
  assert.equal(JSON.parse(Buffer.from((await pulled.json()).payload.encrypted, 'base64').toString('utf8')).settings.themeMode, 'dark')
})

// --- proxy SSE through a real socket ---------------------------------------
let lastRelay = null
const upstream = createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  lastRelay = { method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString() }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'access-control-allow-origin': '*', 'set-cookie': 'upstream=1' })
  res.write('data: {"choices":[{"delta":{"content":"hel"}}]}\n\n')
  res.write('data: {"choices":[{"delta":{"content":"lo"}}]}\n\n')
  res.end('data: [DONE]\n\n')
})
await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
const upstreamOrigin = `http://127.0.0.1:${upstream.address().port}`
test.after(() => { upstream.close() })

test('proxy relays a POST to a provider with no CORS support, streaming SSE', async () => {
  const res = await fetch(`${base}/api/proxy?url=${encodeURIComponent(`${upstreamOrigin}/v1/chat/completions`)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer relay-key', origin: base, cookie: 'should=not-forward' },
    body: JSON.stringify({ model: 'mock', stream: true }),
  })
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') || '', /text\/event-stream/)
  assert.equal(res.headers.get('access-control-allow-origin'), null)
  assert.equal(res.headers.get('set-cookie'), null)
  const text = await res.text()
  assert.match(text, /"hel"/)
  assert.match(text, /\[DONE\]/)
  assert.equal(lastRelay.method, 'POST')
  assert.equal(lastRelay.headers.authorization, 'Bearer relay-key')
  assert.equal(lastRelay.headers.origin, undefined)
  assert.equal(lastRelay.headers.cookie, undefined)
  assert.equal(lastRelay.body, JSON.stringify({ model: 'mock', stream: true }))
})

// --- stdio bridge session relay --------------------------------------------
const fakeMcp = join(tmpdir(), `byok-fake-mcp-${process.pid}.mjs`)
writeFileSync(fakeMcp, `
let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let newline
  while ((newline = buffer.indexOf('\\n')) >= 0) {
    const line = buffer.slice(0, newline)
    buffer = buffer.slice(newline + 1)
    if (!line.trim()) continue
    const message = JSON.parse(line)
    if (message.id == null) continue
    let result = {}
    if (message.method === 'initialize') result = { protocolVersion: '2025-06-18', serverInfo: { name: 'Fake stdio', version: '0.0.1' }, capabilities: {} }
    else if (message.method === 'tools/list') result = { tools: [{ name: 'echo', description: 'Echo text', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] }
    else if (message.method === 'tools/call') result = { content: [{ type: 'text', text: 'echo:' + (message.params?.arguments?.text ?? '') }] }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\\n')
  }
})
`)

test('stdio bridge starts a local command server and relays a session, then kills it', async () => {
  const started = await post('/api/mcp/stdio', {
    server: { command: process.execPath, args: [fakeMcp], env: { BYOK_TEST: '1' } },
    message: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
  })
  assert.equal(started.status, 200)
  const first = await started.json()
  assert.equal(first.message.result.serverInfo.name, 'Fake stdio')
  assert.match(first.sessionId, /^[0-9a-f-]{36}$/)

  const listed = await post('/api/mcp/stdio', { sessionId: first.sessionId, message: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} } })
  assert.deepEqual((await listed.json()).message.result.tools.map((t) => t.name), ['echo'])

  const called = await post('/api/mcp/stdio', { sessionId: first.sessionId, message: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'echo', arguments: { text: 'hi' } } } })
  assert.equal((await called.json()).message.result.content[0].text, 'echo:hi')

  assert.equal((await fetch(`${base}/api/mcp/stdio?session=${first.sessionId}`, { method: 'DELETE' })).status, 204)
  const gone = await post('/api/mcp/stdio', { sessionId: first.sessionId, message: { jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} } })
  assert.equal(gone.status, 404)
  assert.equal((await gone.json()).code, 'no_session')
})
