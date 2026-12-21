import test from 'node:test'
import assert from 'node:assert/strict'
import { handleSyncPush, handleSyncPull, parseToken } from '../../server/sync.mjs'
import { memStore, sha256Hex } from '../../server/syncStore.mjs'
import { decryptSyncDelta, encryptChatPart, encryptSyncDelta, encryptSyncPayload } from './sync.ts'
import { applySyncDelta } from './syncDelta.ts'
import { encryptChatPush } from './chatSync.ts'
import { normSearch, searchKeyOf, useS } from '../store.ts'
import { fetchRemote, chatStoreForPush, getSyncChats, linkAndMerge, getSyncToken, readLocalData, hasUnsyncedWork, pullAndMerge, pushNow, resetSyncBaseline, setSyncChats, setSyncKeys, setSyncToken, shapePulledSnapshot } from './syncRuntime.ts'
import { isMissingSlot, isPermanentSyncError } from './syncRuntime.ts'
import { syncPush, syncRequestTimeout, SYNC_REQUEST_TIMEOUT_MAX_MS, SYNC_REQUEST_TIMEOUT_MS } from './syncClient.ts'

/* Drive the real runtime against the real sync handlers with fetch routed to
 * an in-memory backend. This covers the wiring the pure delta tests cannot:
 * encryption, sequence baselines, the first full push, and tiny follow-ups. */

const tokenFor = (id) => `byok1-${id}-${'Q'.repeat(43)}`
const TOKEN_A = tokenFor('abcdefghijklmnop')
const TOKEN_B = tokenFor('bcdefghijklmnopq')
const TOKEN_C = tokenFor('cdefghijklmnopqr')
const TOKEN_D = tokenFor('defghijklmnopqrs')
const TOKEN_E = tokenFor('efghijklmnopqrst')
const TOKEN_F = tokenFor('fghijklmnopqrstu')
const TOKEN_G = tokenFor('ghijklmnopqrstuv')
const TOKEN_H = tokenFor('hijklmnopqrstuvw')
const TOKEN_I = tokenFor('ijklmnopqrstuvwx')
const TOKEN_J = tokenFor('jklmnopqrstuvwxy')
const TOKEN_K = tokenFor('klmnopqrstuvwxyz')
const TOKEN_L = tokenFor('lmnopqrstuvwxyz0')
const TOKEN_M = tokenFor('mnopqrstuvwxyz01')
const TOKEN_O = tokenFor('opqrstuvwxyz0123')
const TOKEN_P = tokenFor('pqrstuvwxyz01234')
const TOKEN_Q = tokenFor('qrstuvwxyz012345')
const TOKEN_N = tokenFor('nopqrstuvwxyz012')

const request = (url, init = {}) => ({
  method: init.method ?? 'GET',
  url: String(url),
  headers: init.headers ?? {},
  text: async () => String(init.body ?? ''),
})

function installFetch(backend) {
  const real = globalThis.fetch
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input), 'https://app.test')
    const req = request(url.toString(), init)
    let body
    let status = 200
    try {
      if (url.pathname === '/api/sync/push') body = await handleSyncPush(req, backend)
      else if (url.pathname === '/api/sync/pull') body = await handleSyncPull(req, backend)
      else throw Object.assign(Error(`unexpected ${url.pathname}`), { status: 500 })
    } catch (error) {
      status = typeof error.status === 'number' ? error.status : 500
      body = { error: error.message, code: error.code, ...(error.seq != null ? { seq: error.seq } : {}) }
    }
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }
  return () => { globalThis.fetch = real }
}

const bigHistory = (count = 40) => Array.from({ length: count }, (_, i) => ({
  id: `m${i}`,
  r: 'user',
  t: `message ${i} ${'x'.repeat(900)}`,
  at: i,
}))

test('the first push is complete and follow-up pushes are small deltas', async () => {
  const backend = memStore()
  const restore = installFetch(backend)
  const previousToken = getSyncToken()
  try {
    setSyncToken(TOKEN_A)
    setSyncChats(true)
    resetSyncBaseline()
    const messages = bigHistory()
    useS.setState({
      chats: [{ id: 'c1', title: 'Big chat', msgs: messages }],
      workspaces: {},
      selectedRevision: {},
      chat: 'c1',
    })

    const first = await pushNow(TOKEN_A)
    assert.equal(first.seq, 1)
    const id = parseToken(TOKEN_A).id
    const seeded = await backend.get(id)
    assert.ok(seeded.payload, 'the first push must store a complete snapshot')
    assert.deepEqual(seeded.deltas, [])

    const next = [...messages, { id: 'new', r: 'user', t: 'one small line', at: 99 }]
    useS.setState({ chats: [{ ...useS.getState().chats[0], msgs: next }] })
    const second = await pushNow(TOKEN_A)
    assert.equal(second.seq, 2)

    const row = await backend.get(id)
    // The new message is one row; the settings log stays empty.
    assert.equal(row.deltas.length, 0)
    const changed = [...row.messages.values()].filter((m) => m.seq === 2)
    assert.deepEqual(changed.map((m) => m.id), ['new'])
    const fullBytes = JSON.stringify([...row.messages.values()]).length
    const deltaBytes = JSON.stringify(changed).length
    assert.ok(deltaBytes < fullBytes / 5, `one message ${deltaBytes} bytes should be far below the ${fullBytes}-byte history`)

    // The same state produces no request-sized work once it is settled.
    const settled = await pushNow(TOKEN_A)
    assert.equal(settled.backend, 'up-to-date')
    assert.equal([...row.messages.values()].length, next.length)
  } finally {
    restore()
    setSyncChats(false)
    setSyncToken(previousToken)
    resetSyncBaseline()
  }
})

test('a pull asks only for changes after the local sequence and applies them', async () => {
  const backend = memStore()
  const restore = installFetch(backend)
  const previousToken = getSyncToken()
  try {
    setSyncToken(TOKEN_B)
    setSyncChats(true)
    resetSyncBaseline()
    useS.setState({
      chats: [{ id: 'c1', title: 'Chat', msgs: [{ id: 'm1', r: 'user', t: 'hello', at: 1 }] }],
      workspaces: {},
      selectedRevision: {},
      chat: 'c1',
    })
    const first = await pushNow(TOKEN_B)
    assert.equal(first.seq, 1)

    // Another device appends one message and writes a delta.
    const remote = { v: 1, at: Date.now(), chats: { ops: [{ id: 'c1', add: [{ id: 'remote', r: 'user', t: 'from the other device', at: 2 }] }] } }
    const row = await handleSyncPush(
      request('https://app.test/api/sync/push', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: TOKEN_B, delta: await encryptSyncDelta(remote, TOKEN_B), baseSeq: 1 }),
      }),
      backend,
    )
    assert.equal(row.seq, 2)

    const pulled = await pullAndMerge(TOKEN_B)
    assert.equal(pulled.seq, 2)
    const msgs = useS.getState().chats[0].msgs
    assert.deepEqual(msgs.map((m) => m.id), ['m1', 'remote'])
    assert.equal(msgs[1].t, 'from the other device')

    // Applying the remote change advanced the baseline, so pushing again is a
    // no-op rather than echoing the message back.
    const settled = await pushNow(TOKEN_B)
    assert.equal(settled.backend, 'up-to-date')
  } finally {
    restore()
    setSyncChats(false)
    setSyncToken(previousToken)
    resetSyncBaseline()
  }
})

test('a pulled change leaves the open chat and the search credentials alone', async () => {
  const backend = memStore()
  const restore = installFetch(backend)
  const previousToken = getSyncToken()
  try {
    setSyncToken(TOKEN_E)
    setSyncChats(false)
    resetSyncBaseline()
    useS.setState({
      chats: [
        { id: 'c1', title: 'older', msgs: [{ id: 'm1', r: 'user', t: 'hi', at: 1 }] },
        { id: 'c2', title: 'recent', msgs: [{ id: 'm2', r: 'user', t: 'yo', at: 5 }] },
      ],
      workspaces: {}, selectedRevision: {}, chat: 'c1',
      search: normSearch({ provider: 'exa', keys: { exa: 'sk-local' } }),
    })
    assert.equal((await pushNow(TOKEN_E)).seq, 1)

    // Another device writes its open chat and its credential-blanked search.
    const remote = { v: 1, at: Date.now(), settings: { set: { chat: 'c2', search: normSearch({}) } } }
    await handleSyncPush(
      request('https://app.test/api/sync/push', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: TOKEN_E, delta: await encryptSyncDelta(remote, TOKEN_E), baseSeq: 1 }),
      }),
      backend,
    )

    // This device starts a new chat while the pull is in flight.
    useS.setState({ chat: '' })
    assert.equal((await pullAndMerge(TOKEN_E)).seq, 2)
    const after = useS.getState()
    assert.equal(after.chat, '', 'the new chat must stay open')
    assert.equal(searchKeyOf(after.search), 'sk-local', 'web search must keep using this device\'s key')
    assert.equal(after.search.keys.exa, 'sk-local')
  } finally {
    restore()
    setSyncToken(previousToken)
    resetSyncBaseline()
  }
})

test('a stale write is rejected, the missing change is pulled, and the write retries', async () => {
  const backend = memStore()
  const restore = installFetch(backend)
  const previousToken = getSyncToken()
  try {
    setSyncToken(TOKEN_C)
    setSyncChats(true)
    resetSyncBaseline()
    useS.setState({
      chats: [{ id: 'c1', title: 'Chat', msgs: [{ id: 'm1', r: 'user', t: 'hello', at: 1 }] }],
      workspaces: {}, selectedRevision: {}, chat: 'c1',
    })
    assert.equal((await pushNow(TOKEN_C)).seq, 1)

    // This device edits locally, then another device lands a change between
    // this device's pull and its push. The push must lose cleanly, pull the
    // missing message, merge, and retry rather than overwrite the slot.
    useS.setState({ chats: [{ ...useS.getState().chats[0], msgs: [...useS.getState().chats[0].msgs, { id: 'local', r: 'user', t: 'local edit', at: 2 }] }] })
    let injected = false
    const routed = globalThis.fetch
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input), 'https://app.test')
      if (url.pathname === '/api/sync/push' && !injected) {
        const body = JSON.parse(String(init.body ?? '{}'))
        if (body.baseSeq === 1) {
          injected = true
          const remote = { ops: [{ id: 'c1', order: ['m1', 'remote'], add: [{ id: 'remote', r: 'user', t: 'remote edit', at: 3 }] }] }
          await handleSyncPush(
            request('https://app.test/api/sync/push', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ token: TOKEN_C, chats: await encryptChatPush(remote, TOKEN_C), baseSeq: 1, chatStore: true, at: 3 }),
            }),
            backend,
          )
          // Fall through: the original request now carries a stale baseSeq
          // and the real handler answers 409 with the current sequence.
        }
      }
      return routed(input, init)
    }
    const result = await pushNow(TOKEN_C)
    assert.equal(result.seq, 3)
    const ids = useS.getState().chats[0].msgs.map((m) => m.id)
    assert.equal(ids.length, 3)
    assert.equal(new Set(ids).size, 3)
    assert.ok(ids.includes('remote') && ids.includes('local'))
    const stored = await backend.get(parseToken(TOKEN_C).id)
    // Every message is its own row, and the local edit is the newest one.
    assert.equal([...stored.messages.values()].filter((m) => !m.deleted).length, 3)
    assert.ok([...stored.messages.values()].some((m) => m.id === 'local' && m.seq === 3))
  } finally {
    restore()
    setSyncChats(false)
    setSyncToken(previousToken)
    resetSyncBaseline()
  }
})

test('a remote undo buffer or armed revert can never reach this device', async () => {
  const backend = memStore()
  const restore = installFetch(backend)
  const previousToken = getSyncToken()
  try {
    setSyncToken(TOKEN_F)
    setSyncChats(false)
    resetSyncBaseline()
    useS.setState({
      chats: [{ id: 'c1', title: 'Chat', msgs: [{ id: 'm1', r: 'user', t: 'mine', at: 1 }] }],
      workspaces: {}, selectedRevision: {}, chat: 'c1',
      revert: { chat: 'c1', mid: 'm1', text: 'mine', att: [], draft: '' },
      undo: null,
    })
    assert.equal((await pushNow(TOKEN_F)).seq, 1)

    // Another device pushes its own armed revert and its own undo buffer.
    const remote = { v: 1, at: Date.now(), settings: { set: {
      revert: { chat: 'c1', mid: 'm1', text: 'theirs', att: [], draft: '' },
      undo: { chat: { id: 'x', title: 'X', msgs: [] }, index: 0, wasOpen: true },
    } } }
    await handleSyncPush(
      request('https://app.test/api/sync/push', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: TOKEN_F, delta: await encryptSyncDelta(remote, TOKEN_F), baseSeq: 1 }),
      }),
      backend,
    )
    await pullAndMerge(TOKEN_F)
    const after = useS.getState()
    assert.equal(after.revert.text, 'mine', 'a remote revert must not arm a transcript cut here')
    assert.equal(after.undo, null, 'a remote undo must not arm a restore of a chat deleted elsewhere')
    assert.equal(after.chats[0].msgs.length, 1)
  } finally {
    restore()
    setSyncToken(previousToken)
    resetSyncBaseline()
  }
})

test('a storage-policy change is retried until the snapshot is rewritten', async () => {
  const backend = memStore()
  const restore = installFetch(backend)
  const routed = globalThis.fetch
  const previousToken = getSyncToken()
  try {
    setSyncToken(TOKEN_H)
    setSyncChats(true)
    resetSyncBaseline()
    useS.setState({
      chats: [{ id: 'c1', title: 'Chat', msgs: [{ id: 'm1', r: 'user', t: 'hello', at: 1 }] }],
      workspaces: {}, selectedRevision: {}, chat: 'c1',
      eps: [{ id: 'e1', name: 'Endpoint', key: 'sk-secret', models: ['m'], model: 'm' }],
    })
    await pushNow(TOKEN_H)
    setSyncKeys(true)
    await pushNow(TOKEN_H)

    // The user switches credential storage off while the network is down.
    setSyncKeys(false)
    const bodies = []
    let failOnce = true
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input), 'https://app.test')
      if (url.pathname === '/api/sync/push') {
        bodies.push(JSON.parse(String(init.body ?? '{}')))
        if (failOnce) { failOnce = false; throw TypeError('Failed to fetch') }
      }
      return routed(input, init)
    }
    await assert.rejects(pushNow(TOKEN_H))
    await pushNow(TOKEN_H)

    const last = bodies[bodies.length - 1]
    assert.ok(last.payload, 'the retry must still rewrite the whole snapshot, not patch it with a delta')
    assert.equal(last.delta, undefined)
    assert.equal('token' in last, false, 'the token travels in the Authorization header only')
  } finally {
    globalThis.fetch = routed
    restore()
    setSyncChats(false)
    setSyncKeys(false)
    setSyncToken(previousToken)
    resetSyncBaseline()
  }
})

test('an unfinished push is remembered so a reload retries it', async () => {
  const original = globalThis.localStorage
  const values = new Map()
  globalThis.localStorage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: (k) => values.delete(k), key: (i) => [...values.keys()][i] ?? null, get length() { return values.size } }
  const backend = memStore()
  const restore = installFetch(backend)
  const routed = globalThis.fetch
  const previousToken = getSyncToken()
  try {
    setSyncToken(TOKEN_I)
    setSyncChats(false)
    resetSyncBaseline()
    useS.setState({ chats: [], workspaces: {}, selectedRevision: {}, themeMode: 'light' })
    // Switching a storage option off also owes the slot a snapshot rewrite,
    // which must survive the same reload. Toggle it on first so the call is a
    // real change (a no-op must not rewrite anything).
    setSyncKeys(true)
    setSyncKeys(false)
    assert.equal(values.get('byok.sync.rewrite'), '1')
    globalThis.fetch = async () => { throw TypeError('Failed to fetch') }
    await assert.rejects(pushNow(TOKEN_I))
    assert.equal(hasUnsyncedWork(), true, 'a failed push must survive the tab')
    assert.equal(values.get('byok.sync.rewrite'), '1', 'an unfinished snapshot rewrite must survive too')
    globalThis.fetch = routed
    await pushNow(TOKEN_I)
    assert.equal(hasUnsyncedWork(), false, 'a landed push must clear the marker')
    assert.equal(values.has('byok.sync.rewrite'), false, 'a landed full push clears the rewrite marker')
  } finally {
    globalThis.fetch = routed
    restore()
    setSyncToken(previousToken)
    resetSyncBaseline()
    globalThis.localStorage = original
  }
})

test('a pull compacted past our sequence rebases instead of merging a stale baseline', async () => {
  const backend = memStore()
  const restore = installFetch(backend)
  const routed = globalThis.fetch
  const previousToken = getSyncToken()
  try {
    setSyncToken(TOKEN_J)
    setSyncChats(false)
    resetSyncBaseline()
    useS.setState({ chats: [{ id: 'local', title: 'Local', msgs: [{ id: 'l1', r: 'user', t: 'local', at: 1 }] }], workspaces: {}, selectedRevision: {}, chat: 'local', themeMode: 'light' })
    assert.equal((await pushNow(TOKEN_J)).seq, 1)

    // The slot is compacted by another device at baseSeq 2: the delta log this
    // device never read is gone, so `since=1` must be served a full snapshot.
    const { id, secret } = parseToken(TOKEN_J)
    const snapshot = { v: 4, storeVersion: 18, settings: { themeMode: 'dark' }, chats: [], workspaces: {}, selectedRevision: {} }
    await backend.putFull({
      id, secretHash: sha256Hex(secret), payload: await encryptSyncPayload(snapshot, TOKEN_J),
      storeVersion: 18, exportVersion: 4, seq: 2, baseSeq: 2, keepChats: true, chatStore: false,
    })

    const pulled = await pullAndMerge(TOKEN_J)
    assert.equal(pulled.seq, 2)
    assert.equal(pulled.data.settings.themeMode, 'dark', 'the snapshot must be applied')
    assert.ok(useS.getState().chats.some((c) => c.id === 'local'), 'local work must survive the rebase')

    // The baseline now describes the snapshot, so the very next push is not a
    // stale write: zero 409s, one increment.
    let conflicts = 0
    globalThis.fetch = async (input, init = {}) => {
      const res = await routed(input, init)
      if (res.status === 409) conflicts += 1
      return res
    }
    const next = await pushNow(TOKEN_J)
    assert.equal(conflicts, 0, 'a stale baseline would have forced a conflict')
    assert.equal(next.seq, 3)
  } finally {
    globalThis.fetch = routed
    restore()
    setSyncToken(previousToken)
    resetSyncBaseline()
  }
})

/* The server caps one pull page (5000 message rows) and reports `more` plus the
 * sequence it stopped on. A consumer that treats one page as the slot reports a
 * position it never received, which is how a first link used to lose rows. */
/* Seed a slot whose chat history needs two pull pages (2000 / 2000 / 1400
 * message rows at seq 1, 2, 3), with the chat row at seq 3. */
async function seedThreePages(backend, token) {
  const { id, secret } = parseToken(token)
  // Real settings, so the baseline the pull builds matches this device and a
  // completed pull really leaves nothing to push.
  const snapshot = { v: 4, storeVersion: 18, settings: readLocalData().settings, chats: [], workspaces: {}, selectedRevision: {} }
  await backend.putFull({
    id, secretHash: sha256Hex(secret), payload: await encryptSyncPayload(snapshot, token),
    storeVersion: 18, exportVersion: 4, seq: 3, baseSeq: 3, keepChats: true, chatStore: true,
  })
  await backend.putChats(id, [{
    chatId: 'c1',
    meta: await encryptChatPart({ id: 'c1', title: 'Big' }, token, 'chat'),
    order: Array.from({ length: 5400 }, (_, i) => `m${i}`),
    at: 1, seq: 3,
  }], 3)
  const rows = await Promise.all(Array.from({ length: 5400 }, async (_, i) => ({
    chatId: 'c1', id: `m${i}`, ord: i, at: 1000 + i,
    body: await encryptChatPart({ id: `m${i}`, r: 'user', t: `message ${i}` }, token, 'message'),
  })))
  await backend.putMessages(id, rows.slice(0, 2000), 1)
  await backend.putMessages(id, rows.slice(2000, 4000), 2)
  await backend.putMessages(id, rows.slice(4000), 3)
}

/* A page that fails after the first one must resume from the page already
 * applied, not re-merge a partial remote as if it were the whole slot: the
 * "richer copy wins" chat rule would keep the 4000 local messages, drop the
 * 1400 rows that page carried, and the next push would baseline the partial
 * page and tombstone them on the server. */
test('a page that fails mid-history resumes without losing or tombstoning rows', async () => {
  const backend = memStore()
  const restore = installFetch(backend)
  const installed = globalThis.fetch
  const previousToken = getSyncToken()
  try {
    setSyncToken(TOKEN_L)
    resetSyncBaseline()
    useS.setState({ chats: [], workspaces: {}, selectedRevision: {}, chat: null })
    await seedThreePages(backend, TOKEN_L)

    let pulls = 0
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input), 'https://app.test')
      if (url.pathname === '/api/sync/pull' && ++pulls === 2) {
        throw Object.assign(new Error('network down'), { code: 'network' })
      }
      return installed(input, init)
    }
    await assert.rejects(pullAndMerge(TOKEN_L))
    assert.equal(useS.getState().chats[0].msgs.length, 4000, 'the first page is applied before the failure')
    globalThis.fetch = installed

    const pulled = await pullAndMerge(TOKEN_L)
    assert.equal(pulled.data.chats[0].msgs.length, 5400, 'the retry must fetch every row of the missed page')
    assert.equal(useS.getState().chats[0].msgs.length, 5400)

    let pushedChats = null
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input), 'https://app.test')
      if (url.pathname === '/api/sync/push') pushedChats = JSON.parse(String(init.body)).chats?.ops?.[0] ?? {}
      return installed(input, init)
    }
    await pushNow(TOKEN_L)
    globalThis.fetch = installed
    assert.equal(pushedChats?.add, undefined, 'a resumed pull must not re-upload messages')
    assert.equal(pushedChats?.update, undefined, 'a resumed pull must not re-upload edits')
    assert.equal(pushedChats?.del, undefined, 'a resumed pull must not tombstone rows it never read')

    // The server still pages the slot; read both pages and check the union.
    const page = await handleSyncPull(request(`/api/sync/pull?since=0`, {
      headers: { authorization: `Bearer ${TOKEN_L}` },
    }), backend)
    assert.equal(page.more, true, 'the fixture must still need a second page')
    const rest = await handleSyncPull(request(`/api/sync/pull?since=${page.seq}`, {
      headers: { authorization: `Bearer ${TOKEN_L}` },
    }), backend)
    const messages = [...(page.messages ?? []), ...(rest.messages ?? [])]
    assert.equal(messages.filter((row) => row.deleted === true).length, 0, 'no row may be tombstoned by the resume')
    assert.equal(messages.length, 5400)
  } finally {
    restore()
    setSyncChats(false)
    setSyncToken(previousToken)
    resetSyncBaseline()
  }
})

/* The link flow reads the slot without touching local state, but it pages too;
 * a partial read here would be adopted as the device's whole history. */
/* Toggling a storage option to the value it already has changes nothing, and
 * must not rewrite the slot: a full snapshot is ~12 KB where a delta is a few
 * hundred bytes, and `putFull` clears the change log every peer is reading. */
/* A one-shot link has no resumable baseline: a page that says `more` but does
 * not advance the sequence cannot be completed, and returning what it has would
 * adopt part of the slot as the device's whole history. */
/* Opening the link dialog is a read: it may show the slot's conversations, but
 * it must not switch this device's storage option before the user confirms. */
/* The link flow end to end: fetch (read-only preview), confirm a merge, push
 * the combined state on the fetched sequence with no 409, and leave a baseline
 * the next push does not immediately have to re-send. */
test('live-only state stays local and permanent errors are told from transient', () => {
  const { settings } = readLocalData()
  for (const k of ['busy','draft','drafts','notice','flashMsg','researchPanel','explainPanel','undo','revert']) assert.equal(k in settings, false, k)
  const permanent = (s,c,m='x') => isPermanentSyncError(Object.assign(Error(m),{status:s,code:c}))
  assert.equal(permanent(401,'bad_token'), true); assert.equal(permanent(409,'sync_conflict'), false)
  assert.equal(permanent(429,'rate_limited'), false); assert.equal(isPermanentSyncError(TypeError('Failed to fetch')), false)
  assert.equal(isMissingSlot(Object.assign(Error('Unknown or incorrect sync token.'),{status:401,code:'bad_token'})), false)
  assert.equal(isMissingSlot(Object.assign(Error('Sync slot is empty.'),{status:404,code:'empty'})), true)
})

test('a different slot does not inherit the previous slot chat policy', () => {
  const previous = getSyncToken()
  try {
    setSyncToken(TOKEN_A); setSyncChats(true); setSyncChats(false)
    assert.equal(chatStoreForPush(), false)
    setSyncToken(TOKEN_B)
    assert.equal(chatStoreForPush(), undefined, 'turn-off must not follow to a new slot')
  } finally { setSyncToken(previous) }
})

test('linking to a settings-only slot keeps local chats even when chat storage was enabled here', async () => {
  const backend = memStore(); const restore = installFetch(backend); const previous = getSyncToken()
  try {
    setSyncToken(TOKEN_N); resetSyncBaseline()
    setSyncChats(true)
    useS.setState({
      chats: [{ id: 'local-only', title: 'Local', msgs: [{ id: 'm1', r: 'user', t: 'mine', at: 1 }] }],
      workspaces: {}, selectedRevision: {}, chat: 'local-only', themeMode: 'light',
    })
    const { id, secret } = parseToken(TOKEN_N)
    const snapshot = { v: 4, storeVersion: 18, settings: { themeMode: 'dark' }, chats: [], workspaces: {}, selectedRevision: {} }
    await backend.putFull({ id, secretHash: sha256Hex(secret), payload: await encryptSyncPayload(snapshot, TOKEN_N), storeVersion: 18, exportVersion: 4, seq: 1, baseSeq: 1, keepChats: true, chatStore: false })
    const remote = await fetchRemote(TOKEN_N)
    await linkAndMerge(TOKEN_N, 'remote', remote.data, remote.seq)
    const after = useS.getState()
    assert.equal(after.themeMode, 'dark', 'the other device settings are adopted')
    assert.deepEqual(after.chats.map((c) => c.id), ['local-only'], 'a settings-only slot cannot delete local chats')
    assert.equal(after.chats[0].msgs[0].t, 'mine')
  } finally { restore(); setSyncChats(false); setSyncToken(previous); resetSyncBaseline() }
})

test('linking to a chat-storing slot still adopts its conversations when chat storage is enabled', async () => {
  const backend = memStore(); const restore = installFetch(backend); const previous = getSyncToken()
  try {
    setSyncToken(TOKEN_O); resetSyncBaseline()
    setSyncChats(true)
    useS.setState({
      chats: [{ id: 'local-only', title: 'Local', msgs: [{ id: 'm1', r: 'user', t: 'mine', at: 1 }] }],
      workspaces: {}, selectedRevision: {}, chat: 'local-only', themeMode: 'light',
    })
    const { id, secret } = parseToken(TOKEN_O)
    const snapshot = { v: 4, storeVersion: 18, settings: { themeMode: 'dark' }, chats: [], workspaces: {}, selectedRevision: {} }
    await backend.putFull({ id, secretHash: sha256Hex(secret), payload: await encryptSyncPayload(snapshot, TOKEN_O), storeVersion: 18, exportVersion: 4, seq: 1, baseSeq: 1, keepChats: true, chatStore: true })
    await backend.putChats(id, [{ chatId: 'remote-chat', meta: await encryptChatPart({ id: 'remote-chat', title: 'Remote' }, TOKEN_O, 'chat'), order: ['rm1'], at: 1, seq: 1 }], 1)
    await backend.putMessages(id, [{ chatId: 'remote-chat', id: 'rm1', ord: 0, at: 1, body: await encryptChatPart({ id: 'rm1', r: 'user', t: 'other device', at: 1 }, TOKEN_O, 'message') }], 1)
    const remote = await fetchRemote(TOKEN_O)
    await linkAndMerge(TOKEN_O, 'remote', remote.data, remote.seq)
    const after = useS.getState()
    assert.equal(after.themeMode, 'dark')
    assert.deepEqual(after.chats.map((c) => c.id), ['remote-chat'])
    assert.equal(after.chats[0].msgs[0].t, 'other device')
  } finally { restore(); setSyncChats(false); setSyncToken(previous); resetSyncBaseline() }
})

test('a device with no chat policy neither erases nor strips a slot that stores chats', async () => {
  const backend = memStore(); const restore = installFetch(backend); const previous = getSyncToken()
  try {
    setSyncToken(TOKEN_M); resetSyncBaseline()
    useS.setState({ chats: [], workspaces: {}, selectedRevision: {}, chat: null })
    assert.equal(chatStoreForPush(), undefined, 'no policy chosen: pushes must say nothing, not "erase"')
    const { id, secret } = parseToken(TOKEN_M)
    const snapshot = { v: 4, storeVersion: 18, settings: {}, chats: [], workspaces: {}, selectedRevision: {} }
    await backend.putFull({ id, secretHash: sha256Hex(secret), payload: await encryptSyncPayload(snapshot, TOKEN_M), storeVersion: 18, exportVersion: 4, seq: 1, baseSeq: 1, keepChats: true, chatStore: true })
    await backend.putChats(id, [{ chatId: 'c1', meta: await encryptChatPart({ id: 'c1', title: 'Kept' }, TOKEN_M, 'chat'), order: ['m1'], at: 1, seq: 1 }], 1)
    await backend.putMessages(id, [{ chatId: 'c1', id: 'm1', ord: 0, at: 1, body: await encryptChatPart({ id: 'm1', r: 'user', t: 'hello' }, TOKEN_M, 'message') }], 1)
    await pullAndMerge(TOKEN_M) // adopts the slot policy
    assert.equal(chatStoreForPush(), true); assert.equal(useS.getState().chats.length, 1)
    setSyncChats(false); await pushNow(TOKEN_M) // deliberate off is the only erase instruction
    assert.equal(chatStoreForPush(), false)
  } finally { restore(); setSyncToken(previous); resetSyncBaseline() }
})
