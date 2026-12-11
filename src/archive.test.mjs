import test from 'node:test'
import assert from 'node:assert/strict'
import { ARCHIVE_RETENTION_NEVER, isArchivedChatExpired } from './archive.ts'

test('archived chats expire only after their retention window', () => {
  const now = 2_000_000_000_000
  const sixtyDays = 60 * 86_400_000
  assert.equal(isArchivedChatExpired(now - sixtyDays, 60, now), true)
  assert.equal(isArchivedChatExpired(now - sixtyDays + 1, 60, now), false)
  assert.equal(isArchivedChatExpired(undefined, 60, now), false)
})

test('Never disables archived-chat deletion', () => {
  const now = 2_000_000_000_000
  assert.equal(isArchivedChatExpired(now - 10_000 * 86_400_000, ARCHIVE_RETENTION_NEVER, now), false)
  assert.equal(isArchivedChatExpired(now - 10_000 * 86_400_000, undefined, now), true)
})
