import test from 'node:test'
import assert from 'node:assert/strict'
import { chatHash, chatIdFromHash, chatLinkOutcome, historyAction } from './chatRoute.ts'
import { SYNC_CHATS_FLAG } from './persistence.ts'
import { readFileSync } from 'node:fs'

test('chat links round-trip through the hash', () => {
  assert.equal(chatIdFromHash(chatHash('chat-abc_123')), 'chat-abc_123')
  assert.equal(chatIdFromHash(chatHash('chat/with space')), 'chat/with space')
})

test('only dedicated chat routes are treated as chat links', () => {
  // Otherwise a settings or share link would open a chat that does not exist.
  for (const hash of ['#chat', '#chat/', '#settings/eps', '#share/abcdefghijkl', '#chat/bad%', `#chat/${'x'.repeat(129)}`]) {
    assert.equal(chatIdFromHash(hash), '', hash)
  }
})

test('history only pushes meaningful route changes', () => {
  const base = { ready: true, sameHash: false, prevChat: 'a', chat: 'a', prevSettingsOpen: false, settingsOpen: false }
  assert.equal(historyAction({ ...base, ready: false, chat: 'b' }), 'replace')
  assert.equal(historyAction({ ...base, sameHash: true, chat: 'b' }), 'none')
  assert.equal(historyAction({ ...base, chat: 'b' }), 'push')
  assert.equal(historyAction({ ...base, settingsOpen: true }), 'push')
  assert.equal(historyAction({ ...base, prevSettingsOpen: true, settingsOpen: true }), 'replace')
})

test('a chat link opens, waits for sync, or reports missing', () => {
  assert.equal(chatLinkOutcome(true, false), 'open')
  assert.equal(chatLinkOutcome(true, true), 'open')
  // With chat sync on, a chat another device made may still be on its way.
  assert.equal(chatLinkOutcome(false, true), 'wait')
  assert.equal(chatLinkOutcome(false, false), 'missing')
})

test('sync and App read the same chat-sync flag', () => {
  assert.equal(SYNC_CHATS_FLAG, 'byok.sync.chats')
  assert.match(readFileSync(new URL('./storage/syncRuntime.ts', import.meta.url), 'utf8'), /const CHATS_KEY = SYNC_CHATS_FLAG/)
})
