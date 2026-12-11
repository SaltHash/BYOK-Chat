import test from 'node:test'
import assert from 'node:assert/strict'
import { chatHash, chatIdFromHash, historyAction } from './chatRoute.ts'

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
