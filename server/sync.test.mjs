import test from 'node:test'
import assert from 'node:assert/strict'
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

test('a delta write appends a change and an up-to-date pull returns no payload', async () => {
  const backend = memStore()
  const token = tokenFor('d'.repeat(16))
  const full = await seed(backend, token)
  assert.equal(full.seq, 1)

  const first = await handleSyncPull(pullReq(token), backend)
  assert.equal(first.full, true)
  assert.equal(first.seq, 1)
  assert.deepEqual(open(first.payload).settings, { themeMode: 'dark' })

  // The common idle poll after that pull must carry no save data at all.
  const idle = await handleSyncPull(pullReq(token, 1), backend)
  assert.equal(idle.upToDate, true)
  assert.equal(idle.payload, undefined)
  assert.equal(idle.deltas, undefined)

  const delta = { v: 1, at: Date.now(), settings: { set: { themeMode: 'light' } } }
  const pushed = await handleSyncPush(req({ token, delta: seal(delta), baseSeq: 1 }), backend)
  assert.equal(pushed.seq, 2)

  const since = openDeltas(await handleSyncPull(pullReq(token, 1), backend))
  assert.equal(since.seq, 2)
  assert.equal(since.full, undefined)
  assert.equal(since.payload, undefined)
  assert.deepEqual(since.deltas, [{ seq: 2, delta }])

  const stale = { v: 1, at: Date.now(), settings: { set: { themeMode: 'sepia' } } }
  await assert.rejects(() => handleSyncPush(req({ token, delta: seal(stale), baseSeq: 1 }), backend), (e) => {
    assert.equal(e.status, 409)
    assert.equal(e.code, 'sync_conflict')
    assert.equal(e.seq, 2)
    return true
  })

  // A device that is behind the compacted base gets the snapshot plus the
  // deltas layered on it, so every part of the save can be reconstructed.
  const rebuild = openDeltas(openPayload(await handleSyncPull(pullReq(token, 0), backend)))
  assert.equal(rebuild.full, true)
  assert.equal(rebuild.seq, 2)
  assert.equal(rebuild.baseSeq, 1)
  assert.deepEqual(rebuild.payload.settings, { themeMode: 'dark' })
  assert.deepEqual(rebuild.deltas, [{ seq: 2, delta }])
})

test('simultaneous delta pushes are serialized so one cannot overwrite the other', async () => {
  const backend = memStore()
  const token = tokenFor('j'.repeat(16))
  await seed(backend, token)
  // Both devices read sequence 1 and race to claim 2. Serializing the write
  // makes the loser a conflict (it then pulls and retries) instead of letting
  // the second write silently replace the first one's change.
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
  assert.equal(pulled.deltas.length, 1, 'the log must hold one change per sequence')
})

/* ---- opt-in per-message chat storage ---- */

const chatPush = (token, chats, extra = {}) => req({ token, baseSeq: 1, chatStore: true, at: 100, chats, ...extra })

async function seedWithChatStore(backend, token) {
  // One full push seeds the settings snapshot and the message rows together.
  return handleSyncPush(req({
    token,
    payload: seal({ v: 4, storeVersion: 18, settings: {}, chats: [], workspaces: {}, selectedRevision: {} }),
    chatStore: true,
    at: 100,
    chats: {
      ops: [{
        id: 'c1', meta: seal({ id: 'c1', title: 'Chat' }), order: ['m1', 'm2'],
        add: [{ id: 'm1', body: seal({ id: 'm1', r: 'user', t: 'one' }) }, { id: 'm2', body: seal({ id: 'm2', r: 'user', t: 'two' }) }],
      }],
    },
  }), backend)
}

test('chats are refused and cleared unless the client opts in', async () => {
  const backend = memStore()
  const token = tokenFor('k'.repeat(16))
  const id = parseToken(token).id
  // An unsealed snapshot is refused outright (F9) and nothing is stored.
  await assert.rejects(() => handleSyncPush(req({
    token,
    payload: { v: 4, storeVersion: 18, settings: { themeMode: 'dark' }, chats: [{ id: 'c1', title: 'Secret', msgs: [{ id: 'm1', r: 'user', t: 'private' }] }], workspaces: {}, selectedRevision: {} },
  }), backend), (e) => e.status === 400 && e.code === 'bad_payload')
  assert.equal(await backend.get(id), null, 'an unsealed push stores nothing')

  // Turning the opt-in on and then off again removes the stored messages.
  const seeded = await seedWithChatStore(backend, token)
  assert.ok((await backend.get(id)).messages.size >= 2)
  await handleSyncPush(req({ token, delta: seal({ v: 1, at: 200 }), baseSeq: seeded.seq, chatStore: false }), backend)
  assert.equal((await backend.get(id)).messages.size, 0)
  assert.equal((await backend.get(id)).chats.size, 0)
})

test('each message is its own row and a pull returns only rows after the sequence', async () => {
  const backend = memStore()
  const token = tokenFor('l'.repeat(16))
  const id = parseToken(token).id
  const seeded = await seedWithChatStore(backend, token)

  const all = await handleSyncPull(pullReq(token, 0), backend)
  assert.equal(all.chats.length, 1)
  assert.deepEqual(all.messages.map((m) => m.id).sort(), ['m1', 'm2'])

  // One edited message and one new message in the next push.
  await handleSyncPush(chatPush(token, {
    ops: [{ id: 'c1', order: ['m1', 'm2', 'm3'], update: [{ id: 'm2', body: seal({ id: 'm2', r: 'user', t: 'two edited' }) }], add: [{ id: 'm3', body: seal({ id: 'm3', r: 'user', t: 'three' }) }] }],
  }, { baseSeq: seeded.seq }), backend)

  const missed = await handleSyncPull(pullReq(token, seeded.seq), backend)
  assert.equal(missed.payload, undefined, 'an incremental pull must not return the snapshot')
  assert.deepEqual(missed.messages.map((m) => m.id).sort(), ['m2', 'm3'])
  assert.ok(missed.messages.length < all.messages.length + 2)

  // The idle poll after it is metadata only.
  const idle = await handleSyncPull(pullReq(token, missed.seq), backend)
  assert.equal(idle.upToDate, true)
  assert.equal(idle.messages, undefined)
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

test('an idle poll reads the metadata row only, never the stored save', async () => {
  const backend = memStore()
  const token = tokenFor('o'.repeat(16))
  const seeded = await seedWithChatStore(backend, token)
  const calls = []
  const spy = {
    kind: backend.kind,
    async meta(id) { calls.push('meta'); return backend.meta(id) },
    async snapshot(id) { calls.push('snapshot'); return backend.snapshot(id) },
    async changes(id, since, entitySince) { calls.push('changes'); return backend.changes(id, since, entitySince) },
    async touch() {},
    async del(id) { calls.push('del'); return backend.del(id) },
  }
  const idle = await handleSyncPull(pullReq(token, seeded.seq), spy)
  assert.equal(idle.upToDate, true)
  // This is the egress fix: a poll that has nothing to collect must not read
  // the snapshot, the delta log or a single message row.
  assert.deepEqual(calls, ['meta'])
})

test('a chat delete becomes a tombstone and its message rows are reclaimed', async () => {
  const backend = memStore()
  const token = tokenFor('n'.repeat(16))
  const id = parseToken(token).id
  const seeded = await seedWithChatStore(backend, token)
  await handleSyncPush(req({ token, baseSeq: seeded.seq, chatStore: true, at: 300, chats: { del: ['c1'] } }), backend)
  assert.equal((await backend.get(id)).messages.size, 0)
  const pulled = await handleSyncPull(pullReq(token, seeded.seq), backend)
  assert.deepEqual(pulled.chats.map((c) => [c.chatId, c.deleted]), [['c1', true]])
})

test('a pulled plaintext snapshot is stripped of files and tool payloads', async () => {
  const legacy = {
    v: 4,
    storeVersion: 18,
    settings: { themeMode: 'dark' },
    chats: [{
      id: 'c1', title: 'Old chat',
      msgs: [{
        id: 'm1', r: 'user', t: 'keep this text', at: 1,
        att: [{ name: 'a.png', kind: 'img', data: 'BASE64BYTES', text: 'extracted' }],
        toolRounds: [{ text: 'ran a tool', calls: [{ name: 'search', arguments: '{"q":"x"}', result: 'TOOL OUTPUT' }] }],
        full: 'RAW REQUEST BODY',
      }],
    }],
    workspaces: { w1: { revisions: [] } },
    selectedRevision: { w1: 'r1' },
  }
  const id = 'p'.repeat(16)
  const token = tokenFor(id)
  const secretHash = sha256Hex(parseToken(token).secret)
  const seedRow = (backend, chatStore) => backend.putFull({
    id, secretHash, payload: legacy, storeVersion: 18, exportVersion: 4, seq: 1, baseSeq: 1, keepChats: true, chatStore,
  })

  // A slot that opted into the chat store keeps the transcript, without the
  // attachment bytes, tool arguments, tool results or request plumbing.
  const on = memStore()
  await seedRow(on, true)
  const pulled = await handleSyncPull(pullReq(token), on)
  const msg = pulled.payload.chats[0].msgs[0]
  assert.equal(msg.t, 'keep this text')
  assert.deepEqual(msg.att, [{ name: 'a.png', kind: 'img' }])
  assert.deepEqual(msg.toolRounds[0].calls, [{ name: 'search' }])
  assert.equal(msg.full, undefined)

  // A slot without the opt-in (including every pre-split row) hands out no
  // conversations at all, but its settings still arrive.
  const off = memStore()
  await seedRow(off, false)
  const stripped = await handleSyncPull(pullReq(token), off)
  assert.deepEqual(stripped.payload.chats, [])
  assert.deepEqual(stripped.payload.workspaces, {})
  assert.deepEqual(stripped.payload.selectedRevision, {})
  assert.equal(stripped.payload.settings.themeMode, 'dark')
})

test('a full push compacts the log and resets the base sequence', async () => {
  const backend = memStore()
  const token = tokenFor('E'.repeat(16))
  await seed(backend, token)
  await handleSyncPush(req({ token, delta: seal({ v: 1, at: 1, settings: { set: { a: 1 } } }), baseSeq: 1 }), backend)

  const full = await handleSyncPush(req({
    token,
    payload: seal({ v: 4, storeVersion: 18, settings: { themeMode: 'light' }, chats: [], workspaces: {}, selectedRevision: {} }),
    baseSeq: 2,
  }), backend)
  assert.equal(full.seq, 3)

  const pulled = await handleSyncPull(pullReq(token), backend)
  assert.equal(pulled.full, true)
  assert.equal(pulled.baseSeq, 3)
  assert.deepEqual(pulled.deltas ?? [], [])
  assert.deepEqual(open(pulled.payload).settings, { themeMode: 'light' })

  // The old sequence is behind the new base: a full snapshot is required.
  const old = await handleSyncPull(pullReq(token, 2), backend)
  assert.equal(old.full, true)
  assert.equal(open(old.payload).settings.themeMode, 'light')
})

test('a delta push requires a base sequence and a non-empty slot', async () => {
  const backend = memStore()
  const emptyToken = tokenFor('F'.repeat(16))
  await assert.rejects(() => handleSyncPull(pullReq(emptyToken), backend), (e) => {
    assert.equal(e.status, 404)
    assert.equal(e.code, 'empty')
    return true
  })

  const token = tokenFor('G'.repeat(16))
  await seed(backend, token)
  await assert.rejects(() => handleSyncPush(req({ token, delta: seal({ v: 1, at: 1 }) }), backend), (e) => {
    assert.equal(e.status, 400)
    assert.equal(e.code, 'bad_payload')
    return true
  })
})

test('a legacy full push without baseSeq still replaces the slot', async () => {
  const backend = memStore()
  const token = tokenFor('h'.repeat(16))
  await seed(backend, token)
  const replaced = await handleSyncPush(req({
    token,
    payload: seal({ v: 4, storeVersion: 18, settings: { themeMode: 'sepia' }, chats: [], workspaces: {}, selectedRevision: {} }),
  }), backend)
  assert.equal(replaced.seq, 2)
  const pulled = await handleSyncPull(pullReq(token), backend)
  assert.equal(open(pulled.payload).settings.themeMode, 'sepia')
})

test('the server asks the client to compact before the delta log grows unbounded', async () => {
  const backend = memStore()
  const token = tokenFor('i'.repeat(16))
  await seed(backend, token)
  let seq = 1
  let compact = false
  for (let i = 0; i < 120; i++) {
    const result = await handleSyncPush(req({ token, delta: seal({ v: 1, at: i, settings: { set: { n: i } } }), baseSeq: seq }), backend)
    seq = result.seq
    compact = result.compact
  }
  assert.equal(compact, true)
  const pulled = await handleSyncPull(pullReq(token, 1), backend)
  assert.equal(pulled.deltas.length, 120)
})

/* ---- pull pagination, sequence claims and wire shape (Rivet, W2) ---- */

test('a capped pull page stops on a sequence boundary and resumes there without losing rows', async () => {
  const backend = memStore()
  const token = tokenFor('q'.repeat(16))
  const seeded = await handleSyncPush(req({
    token,
    payload: seal({ v: 4, storeVersion: 18, settings: {}, chats: [], workspaces: {}, selectedRevision: {} }),
    chatStore: true, at: 100,
    chats: { ops: [{ id: 'big', meta: seal({ id: 'big', title: 'Big' }), order: [], add: [] }] },
  }), backend)
  // Every push writes at its own sequence, so 1800 messages per push gives
  // three whole groups; the 5000-row page cap fits two and no more.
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
    const r = await handleSyncPush(req({ token, baseSeq: seq, chatStore: true, at: 200 + n, chats: { ops: [{ id: 'big', order, add }] } }), backend)
    seq = r.seq
  }

  const first = await handleSyncPull(pullReq(token), backend)
  assert.equal(first.more, true, 'a page that hit the cap must say so')
  assert.ok(first.messages.length >= 1800 && first.messages.length <= 5000, `page held ${first.messages.length} rows`)
  assert.ok(first.seq < seq, 'the reported sequence must not run ahead of the rows delivered')
  const firstIds = new Set(first.messages.map((m) => m.id))
  assert.equal(firstIds.size, first.messages.length, 'no duplicates inside a page')
  assert.equal(first.messages.every((m) => m.seq <= first.seq), true, 'no row above the reported sequence')

  const second = await handleSyncPull(pullReq(token, first.seq), backend)
  assert.equal(second.more, undefined)
  assert.equal(second.seq, seq)
  const all = new Set([...firstIds, ...second.messages.map((m) => m.id)])
  assert.equal(all.size, pushed.length, 'both pages together must carry every message once')
  for (const id of pushed) assert.ok(all.has(id), `missing ${id}`)
})

test('a sequence claim that lost the race stores nothing', async () => {
  const backend = memStore()
  const token = tokenFor('r'.repeat(16))
  await seed(backend, token)
  const id = parseToken(token).id
  const delta = { v: 1, at: 1, settings: { set: { a: 1 } } }
  assert.equal(await backend.putDelta(id, 2, delta, {}, 0), null, 'a stale base must not claim the sequence')
  assert.equal((await backend.meta(id)).seq, 1)
  assert.equal((await backend.changes(id, 1)).deltas.length, 0, 'the losing change must not be stored')
  assert.equal(await backend.putDelta(id, 2, delta, {}, 1), 1, 'the winner stores its change')

  const lostFull = await backend.putFull({
    id, secretHash: sha256Hex(parseToken(token).secret),
    payload: { v: 4, storeVersion: 18, settings: { themeMode: 'stolen' }, chats: [], workspaces: {}, selectedRevision: {} },
    storeVersion: 18, exportVersion: 4, seq: 3, baseSeq: 3, keepChats: true, chatStore: false, expectSeq: 1,
  })
  assert.equal(lostFull, null, 'a full push built on a stale base must not overwrite the slot')
  assert.equal(open((await backend.snapshot(id)).payload).settings.themeMode, 'dark', 'the winning snapshot survives')
  assert.equal((await backend.meta(id)).seq, 2)
})

test('a push whose sequence claim lost the race fails as a conflict, not a silent success', async () => {
  const backend = memStore()
  const token = tokenFor('s'.repeat(16))
  await seed(backend, token)
  const racer = { ...backend, async putDelta() { return null } }
  await assert.rejects(
    () => handleSyncPush(req({ token, delta: seal({ v: 1, at: 1, settings: { set: { a: 1 } } }), baseSeq: 1 }), racer),
    (e) => e.status === 409 && e.code === 'sync_conflict' && e.seq === 1,
  )
  const fullRacer = { ...backend, async putFull() { return null } }
  await assert.rejects(
    () => handleSyncPush(req({ token, payload: seal({ v: 4, storeVersion: 18, settings: {} }), baseSeq: 1 }), fullRacer),
    (e) => e.status === 409 && e.code === 'sync_conflict',
  )
})

test('a pull advertises the slot conversation policy so a new device can adopt it', async () => {
  const backend = memStore()
  const token = tokenFor('t'.repeat(16))
  await seedWithChatStore(backend, token)
  assert.equal((await handleSyncPull(pullReq(token), backend)).chatStore, true)
  assert.equal((await handleSyncPull(pullReq(token, 1), backend)).chatStore, true, 'incremental pulls carry it too')
  const plain = memStore()
  const plainToken = tokenFor('u'.repeat(16))
  await seed(plain, plainToken)
  assert.equal((await handleSyncPull(pullReq(plainToken), plain)).chatStore, false)
})

test('pull rows carry no store defaults', async () => {
  const backend = memStore()
  const token = tokenFor('v'.repeat(16))
  const seeded = await seedWithChatStore(backend, token)
  const pull = await handleSyncPull(pullReq(token), backend)
  const msg = pull.messages.find((m) => m.id === 'm1')
  for (const key of ['deleted', 'ord']) assert.equal(key in msg, false, `message row must omit ${key}`)
  const chat = pull.chats.find((c) => c.chatId === 'c1')
  assert.ok(Array.isArray(chat.order) && chat.meta && typeof chat.meta === 'object', 'real chat rows keep meta and order')

  await handleSyncPush(req({ token, baseSeq: seeded.seq, chatStore: true, at: 300, chats: { del: ['c1'] } }), backend)
  const after = await handleSyncPull(pullReq(token, seeded.seq), backend)
  const tombstone = after.chats.find((c) => c.chatId === 'c1')
  assert.equal(tombstone.deleted, true, 'a tombstone still says it is one')
  assert.equal('order' in tombstone, false)
  assert.equal('meta' in tombstone, false)
})

test('a page keeps every row when one push edited an old row out of sequence order', async () => {
  const backend = memStore()
  const token = tokenFor('w'.repeat(16))
  const order = []
  const add = []
  for (let i = 0; i < 6000; i++) {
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
  // Editing the FIRST message keeps the memory store's insertion position but
  // gives the row the newest sequence, so `changes()` no longer returns rows in
  // sequence order. Grouping must not depend on that accident.
  const edited = await handleSyncPush(req({
    token, baseSeq: seeded.seq, chatStore: true, at: 200,
    chats: { ops: [{ id: 'c1', update: [{ id: 'm0', body: { encrypted: 'y' } }] }] },
  }), backend)
  assert.ok(edited.seq > seeded.seq)

  const first = await handleSyncPull(pullReq(token), backend)
  const ids = new Set(first.messages.map((m) => m.id))
  assert.equal(first.more, true)
  let seq = first.seq
  while (true) {
    const next = await handleSyncPull(pullReq(token, seq), backend)
    for (const m of next.messages ?? []) ids.add(m.id)
    if (!next.more || next.seq === seq) break
    seq = next.seq
  }
  assert.equal(ids.size, 6000, `delivered ${ids.size} of 6000`)
  assert.ok(ids.has('m0'), 'the edited row must arrive too')
})

test('one push cannot write more tombstones at one sequence than a pull can read', async () => {
  const backend = memStore()
  const token = tokenFor('x'.repeat(16))
  const seeded = await seedWithChatStore(backend, token)
  const del = Array.from({ length: SYNC_MAX_MESSAGES_PER_PUSH + 1 }, (_, i) => `x${i}`)
  await assert.rejects(
    () => handleSyncPush(req({ token, baseSeq: seeded.seq, chatStore: true, at: 300, chats: { ops: [{ id: 'c1', del }] } }), backend),
    (e) => e.status === 413 && e.code === 'too_large',
  )
})

test('one push cannot write more chat rows at one sequence than a pull can read', async () => {
  const backend = memStore()
  const token = tokenFor('y'.repeat(16))
  const seeded = await seedWithChatStore(backend, token)
  const del = Array.from({ length: SYNC_MAX_CHAT_OPS }, (_, i) => `d${i}`)
  // 5000 tombstones + one op = 5001 chat rows at one seq, one more than a
  // pull read returns: the push must be refused, never silently half-stored.
  await assert.rejects(
    () => handleSyncPush(req({ token, baseSeq: seeded.seq, chatStore: true, at: 300, chats: { del, ops: [{ id: 'c2', meta: seal({ id: 'c2' }) }] } }), backend),
    (e) => e.status === 413 && e.code === 'too_large',
  )
  // Exactly the bound is accepted, and nothing was written by the refusal.
  const ok = await handleSyncPush(req({ token, baseSeq: seeded.seq, chatStore: true, at: 301, chats: { del: del.slice(0, SYNC_MAX_CHAT_OPS - 1), ops: [{ id: 'c2', meta: seal({ id: 'c2' }) }] } }), backend)
  assert.equal(ok.ok, true)
  assert.equal((await backend.get(parseToken(token).id)).chats.size, SYNC_MAX_CHAT_OPS + 1)
})

test('a full push reseeds a slot that vanished, even with a stale base', async () => {
  const backend = memStore()
  const token = tokenFor('A'.repeat(16))
  // The slot expired (or the server restarted) while this device was away; it
  // still names the base it last saw. There is nothing to overwrite, so the
  // push seeds sequence 1 instead of dead-ending on a conflict it cannot fix.
  const seeded = await handleSyncPush(req({
    token,
    payload: seal({ v: 4, storeVersion: 18, settings: { themeMode: 'dark' }, chats: [], workspaces: {}, selectedRevision: {} }),
    baseSeq: 3,
  }), backend)
  assert.equal(seeded.seq, 1)
  assert.equal(open((await handleSyncPull(pullReq(token), backend)).payload).settings.themeMode, 'dark')
  // Once the row exists, a stale base is a real conflict again.
  await assert.rejects(
    () => handleSyncPush(req({ token, payload: seal({ v: 4, storeVersion: 18, settings: {} }), baseSeq: 3 }), backend),
    (e) => e.status === 409 && e.code === 'sync_conflict',
  )
})

/* ---- the Neon backend over a recording driver (Rivet, W2) ----
 * No database runs in this suite, so the writes are proven at the SQL seam:
 * the driver records every statement *and its bound values*, and the scripted
 * answers steer the branch. Postgres semantics still need one live run; the
 * control flow, the slot and the sequence a statement compares do not. */

const DDL = /^(create table|alter table|create index)/i
const recordingSql = (answer) => {
  const calls = []
  const sql = (strings, ...values) => {
    const text = strings.join('$').replace(/\s+/g, ' ').trim()
    calls.push({ text, values })
    return Promise.resolve(DDL.test(text) ? [] : answer ? answer(text, values) : [])
  }
  sql.writes = () => calls.filter((call) => !DDL.test(call.text))
  return sql
}

test('the guarded delta write claims exactly the slot and base it was given', async () => {
  const sql = recordingSql(() => [])
  const backend = await neonStore({}, sql)
  assert.equal(await backend.putDelta('slot', 2, { v: 1, at: 1 }, {}, 1), null)
  const writes = sql.writes()
  assert.equal(writes.length, 1, 'a lost claim must not write a delta row')
  assert.match(writes[0].text, /with claimed as/)
  assert.match(writes[0].text, /where exists \(select 1 from claimed\)/, 'the insert must be gated on the claim')
  // Positions, not text: a swapped seq/expect or the wrong slot would still
  // read as valid SQL, so only the bound values prove what is compared.
  assert.deepEqual(writes[0].values.slice(0, 9), [2, 18, 4, null, 'slot', 1, 1, 'slot', 2])
  assert.equal(writes[0].values[9], '{"v":1,"at":1}')
  assert.equal(writes[0].values[10], 'slot', 'the count reads the same slot')
})

test('a claimed delta write reports the log length the compaction check expects', async () => {
  const sql = recordingSql(() => [{ delta_count: 3 }])
  const backend = await neonStore({}, sql)
  assert.equal(await backend.putDelta('slot', 2, { v: 1, at: 1 }, {}, 1), 3)
  assert.match(sql.writes()[0].text, /\+ 1 as delta_count/, 'the count must include the row just written')
})

test('a push records the conversation policy it states, and only then', async () => {
  const off = recordingSql(() => [{ delta_count: 1 }])
  assert.equal(await (await neonStore({}, off)).bump('slot', 2, { chatStore: false }, 1), 1)
  assert.equal(off.writes()[0].values[3], false, 'an explicit false must reach the row')
  const silent = recordingSql(() => [{ delta_count: 1 }])
  await (await neonStore({}, silent)).bump('slot', 3, {}, 2)
  assert.equal(silent.writes()[0].values[3], null, 'no flag means "keep the stored policy"')
})

test('a guarded full push writes nothing after a lost claim', async () => {
  const sql = recordingSql(() => [])
  const backend = await neonStore({}, sql)
  const lost = await backend.putFull({ id: 'slot', secretHash: 'h', payload: {}, seq: 2, baseSeq: 2, keepChats: true, chatStore: false, expectSeq: 1 })
  assert.equal(lost, null)
  const writes = sql.writes()
  assert.equal(writes.length, 1, 'no snapshot write or log delete may follow a lost claim')
  assert.deepEqual(writes[0].values, ['slot', 'h', 18, 4, 2, 2, false, false, 1, 1])
})

test('a guarded full push that wins replaces the snapshot and clears the log', async () => {
  const sql = recordingSql((text) => (text.startsWith('insert into sync_states') ? [{ seq: 2 }] : []))
  const backend = await neonStore({}, sql)
  const won = await backend.putFull({ id: 'slot', secretHash: 'h', payload: { v: 4 }, seq: 2, baseSeq: 2, keepChats: true, chatStore: false, expectSeq: 1 })
  assert.equal(won.seq, 2)
  const writes = sql.writes()
  assert.deepEqual(writes.map((call) => call.text.split(' ').slice(0, 2).join(' ')), ['insert into', 'insert into', 'delete from'])
  assert.deepEqual(writes[1].values, ['slot', '{"v":4}'], 'the snapshot belongs to the slot that won the claim')

  const clearing = recordingSql((text) => (text.startsWith('insert into sync_states') ? [{ seq: 3 }] : []))
  await (await neonStore({}, clearing)).putFull({ id: 'slot', secretHash: 'h', payload: {}, seq: 3, baseSeq: 3, keepChats: false, chatStore: false })
  assert.equal(clearing.writes().length, 5, 'turning the chat store off also clears both row tables')
})

test('a pull read asks for a whole sequence, not a page that could split one', async () => {
  const sql = recordingSql(() => [])
  const backend = await neonStore({}, sql)
  await backend.changes('slot', 0, 0)
  const reads = sql.writes()
  assert.equal(reads.length, 4, 'deltas, the legacy log, chats and messages')
  const limit = (call) => call.values.find((v) => v === 501 || v === 5001 || v === 20001)
  assert.deepEqual(reads.map(limit).filter(Boolean).sort((a, b) => a - b), [501, 5001, 20001])
})

test('a first sync cannot open one query per row at once', async () => {
  let inFlight = 0
  let peak = 0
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
  assert.equal(peak, SYNC_WRITE_CONCURRENCY, `peak concurrency ${peak} of ${SYNC_WRITE_CONCURRENCY}`)
})

test('a full push that states no policy leaves the stored one alone', async () => {
  const sql = recordingSql((text) => (text.startsWith('insert into sync_states') ? [{ seq: 5 }] : []))
  const backend = await neonStore({}, sql)
  await backend.putFull({ id: 'slot', secretHash: 'h', payload: {}, seq: 5, baseSeq: 5, keepChats: true })
  const [write] = sql.writes()
  assert.equal(write.values[6], false, 'a new slot still defaults to off')
  assert.equal(write.values[7], null, 'the conflict update must keep the stored policy')
})

test('a full push without a stated policy keeps the slot policy', async () => {
  const backend = memStore()
  const token = tokenFor('D'.repeat(16))
  const seeded = await seed(backend, token)
  const on = await handleSyncPush(req({ token, baseSeq: seeded.seq, chatStore: true, at: 80, chats: { ops: [{ id: 'c1', meta: seal({ id: 'c1' }) }] } }), backend)
  assert.equal((await handleSyncPull(pullReq(token), backend)).chatStore, true)
  // A no-intent device compacts: the payload carries no chats and the flag is
  // omitted, which must not turn the slot's conversations off.
  const full = await handleSyncPush(req({ token, baseSeq: on.seq, payload: seal({ v: 4, storeVersion: 18, settings: {} }) }), backend)
  assert.equal(full.ok, true)
  assert.equal(full.chatStore, true, 'the response reports the slot policy, not the omitted flag')
  const after = await handleSyncPull(pullReq(token), backend)
  assert.equal(after.chatStore, true)
  assert.equal(JSON.stringify(after.chats ?? []).includes('"c1"'), true)
})

test('a row write that fails fails the push instead of being dropped', async () => {
  const sql = (strings, ...values) => {
    const text = strings.join('$')
    if (DDL.test(text)) return Promise.resolve([])
    return values.includes('m2') ? Promise.reject(new Error('boom')) : Promise.resolve([])
  }
  const backend = await neonStore({}, sql)
  const rows = ['m0', 'm1', 'm2', 'm3'].map((id) => ({ chatId: 'c', id, body: {}, ord: 0, at: 1 }))
  await assert.rejects(() => backend.putMessages('slot', rows, 2), /boom/)
})

test('conversation changes without the opt-in are refused, and turning it off sticks', async () => {
  const backend = memStore()
  const token = tokenFor('B'.repeat(16))
  const seeded = await seed(backend, token)
  const on = await handleSyncPush(req({ token, baseSeq: seeded.seq, chatStore: true, at: 90, chats: { ops: [{ id: 'c1', meta: seal({ id: 'c1', title: 'kept' }) }] } }), backend)
  assert.equal(on.ok, true)
  const before = await handleSyncPull(pullReq(token), backend)
  assert.equal(before.chatStore, true)
  assert.equal(JSON.stringify(before.chats).includes('"c1"'), true)

  await assert.rejects(
    () => handleSyncPush(req({ token, baseSeq: on.seq, chats: { ops: [{ id: 'c1', meta: seal({ id: 'c1' }) }] } }), backend),
    (e) => e.status === 400 && e.code === 'chat_store_off',
  )
  // Refused before the claim: nothing was written and the policy is untouched.
  const still = await handleSyncPull(pullReq(token), backend)
  assert.equal(still.seq, on.seq)
  assert.equal(still.chatStore, true)
  assert.equal(JSON.stringify(still.chats).includes('"c1"'), true)

  // The explicit off switch erases the rows *and* records the policy, so the
  // next pull tells every device the slot no longer stores conversations.
  const off = await handleSyncPush(req({ token, baseSeq: on.seq, chatStore: false, at: 100, chats: { del: ['c1'] } }), backend)
  assert.equal(off.ok, true)
  const after = await handleSyncPull(pullReq(token), backend)
  assert.equal(after.chatStore, false)
  assert.equal(JSON.stringify(after.chats ?? []).includes('"c1"'), false)
})

test('a conversation packed inside a legacy delta is held to the same policy', async () => {
  const backend = memStore()
  const token = tokenFor('C'.repeat(16))
  const seeded = await seed(backend, token)
  // Since F9, an unsealed delta is refused as bad_payload before any chat
  // policy check: a legacy client that packs readable chats into its delta
  // can no longer store them at all.
  await assert.rejects(
    () => handleSyncPush(req({ token, baseSeq: seeded.seq, delta: { v: 1, chats: { ops: [{ id: 'legacy', meta: { id: 'legacy' } }] } } }), backend),
    (e) => e.status === 400 && e.code === 'bad_payload',
  )
})
