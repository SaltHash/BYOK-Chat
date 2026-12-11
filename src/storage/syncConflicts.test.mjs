import test from 'node:test'
import assert from 'node:assert/strict'
import { CONFLICTS_KEY, detectChatConflicts, conflictChat, readSyncConflicts, recordSyncConflicts } from './syncConflicts.ts'

const chat = (id, msgs) => ({ id, title: id, msgs: msgs.map((m) => ({ id: m, r: 'user', t: m, at: 1 })) })

test('chats that merely differ in length are catching up, not conflicts', () => {
  const local = [chat('a', ['m1', 'm2'])]
  const remote = [chat('a', ['m1', 'm2', 'm3'])]
  assert.equal(detectChatConflicts(local, remote).length, 0)
  assert.equal(detectChatConflicts(remote, local).length, 0)
})

test('both sides adding different messages is recorded with both copies', () => {
  const local = [chat('a', ['m1', 'm2-local'])]
  const remote = [chat('a', ['m1', 'm2-remote'])]
  const [c] = detectChatConflicts(local, remote, 100)
  assert.equal(c.chatId, 'a')
  assert.equal(c.local.msgs, 2)
  assert.equal(c.remote.msgs, 2)
  assert.match(c.local.last, /local/)
  const restored = conflictChat(c, 'remote')
  assert.deepEqual(restored.msgs.map((m) => m.id), ['m1', 'm2-remote'])
})

test('identical and one-sided chats never become conflicts', () => {
  const a = [chat('a', ['m1'])]
  assert.equal(detectChatConflicts(a, a).length, 0)
  assert.equal(detectChatConflicts(a, [chat('b', ['m1'])]).length, 0)
})

/* A storage stand-in with a byte budget, like a browser's per-origin quota.
 * The real localStorage throws a QuotaExceededError once it is full. */
function fakeStorage(cap = Infinity) {
  const data = new Map()
  const previous = globalThis.localStorage
  const used = (skip) => [...data].reduce((n, [k, v]) => n + (k === skip ? 0 : k.length + String(v).length), 0)
  globalThis.localStorage = {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => {
      if (used(k) + k.length + String(v).length > cap) throw Object.assign(Error('quota exceeded'), { name: 'QuotaExceededError' })
      data.set(k, String(v))
    },
    removeItem: (k) => { data.delete(k) },
  }
  return { data, restore: () => { globalThis.localStorage = previous } }
}

test('conflict records written before the slim format still read back', () => {
  const storage = fakeStorage()
  try {
    const old = {
      id: 'old', at: 10, chatId: 'c1', title: 'Old record',
      local: { updatedAt: 7, msgs: 1, last: 'legacy text', chat: JSON.stringify(chat('c1', ['m1'])) },
      remote: { updatedAt: 8, msgs: 2, last: '', chat: '' },
    }
    storage.data.set(CONFLICTS_KEY, JSON.stringify([old]))
    const [read] = readSyncConflicts()
    assert.equal(read.local.updatedAt, 7)
    assert.equal(read.local.msgs, 1)
    assert.equal(read.local.last, 'legacy text', 'a record written before slimSide keeps its fields')
    assert.equal(read.remote.chat, '')
  } finally { storage.restore() }
})

