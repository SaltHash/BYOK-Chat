import test from 'node:test'
import assert from 'node:assert/strict'
import { WINDOW_SIZE, newestWindow, trimWindow } from './chatWindow.ts'

test('a long transcript opens at its newest messages', () => {
  assert.equal(newestWindow(12), 0)
  assert.equal(newestWindow(1000), 1000 - WINDOW_SIZE)
  assert.equal(newestWindow(40, 10), 30)
})

test('nonsense lengths never produce a negative window', () => {
  assert.equal(newestWindow(-5), 0)
  assert.equal(newestWindow(Number.NaN), 0)
  assert.equal(newestWindow(50, Number.NaN), 0)
})

test('trimming keeps rows the reader revealed until the transcript outgrows them', () => {
  assert.equal(trimWindow(90, 100), 0)
  assert.equal(trimWindow(0, 240), 0)
  assert.equal(trimWindow(400, 240), 240 - WINDOW_SIZE)
})
