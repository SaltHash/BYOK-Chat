import test from 'node:test'
import assert from 'node:assert/strict'

const { tokenSplit, attemptTokens, billableAttempt, isResearchHelper } = await import('./tokenParts.ts')

const SYS = 'x'.repeat(400) // 100 estimated tokens
const EARLIER = 'y'.repeat(80) // 20
const ASK = 'z'.repeat(40) // 10
const DOC = 'd'.repeat(200) // 50
const TOOL = 't'.repeat(400) // 100

const att = (text) => ({ name: 'note.txt', kind: 'txt', mime: 'text/plain', data: '', text })
// `full` carries the attachment text, as a sent message does.
const ask = { id: 'u1', r: 'user', t: ASK, full: ASK + DOC, att: [att(DOC)] }
const earlier = [
  { id: 'u0', r: 'user', t: EARLIER },
  { id: 'a0', r: 'assistant', t: 'ok' },
]

const eps = [
  { id: 'e1', name: 'Alpha', on: true, url: 'https://a', model: 'm1', models: ['m1'], prices: { m1: { input: 2, output: 8 } } },
]

const reply = (id, log, over = {}) => ({
  id,
  r: 'assistant',
  t: 'r'.repeat(120), // 30 visible tokens
  sys: SYS,
  toolRounds: [{ text: '', calls: [{ id: 't1', name: 'calc', arguments: '', result: TOOL }] }],
  log,
  ...over,
})

const first = reply('a1', [{ n: 'Alpha', m: 'm1', tin: 500, cacheRead: 120, cacheWrite: 30, tout: 200, cost: 0.5 }])
const split = (msgs, over = {}) => tokenSplit({ chats: [{ id: 'c1', title: 'Chat', msgs }], eps, chatId: 'c1', ...over })
const partOf = (s, id) => s.parts.find((p) => p.id === id)

test('a reply splits reported tokens across the parts that spent them', () => {
  const s = split([...earlier, ask, first])
  assert.equal(s.replies, 1)
  // Input parts are scaled so they add up to tin + cache read + cache write.
  assert.equal(s.totals.input, 650)
  assert.deepEqual(
    s.parts.filter((p) => p.kind === 'input').map((p) => p.id),
    ['system', 'skills', 'toolDefs', 'history', 'docs', 'prompt', 'toolCalls', 'recall'],
  )
  // The estimates (281 tokens) scale to the reported 650, and integer rounding
  // stays on the largest part so the bars add up exactly.
  assert.equal(partOf(s, 'system').tokens, 231)
  assert.equal(partOf(s, 'docs').tokens, 116)
  assert.equal(partOf(s, 'prompt').tokens, 23)
  const inputs = s.parts.filter((p) => p.kind === 'input')
  assert.equal(inputs.reduce((n, p) => n + p.tokens, 0), 650)
  // Cache reads and writes are apportioned across the same input parts.
  assert.equal(s.totals.cached, 150)
  assert.equal(s.parts.filter((p) => p.kind === 'input').reduce((n, p) => n + p.cached, 0), 150)
  assert.equal(s.cachedKnown, true)
  assert.equal(partOf(s, 'system').cached, 54)
  // Output: visible text is the reply, the rest of the provider output is hidden.
  assert.equal(partOf(s, 'reply').tokens, 30)
  assert.equal(partOf(s, 'reasoning').tokens, 170)
  assert.equal(s.totals.output, 200)
  assert.equal(s.totals.tokens, 850)
  assert.equal(s.estimated, false)
  assert.equal(partOf(s, 'reply').share, 0.15)
  assert.equal(partOf(s, 'system').share, 231 / 650)
})

test('without reported usage the split is estimated from the text', () => {
  const unreported = { id: 'a1', r: 'assistant', t: 'ok', sys: SYS.slice(0, 40), log: [{ n: 'Alpha', m: 'm1', tout: 12 }] }
  const s = split([...earlier, ask, unreported])
  assert.equal(s.replies, 1)
  assert.equal(s.estimated, true)
  assert.equal(s.cachedKnown, false)
  assert.equal(s.totals.cached, 0)
  assert.equal(s.totals.input, 91)
  assert.equal(s.averages.tokens, 12)
  // The provider reported no cost, so the endpoint price table estimates it.
  assert.equal(s.averages.cost, 12 * 8 / 1e6)
  assert.equal(s.averages.estimatedCost, true)
  assert.equal(partOf(s, 'reply').tokens, 1)
  assert.equal(partOf(s, 'reasoning').tokens, 11)
})

test('a saved reply keeps its frozen system and tool tokens', () => {
  // The leaned copy drops `sys` and the tool payloads; the frozen counts keep
  // the largest parts of the breakdown from collapsing into the conversation.
  const lean = { id: 'a1', r: 'assistant', t: 'r'.repeat(120), sysTokens: 100, toolTokens: 100, log: [{ n: 'Alpha', m: 'm1', tin: 500, cacheRead: 120, cacheWrite: 30, tout: 200 }] }
  const s = split([...earlier, ask, lean])
  assert.equal(partOf(s, 'system').tokens, 231)
  assert.equal(partOf(s, 'toolCalls').tokens, 231)
  assert.equal(s.totals.input, 650)
})

test('failed attempts are never billable and research helpers are named', () => {
  assert.equal(billableAttempt({ n: 'Alpha', m: 'm1', err: 'boom', tin: 10, tout: 2 }), false)
  assert.equal(billableAttempt({ n: 'Alpha', m: 'm1', tin: 10, tout: 2 }), true)
  assert.equal(attemptTokens({ n: 'A', m: 'm', tin: 10, cacheRead: 3, cacheWrite: 2, tout: 5 }), 20)
  assert.equal(isResearchHelper({ n: 'Alpha (subagent)', m: 'm1' }), true)
  assert.equal(isResearchHelper({ n: 'Alpha (follow-up)', m: 'm1' }), true)
  assert.equal(isResearchHelper({ n: 'Page summary', m: 'm1' }), true)
  assert.equal(isResearchHelper({ n: 'Alpha', m: 'm1', detail: 'Research plan for “x” (2 searches)' }), true)
  assert.equal(isResearchHelper({ n: 'Alpha', m: 'm1', detail: 'The planning reply had no usable JSON, so asked for one strict planning turn.' }), true)
  assert.equal(isResearchHelper({ n: 'Alpha', m: 'm1' }), false)
  assert.equal(isResearchHelper({ n: 'Context compaction', m: 'Alpha · m1' }), false)
})

test('recall tokens are counted separately from tool calls', () => {
  // Live reply: the catalogue tail of the system text plus the result pulled
  // back this reply. The recall payload stays out of the tool-call part.
  const cat = '\n\n# Earlier tool results (recallable)\n- search {"query":"x"} (~400 chars)'
  const recalled = reply('a2', [{ n: 'Alpha', m: 'm1', tout: 10 }], {
    sys: SYS.slice(0, 100) + cat,
    toolRounds: [{ text: '', calls: [{ id: 'r1', name: 'recall_tool_result', arguments: '{"name":"search"}', result: 'q'.repeat(400) }] }],
  })
  const s = split([...earlier, ask, recalled])
  // Catalogue (71 chars -> 18 tokens) + pulled result (400 chars -> 100 tokens).
  assert.equal(partOf(s, 'recall').tokens, 118)
  assert.equal(partOf(s, 'toolCalls').tokens, 5)
  assert.equal(partOf(s, 'system').tokens, 26)
  // Saved reply: the payloads are gone, the frozen recall count stands in.
  const saved = reply('a3', [{ n: 'Alpha', m: 'm1', tout: 10 }], { sys: undefined, toolRounds: undefined, recallTokens: 118, toolTokens: 100 })
  const s2 = split([...earlier, ask, saved])
  assert.equal(partOf(s2, 'recall').tokens, 118)
  assert.equal(partOf(s2, 'toolCalls').tokens, 100)
})
