import test from 'node:test'
import assert from 'node:assert/strict'

const { compactThreshold, shouldCompact, withCompaction, selectCompactionMessages, compactionAnchor } = await import('./compaction.ts')

const msgs = () => [
  { id: 'u1', r: 'user', t: 'Plan the trip to Kyoto.' },
  { id: 'a1', r: 'assistant', t: 'I booked a hotel near the station.' },
  { id: 'u2', r: 'user', t: 'Change the dates to April.' },
]

test('the threshold is a percentage of the effective window', () => {
  assert.equal(compactThreshold(128000, 80), 102400)
  assert.ok(compactThreshold(0, 80) >= 1)
  assert.equal(shouldCompact(102400, 128000, 80), true)
  assert.equal(shouldCompact(102399, 128000, 80), false)
})

test('withCompaction replaces covered messages and keeps the rest', () => {
  const compact = { text: 'The user planned Kyoto. The hotel is booked.', through: 'a1', at: 1, messages: 2, tokens: 12, before: 30 }
  const out = withCompaction(msgs(), compact)
  assert.equal(out.length, 2)
  assert.equal(out[0].r, 'user')
  assert.match(out[0].t, /Conversation handoff/)
  assert.match(out[0].t, /planned Kyoto/)
  assert.equal(out[1].id, 'u2')
  // The stored transcript is unchanged.
  assert.equal(msgs().length, 3)
})

test('a handoff with a deleted anchor or empty text is ignored', () => {
  const source = msgs()
  assert.deepEqual(withCompaction(source, { text: 'x', through: 'gone', at: 1, messages: 1, tokens: 1, before: 1 }), source)
  assert.deepEqual(withCompaction(source, { text: '  ', through: 'a1', at: 1, messages: 1, tokens: 1, before: 1 }), source)
  assert.deepEqual(withCompaction(source, null), source)
})

test('the summarizer sees only messages before the current request, newest kept when over budget', () => {
  assert.deepEqual(selectCompactionMessages(msgs(), 'u2', 10000).map((m) => m.id), ['u1', 'a1'])
  assert.deepEqual(selectCompactionMessages(msgs(), 'u1', 10000), [])
  const huge = 'x'.repeat(4000)
  const picked = selectCompactionMessages([
    { id: 'u1', r: 'user', t: huge },
    { id: 'a1', r: 'assistant', t: huge },
    { id: 'u2', r: 'user', t: 'next' },
  ], 'u2', 3000)
  assert.equal(picked.length, 1)
  assert.equal(picked[0].id, 'u1')
})

test('a re-compaction anchors to a real message, not to the handoff', () => {
  const effective = withCompaction(msgs(), { text: 'old handoff', through: 'a1', at: 1, messages: 2, tokens: 3, before: 4 })
  assert.equal(effective[0].id, 'compaction:a1')
  assert.equal(compactionAnchor(effective, 'a1'), 'u2')
  assert.equal(compactionAnchor(effective.slice(0, 1), 'a1'), 'a1')
})
