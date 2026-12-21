import test from 'node:test'
import assert from 'node:assert/strict'
import { blobGet, durableEraseAll } from './durable.ts'
import { blobIdFor } from './boot.ts'
import { messagesWithAttachmentBytes, persistImportedAttachmentBytes } from './importAttachments.ts'

test('collects only messages with attachment bytes at live and nested fork paths', () => {
  const chats = [{
    id: 'c1',
    msgs: [
      { id: 'meta-only', att: [{ name: 'old.pdf', kind: 'pdf' }] },
      { id: 'live', att: [{ name: 'live.png', data: 'LIVE' }] },
      { id: 'reply', fork: { ai: 0, paths: [[{ id: 'old', att: [{ name: 'old.txt', text: 'OLD' }] }]] } },
    ],
    fork: { ai: 0, paths: [[{ id: 'root-old', att: [{ name: 'root.png', data: 'ROOT' }] }]] },
  }]
  assert.deepEqual(messagesWithAttachmentBytes(chats).map((x) => x.id), ['live', 'old', 'root-old'])
})

test('stores imported attachment bytes at their original attachment indexes', async () => {
  await durableEraseAll()
  try {
    const chats = [{
      id: 'c1',
      msgs: [{
        id: 'm1',
        att: [
          { name: 'meta.pdf', kind: 'pdf' },
          { name: 'report.txt', text: 'EXTRACTED' },
          { name: 'image.png', data: 'BASE64' },
        ],
      }],
    }]
    const written = await persistImportedAttachmentBytes(chats)
    assert.equal(written, 2)
    assert.equal(await blobGet(blobIdFor('m1', 1, 'report.txt')), 'EXTRACTED')
    assert.equal(await blobGet(blobIdFor('m1', 2, 'image.png')), 'BASE64')
    assert.equal(await blobGet(blobIdFor('m1', 0, 'meta.pdf')), null)
  } finally {
    await durableEraseAll()
  }
})
