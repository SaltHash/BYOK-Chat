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

test('a conflict keeps the visible conversation but not local-only payloads', () => {
  const storage = fakeStorage()
  try {
    const huge = 'A'.repeat(400_000)
    const local = [{
      id: 'c1', title: 'T',
      msgs: [
        { id: 'm1', r: 'user', t: 'question', at: 1, att: [{ name: 'pic.png', kind: 'img', data: huge }], full: huge, log: [{ n: 'x', tin: 1 }] },
        { id: 'm2', r: 'assistant', t: 'answer', at: 2, toolRounds: [{ text: 'searched', calls: [{ name: 'search', arguments: huge, result: huge }] }] },
      ],
    }]
    const remote = [chat('c1', ['m1', 'm2-remote'])]
    const [conflict] = detectChatConflicts(local, remote, 10)
    recordSyncConflicts([conflict])
    const [stored] = readSyncConflicts()
    // One attachment must not make the only copy of the losing side vanish
    // into the localStorage quota.
    assert.ok(JSON.stringify(stored).length < 5_000, `conflict record was ${JSON.stringify(stored).length} bytes`)
    const restored = conflictChat(stored, 'local')
    assert.equal(restored.msgs[0].t, 'question')
    assert.equal(restored.msgs[0].att[0].name, 'pic.png')
    assert.equal(restored.msgs[0].att[0].data, undefined)
    assert.equal(restored.msgs[0].full, undefined)
    assert.equal(restored.msgs[0].log, undefined)
    assert.equal(restored.msgs[1].toolRounds[0].calls[0].result, undefined)
    assert.equal(restored.msgs[1].toolRounds[0].calls[0].arguments, undefined)
    // The summary fields are derived from the stored chat on read, so the
    // persisted record does not repeat them next to it.
    const raw = JSON.parse(storage.data.get(CONFLICTS_KEY))
    assert.equal(raw[0].local.last, '')
    assert.equal(raw[0].local.msgs, 0)
    assert.equal(stored.local.msgs, 2)
    assert.match(stored.local.last, /answer/)
  } finally { storage.restore() }
})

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

test('a full quota keeps the newest conflict instead of silently dropping it', () => {
  const storage = fakeStorage(3_000)
  try {
    const conflict = (n, chars) => ({
      id: `k${n}`, at: n, chatId: `c${n}`, title: `chat ${n}`,
      local: { updatedAt: n, msgs: 2, last: 'x'.repeat(chars), chat: JSON.stringify({ id: `c${n}`, msgs: [{ id: 'm', r: 'user', t: 'x'.repeat(chars), at: n }] }) },
      remote: { updatedAt: n, msgs: 1, last: 'y'.repeat(chars), chat: JSON.stringify({ id: `c${n}`, msgs: [{ id: 'm', r: 'user', t: 'y'.repeat(chars), at: n }] }) },
    })
    for (let i = 1; i <= 6; i++) recordSyncConflicts([conflict(i, 300)])
    const kept = readSyncConflicts()
    assert.ok(kept.length >= 1)
    assert.equal(kept[0].chatId, 'c6', 'the newest conflict must survive an over-quota write')
    // The persisted list is what had to fit; `readSyncConflicts` hydrates the
    // summary fields from the stored chat afterwards, so it is larger.
    assert.ok((storage.data.get(CONFLICTS_KEY) ?? '').length <= 3_000)
    // A single record that cannot fit even alone still leaves a reportable
    // summary, so the Data tab can say a conflict happened.
    recordSyncConflicts([conflict(7, 2_000)])
    const after = readSyncConflicts()
    assert.equal(after[0].chatId, 'c7')
    assert.equal(after[0].local.chat, '')
    assert.equal(after[0].remote.chat, '')
  } finally { storage.restore() }
})
