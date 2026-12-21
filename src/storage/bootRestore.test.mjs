import test from 'node:test'
import assert from 'node:assert/strict'
import { blobGet, durableEraseAll, durableGetChats, durablePutChats } from './durable.ts'
import { blobIdFor, compactDurable, persistAttachmentBytes, restoreAttachmentBytes } from './boot.ts'
import { pruneChatForPersist } from '../persistence.ts'

const img = (name, data) => ({ name, kind: 'img', data })

test('restoreAttachmentBytes restores attachments kept in inactive branch paths', async () => {
  await durableEraseAll()
  try {
    await persistAttachmentBytes('fork-msg', [img('old.png', 'OLD')])
    await persistAttachmentBytes('root-msg', [img('root.png', 'ROOT')])
    const saved = pruneChatForPersist({
      id: 'c1', title: 'c1',
      msgs: [
        { id: 'u0', r: 'user', t: 'hi' },
        { id: 'a0', r: 'assistant', t: 'ok', fork: { ai: 0, paths: [[{ id: 'fork-msg', r: 'user', t: 'old', att: [{ name: 'old.png', kind: 'img', size: '3 B' }] }]] } },
      ],
      fork: { ai: 0, paths: [[{ id: 'root-msg', r: 'user', t: 'first', att: [{ name: 'root.png', kind: 'img', size: '4 B' }] }]] },
    })
    const forkAtt = saved.msgs[1].fork.paths[0][0].att[0]
    const rootAtt = saved.fork.paths[0][0].att[0]
    assert.equal('data' in forkAtt, false)

    const restored = await restoreAttachmentBytes([saved])

    assert.equal(restored, 2)
    assert.equal(forkAtt.data, 'OLD')
    assert.equal(rootAtt.data, 'ROOT')
    assert.equal(await blobGet(blobIdFor('fork-msg', 0, 'old.png')), 'OLD')
  } finally { await durableEraseAll() }
})

test('compactDurable stores the pruned mirror shape and reports the real shrink', async () => {
  await durableEraseAll()
  try {
    const big = 'B'.repeat(200_000)
    const alive = {
      id: 'keep', title: 'Keep',
      msgs: [{
        id: 'm1', r: 'user', t: 'hello',
        att: [{ name: 'x.bin', kind: 'img', size: '200 kB', data: big }],
        full: big, sys: big,
        toolRounds: [{ text: '', calls: [{ name: 'search', arguments: big, result: big }] }],
      }],
    }
    const expired = { id: 'old', title: 'Old', temporary: true, expiresAt: Date.now() - 1000, msgs: [{ id: 'm2', r: 'user', t: 'gone', att: [{ name: 'gone.png', kind: 'img', size: '4 B' }] }] }
    await persistAttachmentBytes('m2', [img('gone.png', 'GONE')])
    await durablePutChats([alive, expired])

    const res = await compactDurable([alive, expired])

    const stored = await durableGetChats()
    assert.deepEqual(stored.map((c) => c.id), ['keep'])
    const json = JSON.stringify(stored)
    assert.equal(json.includes(big.slice(0, 100)), false)
    assert.equal('sys' in stored[0].msgs[0], false)
    assert.equal('full' in stored[0].msgs[0], false)
    assert.equal(JSON.stringify(stored), JSON.stringify([pruneChatForPersist(alive)]))
    assert.equal(res.droppedChats, 1)
    assert.ok(res.freedChars > 0)
    assert.equal(await blobGet(blobIdFor('m2', 0, 'gone.png')), null)

    const again = await compactDurable([alive])
    assert.equal(again.freedChars, 0)
  } finally { await durableEraseAll() }
})
