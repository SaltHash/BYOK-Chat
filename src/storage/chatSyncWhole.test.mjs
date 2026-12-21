import test from 'node:test'
import assert from 'node:assert/strict'
import { encryptChatPush, encryptChatPushChunks, chatChangesToDelta } from './chatSync.ts'
import { computeSyncDelta, emptyBaseline, baselineFromData, applySyncDelta } from './syncDelta.ts'

const TOKEN = 'byok1-abcdefghijklmnop-' + 'Q'.repeat(43)

const legacyData = (msgs, title = 'Legacy chat') => ({
  settings: {},
  chats: [{ id: 'legacy', title, msgs }],
  workspaces: {},
  selectedRevision: {},
})

/** Push a delta through the sealed chat wire, then rebuild the server rows a
 *  pull would return and decode them with the real decoder. */
async function roundTrip(chats) {
  const push = await encryptChatPush(chats, TOKEN)
  const chatRows = []
  const messageRows = []
  let seq = 1
  for (const op of push?.ops ?? []) {
    if (op.meta !== undefined || op.order !== undefined) {
      chatRows.push({ chatId: op.id, meta: op.meta, order: op.order, seq, at: 10 })
    }
    for (const m of [...(op.add ?? []), ...(op.update ?? [])]) {
      messageRows.push({ chatId: op.id, id: m.id, body: m.body, ord: 0, seq, at: 10 })
    }
    for (const id of op.del ?? []) {
      messageRows.push({ chatId: op.id, id, deleted: true, seq, at: 10 })
    }
  }
  return chatChangesToDelta(chatRows, messageRows, TOKEN)
}

const empty = () => ({ settings: {}, chats: [], workspaces: {}, selectedRevision: {} })

test('a new chat whose messages have no ids syncs its messages instead of dropping them', async () => {
  const data = legacyData([
    { r: 'user', t: 'legacy question', at: 1 },
    { r: 'assistant', t: 'legacy answer', at: 2 },
  ])
  const delta = computeSyncDelta(emptyBaseline(), data)
  assert.ok(delta?.chats?.ops?.length, 'the new chat must produce an op')

  const pulled = await roundTrip(delta.chats)
  assert.ok(pulled, 'the pushed whole chat must decode back to a delta')

  const applied = applySyncDelta(empty(), pulled)
  assert.equal(applied.chats.length, 1)
  assert.equal(applied.chats[0].title, 'Legacy chat')
  assert.deepEqual(applied.chats[0].msgs.map((m) => m.t), ['legacy question', 'legacy answer'])
})

test('a changed chat without stable message ids syncs its full copy', async () => {
  const base = baselineFromData(legacyData([{ r: 'user', t: 'one', at: 1 }]))
  const data = legacyData([
    { r: 'user', t: 'one', at: 1 },
    { r: 'assistant', t: 'two', at: 2 },
  ])
  const delta = computeSyncDelta(base, data)
  assert.ok(delta?.chats?.ops?.[0]?.full, 'a whole-chat change must emit full')

  const pulled = await roundTrip(delta.chats)
  assert.ok(pulled, 'the full chat must survive the wire')
  const applied = applySyncDelta(empty(), pulled)
  assert.deepEqual(applied.chats[0].msgs.map((m) => m.t), ['one', 'two'])
})

test('a whole chat op is sealed as one record and is not split into partial overwrites', async () => {
  const msgs = Array.from({ length: 1600 }, (_, i) => ({ r: i % 2 ? 'assistant' : 'user', t: `${i} ` + 'x'.repeat(1024), at: i }))
  const delta = computeSyncDelta(emptyBaseline(), legacyData(msgs))
  const chunks = await encryptChatPushChunks(delta.chats, TOKEN)
  assert.equal(chunks.length, 1, 'a whole chat must not be cut into pieces that overwrite each other')
  assert.equal(chunks[0].ops.length, 1)
  assert.equal(chunks[0].ops[0].add, undefined)
  assert.equal(typeof chunks[0].ops[0].meta?.encrypted, 'string')
})
