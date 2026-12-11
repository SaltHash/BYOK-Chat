import test from 'node:test'
import assert from 'node:assert/strict'

const {
  attemptLogsFromRows, chatAttemptLogs, lastReplyBy, lastLogMessage, allAttemptLogs, allAttemptAts,
  deriveUsage, groupUsage, usageRange, SESSION_START, NO_LOGS,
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

