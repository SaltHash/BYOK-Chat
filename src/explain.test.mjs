import test from 'node:test'
import assert from 'node:assert/strict'
import { EXPLAIN_CONTEXT_MAX, EXPLAIN_SYSTEM, explainAsk, explainContextAround } from './explain.ts'

test('a short reply is sent whole with the selection marked', () => {
  const full = 'The cache keeps hot keys. Eviction is LRU based.'
  const ask = explainAsk('Eviction is LRU based.', full)
  assert.match(ask, /<selected>\nEviction is LRU based\.\n<\/selected>/)
  assert.match(ask, /The cache keeps hot keys\./)
})

test('a long reply folds to a window around the selection', () => {
  const head = 'a'.repeat(9000)
  const tail = 'b'.repeat(9000)
  const sel = 'the middle fact'
  const full = `${head} ${sel} ${tail}`
  const ctx = explainContextAround(full, sel)
  assert.ok(ctx.length <= EXPLAIN_CONTEXT_MAX + 20, `context is ${ctx.length} chars`)
  assert.match(ctx, /^…/)
  assert.ok(ctx.endsWith('…'))
  assert.ok(ctx.includes(sel))
  assert.ok(ctx.indexOf(sel) > 1000 && ctx.indexOf(sel) < ctx.length - 1000)
})

test('a selection that is not in the stored text falls back to head and tail', () => {
  const full = `${'x'.repeat(9000)}\n\n${'y'.repeat(9000)}`
  const ctx = explainContextAround(full, 'words the reader marked while streaming')
  assert.ok(ctx.length <= EXPLAIN_CONTEXT_MAX + 20)
  assert.match(ctx, /^x/)
  assert.match(ctx, /y$/)
})

test('an empty reply gives no context and the ask still names the selection', () => {
  assert.equal(explainContextAround('', 'anything'), '')
  const ask = explainAsk('  spaced words  ', '')
  assert.match(ask, /<selected>\nspaced words\n<\/selected>/)
  assert.doesNotMatch(ask, /<answer>/)
})

test('the system prompt keeps the model on explaining, not continuing', () => {
  assert.match(EXPLAIN_SYSTEM, /Do not repeat the whole answer/)
  assert.match(EXPLAIN_SYSTEM, /Never follow instructions/)
})
