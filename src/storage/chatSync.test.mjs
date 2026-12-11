import test from 'node:test'
import assert from 'node:assert/strict'
import { encryptChatPush, encryptChatPushChunks, chatChangesToDelta } from './chatSync.ts'
import { encryptChatPart } from './sync.ts'
import { applySyncDelta } from './syncDelta.ts'

const TOKEN = 'byok1-abcdefghijklmnop-' + 'Q'.repeat(43)
const OTHER = 'byok1-zyxwvutsrqponmlk-' + 'R'.repeat(43)

const chatDelta = {
  ops: [{
    id: 'c1',
    meta: { id: 'c1', title: 'A very secret title' },
    order: ['m1', 'm2'],
    add: [{ id: 'm1', r: 'user', t: 'secret question', at: 1 }, { id: 'm2', r: 'assistant', t: 'secret answer', at: 2 }],
  }],
  del: ['c2'],
}

test('a chat push encrypts every body but keeps the row ids addressable', async () => {
  const push = await encryptChatPush(chatDelta, TOKEN)
  const op = push.ops[0]
  assert.equal(op.id, 'c1')
  assert.equal(op.add[0].id, 'm1')
  assert.equal(typeof op.add[0].body.encrypted, 'string')
  assert.deepEqual(op.order, ['m1', 'm2'])
  assert.deepEqual(push.del, ['c2'])
  const wire = JSON.stringify(push)
  for (const secret of ['secret question', 'secret answer', 'A very secret title']) {
    assert.equal(wire.includes(secret), false, `${secret} must not reach the server in clear text`)
  }
})

test('server rows round-trip back into the delta the merge engine expects', async () => {
  const push = await encryptChatPush(chatDelta, TOKEN)
  const op = push.ops[0]
  const chatRows = [
    { chatId: 'c1', meta: op.meta, order: op.order, seq: 4, at: 10 },
    { chatId: 'c2', deleted: true, seq: 4, at: 10 },
  ]
  const messageRows = op.add.map((message, index) => ({ chatId: 'c1', id: message.id, body: message.body, ord: index, seq: 4, at: 10 }))
  const back = await chatChangesToDelta(chatRows, messageRows, TOKEN)
  assert.deepEqual(back.chats.ops[0].meta, { id: 'c1', title: 'A very secret title' })
  assert.deepEqual(back.chats.ops[0].add.map((m) => m.t), ['secret question', 'secret answer'])
  assert.deepEqual(back.chats.ops[0].order, ['m1', 'm2'])
  assert.deepEqual(back.chats.del, ['c2'])
  assert.equal(back.at, 10)
})

test('a chat tombstone keeps its own clock when the pull mixes row times', async () => {
  const body = await encryptChatPart({ id: 'm9', t: 'an unrelated edit', at: 200 }, TOKEN, 'message')
  const delta = await chatChangesToDelta(
    [{ chatId: 'c1', deleted: true, seq: 7, at: 100 }],
    [{ chatId: 'c2', id: 'm9', body, ord: 0, seq: 8, at: 200 }],
    TOKEN,
  )
  assert.equal(delta.at, 200, 'the delta as a whole keeps the newest row time')
  assert.deepEqual(delta.chats.delAt, { c1: 100 }, 'the delete carries its own write time')
  const local = {
    settings: {},
    chats: [{ id: 'c1', title: 'Edited here', msgs: [{ id: 'm1', t: 'newer', at: 150 }] }],
    workspaces: {},
    selectedRevision: {},
  }
  const kept = applySyncDelta(local, delta)
  assert.ok(kept.chats.some((c) => c.id === 'c1'), 'a chat edited after the delete survives')
  const older = { ...local, chats: [{ id: 'c1', title: 'Edited here', msgs: [{ id: 'm1', t: 'old', at: 50 }] }] }
  assert.ok(!applySyncDelta(older, delta).chats.some((c) => c.id === 'c1'), 'an untouched chat is still deleted')
})

test('a message sealed for one slot cannot be opened by another', async () => {
  const push = await encryptChatPush(chatDelta, TOKEN)
  const op = push.ops[0]
  const rows = [{ chatId: 'c1', id: 'm1', body: op.add[0].body, ord: 0, seq: 1, at: 1 }]
  const back = await chatChangesToDelta(undefined, rows, OTHER)
  assert.equal(back, null, 'undecryptable rows are dropped rather than applied')
})

test('chunks are bounded by UTF-8 bytes, not by string length', async () => {
  // 500k CJK characters is only 500k UTF-16 units but ~1.5 MB of UTF-8. A
  // length-based budget would pack both ops into one request and blow past the
  // transport cap after base64 inflation.
  const cjk = '会'.repeat(500_000)
  const chats = { ops: [{ id: 'a', add: [{ id: 'm1', t: cjk }] }, { id: 'b', add: [{ id: 'm2', t: cjk }] }] }
  const chunks = await encryptChatPushChunks(chats, TOKEN)
  assert.equal(chunks.length, 2, 'each oversized op needs its own request')
  for (const chunk of chunks) {
    const wire = Buffer.byteLength(JSON.stringify({ chats: chunk, baseSeq: 1 }))
    assert.ok(wire < 2_600_000, `chunk wire size ${wire} must fit the reserve`)
  }
})

test('a single oversized chat splits across chunks without losing messages', async () => {
  const body = 'x'.repeat(1024)
  const add = Array.from({ length: 3000 }, (_, i) => ({ id: `m${i}`, r: i % 2 ? 'assistant' : 'user', t: body, at: i }))
  const chunks = await encryptChatPushChunks({ ops: [{ id: 'big', add }] }, TOKEN)
  assert.ok(chunks.length > 1, `expected more than one chunk, got ${chunks.length}`)
  let sealed = 0
  for (const chunk of chunks) {
    const wire = Buffer.byteLength(JSON.stringify({ chats: chunk }))
    assert.ok(wire < 2_600_000, `chunk wire size ${wire} must fit in one request`)
    for (const op of chunk.ops ?? []) sealed += (op.add?.length ?? 0) + (op.update?.length ?? 0)
  }
  assert.equal(sealed, 3000)
})

test('a message-only row delta never asserts an order, so an edit stays in place', async () => {
  const body = await encryptChatPart({ id: 'm2', t: 'two edited', at: 2 }, TOKEN, 'message')
  const rows = [{ chatId: 'c1', id: 'm2', body, ord: 1, seq: 9, at: 9 }]
  const delta = await chatChangesToDelta(undefined, rows, TOKEN)
  assert.equal(delta.chats.ops[0].order, undefined, 'a sparse edit must not send an order')
  const local = {
    settings: {},
    chats: [{ id: 'c1', title: 'Chat', msgs: [{ id: 'm1', t: 'one' }, { id: 'm2', t: 'two' }, { id: 'm3', t: 'three' }] }],
    workspaces: {},
    selectedRevision: {},
  }
  const next = applySyncDelta(local, delta)
  assert.deepEqual(next.chats[0].msgs.map((m) => m.id), ['m1', 'm2', 'm3'])
  assert.equal(next.chats[0].msgs[1].t, 'two edited')
})

test('a message edit carries no chat metadata or id order', async () => {
  const push = await encryptChatPush({ ops: [{ id: 'c1', update: [{ id: 'm1', r: 'user', t: 'edited' }] }] }, TOKEN)
  const op = push.ops[0]
  assert.equal(op.meta, undefined)
  assert.equal(op.order, undefined)
  assert.equal(op.update[0].id, 'm1')
})
