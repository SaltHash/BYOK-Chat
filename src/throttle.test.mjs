import test from 'node:test'
import assert from 'node:assert/strict'
import { createFrameThrottle } from './throttle.ts'

test('a burst of calls applies once, and flush or cancel never loses the commit', () => {
  let frame = null
  const runs = []
  const t = createFrameThrottle((v) => runs.push(v), {
    request: (fn) => { frame = fn; return 1 },
    cancelFrame: () => { frame = null },
  })
  t.call(1)
  t.call(2)
  t.call(3)
  assert.deepEqual(runs, [], 'nothing runs before the frame')
  frame()
  assert.deepEqual(runs, [3], 'one update with the latest value')
  t.call(4)
  t.flush()
  assert.deepEqual(runs, [3, 4], 'flush applies without waiting')
  t.call(5)
  t.cancel()
  assert.deepEqual(runs, [3, 4], 'cancel drops the pending value')
})
