import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { handleSyncPush, handleSyncPull, parseToken, SYNC_MAX_CHAT_OPS, SYNC_MAX_MESSAGES_PER_PUSH } from './sync.mjs'
import { memStore, neonStore, sha256Hex, syncBackend, redact, neonSyncEnabled, SYNC_WRITE_CONCURRENCY } from './syncStore.mjs'

const req = (body, query = '') => {
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? {})
  return { method: 'POST', url: `/api/sync/push${query}`, headers: {}, [Symbol.asyncIterator]: async function* () { yield text } }
}
const getReq = (token) => ({ method: 'GET', url: '/api/sync/pull', headers: { authorization: `Bearer ${token}` } })

/* Sealed fixtures (audit F9): the server refuses unsealed pushes, so test
 * payloads/deltas/messages carry envelopes. `seal` marks a value sealed;
 * `open` unwraps what a pull returned for content assertions. */
const seal = (value) => ({ encrypted: Buffer.from(JSON.stringify(value), 'utf8').toString('base64') })
const open = (value) => (value && typeof value === 'object' && typeof value.encrypted === 'string'
  ? JSON.parse(Buffer.from(value.encrypted, 'base64').toString('utf8')) : value)
const openPayload = (result) => ({ ...result, payload: open(result.payload) })
const openDeltas = (result) => ({ ...result, deltas: result.deltas?.map((d) => ({ ...d, delta: open(d.delta) })) })

test('token parsing accepts generated shape and rejects junk', () => {
  assert.throws(() => parseToken('nope'), /Invalid sync token/)
  assert.throws(() => parseToken('byok1-short-x'), /Invalid sync token/)
})

test('push then pull round-trips with auth, wrong secret rejected', async () => {
  const backend = memStore()
  const id = 'abcdefghijklmnop'.slice(0, 16)
  const secret = 's'.repeat(43)
  const token = `byok1-${id}-${secret}`
  const payload = { v: 4, storeVersion: 18, settings: { themeMode: 'dark' }, chats: [], workspaces: {}, selectedRevision: {} }
  const pushed = await handleSyncPush(req({ token, payload: seal(payload) }), backend)
  assert.equal(pushed.ok, true)
  const stored = await backend.get(id)
  assert.equal(stored.secretHash, sha256Hex(secret))
  assert.notEqual(stored.secretHash, secret)
  const pulled = openPayload(await handleSyncPull(getReq(token), backend))
  assert.deepEqual(pulled.payload.settings, { themeMode: 'dark' })
  await assert.rejects(() => handleSyncPull(getReq(`byok1-${id}-${'x'.repeat(43)}`), backend), /Unknown or incorrect/)
  await assert.rejects(() => handleSyncPull({ method: 'GET', url: `/api/sync/pull?token=${encodeURIComponent(token)}`, headers: {} }, backend), /Missing sync token/)
})

test('payload size limit enforced', async () => {
  const backend = memStore()
  const big = 'y'.repeat(9_000_000)
  await assert.rejects(() => handleSyncPush(req({ token: `byok1-${'a'.repeat(16)}-${'b'.repeat(43)}`, payload: seal({ big }) }), backend), /too large/)
})

test('idle sync rows are pruned lazily on pull and can be revived by a push', async () => {
  const backend = memStore()
  const id = 'e'.repeat(16)
  const secret = 's'.repeat(43)
  const token = `byok1-${id}-${secret}`
  await backend.put({ id, secretHash: sha256Hex(secret), payload: { v: 4 }, storeVersion: 18, exportVersion: 4, updatedAt: Date.now() - 40 * 24 * 60 * 60 * 1000 })
  await assert.rejects(() => handleSyncPull(getReq(token), backend), /expired/)
  assert.equal(await backend.get(id), null, 'the expired row must be pruned on read')
  await handleSyncPush(req({ token, payload: seal({ v: 4, storeVersion: 18 }) }), backend)
  const pulled = await handleSyncPull(getReq(token), backend)
  assert.equal(pulled.ok, true)
})

test('rows approaching the TTL are touched so pull-only devices do not expire', async () => {
  const backend = memStore()
  const id = 'f'.repeat(16)
  const secret = 's'.repeat(43)
  const token = `byok1-${id}-${secret}`
  const old = Date.now() - 20 * 24 * 60 * 60 * 1000
  await backend.put({ id, secretHash: sha256Hex(secret), payload: { v: 4 }, storeVersion: 18, exportVersion: 4, updatedAt: old })
  const pulled = await handleSyncPull(getReq(token), backend)
  assert.equal(pulled.ok, true)
  assert.ok((await backend.get(id)).updatedAt > old, 'a long-idle row is refreshed on pull')
})

test('the in-memory backend refuses new rows at the cap and never evicts a live slot (F10)', async () => {
  const backend = memStore()
  const legitId = 'legit00000000001'
  await backend.put({ id: legitId, secretHash: 'h', payload: { keep: true }, storeVersion: 18, exportVersion: 4, updatedAt: Date.now() })
  const idFor = (i) => `flood${String(i).padStart(11, '0')}`
  let refused = 0
  for (let i = 0; i < 600; i++) {
    try {
      await backend.put({ id: idFor(i), secretHash: 'h', payload: {}, storeVersion: 18, exportVersion: 4, updatedAt: Date.now() })
    } catch (e) {
      assert.equal(e.code, 'store_full')
      assert.equal(e.status, 503)
      refused++
    }
  }
  assert.ok(refused > 0, 'new rows past the cap must be refused')
  assert.ok(await backend.get(legitId), 'a legitimate slot survives an anonymous flood')
  // Updates to an existing row still land at the cap.
  await backend.put({ id: legitId, secretHash: 'h', payload: { keep: true, seq: 5 }, storeVersion: 18, exportVersion: 4, updatedAt: Date.now() })
  assert.equal((await backend.get(legitId)).payload.seq, 5)
  // Free the flood rows so later tests in this file have room.
  for (let i = 0; i < 600; i++) await backend.del(idFor(i))
  await backend.del(legitId)
})

test('an existing slot cannot grow the in-memory store past its byte cap', () => {
  // Each test file shares the module-level memory store, so run this in a
  // child with a small cap and a fresh process for a deterministic byte count.
  const script = `
    import { memStore } from './server/syncStore.mjs'
    const backend = memStore({ maxBytes: 1200, maxRows: 10 })
    const id = 'cap-test-slot-01'
    const secretHash = 'h'
    await backend.putFull({ id, secretHash, payload: { encrypted: 'x' }, storeVersion: 18, exportVersion: 4, seq: 1, baseSeq: 1, keepChats: true, chatStore: true })
    const before = await backend.get(id)
    let refused = false
    try { await backend.putMessages(id, [{ chatId: 'c1', id: 'm1', body: { encrypted: 'y'.repeat(4000) }, ord: 0, at: 1 }], 2) }
    catch (e) { refused = e.code === 'store_full' && e.status === 503 }
    if (!refused) throw Error('oversized update was accepted')
    const after = await backend.get(id)
    if (after.messages.size !== 0) throw Error('failed update mutated the stored row')
    if (JSON.stringify(after.payload) !== JSON.stringify(before.payload)) throw Error('failed update changed the payload')
    let deltaRefused = false
    try { await backend.putDelta(id, 2, { big: 'x'.repeat(4000) }) }
    catch (e) { deltaRefused = e.code === 'store_full' && e.status === 503 }
    if (!deltaRefused) throw Error('oversized delta was accepted')
    await backend.putMessages(id, [{ chatId: 'c1', id: 'm1', body: { encrypted: 'y' }, ord: 0, at: 1 }], 2)
    console.log('ok')
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'ok')
})

test('syncBackend uses memory without DATABASE_URL and surfaces query failures', async () => {
  assert.equal((await syncBackend({})).kind, 'memory')
  // A configured database is never silently replaced by the in-memory store:
  // failures reaching the store's own methods must propagate to the caller.
  const backend = await syncBackend({ DATABASE_URL: 'postgres://user:pw@127.0.0.1:1/db' })
  assert.equal(backend.kind, 'neon')
  await assert.rejects(() => backend.get('anything'))
})

test('DATABASE_URL turns Neon on unless SYNC_BACKEND says otherwise', async () => {
  // Local dev and self-hosted Node only have a connection string, so it is the
  // switch. An explicit mode still wins.
  assert.equal(neonSyncEnabled({}), false)
  assert.equal(neonSyncEnabled({ DATABASE_URL: 'postgres://user:pw@127.0.0.1:1/db' }), true)
  assert.equal((await syncBackend({ DATABASE_URL: 'postgres://user:pw@127.0.0.1:1/db' })).kind, 'neon')
  assert.equal(neonSyncEnabled({ DATABASE_URL: 'postgres://user:pw@127.0.0.1:1/db', SYNC_BACKEND: 'memory' }), false)
  assert.equal((await syncBackend({ DATABASE_URL: 'postgres://user:pw@127.0.0.1:1/db', SYNC_BACKEND: 'memory' })).kind, 'memory')
  assert.equal(neonSyncEnabled({ SYNC_BACKEND: 'neon' }), true)
  assert.equal(neonSyncEnabled({ SYNC_BACKEND: 'NEON' }), true)
  // "neon" without a URL cannot reach a database, so it stays in memory.
  assert.equal((await syncBackend({ SYNC_BACKEND: 'neon' })).kind, 'memory')
})

test('connection strings are redacted before they can reach logs', () => {
  assert.equal(redact('connection string: postgres://user:hunter2@db.example/neondb'), 'connection string: postgres://***')
  assert.equal(redact('Failed to parse URL from https://api.0.0.1/sql'), 'Failed to parse URL from https://***')
  assert.equal(redact('plain message'), 'plain message')
  assert.ok(!redact('x'.repeat(2000)).includes('x'.repeat(400)))
})

/* ---- incremental sync ---- */

const pullReq = (token, since) => ({
  method: 'GET',
  url: `/api/sync/pull${since == null ? '' : `?since=${since}`}`,
  headers: { authorization: `Bearer ${token}` },
})

const tokenFor = (id, secret = 's'.repeat(43)) => `byok1-${id}-${secret}`

async function seed(backend, token, payload = { v: 4, storeVersion: 18, settings: { themeMode: 'dark' }, chats: [], workspaces: {}, selectedRevision: {} }) {
  const { id, secret } = parseToken(token)
  assert.ok(secret)
  return handleSyncPush(req({ token, payload: seal(payload) }), backend)
}

test('delta appends, idle pull returns nothing, stale base conflicts, and behind-base pulls rebuild', async () => {
  const backend = memStore()
  const token = tokenFor('d'.repeat(16))
  const full = await seed(backend, token)
  assert.equal(full.seq, 1)
  const first = await handleSyncPull(pullReq(token), backend)
  assert.equal(first.full, true)
  assert.deepEqual(open(first.payload).settings, { themeMode: 'dark' })
  const idle = await handleSyncPull(pullReq(token, 1), backend)
  assert.equal(idle.upToDate, true)
  assert.equal(idle.payload, undefined)
  assert.equal(idle.deltas, undefined)
  const delta = { v: 1, at: Date.now(), settings: { set: { themeMode: 'light' } } }
  assert.equal((await handleSyncPush(req({ token, delta: seal(delta), baseSeq: 1 }), backend)).seq, 2)
  const since = openDeltas(await handleSyncPull(pullReq(token, 1), backend))
  assert.equal(since.seq, 2)
  assert.deepEqual(since.deltas, [{ seq: 2, delta }])
  await assert.rejects(() => handleSyncPush(req({ token, delta: seal({ v: 1, at: Date.now(), settings: { set: { themeMode: 'sepia' } } }), baseSeq: 1 }), backend), (e) => e.status === 409 && e.code === 'sync_conflict' && e.seq === 2)
  // A device behind the compacted base gets the snapshot plus the deltas.
  const rebuild = openDeltas(openPayload(await handleSyncPull(pullReq(token, 0), backend)))
  assert.equal(rebuild.full, true)
  assert.equal(rebuild.baseSeq, 1)
  assert.deepEqual(rebuild.deltas, [{ seq: 2, delta }])
  // Delta pushes require a base sequence; legacy full pushes need none.
  await assert.rejects(() => handleSyncPush(req({ token, delta: seal({ v: 1, at: 1 }) }), backend), (e) => e.status === 400 && e.code === 'bad_payload')
  const replaced = await handleSyncPush(req({ token, payload: seal({ v: 4, storeVersion: 18, settings: { themeMode: 'sepia' }, chats: [], workspaces: {}, selectedRevision: {} }) }), backend)
  assert.equal(replaced.seq, 3)
  assert.equal(open((await handleSyncPull(pullReq(token), backend)).payload).settings.themeMode, 'sepia')
  await assert.rejects(() => handleSyncPull(pullReq(tokenFor('z'.repeat(16))), backend), (e) => e.status === 404 && e.code === 'empty')
})

test('a full push compacts the log and resets the base sequence', async () => {
  const backend = memStore()
  const token = tokenFor('E'.repeat(16))
  await seed(backend, token)
  await handleSyncPush(req({ token, delta: seal({ v: 1, at: 1, settings: { set: { a: 1 } } }), baseSeq: 1 }), backend)
  const full = await handleSyncPush(req({ token, payload: seal({ v: 4, storeVersion: 18, settings: { themeMode: 'light' }, chats: [], workspaces: {}, selectedRevision: {} }), baseSeq: 2 }), backend)
  assert.equal(full.seq, 3)
  const pulled = await handleSyncPull(pullReq(token), backend)
  assert.equal(pulled.full, true)
  assert.equal(pulled.baseSeq, 3)
  assert.deepEqual(pulled.deltas ?? [], [])
  assert.deepEqual(open(pulled.payload).settings, { themeMode: 'light' })
  assert.equal((await handleSyncPull(pullReq(token, 2), backend)).full, true, 'a sequence behind the new base needs a snapshot')
})

test('the server asks the client to compact before the delta log grows unbounded', async () => {
  const backend = memStore()
  const token = tokenFor('i'.repeat(16))
  await seed(backend, token)
  let seq = 1
  let compact = false
  for (let n = 0; n < 120; n++) {
    const result = await handleSyncPush(req({ token, delta: seal({ v: 1, at: n, settings: { set: { n } } }), baseSeq: seq }), backend)
    seq = result.seq
    compact = result.compact
  }
  assert.equal(compact, true)
  assert.equal((await handleSyncPull(pullReq(token, 1), backend)).deltas.length, 120)
})

/* ---- race / conflict (collapsed to the two behaviours that matter) ---- */

test('simultaneous delta pushes are serialized so one cannot overwrite the other', async () => {
  const backend = memStore()
  const token = tokenFor('j'.repeat(16))
  await seed(backend, token)
  const settle = (p) => p.then((value) => ({ ok: true, value }), (error) => ({ ok: false, error }))
  const results = await Promise.all([
    settle(handleSyncPush(req({ token, delta: seal({ v: 1, at: 1, settings: { set: { a: 1 } } }), baseSeq: 1 }), backend)),
    settle(handleSyncPush(req({ token, delta: seal({ v: 1, at: 2, settings: { set: { b: 2 } } }), baseSeq: 1 }), backend)),
  ])
  assert.equal(results.filter((r) => r.ok).length, 1, 'exactly one push may claim a sequence')
  const loser = results.find((r) => !r.ok)
  assert.equal(loser.error.status, 409)
  assert.equal(loser.error.seq, 2)
  const pulled = await handleSyncPull(pullReq(token, 1), backend)
  assert.equal(pulled.seq, 2)
  assert.equal(pulled.deltas.length, 1)
})

test('a sequence claim that lost the race stores nothing and the push fails as a conflict', async () => {
  const backend = memStore()
  const token = tokenFor('r'.repeat(16))
  await seed(backend, token)
  const id = parseToken(token).id
  const delta = { v: 1, at: 1, settings: { set: { a: 1 } } }
  assert.equal(await backend.putDelta(id, 2, delta, {}, 0), null, 'a stale base must not claim the sequence')
  assert.equal((await backend.meta(id)).seq, 1)
  assert.equal((await backend.changes(id, 1)).deltas.length, 0)
  assert.equal(await backend.putDelta(id, 2, delta, {}, 1), 1, 'the winner stores its change')
  const lostFull = await backend.putFull({
    id, secretHash: sha256Hex(parseToken(token).secret),
    payload: { v: 4, storeVersion: 18, settings: { themeMode: 'stolen' }, chats: [], workspaces: {}, selectedRevision: {} },
    storeVersion: 18, exportVersion: 4, seq: 3, baseSeq: 3, keepChats: true, chatStore: false, expectSeq: 1,
  })
  assert.equal(lostFull, null)
  assert.equal(open((await backend.snapshot(id)).payload).settings.themeMode, 'dark')
  const racer = { ...backend, async putDelta() { return null } }
  await assert.rejects(
    () => handleSyncPush(req({ token, delta: seal(delta), baseSeq: 1 }), racer),
    (e) => e.status === 409 && e.code === 'sync_conflict' && e.seq === 2,
  )
})

test('a full push reseeds a slot that vanished, even with a stale base, then a stale base conflicts again', async () => {
  const backend = memStore()
  const token = tokenFor('A'.repeat(16))
  const seeded = await handleSyncPush(req({ token, payload: seal({ v: 4, storeVersion: 18, settings: { themeMode: 'dark' }, chats: [], workspaces: {}, selectedRevision: {} }), baseSeq: 3 }), backend)
  assert.equal(seeded.seq, 1)
  assert.equal(open((await handleSyncPull(pullReq(token), backend)).payload).settings.themeMode, 'dark')
  await assert.rejects(
    () => handleSyncPush(req({ token, payload: seal({ v: 4, storeVersion: 18, settings: {} }), baseSeq: 3 }), backend),
    (e) => e.status === 409 && e.code === 'sync_conflict',
  )
})

/* ---- opt-in per-message chat storage ---- */

const chatPush = (token, chats, extra = {}) => req({ token, baseSeq: 1, chatStore: true, at: 100, chats, ...extra })

async function seedWithChatStore(backend, token) {
  return handleSyncPush(req({
    token,
    payload: seal({ v: 4, storeVersion: 18, settings: {}, chats: [], workspaces: {}, selectedRevision: {} }),
    chatStore: true, at: 100,
    chats: { ops: [{
      id: 'c1', meta: seal({ id: 'c1', title: 'Chat' }), order: ['m1', 'm2'],
      add: [{ id: 'm1', body: seal({ id: 'm1', r: 'user', t: 'one' }) }, { id: 'm2', body: seal({ id: 'm2', r: 'user', t: 'two' }) }],
    }] },
  }), backend)
}

test('opt-in policy: chats are refused and cleared unless the client opts in; unsealed snapshots store nothing', async () => {
  const backend = memStore()
  const token = tokenFor('k'.repeat(16))
  const id = parseToken(token).id
  await assert.rejects(() => handleSyncPush(req({
    token,
    payload: { v: 4, storeVersion: 18, settings: { themeMode: 'dark' }, chats: [{ id: 'c1', title: 'Secret', msgs: [{ id: 'm1', r: 'user', t: 'private' }] }], workspaces: {}, selectedRevision: {} },
  }), backend), (e) => e.status === 400 && e.code === 'bad_payload')
  assert.equal(await backend.get(id), null, 'an unsealed push stores nothing')
  const seeded = await seedWithChatStore(backend, token)
  assert.ok((await backend.get(id)).messages.size >= 2)
  await handleSyncPush(req({ token, delta: seal({ v: 1, at: 200 }), baseSeq: seeded.seq, chatStore: false }), backend)
  assert.equal((await backend.get(id)).messages.size, 0)
  assert.equal((await backend.get(id)).chats.size, 0)
})

test('opt-in policy: changes without the opt-in are refused before any write, an unstated policy is kept, and explicit off erases', async () => {
  const backend = memStore()
  const token = tokenFor('B'.repeat(16))
  const seeded = await seed(backend, token)
  const on = await handleSyncPush(req({ token, baseSeq: seeded.seq, chatStore: true, at: 90, chats: { ops: [{ id: 'c1', meta: seal({ id: 'c1', title: 'kept' }) }] } }), backend)
  assert.equal(on.ok, true)
  assert.equal((await handleSyncPull(pullReq(token), backend)).chatStore, true, 'pulls advertise the slot policy')
  await assert.rejects(
    () => handleSyncPush(req({ token, baseSeq: on.seq, chats: { ops: [{ id: 'c1', meta: seal({ id: 'c1' }) }] } }), backend),
    (e) => e.status === 400 && e.code === 'chat_store_off',
  )
  const still = await handleSyncPull(pullReq(token), backend)
  assert.equal(still.seq, on.seq)
  assert.equal(still.chatStore, true)
  // A no-intent full push (compaction) omits the flag and must not turn the slot off.
  const full = await handleSyncPush(req({ token, baseSeq: still.seq, payload: seal({ v: 4, storeVersion: 18, settings: {} }) }), backend)
  assert.equal(full.chatStore, true)
  assert.equal((await handleSyncPull(pullReq(token), backend)).chatStore, true)
  // Explicit off erases rows and sticks.
  const off = await handleSyncPush(req({ token, baseSeq: full.seq, chatStore: false, at: 100, chats: { del: ['c1'] } }), backend)
  assert.equal(off.ok, true)
  const after = await handleSyncPull(pullReq(token), backend)
  assert.equal(after.chatStore, false)
  assert.equal(JSON.stringify(after.chats ?? []).includes('"c1"'), false)
  // A conversation packed in an unsealed legacy delta is refused as bad_payload too.
  await assert.rejects(
    () => handleSyncPush(req({ token, baseSeq: after.seq, delta: { v: 1, chats: { ops: [{ id: 'legacy', meta: { id: 'legacy' } }] } } }), backend),
    (e) => e.status === 400 && e.code === 'bad_payload',
  )
})

test('each message is its own row, a pull returns only rows after the sequence, and a delete tombstones it', async () => {
  const backend = memStore()
  const token = tokenFor('l'.repeat(16))
  const id = parseToken(token).id
  const seeded = await seedWithChatStore(backend, token)
  const all = await handleSyncPull(pullReq(token, 0), backend)
  assert.deepEqual(all.messages.map((m) => m.id).sort(), ['m1', 'm2'])
  await handleSyncPush(chatPush(token, {
    ops: [{ id: 'c1', order: ['m1', 'm2', 'm3'], update: [{ id: 'm2', body: seal({ id: 'm2', r: 'user', t: 'two edited' }) }], add: [{ id: 'm3', body: seal({ id: 'm3', r: 'user', t: 'three' }) }] }],
  }, { baseSeq: seeded.seq }), backend)
  const missed = await handleSyncPull(pullReq(token, seeded.seq), backend)
  assert.equal(missed.payload, undefined)
  assert.deepEqual(missed.messages.map((m) => m.id).sort(), ['m2', 'm3'])
  const idle = await handleSyncPull(pullReq(token, missed.seq), backend)
  assert.equal(idle.upToDate, true)
  assert.equal(idle.messages, undefined)
  await handleSyncPush(req({ token, baseSeq: missed.seq, chatStore: true, at: 300, chats: { del: ['c1'] } }), backend)
  assert.equal((await backend.get(id)).messages.size, 0)
  const pulled = await handleSyncPull(pullReq(token, missed.seq), backend)
  assert.deepEqual(pulled.chats.map((c) => [c.chatId, c.deleted]), [['c1', true]])
  assert.equal('order' in pulled.chats[0], false, 'a tombstone carries no order or meta')
  assert.equal('meta' in pulled.chats[0], false)
})

test('unsealed message bodies are refused and sealed bodies are stored verbatim (F9)', async () => {
  const backend = memStore()
  const token = tokenFor('m'.repeat(16))
  const id = parseToken(token).id
  const seeded = await seedWithChatStore(backend, token)
  await assert.rejects(() => handleSyncPush(chatPush(token, {
    ops: [{ id: 'c1', order: ['x1'], add: [{ id: 'x1', r: 'assistant', t: 'answer' }] }],
  }, { baseSeq: seeded.seq }), backend), (e) => e.status === 400 && e.code === 'bad_payload')
  const sealedBody = seal({ id: 'x1', r: 'assistant', t: 'answer', att: [{ name: 'a.png' }] })
  await handleSyncPush(chatPush(token, {
    ops: [{ id: 'c1', order: ['x1'], add: [{ id: 'x1', body: sealedBody }] }],
  }, { baseSeq: seeded.seq }), backend)
  const row = await backend.get(id)
  const body = [...row.messages.values()].find((m) => m.id === 'x1').body
  assert.deepEqual(body, sealedBody, 'the server stores the sealed envelope without reading it')
})

test('a pulled plaintext snapshot is stripped of files and tool payloads', async () => {
  const legacy = {
    v: 4, storeVersion: 18, settings: { themeMode: 'dark' },
    chats: [{
      id: 'c1', title: 'Old chat',
      msgs: [{
        id: 'm1', r: 'user', t: 'keep this text', at: 1,
        att: [{ name: 'a.png', kind: 'img', data: 'BASE64BYTES', text: 'extracted' }],
        toolRounds: [{ text: 'ran a tool', calls: [{ name: 'search', arguments: '{"q":"x"}', result: 'TOOL OUTPUT' }] }],
        full: 'RAW REQUEST BODY',
      }],
    }],
    workspaces: { w1: { revisions: [] } }, selectedRevision: { w1: 'r1' },
  }
  const id = 'p'.repeat(16)
  const token = tokenFor(id)
  const secretHash = sha256Hex(parseToken(token).secret)
  const seedRow = (backend, chatStore) => backend.putFull({
    id, secretHash, payload: legacy, storeVersion: 18, exportVersion: 4, seq: 1, baseSeq: 1, keepChats: true, chatStore,
  })
  const on = memStore()
  await seedRow(on, true)
  const msg = (await handleSyncPull(pullReq(token), on)).payload.chats[0].msgs[0]
  assert.equal(msg.t, 'keep this text')
  assert.deepEqual(msg.att, [{ name: 'a.png', kind: 'img' }])
  assert.deepEqual(msg.toolRounds[0].calls, [{ name: 'search' }])
  assert.equal(msg.full, undefined)
  const off = memStore()
  await seedRow(off, false)
  const stripped = await handleSyncPull(pullReq(token), off)
  assert.deepEqual(stripped.payload.chats, [])
  assert.deepEqual(stripped.payload.workspaces, {})
  assert.deepEqual(stripped.payload.selectedRevision, {})
  assert.equal(stripped.payload.settings.themeMode, 'dark')
})

test('a capped pull page stops on a sequence boundary and resumes there without losing rows', async () => {
  const backend = memStore()
  const token = tokenFor('q'.repeat(16))
  const seeded = await handleSyncPush(req({
    token,
    payload: seal({ v: 4, storeVersion: 18, settings: {}, chats: [], workspaces: {}, selectedRevision: {} }),
    chatStore: true, at: 100,
    chats: { ops: [{ id: 'big', meta: seal({ id: 'big', title: 'Big' }), order: [], add: [] }] },
  }), backend)
  let seq = seeded.seq
  const pushed = []
  for (let n = 0; n < 3; n++) {
    const order = []
    const add = []
    for (let i = 0; i < 1800; i++) {
      const id = `m${n}-${i}`
      pushed.push(id)
      order.push(id)
      add.push({ id, body: { encrypted: 'x' } })
    }
    seq = (await handleSyncPush(req({ token, baseSeq: seq, chatStore: true, at: 200 + n, chats: { ops: [{ id: 'big', order, add }] } }), backend)).seq
  }
  const first = await handleSyncPull(pullReq(token), backend)
  assert.equal(first.more, true)
  assert.ok(first.messages.length >= 1800 && first.messages.length <= 5000)
  assert.ok(first.seq < seq, 'the reported sequence must not run ahead of the rows delivered')
  const firstIds = new Set(first.messages.map((m) => m.id))
  assert.equal(firstIds.size, first.messages.length)
  assert.ok(first.messages.every((m) => m.seq <= first.seq))
  const second = await handleSyncPull(pullReq(token, first.seq), backend)
  assert.equal(second.more, undefined)
  assert.equal(second.seq, seq)
  const all = new Set([...firstIds, ...second.messages.map((m) => m.id)])
  assert.equal(all.size, pushed.length)
  for (const id of pushed) assert.ok(all.has(id), `missing ${id}`)
})

test('a page keeps every row when one push edited an old row out of sequence order', async () => {
  // The 6000-row version only proved the same grouping property at scale.
  // 6001 rows across two pushes (one over the 5000-row page cap) keeps it,
  // and the edit moves the first row to the newest sequence so stored order
  // and sequence order disagree.
  const backend = memStore()
  const token = tokenFor('w'.repeat(16))
  const order = []
  const add = []
  for (let i = 0; i < 6001; i++) {
    const id = `m${i}`
    order.push(id)
    add.push({ id, body: { encrypted: 'x' } })
  }
  const seeded = await handleSyncPush(req({
    token,
    payload: seal({ v: 4, storeVersion: 18, settings: {}, chats: [], workspaces: {}, selectedRevision: {} }),
    chatStore: true, at: 100,
    chats: { ops: [{ id: 'c1', meta: seal({ id: 'c1', title: 'Big' }), order, add }] },
  }), backend)
  const edited = await handleSyncPush(req({
    token, baseSeq: seeded.seq, chatStore: true, at: 200,
    chats: { ops: [{ id: 'c1', update: [{ id: 'm0', body: { encrypted: 'y' } }] }] },
  }), backend)
  assert.ok(edited.seq > seeded.seq)

  const ids = new Set()
  let seq = 0
  for (let guard = 0; guard < 10; guard++) {
    const page = await handleSyncPull(pullReq(token, seq), backend)
    for (const m of page.messages ?? []) ids.add(m.id)
    if (!page.more || page.seq === seq) break
    seq = page.seq
  }
  assert.equal(ids.size, 6001, `delivered ${ids.size} of 6001`)
  assert.ok(ids.has('m0'), 'the edited row must arrive too')
})

test('one push cannot write more chat rows at one sequence than a pull can read', async () => {
  const backend = memStore()
  const token = tokenFor('x'.repeat(16))
  const seeded = await seedWithChatStore(backend, token)
  const del = Array.from({ length: SYNC_MAX_MESSAGES_PER_PUSH + 1 }, (_, i) => `x${i}`)
  await assert.rejects(
    () => handleSyncPush(req({ token, baseSeq: seeded.seq, chatStore: true, at: 300, chats: { ops: [{ id: 'c1', del }] } }), backend),
    (e) => e.status === 413 && e.code === 'too_large',
  )
})

/* ---- Neon backend: keep only the concurrency cap and row-failure behaviour.
 * The four call-argument pin tests (guarded-write-claims-exactly, claimed-write
 * log length, whole-sequence read, guarded full push) asserted the recording
 * driver's arguments and are deleted; the memory-backend race tests above
 * cover the same claim semantics end to end. ---- */

test('a first sync cannot open one query per row at once', async () => {
  let inFlight = 0
  let peak = 0
  const DDL = /^(create table|alter table|create index)/i
  const sql = (strings) => {
    const text = strings.join('$')
    if (DDL.test(text)) return Promise.resolve([])
    inFlight += 1
    peak = Math.max(peak, inFlight)
    return new Promise((resolve) => setTimeout(() => { inFlight -= 1; resolve([]) }, 1))
  }
  const backend = await neonStore({}, sql)
  const rows = Array.from({ length: SYNC_WRITE_CONCURRENCY * 5 }, (_, i) => ({ chatId: 'c', id: `m${i}`, body: {}, ord: i, at: 1 }))
  await backend.putMessages('slot', rows, 2)
  assert.equal(peak, SYNC_WRITE_CONCURRENCY)
})

test('a row write that fails fails the push instead of being dropped', async () => {
  const DDL = /^(create table|alter table|create index)/i
  const sql = (strings, ...values) => {
    const text = strings.join('$')
    if (DDL.test(text)) return Promise.resolve([])
    return values.includes('m2') ? Promise.reject(new Error('boom')) : Promise.resolve([])
  }
  const backend = await neonStore({}, sql)
  const rows = ['m0', 'm1', 'm2', 'm3'].map((id) => ({ chatId: 'c', id, body: {}, ord: 0, at: 1 }))
  await assert.rejects(() => backend.putMessages('slot', rows, 2), /boom/)
})
