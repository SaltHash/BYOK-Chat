import test from 'node:test'
import assert from 'node:assert/strict'

const { parseHeaders, mcpToolName, mcpBindings, parseMcpSse, formatMcpContent, McpClient, McpStdioClient, toolParameters, MCP_PROTOCOL_VERSION, parseMcpConfig, isStdioMcp, isMcpReady } = await import('./mcp.ts')
const json = (body, init = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) } })

test('headers drop transport headers; tool names stay provider-safe and collision-free', () => {
  assert.deepEqual(parseHeaders('Authorization: Bearer abc:def\nHost: evil\nContent-Type: text/plain\nbad line'), { Authorization: 'Bearer abc:def' })
  assert.ok(mcpToolName({ name: 'a'.repeat(80) }, 'b'.repeat(80)).length <= 64)
  const servers = [
    { id: '1', name: 'Files', url: 'https://a.example/mcp', headers: '', on: true, tools: [{ name: 'read' }, { name: 'write' }] },
    { id: '2', name: 'Files', url: 'https://b.example/mcp', headers: '', on: true, tools: [{ name: 'read' }] },
    { id: '3', name: 'Off', url: 'https://c.example/mcp', headers: '', on: false, tools: [{ name: 'read' }] },
  ]
  assert.deepEqual(mcpBindings(servers).map((b) => b.name), ['mcp_files_read', 'mcp_files_write', 'mcp_files_read_2'])
})

test('SSE parsing picks the matching id and ignores notifications', () => {
  const body = [': ping', 'event: message', 'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}', '', 'event: message', 'data: {"jsonrpc":"2.0",', 'data: "id":4,"result":{"ok":true}}', ''].join('\n')
  assert.deepEqual(parseMcpSse(body, 4).result, { ok: true })
  assert.equal(parseMcpSse(body, 5), null)
})

test('tool results flatten text and surface errors; malformed schemas degrade permissively', async () => {
  assert.equal(formatMcpContent({ content: [{ type: 'text', text: 'hello' }, { type: 'text', text: 'world' }] }), 'hello\n\nworld')
  assert.match(formatMcpContent({ content: [{ type: 'image', mimeType: 'image/png', data: 'AAAA' }] }), /image image\/png returned/)
  const schema = { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] }
  assert.deepEqual(toolParameters({ name: 'x', inputSchema: schema }), schema)
  assert.deepEqual(toolParameters({ name: 'x' }), { type: 'object', properties: {}, additionalProperties: true })

  const fetchFn = async (_u, init) => {
    const body = JSON.parse(init.body)
    if (body.method === 'initialize') return json({ jsonrpc: '2.0', id: body.id, result: {} })
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 })
    if (body.method === 'tools/call') return json({ jsonrpc: '2.0', id: body.id, result: { isError: true, content: [{ type: 'text', text: 'bad input' }] } })
    return json({ jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'no such method' } })
  }
  const client = new McpClient('https://mcp.example/mcp', {}, fetchFn)
  await assert.rejects(() => client.callTool('x', {}), /reported an error: bad input/)
  await assert.rejects(() => client.listTools(), /no such method/)
})

test('client initializes once, keeps session + protocol headers, paginates, and calls tools', async () => {
  const calls = []
  const fetchFn = async (_url, init) => {
    const body = JSON.parse(init.body)
    calls.push({ body, headers: init.headers })
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 })
    if (body.method === 'initialize') return json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: MCP_PROTOCOL_VERSION, serverInfo: { name: 'Fake', version: '1.0' } } }, { headers: { 'mcp-session-id': 'sess-1' } })
    if (body.method === 'tools/list') return body.params.cursor
      ? json({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'echo' }] } })
      : json({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'ping' }], nextCursor: 'p2' } })
    if (body.method === 'tools/call') return json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: `pong:${body.params.arguments.text}` }] } })
    throw Error(`unexpected ${body.method}`)
  }
  const client = new McpClient('https://mcp.example/mcp', { Authorization: 'Bearer t' }, fetchFn)
  assert.deepEqual((await client.listTools()).map((t) => t.name), ['ping', 'echo'])
  assert.equal(client.serverInfo.name, 'Fake')
  assert.equal(calls.filter((c) => c.body.method === 'initialize').length, 1)
  assert.equal(calls[0].headers['mcp-protocol-version'], undefined)
  assert.equal(calls[2].headers['mcp-protocol-version'], MCP_PROTOCOL_VERSION)
  assert.ok(calls.every((c, i) => i < 2 || c.headers['mcp-session-id'] === 'sess-1'))
  assert.equal(await client.callTool('echo', { text: 'hi' }), 'pong:hi')
})

test('network failure explains CORS; a stalled body still times out', async () => {
  const dead = new McpClient('https://mcp.example/mcp', {}, async () => { throw new TypeError('Failed to fetch') })
  await assert.rejects(() => dead.listTools(), /CORS/)

  const stallBody = (init) => new Promise((_res, rej) => {
    const fail = () => rej(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }))
    if (init?.signal?.aborted) return fail()
    init?.signal?.addEventListener('abort', fail, { once: true })
  })
  const stall = (ct) => async (_u, init) => ({ ok: true, status: 200, headers: { get: () => ct }, text: () => stallBody(init) })
  await assert.rejects(() => new McpClient('https://mcp.example/mcp', {}, stall(null), 1100).listTools(), /timed out after 1s/)
  await assert.rejects(() => new McpStdioClient({ command: '/bin/server', args: [], env: {} }, 1100, stall('application/json')).callTool('x', {}), /timed out after 1s/)
})

test('config import: one representative per shape, duplicates and junk explained', () => {
  const { servers, skipped } = parseMcpConfig(JSON.stringify({ mcpServers: {
    Local: { command: '/bin/local-mcp', args: ['--stdio'] },
    Remote: { url: 'https://r.example/mcp', headers: { Authorization: 'Bearer t' } },
  } }))
  assert.equal(skipped.length, 0); assert.equal(servers.length, 2)
  const local = servers.find((s) => s.name === 'Local')
  assert.equal(local.transport, 'stdio'); assert.deepEqual(local.args, ['--stdio'])
  assert.ok(isStdioMcp(local) && isMcpReady(local))
  assert.equal(servers.find((s) => s.name === 'Remote').headers, 'Authorization: Bearer t')

  // VS Code shape and a bare map still import.
  assert.deepEqual(parseMcpConfig(JSON.stringify({ mcp: { servers: { Gh: { type: 'http', url: 'https://gh.example/mcp' } } } })).servers.map((s) => s.name), ['Gh'])
  assert.deepEqual(parseMcpConfig(JSON.stringify({ name: 'One', url: 'https://one.example/mcp' })).servers.map((s) => s.name), ['One'], 'a lone named object imports as one server')
  assert.equal(parseMcpConfig(JSON.stringify({ Remote: { serverUrl: 'https://r.example/mcp' } })).servers[0].url, 'https://r.example/mcp')

  const dup = parseMcpConfig(JSON.stringify({ mcpServers: {
    Files: { url: 'https://files.example/mcp/' }, Broken: { type: 'stdio' }, Bad: { url: 'ftp://x.example/mcp' },
  } }), [{ id: 'x', name: 'Files', transport: 'http', url: 'https://files.example/mcp', headers: '', on: true }])
  assert.equal(dup.servers.length, 0)
  const reasons = dup.skipped.map((s) => `${s.name}:${s.reason}`).join('|')
  assert.match(reasons, /Files:already in the list/)
  assert.match(reasons, /Broken:a local server needs a "command"/)
  assert.match(reasons, /Bad:the URL is not http\(s\)/)
  assert.throws(() => parseMcpConfig('not json'), /not valid JSON/)
})

test('stdio client keeps one bridge session, closes it, and explains a missing bridge', async () => {
  const calls = []
  const fetchFn = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : null })
    if (init.method === 'DELETE') return new Response(null, { status: 204 })
    const m = JSON.parse(init.body).message
    if (m.method === 'notifications/initialized') return new Response(null, { status: 202 })
    const reply = m.method === 'initialize'
      ? { jsonrpc: '2.0', id: m.id, result: { protocolVersion: MCP_PROTOCOL_VERSION, serverInfo: { name: 'Local' } } }
      : { jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'ping' }] } }
    return new Response(JSON.stringify({ sessionId: 'sess-9', message: reply }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const client = new McpStdioClient({ command: '/bin/server', args: ['--stdio'], env: { A: '1' } }, 5000, fetchFn)
  assert.deepEqual((await client.listTools()).map((t) => t.name), ['ping'])
  assert.equal(calls[0].body.sessionId, undefined)
  assert.equal(calls[1].body.sessionId, 'sess-9')
  await client.close()
  assert.equal(calls.at(-1).method, 'DELETE')
  assert.match(calls.at(-1).url, /session=sess-9/)

  const noBridge = new McpStdioClient({ command: '/bin/server', args: [], env: {} }, 5000, async () => new Response(null, { status: 404, headers: { 'content-type': 'application/json' } }))
  await assert.rejects(() => noBridge.listTools(), /Node host/)
})
