import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const { WINDOW_SIZE, newestWindow, trimWindow } = await import('./chatWindow.ts')

test('a transcript that fits the window is shown whole', () => {
  assert.equal(newestWindow(0), 0)
  assert.equal(newestWindow(12), 0)
  assert.equal(newestWindow(WINDOW_SIZE), 0)
})

test('a long transcript starts at its newest messages', () => {
  assert.equal(newestWindow(WINDOW_SIZE + 1), 1)
  assert.equal(newestWindow(1000), 1000 - WINDOW_SIZE)
  assert.equal(newestWindow(40, 10), 30)
})

test('nonsense lengths or sizes never produce a negative window', () => {
  assert.equal(newestWindow(-5), 0)
  assert.equal(newestWindow(NaN), 0)
  assert.equal(newestWindow(50, NaN), 0) // an unusable size falls back to the default
  assert.ok(newestWindow(10, -1) >= 0)
})

test('the window trims only when the transcript outgrows it', () => {
  // Older rows the reader revealed stay while they still fit beside the new
  // reply, and give way once the transcript has really outgrown the window.
  assert.equal(trimWindow(0, 130), 0)
  assert.equal(trimWindow(0, 240), 0)
  assert.equal(trimWindow(90, 100), 0)
  assert.equal(trimWindow(400, 240), 240 - WINDOW_SIZE)
  assert.equal(trimWindow(NaN, 300), 0)
})

/* The window is only cheap because the browser may skip the rows outside the
 * viewport. Without the CSS half, every mounted row stays laid out and painted,
 * and trimming the list would buy much less than it costs. */
const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8')

test('windowed rows can be skipped by the browser', () => {
  const rule = /\.msg-row\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
  assert.match(rule, /content-visibility:\s*auto/)
  // `auto` remembers a row's measured height; a fixed guess alone would make
  // the scrollbar jump the first time a tall row is passed.
  assert.match(rule, /contain-intrinsic-size:\s*auto/)
})
