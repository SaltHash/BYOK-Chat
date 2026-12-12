import test from 'node:test'
import assert from 'node:assert/strict'
import { FADE_TAIL, FADE_MAX_TAIL, delayFor, fadeWindowStart, newDelayMemo, resetDelayMemo } from './streamFade.ts'

test('the fade window is wider, and its start slides in steps', () => {
  assert.equal(FADE_TAIL, 480)
  assert.equal(FADE_MAX_TAIL, 640)
  assert.equal(fadeWindowStart(100), 0, 'a document inside the tail fades whole')
  assert.equal(fadeWindowStart(481), 0, 'the first step past the tail still starts at 0')
  assert.equal(fadeWindowStart(481 + 63), 64)
  assert.equal(fadeWindowStart(481 + 64), 64, 'the start does not move one word at a time')
  assert.equal(fadeWindowStart(481 + 128), 128)
})

test('a unit delay is decided once and kept', () => {
  const memo = newDelayMemo()
  const first = delayFor(memo, 10, 8, 20)
  assert.equal(delayFor(memo, 10, 10, 5), first, 'a later frame with a new burst keeps the first delay')
  assert.equal(delayFor(memo, 10, Infinity, 0), first, 'a settled block keeps its delay, so nothing jumps')
  assert.notEqual(delayFor(memo, 12, 8, 20), delayFor(memo, 10, 8, 20))
})

test('the delay memo forgets a document that restarted shorter', () => {
  const memo = newDelayMemo()
  const before = delayFor(memo, 10, 8, 20)
  resetDelayMemo(memo, 500)
  assert.equal(delayFor(memo, 10, 10, 5), before, 'growing text keeps the memo')
  resetDelayMemo(memo, 120)
  assert.equal(delayFor(memo, 10, 10, 5), 0, 'shorter text (a retry) is decided again')
})
