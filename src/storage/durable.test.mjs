import test from 'node:test'
import assert from 'node:assert/strict'

const { splitPersistedForDurable, joinPersistedForSync, compactChatsForDurable, blobPut, blobGet, isDurableAppKey, durableValueBytes } = await import('./durable.ts')
const sync = await import('./sync.ts')

test('split/join round-trips settings vs durable payloads', () => {
  const { settings, chats, workspaces, selectedRevision } = splitPersistedForDurable({ eps: [], chats: [{ id: 'c' }], workspaces: { w: 1 }, selectedRevision: { w: 'r' }, themeMode: 'dark' })
  assert.deepEqual(chats, [{ id: 'c' }])
  assert.equal(settings.themeMode, 'dark')
  assert.ok(!('chats' in settings))
  const joined = joinPersistedForSync(settings, chats, workspaces, selectedRevision)
  assert.deepEqual(joined.chats, [{ id: 'c' }])
})

test('compact drops expired temp chats and keeps the rest', () => {
  const chats = [
    { id: 'a', temporary: true, expiresAt: Date.now() - 1000, msgs: [{ id: 'm', r: 'user', t: 'gone' }] },
    { id: 'b', msgs: [{ id: 'm1', r: 'assistant', t: 'one' }, { id: 'm2', r: 'assistant', t: 'two' }] },
  ]
  const { chats: out, droppedChats } = compactChatsForDurable(chats)
  assert.equal(droppedChats, 1)
  assert.equal(out.length, 1)
  assert.deepEqual(out[0].msgs.map((m) => m.t), ['one', 'two'])
})

test('an aborted IndexedDB write rejects and does not become a successful memory copy', async () => {
  const original = globalThis.indexedDB
  const durable = await import('./durable.ts')
  globalThis.indexedDB = {
    open() {
      const request = {}
      queueMicrotask(() => {
        request.result = {
          close() {},
          transaction() {
            const tx = { error: Error('quota exceeded'), objectStore() { return { put() { queueMicrotask(() => tx.onabort()) } } } }
            return tx
          },
        }
        request.onsuccess()
      })
      return request
    },
  }
  try {
    await assert.rejects(durable.durablePutChats([{ id: 'not-saved' }]), /quota exceeded/)
  } finally { globalThis.indexedDB = original }
})

