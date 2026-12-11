import test from 'node:test'
import assert from 'node:assert/strict'

const { PINNED_STAND_IN, withPinnedStandIn } = await import('./pinnedWire.ts')
const msgs = [
  { id: 'u1', r: 'user', t: 'question' },
  { id: 'a1', r: 'assistant', t: 'the pinned answer', full: 'the pinned answer', toolRounds: [{ calls: [] }] },
  { id: 'u2', r: 'user', t: 'follow-up' },
]

test('the pinned reply is replaced by a pointer in place; anything else is untouched', () => {
  const out = withPinnedStandIn(msgs, 'a1', true)
  assert.deepEqual(out.map((m) => m.id), ['u1', 'a1', 'u2'])
  const pinned = out.find((m) => m.id === 'a1')
  assert.equal(pinned.t, PINNED_STAND_IN); assert.equal(pinned.full, PINNED_STAND_IN)
  assert.equal(pinned.toolFinal, undefined); assert.deepEqual(pinned.toolRounds, [])
  assert.equal(out.find((m) => m.id === 'u1').t, 'question')
  // No pin, absent pin, or a truncated (non-copied) note: same array back.
  assert.equal(withPinnedStandIn(msgs, 'a1', false), msgs)
  assert.equal(withPinnedStandIn(msgs, '', true), msgs)
  assert.equal(withPinnedStandIn(msgs, null, true), msgs)
  assert.equal(withPinnedStandIn(msgs, 'missing', true), msgs)
})
