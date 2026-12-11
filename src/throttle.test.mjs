import test from 'node:test'
import assert from 'node:assert/strict'
import { createFrameThrottle, followStep, stickAfterScroll } from './throttle.ts'

test('the eased follow keeps a small gap and never overshoots', () => {
  assert.equal(followStep(0, 100), 30)
  assert.equal(followStep(99, 100), 100, 'a tiny gap lands exactly on the end')
  assert.equal(followStep(100, 50), 50, 'a shorter container lands on its new end')
})

test('scrolling up ends the follow at once, and the follow echo is ignored', () => {
  assert.equal(stickAfterScroll(500, 500, 2000, 600), null, 'the follow wrote this position')
  assert.equal(stickAfterScroll(400, 500, 2000, 600), false, 'any upward scroll ends the follow')
  assert.equal(stickAfterScroll(1350, 1300, 2000, 600), true, 'still near the bottom')
  assert.equal(stickAfterScroll(700, 650, 2000, 600), false)
})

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
