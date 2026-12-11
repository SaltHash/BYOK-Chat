import test from 'node:test'
import assert from 'node:assert/strict'
import { bookmarkEntries, toggleBookmark } from './bookmarks.ts'

test('toggleBookmark adds newest first, removes on second toggle, tolerates corrupt ids', () => {
  assert.deepEqual(toggleBookmark(undefined, 'm2'), ['m2'])
  assert.deepEqual(toggleBookmark(['m2'], 'm3'), ['m3', 'm2'])
  assert.deepEqual(toggleBookmark(['m3', 'm2'], 'm2'), ['m3'])
  assert.deepEqual(toggleBookmark(['m1', null, 'm1', ''], 'm2'), ['m2', 'm1', 'm1'])
  assert.deepEqual(toggleBookmark(null, 'm1'), ['m1'])
})

test('bookmarkEntries skips deleted messages and resolves the rest', () => {
  const chat = {
    id: 'c1', title: 'Pricing research',
    msgs: [
      { id: 'm2', r: 'assistant', t: 'Raw answer', toolFinal: 'The **Standard** plan is cheaper.', at: 20, by: 'GPT' },
      { id: 'm3', r: 'assistant', t: 'A second reply', at: 30 },
    ],
    bookmarks: ['m2', 'gone', 'm3'],
  }
  const entries = bookmarkEntries([chat])
  assert.deepEqual(entries.map((e) => e.msgId), ['m3', 'm2'])
  const reply = entries.find((e) => e.msgId === 'm2')
  assert.equal(reply.chatTitle, 'Pricing research')
  assert.equal(reply.text, 'The **Standard** plan is cheaper.')
  assert.equal(reply.by, 'GPT')
  assert.equal(reply.reply, true)
  assert.deepEqual(bookmarkEntries([{ ...chat, bookmarks: undefined }]), [])
})
