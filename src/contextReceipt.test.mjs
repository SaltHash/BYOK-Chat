import test from 'node:test'
import assert from 'node:assert/strict'
import { buildReceipt, receiptTotal, toggleReceiptSkip, normReceiptRows } from './contextReceipt.ts'

test('receipt builds rows, drops empties, and totals only what sends', () => {
  const rows = buildReceipt({
    charsPerToken: 4,
    excluded: ['pinned'],
    trimmedTokens: 500,
    segments: [
      { id: 'system', label: 'System prompt', why: 'global prompt', chars: 4000 },
      { id: 'pinned', label: 'Pinned reply', why: 'you pinned this reply', tokens: 300, excludable: true },
      { id: 'memory', label: 'Memories', why: 'matched this message', tokens: 50, excludable: true },
      { id: 'history', label: 'Conversation', why: 'earlier turns', chars: 0 },
    ],
  })
  assert.equal(rows.length, 4)
  assert.equal(rows.find((r) => r.id === 'system').tokens, 1000)
  assert.equal(rows.find((r) => r.id === 'pinned').excluded, true)
  assert.equal(receiptTotal(rows), 1050)
})

test('receipt skip toggling and row normalization', () => {
  assert.deepEqual(toggleReceiptSkip(['memory'], 'pinned'), ['memory', 'pinned'])
  assert.deepEqual(toggleReceiptSkip(['memory', 'pinned'], 'memory'), ['pinned'])
  const rows = normReceiptRows([
    { id: 'system', label: 'System prompt', tokens: 12.6, why: 'x', excludable: false },
    { id: 'bogus' },
    'junk',
  ])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].tokens, 13)
  assert.equal(normReceiptRows('nope'), undefined)
})
