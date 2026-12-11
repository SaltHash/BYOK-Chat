import test from 'node:test'
import assert from 'node:assert/strict'

const { outputTokensOf, messageCostOf, replySpeed, MIN_SPEED_MS } = await import('./replyMetrics.ts')

test('speed is null when there is nothing honest to measure', () => {
  assert.equal(replySpeed(400, 2000), 50)
  assert.equal(replySpeed(0, 2000), null)
  assert.equal(replySpeed(400, 0), null)
  assert.equal(replySpeed(400, MIN_SPEED_MS - 1), null)
  assert.equal(replySpeed(Number.NaN, 2000), null)
})

test('output tokens prefer the persisted count, then the last attempt total', () => {
  assert.equal(outputTokensOf({ tokensOut: 42, log: [{ tout: 99 }] }), 42)
  assert.equal(outputTokensOf({ log: [{ tout: 20 }, { tout: 99 }] }), 99)
  assert.equal(outputTokensOf({ log: [{ contextTout: 30 }] }), 30)
  assert.equal(outputTokensOf({}), 0)
})

test('cost sums reported spend per attempt; price-table fallback is marked estimated', () => {
  assert.deepEqual(messageCostOf([], [{ n: 'T', m: 'model', cost: 0.002 }, { n: 'T', m: 'model', cost: 0.003 }]), { total: 0.005, estimated: false })
  const eps = [{ name: 'Test', prices: { model: { input: 2, output: 4 } } }]
  assert.deepEqual(messageCostOf(eps, [{ n: 'Test', m: 'model', tin: 1_000_000, tout: 500_000 }]), { total: 4, estimated: true })
  assert.equal(messageCostOf([], [{ n: 'T', m: 'model', tin: 10, tout: 20 }]), null)
  assert.equal(messageCostOf([], []), null)
})
