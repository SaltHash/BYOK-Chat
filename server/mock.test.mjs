import test from 'node:test'
import assert from 'node:assert/strict'

const { apiMock } = await import('./mock.mjs')
const { mockScriptFromMessages, parseMockScript, stepForTurn, mockFill, toolResultIndex } = await import('./mockScript.mjs')
const { parseResearchPlan } = await import('../src/research.ts')

const req = (body, { host = 'localhost', method = 'POST', path = '/api/mock/chat/completions', peer } = {}) => ({
  method,
  url: `http://${host}${path}`,
  headers: { host, 'content-type': 'application/json' },
  ...(peer ? { socket: { remoteAddress: peer } } : {}),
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
const toolCalls = (result) => events(result)
  .flatMap((e) => e?.choices?.[0]?.delta?.tool_calls ?? [])
  .map((c) => ({ id: c.id, name: c.function?.name, args: JSON.parse(c.function?.arguments ?? '{}') }))
const fence = (script) => `\`\`\`mock\n${JSON.stringify(script)}\n\`\`\`\n`

test('script parsing: newest fence wins, malformed scripts are reported not thrown, turns pick steps and loop or run out', () => {
  const messages = [
    { role: 'user', content: fence({ steps: [{ text: 'first' }] }) },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: fence({ steps: [{ text: 'second' }] }) },
  ]
  assert.match(mockScriptFromMessages(messages), /second/)
  assert.equal(mockScriptFromMessages([{ role: 'assistant', content: fence({ steps: [] }) }]), '')
  assert.match(parseMockScript('{nope').error, /not valid JSON/)
  assert.match(parseMockScript('   ').error, /empty/)
  assert.match(parseMockScript({}).error, /non-empty "steps"/)
  assert.equal(parseMockScript([{ text: 'ok' }]).script.steps.length, 1, 'a bare array of steps is a script')
  const { script } = parseMockScript({ steps: [{ text: 'a' }, { text: 'b' }] })
  assert.equal(stepForTurn(script, 1).text, 'b')
  assert.equal(stepForTurn(script, 2), null)
  const looped = parseMockScript({ steps: [{ text: 'a' }, { text: 'b' }], loop: true }).script
  assert.equal(stepForTurn(looped, 3).text, 'b')
})

test('placeholders come from the request, unknown ones stay visible, and values keep tool arguments valid JSON', () => {
  const ctx = {
    user: 'fusion power', system: 'SYSTEM', tools: ['search', 'fetch_page'], turn: 2, model: 'mock-script', steps: 4,
    toolResult: toolResultIndex([
      { role: 'assistant', tool_calls: [{ id: 'c1', function: { name: 'search', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'FOUND' },
    ]),
  }
  assert.equal(mockFill('{{user}} / {{tools}} / {{turn}} / {{model}} / {{steps}}', ctx), 'fusion power / search, fetch_page / 2 / mock-script / 4')
  assert.equal(mockFill('{{tool_result:search}}', ctx), 'FOUND')
  assert.equal(mockFill('{{tool_reslut}}', ctx), '{{tool_reslut}}', 'a typo is visible instead of silently empty')
})

test('a script streams text and tool calls across turns, sees tool results, and a direct mockScript field works', async () => {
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
  const direct = await chat({ model: 'mock-script', mockScript: { steps: [{ text: 'from the body' }] }, messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(replyText(direct), 'from the body')
  const broken = await chat({ model: 'mock-script', messages: [{ role: 'user', content: '```mock\n{oops\n```' }] })
  assert.match(replyText(broken), /Mock script error/)
})

test('the demo model only calls local tools the request offered, and a chat script wins over the demo reply', async () => {
  const tools = [{ type: 'function', function: { name: 'calc' } }, { type: 'function', function: { name: 'count' } }]
  const first = await chat({ model: 'mock-demo', tools, messages: [{ role: 'user', content: 'hi' }] })
  assert.match(replyText(first), /Local demo stream/)
  assert.deepEqual(toolCalls(first).map((c) => c.name), ['calc', 'count'])
  assert.equal(finishReason(first), 'tool_calls')
  const bare = await chat({ model: 'mock-demo', messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(toolCalls(bare).length, 0)
  const searchOnly = await chat({ model: 'mock-demo', tools: [{ type: 'function', function: { name: 'search' } }], messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(toolCalls(searchOnly).length, 0, 'web search needs a provider key, so the demo never reaches for it')
  const scripted = await chat({ model: 'mock-demo', messages: [{ role: 'user', content: fence({ steps: [{ text: 'scripted instead' }] }) }] })
  assert.equal(replyText(scripted), 'scripted instead')
})

test('the route stays local: a remote socket cannot claim it with a localhost Host, and models are listed', async () => {
  assert.equal((await apiMock(req({ messages: [] }, { host: 'byok.example.com' }))).status, 404)
  assert.equal((await apiMock(req({ messages: [] }, { host: 'localhost', peer: '203.0.113.9' }))).status, 404)
  assert.equal((await apiMock(req({ messages: [] }, { host: 'app.example.com', peer: '::1' }))).status, 200)
  const listed = await apiMock(req(null, { method: 'GET', path: '/api/mock/models' }))
  assert.equal(listed.status, 200)
  assert.ok(listed.body.data.some((m) => m.id === 'mock-script'))
})

test('research contract: the mock drafts a parseable plan, searches twice, then closes with an abstract and a cited report', async () => {
  const planSystem = 'You draft a deep-research plan for a topic, the way a careful analyst would outline the work before starting.'
  const planResult = await chat({
    model: 'mock-script',
    tools: [{ type: 'function', function: { name: 'search' } }],
    messages: [
      { role: 'system', content: planSystem },
      { role: 'user', content: `Topic: fusion power\n\n${fence({ steps: [{ text: 'not this' }] })}` },
    ],
  })
  const plan = parseResearchPlan(replyText(planResult))
  assert.ok(plan, 'the plan JSON should parse and research ignores a chat script')
  assert.equal(plan.startNow, true)
  assert.deepEqual(plan.steps.map((s) => s.kind), ['search', 'analyze', 'report'])
  assert.doesNotMatch(replyText(planResult), /not this/)

  const system = { role: 'system', content: '# Task\nYou are doing deep research on: fusion power.' }
  const user = { role: 'user', content: 'Topic: fusion power' }
  const tools = [{ type: 'function', function: { name: 'search' } }]
  const first = await chat({ model: 'mock-script', tools, messages: [system, user] })
  assert.deepEqual(toolCalls(first), [{ id: 'call_mock_research_1', name: 'search', args: { query: 'mock research: fusion power' } }])
  const oneSearch = [system, user,
    { role: 'assistant', tool_calls: [{ id: 'call_mock_research_1', type: 'function', function: { name: 'search', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'call_mock_research_1', content: '[Source S1] Mock Research Brief' }]
  const second = await chat({ model: 'mock-script', tools, messages: oneSearch })
  assert.deepEqual(toolCalls(second), [{ id: 'call_mock_research_2', name: 'search', args: { query: 'mock research: fusion power' } }])
  const twoSearches = [...oneSearch,
    { role: 'assistant', tool_calls: [{ id: 'call_mock_research_2', type: 'function', function: { name: 'search', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'call_mock_research_2', content: '[Source S2] Mock Field Notes' }]
  const closing = await chat({ model: 'mock-script', tools, messages: twoSearches })
  assert.equal(toolCalls(closing).length, 0)
  assert.match(replyText(closing), /\[S1\]\[S2\]\[S3\]/)

  const { RESEARCH_REPORT_ASK } = await import('../src/research.ts')
  const report = await chat({ model: 'mock-script', messages: [system, { role: 'user', content: RESEARCH_REPORT_ASK }] })
  assert.match(replyText(report), /## TL;DR/)
  assert.match(replyText(report), /\[S1\]/)
})

test('a large valid request with an inline image is accepted, not refused at 256 KB', async () => {
  const image = 'A'.repeat(400_000)
  const result = await chat({
    model: 'mock-demo',
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: 'describe this image' },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${image}` } },
      ],
    }],
  })
  assert.equal(result.status, 200)
  assert.match(replyText(result), /Local demo stream/)
})


test('a script whose reply contains a fenced code block is parsed and stripped whole', async () => {
  const text = 'Here is code:\n```js\nconst x = 1\n```\nDone.'
  const script = { steps: [{ text }] }
  const run = await chat({ model: 'mock-script', messages: [{ role: 'user', content: `show the code\n\n${fence(script)}` }] })
  assert.equal(replyText(run), text)
  const echoed = { steps: [{ text: 'User said: {{user}}' }] }
  const second = await chat({ model: 'mock-script', messages: [{ role: 'user', content: `show the code\n\n${fence(echoed)}` }] })
  assert.equal(replyText(second), 'User said: show the code')
})

test('a stream:false request gets one JSON completion instead of an SSE stream', async () => {
  const script = { steps: [{ text: 'The answer is 4.', usage: { in: 11, out: 7 }, tools: [{ name: 'calc', args: { expression: '2+2' } }] }] }
  const result = await chat({ model: 'mock-script', stream: false, messages: [{ role: 'user', content: fence(script) }] })
  assert.equal(result.sseChunks, undefined, 'a non-streaming answer is not a chunk list')
  assert.match(result.headers['content-type'], /application\/json/)
  assert.equal(result.body.object, 'chat.completion')
  assert.equal(result.body.usage.prompt_tokens, 11)
  assert.equal(result.body.usage.completion_tokens, 7)
  const choice = result.body.choices[0]
  assert.equal(choice.message.role, 'assistant')
  assert.equal(choice.message.content, 'The answer is 4.')
  assert.equal(choice.finish_reason, 'tool_calls')
  assert.deepEqual(choice.message.tool_calls.map((c) => [c.id, c.function.name, JSON.parse(c.function.arguments)]), [['call_mock_1_1', 'calc', { expression: '2+2' }]])
  // The demo model answers the same shape, and its text arrives as one message.
  const demo = await chat({ model: 'mock-demo', stream: false, messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(demo.body.choices[0].finish_reason, 'stop')
  assert.match(demo.body.choices[0].message.content, /Local demo stream/)
  // A streaming request is unchanged: the same script still arrives as chunks.
  const streamed = await chat({ model: 'mock-script', stream: true, messages: [{ role: 'user', content: fence(script) }] })
  assert.equal(streamed.body, null)
  assert.ok(Array.isArray(streamed.sseChunks))
})

test('a new script sent later in the same chat starts at its first step', async () => {
  const earlier = [
    { role: 'user', content: 'first question' },
    { role: 'assistant', content: 'first answer' },
  ]
  const late = { steps: [{ text: 'second answer' }] }
  const plain = await chat({ model: 'mock-script', messages: [...earlier, { role: 'user', content: `second question\n\n${fence(late)}` }] })
  assert.equal(replyText(plain), 'second answer')

  const toolScript = { steps: [{ tool: 'calc', args: { expression: '2+2' } }, { text: 'tool answered' }] }
  const question = { role: 'user', content: `calculate\n\n${fence(toolScript)}` }
  const first = await chat({ model: 'mock-script', messages: [...earlier, question] })
  const calls = toolCalls(first)
  assert.deepEqual(calls.map((c) => c.name), ['calc'], 'step 0 calls the tool')
  const continued = await chat({
    model: 'mock-script',
    messages: [
      ...earlier,
      question,
      { role: 'assistant', tool_calls: [{ id: calls[0].id, type: 'function', function: { name: 'calc', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: calls[0].id, content: '4' },
    ],
  })
  assert.equal(replyText(continued), 'tool answered', 'the follow-up turn still plays step 1')
})
