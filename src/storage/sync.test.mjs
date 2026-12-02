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
test('sync payloads round-trip through the token-encrypted envelope', async () => {
  const env = await encryptSyncPayload(payload, TOKEN)
  assert.equal(typeof env.encrypted, 'string')
  assert.ok(env.encrypted.startsWith('v2.'), env.encrypted.slice(0, 40))
  assert.ok(!env.encrypted.includes('themeMode'), 'ciphertext must not leak settings')
  assert.ok(!env.encrypted.includes('sk-secret'), 'ciphertext must not leak keys')
  assert.deepEqual(await decryptSyncPayload(env, TOKEN), payload)
})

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
test('large payloads travel compressed and still round-trip', async () => {
  const big = buildSyncPayload({
    storeVersion: 18,
    settings: { blob: 'sync chat message device token merge '.repeat(4000) },
    chats: [],
    workspaces: {},
    selectedRevision: null,
  })
  const env = await encryptSyncPayload(big, TOKEN)
  assert.ok(env.encrypted.startsWith('v3.'), `expected a compressed envelope, got ${env.encrypted.slice(0, 8)}`)
  assert.ok(env.encrypted.length < JSON.stringify(big).length, 'compressed envelope must be smaller than the plaintext JSON')
  assert.deepEqual(await decryptSyncPayload(env, TOKEN), big)
})

test('a small delta stays uncompressed instead of paying deflate overhead', async () => {
  const env = await encryptSyncDelta({ v: 1, at: 1, settings: { set: { themeMode: 'dark' } } }, TOKEN)
  assert.ok(env.encrypted.startsWith('v2.'), env.encrypted.slice(0, 8))
  assert.deepEqual(await decryptSyncDelta(env, TOKEN), { v: 1, at: 1, settings: { set: { themeMode: 'dark' } } })
})

test('the compression marker is authenticated, so a relabelled record cannot be opened', async () => {
  const big = buildSyncPayload({
    storeVersion: 18,
    settings: { blob: 'a'.repeat(4000) },
    chats: [],
    workspaces: {},
    selectedRevision: null,
  })
  const env = await encryptSyncPayload(big, TOKEN)
  // Drop the `v3.<len>` header and present the ciphertext as the older v2
  // shape: same key, different associated data, so it must not open.
  const rest = env.encrypted.split('.').slice(2).join('.')
  await assert.rejects(() => decryptSyncPayload({ encrypted: `v2.${rest}` }, TOKEN), /corrupted sync data/i)
})

test('compressed chat parts round-trip for messages and chat metadata', async () => {
  const message = { id: 'm1', r: 'assistant', t: 'sync message '.repeat(600) }
  const sealedMessage = await encryptChatPart(message, TOKEN, 'message')
  assert.ok(sealedMessage.encrypted.startsWith('v3.'), sealedMessage.encrypted.slice(0, 8))
  assert.deepEqual(await decryptChatPart(sealedMessage, TOKEN, 'message'), message)
  const meta = { id: 'c1', title: 'A chat title '.repeat(200) }
  const sealedChat = await encryptChatPart(meta, TOKEN, 'chat')
  assert.deepEqual(await decryptChatPart(sealedChat, TOKEN, 'chat'), meta)
  // A message sealed as `chat` is not readable as a `message`: purpose stays
  // bound even after the format change.
  await assert.rejects(() => decryptChatPart(sealedChat, TOKEN, 'message'))
})

test('a record claiming an impossible inflated size is refused before inflating', async () => {
  // A token holder can produce a tiny record that claims a huge plaintext. The
  // authenticated length is checked before any buffer is allocated.
  const bomb = await encryptSecret('a'.repeat(SYNC_INFLATE_MAX_BYTES + 1_000_000), TOKEN, 'delta')
  assert.ok(bomb.startsWith('v3.'), bomb.slice(0, 8))
  await assert.rejects(() => decryptSecret(bomb, TOKEN, 'delta'), /too large to unpack/i)
})

test('a full push body fits the transport cap with a chat chunk attached', async () => {
  // `pushFull` sends the snapshot envelope and the first chat chunk in one
  // request. If the two caps together exceed the server's body limit, a valid
  // history dies as a 413 after all the shaping and compression work. This
  // assembles both parts for real rather than comparing two literals.
  const { SYNC_MAX_BYTES } = await import('../../server/sync.mjs')
  assert.ok(SYNC_ENVELOPE_MAX_CHARS + SYNC_CHAT_CHUNK_RESERVE <= SYNC_MAX_BYTES, `${SYNC_ENVELOPE_MAX_CHARS} + ${SYNC_CHAT_CHUNK_RESERVE} > ${SYNC_MAX_BYTES}`)
  const blob = Buffer.from(randomBytes(3_700_000)).toString('base64')
  const big = buildSyncPayload({ storeVersion: 18, settings: { blob }, chats: [], workspaces: {}, selectedRevision: null })
  const env = await encryptSyncPayload(big, TOKEN)
  assert.ok(env.encrypted.length > SYNC_ENVELOPE_MAX_CHARS - 400_000, `fixture must be near the cap, was ${env.encrypted.length}`)
  // One 500k-character CJK message: ~1.5 MB of UTF-8, the shape that made the
  // old character-based chunk budget undercount.
  const chunks = await encryptChatPushChunks({ ops: [{ id: 'c1', add: [{ id: 'm1', t: '会'.repeat(500_000) }] }] }, TOKEN)
  const body = JSON.stringify({ token: TOKEN, payload: env, baseSeq: 0, storeVersion: 18, exportVersion: 5, chatStore: true, chats: chunks[0], at: 0 })
  assert.ok(Buffer.byteLength(body) < 8_000_000, `assembled push body is ${Buffer.byteLength(body)} bytes`)
})

test('a shaper-sized message always seals to a record that can be read back', async () => {
  // Two 600k-character fields (reply + tool summary) plus a multi-branch fork
  // are a legal local message, and the shaper used to keep them all. It now
  // caps what travels, so a maximal message must round-trip instead of being
  // refused on read (the third audit's P1).
  const big = {
    id: 'm1',
    t: 'a'.repeat(600_000),
    toolFinal: 'b'.repeat(600_000),
    fork: { ai: 1, paths: Array.from({ length: 2 }, () => Array.from({ length: 5 }, (_, i) => ({ id: `f${i}`, t: 'c'.repeat(600_000) }))) },
  }
  const shaped = shapeMessageForSync(big)
  const size = new TextEncoder().encode(JSON.stringify(shaped)).length
  assert.ok(size <= 1_400_000, `shaped message is ${size} bytes`)
  const sealed = await encryptChatPart(shaped, TOKEN, 'message')
  assert.deepEqual(await decryptChatPart(sealed, TOKEN, 'message'), shaped)
})

test('a record that claims more than the hard limit is refused', async () => {
  const bomb = await encryptChatPart({ id: 'm1', t: 'm'.repeat(25_000_000) }, TOKEN, 'message')
  await assert.rejects(() => decryptChatPart(bomb, TOKEN, 'message'), /too large to unpack/i)
})

test('a history larger than the old plaintext cap now syncs when the sealed copy fits', async () => {
  const big = buildSyncPayload({
    storeVersion: 18,
    settings: { blob: 'sync note '.repeat(700_000) },
    chats: [],
    workspaces: [],
    selectedRevision: null,
  })
  assert.ok(JSON.stringify(big).length > 5_700_000, 'fixture must exceed the old plaintext cap')
  const env = await encryptSyncPayload(big, TOKEN)
  assert.ok(env.encrypted.length < SYNC_ENVELOPE_MAX_CHARS)
  assert.deepEqual(await decryptSyncPayload(env, TOKEN), big)
})

test('incompressible data over the envelope cap is refused before upload', async () => {
  // Random bytes carry no compressible structure, so this is the honest worst
  // case: the sealed string is what must fit in the 8 MB transport, not the
  // JSON. (Base64 of random bytes deflates back to ~6 bits per char, which is
  // why the fixture is 6.5 MB and not 5 MB.)
  const blob = Buffer.from(randomBytes(6_500_000)).toString('base64')
  const big = buildSyncPayload({ storeVersion: 18, settings: { blob }, chats: [], workspaces: {}, selectedRevision: null })
  await assert.rejects(() => encryptSyncPayload(big, TOKEN), /too large to store/i)
})

/* Version skew is a compatibility promise: a payload this build cannot read is
 * refused with a reason, and a newer/older store version is a warning, never a
 * silent field drop. */
test('version skew is refused or warned about, never silently accepted', () => {
  const ok = (v, storeVersion) => checkSyncCompat({ v, storeVersion }, 18)
  assert.equal(ok(4, 18).ok, true)
  assert.equal(ok(4, 18).warning, '')
  assert.match(ok(5, 18).warning, /export v5/)
  assert.equal(ok(5, 18).ok, false)
  assert.equal(ok(4, 19).ok, true)
  assert.match(ok(4, 19).warning, /newer app/)
  assert.equal(ok(4, 10).ok, true)
  assert.match(ok(4, 10).warning, /very old app/)
  assert.equal(checkSyncCompat({ v: undefined, storeVersion: 18 }, 18).ok, false)
  assert.equal(checkSyncCompat({ v: 4, storeVersion: undefined }, 18).ok, false)
})
