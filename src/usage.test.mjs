import test from 'node:test'
import assert from 'node:assert/strict'

const {
  attemptLogsFromRows, chatAttemptLogs, lastReplyBy, lastLogMessage, allAttemptLogs, allAttemptAts,
  deriveUsage, groupUsage, usageRange, SESSION_START, NO_LOGS, endpointNameOf,
} = await import('./usage.ts')

const log1 = [{ n: 'A', m: 'a-model', tin: 100, tout: 20, at: 1000 }]
const log2 = [{ n: 'A', m: 'a-model', tin: 300, tout: 40, at: 2000 }]
const chat = {
  id: 'c1',
  msgs: [
    { id: 'u1', r: 'user', t: 'hi', at: 900 },
    { id: 'a1', r: 'assistant', t: 'yo', by: 'A', log: log1, at: 1000 },
    { id: 'a2', r: 'assistant', t: 'streaming...', at: 1500 },
    { id: 'a3', r: 'assistant', t: 'done', by: 'A', log: log2, at: 2000 },
  ],
}
const chats = [chat, { id: 'c2', msgs: [{ id: 'b1', r: 'assistant', t: '', log: [{ n: 'B', m: 'b-model', err: 'nope', at: 3000 }], at: 3000 }] }]

test('deriveUsage shows the final-round prompt as context, not cumulative tool-round spend', () => {
  const logs = [[{ n: 'A', m: 'a-model', tin: 900, tout: 100, contextTin: 300, contextTout: 40, at: 1 }]]
  const u = deriveUsage({ logs, lastBy: 'A', eps: [], sel: null, manualLimit: 1000 })
  assert.equal(u.tin, 900, 'billing still sees every round')
  assert.equal(u.contextTin, 300)
  assert.equal(u.contextTout, 40)
  assert.equal(u.tok, 340, 'context is the final prompt plus the final reply, not every round')
  assert.equal(u.over, false)
})

test('deriveUsage prefers provider-reported cost and the selection limit', () => {
  const reported = [[{ n: 'A', m: 'a-model', tin: 10, tout: 5, cost: 0.5, at: 1 }]]
  const eps = [
    { id: 'e1', name: 'A', on: true, url: 'https://x', model: 'a-model' },
    { id: 'e2', name: 'B', on: true, url: 'https://y', model: 'b-model', modelContext: { 'b-model': 64000 } },
  ]
  const u = deriveUsage({ logs: reported, lastBy: 'A', eps, sel: { k: 'ep', id: 'e2', model: 'b-model' }, manualLimit: 128000 })
  assert.equal(u.replyCost, 0.5, 'reported spend wins')
  assert.equal(u.chatCost, 0.5)
  assert.equal(u.limit, 64000, 'selection model context applies when the reply has none')
})

test('deriveUsage with no logs reports an empty meter at the manual limit', () => {
  const u = deriveUsage({ logs: NO_LOGS, lastBy: '', eps: [], sel: null, manualLimit: 40000 })
  assert.equal(u.hasReply, false)
  assert.equal(u.tok, 0)
  assert.equal(u.limit, 40000)
  assert.equal(u.pct, 0)
  assert.equal(u.chatCost, 0)
})

test('deriveUsage sums whole-chat tokens across replies, cache included', () => {
  const logs = [
    [{ n: 'A', m: 'm', tin: 100, tout: 10, cacheRead: 60, cacheWrite: 5, at: 1 }],
    [{ n: 'A', m: 'm', tin: 200, tout: 20, cacheRead: 150, at: 2 }],
  ]
  const u = deriveUsage({ logs, lastBy: 'A', eps: [], sel: null, manualLimit: 1000 })
  // tin now means uncached prompt tokens only (F36), so uncached equals tin.
  assert.deepEqual(
    { tin: u.chatTin, tout: u.chatTout, read: u.chatCacheRead, write: u.chatCacheWrite, uncached: u.chatUncached },
    { tin: 300, tout: 30, read: 210, write: 5, uncached: 300 },
    'chat totals cover every reply, not just the last one',
  )
  assert.deepEqual(
    { read: u.cacheRead, write: u.cacheWrite, uncached: u.uncached },
    { read: 150, write: 0, uncached: 200 },
    'the reply breakdown stays scoped to the last reply',
  )
})

test('every helper suffix the store writes bills to its own endpoint and stays out of the meter', () => {
  // The store writes these suffixes; each must strip back to the real endpoint.
  for (const suffix of ['classifier', 'effort', 'title', 'recall', 'subagent', 'follow-up', 'retry']) {
    assert.equal(endpointNameOf(`Alpha (${suffix})`), 'Alpha', suffix)
  }
  // An endpoint whose own name ends in parentheses is left alone.
  assert.equal(endpointNameOf('My Gateway (beta)'), 'My Gateway (beta)')
  assert.equal(endpointNameOf('Alpha'), 'Alpha')

  const eps = [
    { id: 'e1', name: 'Alpha', on: true, url: 'https://x', model: 'm1', modelContext: { m1: 128000 }, prices: { m1: { input: 2, output: 8 } } },
  ]
  // A reply that used tools: cumulative spend, final-round context frozen.
  const reply = { n: 'Alpha', m: 'm1', tin: 30000, tout: 5000, contextTin: 20000, contextTout: 500, at: 1 }
  // The auto-title call logs onto the same reply, after it.
  const title = { n: 'Alpha (title)', m: 'm1', tin: 800, tout: 24, at: 2 }
  // The memory-recall classifier logs before the reply.
  const recall = { n: 'Alpha (recall)', m: 'm1', tin: 400, tout: 10, at: 0 }

  const replyOnly = deriveUsage({ logs: [[reply]], lastBy: 'Alpha', eps, sel: null, manualLimit: 100000 })
  const withHelpers = deriveUsage({ logs: [[recall, reply, title]], lastBy: 'Alpha', eps, sel: null, manualLimit: 100000 })

  // The meter still describes the reply's final round, not the 800-token title
  // prompt that was appended after it.
  assert.equal(withHelpers.contextTin, replyOnly.contextTin)
  assert.equal(withHelpers.contextTout, replyOnly.contextTout)
  assert.equal(withHelpers.tok, replyOnly.tok)
  assert.equal(withHelpers.limit, 128000, 'the reply model sets the limit')
  // The header still names the model that answered.
  assert.equal(withHelpers.modelLabel, replyOnly.modelLabel)
  // Helper spend is real spend and stays in the totals.
  assert.equal(withHelpers.tin, replyOnly.tin + 800 + 400)
  assert.ok(withHelpers.replyCost > replyOnly.replyCost, 'helper tokens are priced against the same endpoint')

  // Stats groups both helpers under the configured endpoint, never a phantom one.
  const groups = groupUsage([[recall, reply, title]], [1], 'endpoint', { start: 0, end: Infinity })
  assert.deepEqual(groups.map((g) => g.key), ['Alpha'])
  assert.equal(groups[0].ok, 3)
})

