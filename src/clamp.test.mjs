import test from 'node:test'
import assert from 'node:assert/strict'
import { clamp, clampInt } from './clamp.ts'

test('clamp keeps values inside the range and has one answer for an inverted one', () => {
  assert.equal(clamp(5, 0, 10), 5)
  assert.equal(clamp(-1, 0, 10), 0, 'below the range clamps up')
  assert.equal(clamp(11, 0, 10), 10, 'above the range clamps down')
  // Inverted bounds are never passed today; the helper still has one semantic
  // instead of the answer depending on which of the five copies was called.
  assert.equal(clamp(5, 10, 0), 10)
})

test('clampInt trims to a whole number inside the range', () => {
  assert.equal(clampInt(5, 1, 10, 3), 5)
  assert.equal(clampInt(0, 1, 10, 3), 1)
  assert.equal(clampInt(99, 1, 10, 3), 10)
  assert.equal(clampInt(7.9, 1, 10, 3), 7, 'a fraction is trimmed, never rounded past the bound')
  assert.equal(clampInt('6', 1, 10, 3), 6, 'a numeric string is a number, not a reason to reset the preference')
})

test('clampInt falls back for values that are not numbers', () => {
  assert.equal(clampInt(undefined, 1, 10, 3), 3)
  assert.equal(clampInt(null, 1, 10, 3), 3, 'a missing value is not zero')
  assert.equal(clampInt('', 1, 10, 3), 3, 'a blank field is not zero')
  assert.equal(clampInt('   ', 1, 10, 3), 3)
  assert.equal(clampInt('abc', 1, 10, 3), 3)
  assert.equal(clampInt(Number.NaN, 1, 10, 3), 3)
  assert.equal(clampInt(Infinity, 1, 10, 3), 3)
})
