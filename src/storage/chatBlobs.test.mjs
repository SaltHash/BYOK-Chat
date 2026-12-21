import test from 'node:test'
import assert from 'node:assert/strict'
import { blobGet, durableEraseAll } from './durable.ts'
import { blobIdFor, persistAttachmentBytes } from './boot.ts'
import { chatMessages, dropChatAttachmentBlobs } from './chatBlobs.ts'

const att = (name, data) => ({ name, kind: 'img', data })
const chatWithFork = () => ({
  id: 'c1',
  msgs: [
    { id: 'live', r: 'user', t: 'live', att: [{ name: 'live.png', kind: 'img' }] },
    { id: 'reply', r: 'assistant', t: 'ok', fork: { ai: 0, paths: [[{ id: 'old', r: 'user', t: 'old', att: [{ name: 'old.png', kind: 'img' }] }]] } },
  ],
  fork: { ai: 0, paths: [[{ id: 'root-old', r: 'user', t: 'root', att: [{ name: 'root.png', kind: 'img' }] }]] },
})

test('chatMessages walks live messages, chat-level forks and nested message forks', () => {
  const ids = chatMessages(chatWithFork()).map((m) => m.id)
  assert.deepEqual(new Set(ids), new Set(['live', 'reply', 'old', 'root-old']))
})

test('dropping a chat removes attachment blobs held by inactive branch paths too', async () => {
  await durableEraseAll()
  const kept = { id: 'c2', msgs: [{ id: 'kept', att: [{ name: 'kept.png', kind: 'img' }] }] }
  await persistAttachmentBytes('live', [att('live.png', 'LIVE')])
  await persistAttachmentBytes('old', [att('old.png', 'OLD')])
  await persistAttachmentBytes('root-old', [att('root.png', 'ROOT')])
  await persistAttachmentBytes('kept', [att('kept.png', 'KEPT')])
  assert.equal(await blobGet(blobIdFor('old', 0, 'old.png')), 'OLD')

  await dropChatAttachmentBlobs([chatWithFork()])

  assert.equal(await blobGet(blobIdFor('live', 0, 'live.png')), null)
  assert.equal(await blobGet(blobIdFor('old', 0, 'old.png')), null)
  assert.equal(await blobGet(blobIdFor('root-old', 0, 'root.png')), null)
  assert.equal(await blobGet(blobIdFor('kept', 0, 'kept.png')), 'KEPT')
  await durableEraseAll()
  void kept
})
