import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyDeltaToBaseline,
  applySyncDelta,
  baselineAfterPush,
  baselineFromData,
  computeSyncDelta,
  emptyBaseline,
  hashValue,
} from './syncDelta.ts'

const msg = (id, t, at = 1, extra = {}) => ({ id, r: 'user', t, at, ...extra })

/* PERF-03: a push no longer rebuilds the baseline from the whole store; it
 * advances the old one by the delta that just landed. That is only safe if the
 * two agree exactly, so this pins the equivalence across every kind of change
 * a push can carry. */
const chat = (id, title, msgs) => ({ id, title, msgs })
const empty = () => ({ settings: {}, chats: [], workspaces: {}, selectedRevision: {} })
const token = 'abcdefghijklmnop'

test('an unchanged save produces no delta at all', () => {
  const data = {
    settings: { themeMode: 'dark', chat: 'c1' },
    chats: [chat('c1', 'A', [msg('m1', 'hi')])],
    workspaces: { w1: { id: 'w1', name: 'W', revisions: [{ id: 'r1', createdAt: 1, files: [] }] } },
    selectedRevision: { w1: 'r1' },
  }
  assert.equal(computeSyncDelta(baselineFromData(data, token, 3), data), null)
})

test('a settings edit sends only that key, not chats or workspaces', () => {
  const data = {
    settings: { themeMode: 'dark', chat: 'c1', pads: 'kept' },
    chats: [chat('c1', 'A', [msg('m1', 'hi')])],
    workspaces: {},
    selectedRevision: {},
  }
  const base = baselineFromData(data, token, 1)
  const next = { ...data, settings: { ...data.settings, themeMode: 'light' } }
  const delta = computeSyncDelta(base, next)
  assert.deepEqual(delta.settings, { set: { themeMode: 'light' } })
  assert.equal(delta.chats, undefined)
  assert.equal(delta.workspaces, undefined)
  assert.equal(delta.selectedRevision, undefined)
})

test('a new chat and its messages are created once, even if the delta is replayed', () => {
  const data = {
    settings: { chat: 'c1' },
    chats: [chat('c1', 'A', [msg('m1', 'hi'), msg('m2', 'there', 2)])],
    workspaces: {},
    selectedRevision: {},
  }
  const delta = computeSyncDelta(emptyBaseline(token), data)
  const op = delta.chats.ops[0]
  assert.equal(op.id, 'c1')
  assert.deepEqual(op.meta, { id: 'c1', title: 'A' })
  assert.deepEqual(op.add.map((m) => m.id), ['m1', 'm2'])

  const once = applySyncDelta(empty(), delta)
  const twice = applySyncDelta(once, delta)
  assert.equal(once.chats.length, 1)
  assert.equal(twice.chats.length, 1)
  assert.deepEqual(twice.chats[0].msgs.map((m) => m.id), ['m1', 'm2'])
})

test('a new message sends one message rather than the whole chat', () => {
  const before = {
    settings: { chat: 'c1' },
    chats: [chat('c1', 'A', Array.from({ length: 50 }, (_, i) => msg(`m${i}`, 'x'.repeat(500), i)))],
    workspaces: {},
    selectedRevision: {},
  }
  const after = {
    ...before,
    chats: [chat('c1', 'A', [...before.chats[0].msgs, msg('new', 'only this one', 99)])],
  }
  const delta = computeSyncDelta(baselineFromData(before, token, 1), after)
  const op = delta.chats.ops[0]
  // Every chat operation is self-describing: metadata and the full order ride
  // along so the per-message store can write one row per message.
  assert.equal(op.meta.title, 'A')
  assert.deepEqual(op.order, [...before.chats[0].msgs.map((m) => m.id), 'new'])
  assert.equal(op.update, undefined)
  assert.deepEqual(op.add.map((m) => m.id), ['new'])
  assert.ok(JSON.stringify(delta).length < 600, `delta should be tiny, was ${JSON.stringify(delta).length} bytes`)

  const applied = applySyncDelta(before, delta)
  assert.equal(applied.chats[0].msgs.length, 51)
  assert.equal(applied.chats[0].msgs[50].id, 'new')
})

test('editing and deleting a message sends only that message id', () => {
  const before = {
    settings: {},
    chats: [chat('c1', 'A', [msg('m1', 'one'), msg('m2', 'two')])],
    workspaces: {},
    selectedRevision: {},
  }
  const base = baselineFromData(before, token, 1)
  const edited = {
    ...before,
    chats: [chat('c1', 'A', [msg('m1', 'one'), msg('m2', 'TWO EDITED')])],
  }
  const edit = computeSyncDelta(base, edited)
  assert.deepEqual(edit.chats.ops[0].update.map((m) => m.id), ['m2'])
  assert.equal(edit.chats.ops[0].add, undefined)
  assert.equal(applySyncDelta(before, edit).chats[0].msgs[1].t, 'TWO EDITED')

  const deleted = { ...before, chats: [chat('c1', 'A', [msg('m1', 'one')])] }
  const del = computeSyncDelta(base, deleted)
  assert.deepEqual(del.chats.ops[0].del, ['m2'])
  assert.deepEqual(applySyncDelta(before, del).chats[0].msgs.map((m) => m.id), ['m1'])
})

test('metadata changes send the chat without its message bodies', () => {
  const before = { settings: {}, chats: [chat('c1', 'Old title', [msg('m1', 'hi')])], workspaces: {}, selectedRevision: {} }
  const after = { ...before, chats: [chat('c1', 'New title', [msg('m1', 'hi')])] }
  const delta = computeSyncDelta(baselineFromData(before, token, 1), after)
  const op = delta.chats.ops[0]
  assert.deepEqual(op.meta, { id: 'c1', title: 'New title' })
  assert.equal(op.add, undefined)
  assert.equal(op.update, undefined)
  assert.equal(applySyncDelta(before, delta).chats[0].title, 'New title')
})

test('a chat delete is a tombstone and does not erase newer local work', () => {
  const old = { settings: {}, chats: [chat('c1', 'A', [msg('m1', 'hi', 10)])], workspaces: {}, selectedRevision: {} }
  const fresher = { ...old, chats: [chat('c1', 'A', [msg('m1', 'hi', 10), msg('m2', 'newer', 99)])] }
  const delta = { v: 1, at: 50, chats: { del: ['c1'] } }
  assert.equal(applySyncDelta(old, delta).chats.length, 0)
  assert.equal(applySyncDelta(fresher, delta).chats.length, 1)
})

test('a legacy delta cannot hand this device the sender\'s open chat', () => {
  const local = { settings: { themeMode: 'light' }, chats: [chat('c1', 'A', [msg('m1', 'hi')])], workspaces: {}, selectedRevision: {} }
  const applied = applySyncDelta(local, { v: 1, at: 5, settings: { set: { chat: 'c1' } } })
  assert.equal('chat' in applied.settings, false)
})

test('a settings delta with blank credentials keeps this device\'s credentials', () => {
  const local = { ...empty(), settings: {
    eps: [{ id: 'e1', name: 'E1', key: 'local-key', headers: 'Authorization: Bearer local' }],
    gistToken: 'local-gist',
    codeRun: { on: true, sandbox: { piston: { key: 'local-sandbox' } } },
  } }
  const delta = { v: 1, at: 10, settings: { set: {
    eps: [{ id: 'e1', name: 'Renamed', key: '', headers: '' }],
    gistToken: '',
    codeRun: { on: false, sandbox: { piston: { key: '' } } },
  } } }
  const applied = applySyncDelta(local, delta).settings
  assert.equal(applied.eps[0].key, 'local-key')
  assert.equal(applied.eps[0].headers, 'Authorization: Bearer local')
  assert.equal(applied.gistToken, 'local-gist')
  assert.equal(applied.codeRun.on, false)
  assert.equal(applied.codeRun.sandbox.piston.key, 'local-sandbox')
})

test('a stale settings delta cannot restore an endpoint model deleted here', () => {
  const ep = (models, modelsAt) => ({ id: 'e1', name: 'Endpoint', models, model: models[0] ?? '', modelsAt })
  const local = { ...empty(), settings: { eps: [ep(['a'], 200)] } }
  const stale = { v: 1, at: 100, settings: { set: { eps: [ep(['a', 'b'], 100)] } } }
  assert.deepEqual(applySyncDelta(local, stale).settings.eps[0].models, ['a'])

  // A model added after the delete is a newer edit and does arrive.
  const fresh = { v: 1, at: 300, settings: { set: { eps: [ep(['a', 'b'], 300)] } } }
  assert.deepEqual(applySyncDelta(local, fresh).settings.eps[0].models, ['a', 'b'])
})

test('a settings delete cannot erase a value edited after the delete was based on', () => {
  const data = { ...empty(), settings: { themeMode: 'dark', snips: ['a'] } }
  const base = baselineFromData(data, token, 1)
  // Device A deletes `snips`; the delta carries the hash of the value it saw.
  const delta = computeSyncDelta(base, { ...data, settings: { themeMode: 'dark' } })
  assert.deepEqual(delta.settings.del, ['snips'])
  assert.equal(typeof delta.settings.delH.snips, 'string')

  // Device B edited snips after that baseline: the pull must not erase it, and
  // its next push still sees the change (the delete converges as an update).
  const edited = { ...data, settings: { themeMode: 'dark', snips: ['a', 'b'] } }
  const applied = applySyncDelta(edited, delta)
  assert.deepEqual(applied.settings.snips, ['a', 'b'])
  assert.deepEqual(computeSyncDelta(applyDeltaToBaseline(base, delta), applied).settings.set.snips, ['a', 'b'])

  // A device that still holds the deleted value applies the delete.
  assert.equal('snips' in applySyncDelta(data, delta).settings, false)

  // A delta from an older build carries no hash and keeps its old behaviour.
  assert.equal('snips' in applySyncDelta(data, { v: 1, at: 5, settings: { del: ['snips'] } }).settings, false)
})

test('a partial order from a message edit cannot move existing messages', () => {
  const local = { ...empty(), chats: [chat('c1', 'A', [msg('m1', 'one', 1), msg('m2', 'two', 2), msg('m3', 'three', 3)])] }
  // A message-only edit used to arrive as `{ add: [m2], order: [m2] }`: the
  // order listed only the message it carried, and the rest were appended after
  // it, so an edit jumped to the top of the conversation.
  const delta = { v: 1, at: 5, chats: { ops: [{ id: 'c1', add: [msg('m2', 'two edited', 2)], order: ['m2'] }] } }
  const applied = applySyncDelta(local, delta)
  assert.deepEqual(applied.chats[0].msgs.map((m) => m.id), ['m1', 'm2', 'm3'])
  assert.equal(applied.chats[0].msgs[1].t, 'two edited')

  // The baseline must agree with the store: taking the partial order there
  // would leave one id beside a three-message chat, so the next push would
  // re-add the two messages the order omitted.
  const advanced = applyDeltaToBaseline(baselineFromData(local, token, 1), delta)
  assert.deepEqual(advanced.chats.c1.m, ['m1', 'm2', 'm3'])
  assert.equal(computeSyncDelta(advanced, applied), null)

  // A full order still reorders the chat.
  const full = { v: 1, at: 6, chats: { ops: [{ id: 'c1', order: ['m3', 'm1', 'm2'] }] } }
  assert.deepEqual(applySyncDelta(local, full).chats[0].msgs.map((m) => m.id), ['m3', 'm1', 'm2'])
  assert.deepEqual(applyDeltaToBaseline(baselineFromData(local, token, 1), full).chats.c1.m, ['m3', 'm1', 'm2'])
})

