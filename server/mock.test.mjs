import test from 'node:test'
import assert from 'node:assert/strict'

const { apiMock } = await import('./mock.mjs')
const {
  MOCK_SCRIPT_HELP, assistantTurns, fillDeep, mockFill, mockScriptFence, mockScriptFromMessages,
  normalizeMockScript, normalizeStep, normalizeTool, parseMockScript, stepForTurn, stripMockScript, toolResultIndex,
} = await import('./mockScript.mjs')

/* A request shape `readBodyText` and `requestHost` both understand. */
const req = (body, { host = 'localhost', method = 'POST', path = '/api/mock/chat/completions' } = {}) => ({
  method,
  url: `http://${host}${path}`,
  headers: { host, 'content-type': 'application/json' },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
})

const chat = (body) => apiMock(req(body))
const joined = (result) => result.sseChunks.map((c) => (typeof c === 'string' ? c : c.text)).join('')
const events = (result) => joined(result).split('\n\n').filter(Boolean)
  .map((line) => line.replace(/^data: /, ''))
  .filter((data) => data && data !== '[DONE]')
  .map((data) => JSON.parse(data))
const replyText = (result) => events(result).map((e) => e?.choices?.[0]?.delta?.content ?? '').join('')
const finishReason = (result) => events(result).filter((e) => e?.choices?.[0]?.finish_reason).at(-1)?.choices?.[0]?.finish_reason
const usageOf = (result) => events(result).find((e) => e.usage)?.usage
const toolCalls = (result) => events(result)
  .flatMap((e) => e?.choices?.[0]?.delta?.tool_calls ?? [])
  .map((c) => ({ id: c.id, name: c.function?.name, args: JSON.parse(c.function?.arguments ?? '{}') }))

const fence = (script) => `\`\`\`mock\n${JSON.stringify(script)}\n\`\`\`\n`

/* ---------------- script parsing (pure) ---------------- */

test('a fenced script is read from the newest user message', () => {
  const message = 'Before\n```mock\n{"steps":[{"text":"hi"}]}\n```\nafter'
  assert.equal(mockScriptFence(message), '{"steps":[{"text":"hi"}]}')
  assert.equal(mockScriptFence('no fence here'), '')

  const messages = [
    { role: 'user', content: fence({ steps: [{ text: 'first' }] }) },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: fence({ steps: [{ text: 'second' }] }) },
  ]
  // The reply's own text is never a script, and the newest one wins.
  assert.match(mockScriptFromMessages(messages), /second/)
  // The script is plumbing: a prompt echoed back never contains it.
  assert.equal(stripMockScript(`ask about fusion\n\n\`\`\`mock\n{}\n\`\`\`\n`), 'ask about fusion')
  assert.equal(mockScriptFromMessages([{ role: 'assistant', content: fence({ steps: [] }) }]), '')
})

test('a malformed script is reported, not thrown', () => {
  assert.match(parseMockScript('{nope').error, /not valid JSON/)
  assert.match(parseMockScript('   ').error, /empty/)
  assert.match(parseMockScript({}).error, /non-empty "steps"/)
  assert.match(parseMockScript({ steps: ['text'] }).error, /was an object/i)
  assert.equal(parseMockScript({ steps: [{ text: 'ok' }] }).script.steps.length, 1)
  // A bare array of steps is a script too.
  assert.equal(parseMockScript([{ text: 'ok' }]).script.steps.length, 1)
})

test('steps and tools normalize to a predictable shape', () => {
  assert.deepEqual(normalizeTool('search'), { name: 'search', args: {}, delay: 0, id: '' })
  assert.deepEqual(normalizeTool({ tool: 'fetch_page', arguments: { url: 'u' }, delay: 900 }), { name: 'fetch_page', args: { url: 'u' }, delay: 900, id: '' })
  assert.equal(normalizeTool({ args: {} }), null)

  const step = normalizeStep({ text: 'x', tool: 'calc', args: { expression: '1+1' }, chunkDelay: 12, finish: 'length' })
  assert.equal(step.tools.length, 1)
  assert.equal(step.tools[0].name, 'calc')
  assert.equal(step.finish, 'length')
  assert.equal(step.chunkDelay, 12)
  assert.equal(step.delay, 0)
  // An out-of-range delay is clamped instead of pausing a test for an hour.
  assert.equal(normalizeStep({ delay: 10 ** 9 }).delay, 60_000)
})

test('the turn index picks the step, and a script can loop or run out', () => {
  const { script } = parseMockScript({ steps: [{ text: 'a' }, { text: 'b' }] })
  assert.equal(assistantTurns([{ role: 'user' }, { role: 'assistant' }]), 1)
  assert.equal(stepForTurn(script, 0).text, 'a')
  assert.equal(stepForTurn(script, 1).text, 'b')
  assert.equal(stepForTurn(script, 2), null)
  const looped = normalizeMockScript({ steps: [{ text: 'a' }, { text: 'b' }], loop: true })
  assert.equal(stepForTurn(looped, 3).text, 'b')
})

test('tool results are findable by tool name and as the newest', () => {
  const messages = [
    { role: 'assistant', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'search', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: '[Source S1] First result' },
    { role: 'assistant', tool_calls: [{ id: 'c2', type: 'function', function: { name: 'fetch_page', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c2', content: { text: 'page body' } },
  ]
  const index = toolResultIndex(messages)
  assert.equal(index.last, '{"text":"page body"}')
  assert.equal(index.byName.get('search'), '[Source S1] First result')
  assert.equal(mockFill('{{tool_result}}', { toolResult: index }), '{"text":"page body"}')
})

test('placeholders come from the request, and unknown ones stay visible', () => {
  const ctx = {
    user: 'fusion power', system: 'SYSTEM', tools: ['search', 'fetch_page'], turn: 2, model: 'mock-script', steps: 4,
    toolResult: toolResultIndex([
      { role: 'assistant', tool_calls: [{ id: 'c1', function: { name: 'search', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'FOUND' },
    ]),
  }
  assert.equal(mockFill('{{user}} / {{tools}} / {{turn}} / {{model}} / {{steps}}', ctx), 'fusion power / search, fetch_page / 2 / mock-script / 4')
  assert.equal(mockFill('{{ Tool_Result }}', ctx), 'FOUND')
  assert.equal(mockFill('{{tool_result:search}}', ctx), 'FOUND')
  assert.equal(mockFill('{{tool_result:fetch_page}}', ctx), '')
  // A typo is visible instead of silently empty.
  assert.equal(mockFill('{{tool_reslut}}', ctx), '{{tool_reslut}}')
})

test('placeholder values keep the tool arguments valid JSON', () => {
  const ctx = { toolResult: { last: 'he said "hi"\nand left', byName: new Map() } }
  const args = fillDeep({ query: '{{tool_result}}', count: 3 }, ctx)
  assert.deepEqual(args, { query: 'he said "hi"\nand left', count: 3 })
  assert.equal(JSON.parse(JSON.stringify(args)).query, 'he said "hi"\nand left')
})

/* ---------------- the route ---------------- */

test('a script streams its text, reasoning and finish reason', async () => {
  const result = await chat({
    model: 'mock-script',
    messages: [{ role: 'user', content: `the test\n\n${fence({ steps: [{ reasoning: 'Thinking about {{user}}.', text: 'Answer: {{user}}', chunkDelay: 5 }] })}` }],
  })
  assert.equal(result.status, 200)
  const evs = events(result)
  assert.equal(evs.map((e) => e.choices?.[0]?.delta?.reasoning_content ?? '').join(''), 'Thinking about the test.')
  assert.equal(replyText(result), 'Answer: the test')
  assert.equal(finishReason(result), 'stop')
  // chunkDelay paces the stream rather than batching it.
  assert.ok(result.sseChunks.some((c) => typeof c === 'object' && c.delayMs === 5))
})

test('the second turn sees the tool result through a placeholder', async () => {
  const script = { steps: [{ tool: 'search', args: { query: '{{user}}', count: 3 } }, { text: 'Result was: {{tool_result:search}}' }] }
  const user = { role: 'user', content: `the test\n\n${fence(script)}` }

  const first = await chat({ model: 'mock-script', messages: [user] })
  assert.deepEqual(toolCalls(first), [{ id: 'call_mock_1_1', name: 'search', args: { query: 'the test', count: 3 } }])
  assert.equal(finishReason(first), 'tool_calls')

  const second = await chat({
    model: 'mock-script',
    messages: [
      user,
      { role: 'assistant', tool_calls: [{ id: 'call_mock_1_1', type: 'function', function: { name: 'search', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call_mock_1_1', content: '[Source S1] A very real result' },
    ],
  })
  assert.equal(replyText(second), 'Result was: [Source S1] A very real result')
})

test('several tool calls in one turn arrive with their own ids and delays', async () => {
  const result = await chat({
    model: 'mock-script',
    messages: [{ role: 'user', content: fence({ steps: [{ tools: [{ name: 'search', args: { query: 'a' }, delay: 400 }, { name: 'fetch_page', args: { url: 'https://example.test' } }] }] }) }],
  })
  assert.deepEqual(toolCalls(result), [
    { id: 'call_mock_1_1', name: 'search', args: { query: 'a' } },
    { id: 'call_mock_1_2', name: 'fetch_page', args: { url: 'https://example.test' } },
  ])
  assert.ok(result.sseChunks.some((c) => typeof c === 'object' && c.delayMs === 400))
})

test('a script can fail the request, end a reply, pin usage, or emit raw chunks', async () => {
  const error = await chat({ model: 'mock-script', messages: [{ role: 'user', content: fence({ steps: [{ error: { status: 429, message: 'Slow down' } }] }) }] })
  assert.equal(error.status, 429)
  assert.equal(error.body.error.message, 'Slow down')

  const limited = await chat({ model: 'mock-script', messages: [{ role: 'user', content: fence({ steps: [{ text: 'cut', finish: 'length' }] }) }] })
  assert.equal(finishReason(limited), 'length')

  const used = await chat({ model: 'mock-script', messages: [{ role: 'user', content: fence({ steps: [{ text: 'x', usage: { in: 1200, out: 90 } }] }) }] })
  assert.deepEqual(usageOf(used), { prompt_tokens: 1200, completion_tokens: 90, total_tokens: 1290 })

  const raw = await chat({ model: 'mock-script', messages: [{ role: 'user', content: fence({ steps: [{ raw: [{ marker: 'custom' }, 'data: {"marker":"string"}\n\n'] }] }) }] })
  assert.ok(events(raw).some((e) => e.marker === 'custom'))
  assert.ok(joined(raw).includes('"marker":"string"'))
})

test('a missing or broken script explains itself instead of failing silently', async () => {
  const broken = await chat({ model: 'mock-script', messages: [{ role: 'user', content: '```mock\n{oops\n```' }] })
  assert.equal(broken.status, 200)
  assert.match(replyText(broken), /Mock script error/)
  assert.match(replyText(broken), /not valid JSON/)

  const none = await chat({ model: 'mock-script', messages: [{ role: 'user', content: 'just chatting' }] })
  // No script: the model falls back to the canned markdown reply, which points
  // at the other test models.
  assert.match(replyText(none), /Mock markdown stream/)

  const spent = await chat({
    model: 'mock-script',
    messages: [
      { role: 'user', content: fence({ steps: [{ text: 'one' }] }) },
      { role: 'assistant', content: 'one' },
    ],
  })
  assert.match(replyText(spent), /Mock script finished/)
  assert.match(replyText(spent), /"loop": true/)
})

test('the help text documents every field the parser accepts', () => {
  for (const key of ['text', 'reasoning', 'tool', 'tools', 'delay', 'chunkDelay', 'finish', 'usage', 'error', 'raw', 'loop']) {
    assert.ok(MOCK_SCRIPT_HELP.includes(key), `help should document ${key}`)
  }
  for (const key of ['user', 'system', 'tools', 'turn', 'model', 'steps', 'tool_result']) {
    assert.ok(MOCK_SCRIPT_HELP.includes(`{{${key}}}`), `help should document {{${key}}}`)
  }
})

test('a direct caller can send the script as a request field', async () => {
  const result = await chat({ model: 'mock-script', mockScript: { steps: [{ text: 'from the body' }] }, messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(replyText(result), 'from the body')
})

test('the route stays local and lists the scripted model', async () => {
  const remote = await apiMock(req({ messages: [] }, { host: 'byok.example.com' }))
  assert.equal(remote.status, 404)

  const listed = await apiMock(req(null, { method: 'GET', path: '/api/mock/models' }))
  assert.equal(listed.status, 200)
  assert.ok(listed.body.data.some((m) => m.id === 'mock-script'))
})

test('the canned models still work alongside scripts', async () => {
  const markdown = await chat({ model: 'mock-markdown', messages: [{ role: 'user', content: 'hi' }] })
  assert.match(replyText(markdown), /## Mock markdown stream/)
  // A script in the message wins over the canned reply for any mock model.
  const scripted = await chat({ model: 'mock-markdown', messages: [{ role: 'user', content: fence({ steps: [{ text: 'scripted instead' }] }) }] })
  assert.equal(replyText(scripted), 'scripted instead')
})
