import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  encryptSyncPayload, decryptSyncPayload, encryptSyncDelta, decryptSyncDelta, buildSyncPayload,
  encryptChatPart, decryptChatPart,
  SYNC_ENVELOPE_MAX_CHARS, SYNC_CHAT_CHUNK_RESERVE, checkSyncCompat,
} from './sync.ts'
import { encryptBackup, encryptSecret, decryptSecret, SYNC_INFLATE_MAX_BYTES } from './backupCrypto.ts'
import { encryptChatPushChunks } from './chatSync.ts'
import { shapeMessageForSync } from './syncShaping.ts'

const TOKEN = 'byok1-abcdefghijklmnop-' + 'Q'.repeat(43)
const OTHER = 'byok1-zyxwvutsrqponmlk-' + 'R'.repeat(43)
const payload = buildSyncPayload({
  storeVersion: 18,
  settings: { themeMode: 'dark', apiKeyHint: 'sk-secret' },
  chats: [],
  workspaces: [],
  selectedRevision: null,
})

/* The server must never hold readable state: what leaves the device is an
 * envelope whose ciphertext only a token holder can open. */
test('legacy plaintext payloads still pull', async () => {
  assert.deepEqual(await decryptSyncPayload(payload, TOKEN), payload)
})

test('an envelope from another token is rejected, not silently accepted', async () => {
  const env = await encryptSyncPayload(payload, TOKEN)
  await assert.rejects(() => decryptSyncPayload(env, OTHER))
})

test('an envelope is bound to its purpose and cannot be replayed as a delta', async () => {
  const env = await encryptSyncPayload(payload, TOKEN)
  // Same key material, different associated data: a payload cannot be passed
  // off as a delta (or a message) even by a server that swaps the fields.
  await assert.rejects(() => decryptSyncDelta(env, TOKEN))
})

test('envelopes written by older builds (PBKDF2) still decrypt', async () => {
  const legacy = await encryptBackup(JSON.stringify(payload), TOKEN)
  assert.deepEqual(await decryptSyncPayload({ encrypted: legacy }, TOKEN), payload)
})

/* Sync size: conversation text is JSON-wrapped and then base64-inflated by the
 * envelope, so compressing before encryption is the one change that shrinks
 * every snapshot, delta and stored message at once. */
test('a record claiming an impossible inflated size is refused before inflating', async () => {
  // A token holder can produce a tiny record that claims a huge plaintext. The
  // authenticated length is checked before any buffer is allocated.
  const bomb = await encryptSecret('a'.repeat(SYNC_INFLATE_MAX_BYTES + 1_000_000), TOKEN, 'delta')
  assert.ok(bomb.startsWith('v3.'), bomb.slice(0, 8))
  await assert.rejects(() => decryptSecret(bomb, TOKEN, 'delta'), /too large to unpack/i)
})

/* Version skew is a compatibility promise: a payload this build cannot read is
 * refused with a reason, and a newer/older store version is a warning, never a
 * silent field drop. */
