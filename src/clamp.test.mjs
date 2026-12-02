import test from 'node:test'
import assert from 'node:assert/strict'
import { clamp } from './clamp.ts'

test('clamp keeps values inside the range and has one answer for an inverted one', () => {
  assert.equal(clamp(5, 0, 10), 5)
  assert.equal(clamp(-1, 0, 10), 0, 'below the range clamps up')
  assert.equal(clamp(11, 0, 10), 10, 'above the range clamps down')
  // Inverted bounds are never passed today; the helper still has one semantic
  // instead of the answer depending on which of the five copies was called.
  assert.equal(clamp(5, 10, 0), 10)
})
