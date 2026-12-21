import test from 'node:test'
import assert from 'node:assert/strict'
import { maskSyncToken } from './sync.ts'
import { dropRetiredSettings, mergeSyncData } from './syncMerge.ts'

const TOKEN = 'byok1-abcdefghijklmnop-' + 'Q'.repeat(43)

const chat = (id, at, project, msgs = 1) => ({
  id, title: `chat ${id}`, project,
  msgs: Array.from({ length: msgs }, (_, i) => ({ id: `${id}-m${i}`, r: 'user', t: 'hi', at })),
})
const empty = (local = {}) => ({ settings: {}, chats: [], workspaces: {}, selectedRevision: {}, ...local })

test('a pull during a live reply never overwrites the in-flight message text', () => {
  // Ids match while a reply is streaming into the same message id. The manual
  // "Pull and merge" path is not gated on `busy`, so the merge must take the
  // slot's chat metadata without touching this device's live messages.
  // The store creates a reply with `log: []` and fills it when the attempt
  // finishes (src/store.ts), so that is the live shape.
  const live = [{ id: 'm1', r: 'assistant', t: 'partial live text', at: 100, log: [] }]
  const local = empty({ chats: [{ id: 'c1', title: 'Old name', msgs: live }] })
  const remote = empty({ chats: [{ id: 'c1', title: 'Renamed elsewhere', msgs: [{ ...live[0], t: 'older pushed text' }] }] })
  const out = mergeSyncData(local, remote)
  assert.equal(out.chats[0].msgs[0].t, 'partial live text')
  assert.equal(out.chats[0].title, 'Renamed elsewhere')

  // One extra remote message makes the sequences differ, so the richer copy
  // supplies the chat; the shared id must still keep the local live text.
  const remote2 = empty({ chats: [{ id: 'c1', title: 'Renamed elsewhere', msgs: [{ ...live[0], t: 'older pushed text' }, { id: 'm2', r: 'assistant', t: 'newer remote reply', at: 110 }] }] })
  const out2 = mergeSyncData(local, remote2)
  assert.deepEqual(out2.chats[0].msgs.map((m) => m.id), ['m1', 'm2'])
  assert.equal(out2.chats[0].msgs[0].t, 'partial live text')
  assert.equal(out2.chats[0].msgs[1].t, 'newer remote reply')
})

test('chats union by id and the richer copy wins', () => {
  const local = empty({ chats: [chat('a', 100), chat('b', 100)] })
  const remote = empty({ chats: [chat('a', 200, undefined, 3), chat('c', 100)] })
  const out = mergeSyncData(local, remote)
  assert.deepEqual(out.chats.map((c) => c.id), ['a', 'b', 'c'])
  assert.equal(out.chats[0].msgs.length, 3)
})

test('identical chats under different ids collapse, empty chats never do', () => {
  const twin = { ...chat('remote-id', 100), title: 'Same talk', msgs: [{ id: 'm1', r: 'user', t: 'hi', at: 100 }] }
  const orig = { ...chat('local-id', 100), title: 'Same talk', msgs: [{ id: 'm1', r: 'user', t: 'hi', at: 100 }] }
  const out = mergeSyncData(empty({ chats: [orig] }), empty({ chats: [twin] }))
  assert.equal(out.chats.length, 1)
  const empties = mergeSyncData(empty({ chats: [{ id: 'x', title: 'New chat', msgs: [] }] }), empty({ chats: [{ id: 'y', title: 'New chat', msgs: [] }] }))
  assert.equal(empties.chats.length, 2)
})

test('id-keyed collections, maps and strings union without losing either side', () => {
  const local = empty({ settings: { eps: [{ id: 'e1', key: 'k1' }], keys: { a: '1' }, snips: ['one'] } })
  const remote = empty({ settings: { eps: [{ id: 'e2' }], keys: { b: '2' }, snips: ['one', 'two'] } })
  const out = mergeSyncData(local, remote)
  assert.deepEqual(out.settings.eps.map((e) => e.id), ['e1', 'e2'])
  assert.deepEqual(out.settings.keys, { a: '1', b: '2' })
  assert.deepEqual(out.settings.snips, ['one', 'two'])
})

test('memories de-duplicate by text across different ids', () => {
  const local = empty({ settings: { memories: [{ id: 'm1', text: 'Likes tea', updatedAt: 1 }] } })
  const remote = empty({ settings: { memories: [{ id: 'm2', text: 'likes tea ', updatedAt: 2 }, { id: 'm3', text: 'Speaks French', updatedAt: 2 }] } })
  const out = mergeSyncData(local, remote)
  assert.deepEqual(out.settings.memories.map((m) => m.text), ['Likes tea', 'Speaks French'])
})

test('adopting the other device keeps credentials that only exist here', () => {
  const local = empty({ settings: { search: { provider: 'exa', keys: { exa: 'local-secret' } } } })
  const remote = empty({ settings: { search: { provider: 'tinyfish', keys: {}, readerKey: '' }, themeMode: 'dark' } })
  const out = mergeSyncData(local, remote, 'remote')
  assert.equal(out.settings.themeMode, 'dark')
  assert.equal(out.settings.search.keys.exa, 'local-secret')
  assert.equal(out.settings.search.provider, 'exa')
})

test('a pulled copy without credentials never erases endpoint headers, sandbox keys or the Gist token', () => {
  const local = empty({ settings: {
    eps: [{ id: 'e1', name: 'E1', key: 'ep-key', headers: 'Authorization: Bearer ep-headers' }],
    gistToken: 'local-gist',
    codeRun: { on: true, sandbox: { piston: { key: 'local-sandbox', endpoint: '' }, e2b: { apiKey: 'local-e2b' } } },
  } })
  const remote = empty({ settings: {
    eps: [{ id: 'e1', name: 'Renamed', key: '', headers: '' }],
    gistToken: '',
    codeRun: { on: false, sandbox: { piston: { key: '', endpoint: '' }, e2b: { apiKey: '' } } },
  } })
  for (const mode of ['merge', 'remote']) {
    const out = mergeSyncData(local, remote, mode)
    assert.equal(out.settings.eps[0].key, 'ep-key', mode)
    assert.equal(out.settings.eps[0].headers, 'Authorization: Bearer ep-headers', mode)
    assert.equal(out.settings.gistToken, 'local-gist', mode)
    assert.equal(out.settings.codeRun.sandbox.piston.key, 'local-sandbox', mode)
    assert.equal(out.settings.codeRun.sandbox.e2b.apiKey, 'local-e2b', mode)
  }
  const merged = mergeSyncData(local, remote, 'merge')
  assert.equal(merged.settings.codeRun.on, false)
  const adopted = mergeSyncData(local, remote, 'remote')
  assert.equal(adopted.settings.eps[0].name, 'Renamed')
})

test('a pulled copy without MCP env keeps local headers and env, even when remote omits env', () => {
  const local = empty({ settings: { mcps: [
    { id: 'm1', name: 'One', headers: 'Authorization: Bearer local-secret', env: { API_KEY: 'env-secret' } },
    { id: 'm2', name: 'Two', headers: 'Authorization: Bearer two', env: { TOKEN: 'two-secret' } },
  ] } })
  const remote = empty({ settings: { mcps: [
    { id: 'm1', name: 'One renamed', headers: '', env: { API_KEY: '' } },
    { id: 'm2', name: 'Two renamed', headers: '' },
  ] } })
  for (const mode of ['merge', 'remote']) {
    const out = mergeSyncData(local, remote, mode)
    const one = out.settings.mcps.find((m) => m.id === 'm1')
    const two = out.settings.mcps.find((m) => m.id === 'm2')
    assert.equal(one.headers, 'Authorization: Bearer local-secret', mode)
    assert.deepEqual(one.env, { API_KEY: 'env-secret' }, mode)
    assert.equal(two.headers, 'Authorization: Bearer two', mode)
    assert.deepEqual(two.env, { TOKEN: 'two-secret' }, mode)
  }
})

test('a new chat stays open when a remote snapshot arrives', () => {
  const local = empty({ chats: [chat('a', 100), chat('b', 200)], settings: { chat: '' } })
  const remote = empty({ chats: [chat('b', 200)], settings: { chat: 'b' } })
  assert.equal(mergeSyncData(local, remote).settings.chat, '')
  assert.equal(mergeSyncData(local, remote, 'remote').settings.chat, '')
})

test('the local open chat survives the merge even when the remote had a different one open', () => {
  // The app opened to a freshly-created temporary chat; a sync pull arrives
  // moments later. The view must stay on the local chat, not jump to the
  // remote's open chat.
  const local = empty({ chats: [{ id: 'tmp', title: 'Temporary chat', temporary: true, expiresAt: Date.now() + 3600000, msgs: [] }], settings: { chat: 'tmp' } })
  const remote = empty({ chats: [chat('perm', 100)], settings: { chat: 'perm' } })
  const out = mergeSyncData(local, remote)
  assert.equal(out.settings.chat, 'tmp')
  assert.deepEqual(out.chats.map((c) => c.id), ['tmp', 'perm'])
})

test('retired settings are dropped from merged and adopted snapshots', () => {
  const local = empty({ settings: {
    prefs: { enterSends: true, customSearch: false, modalBlur: 0, paletteMax: 500 },
    search: { provider: 'exa', keys: { exa: 'k' }, timeoutMs: 100, fetchMaxChars: 5 },
    docPrefs: { pdfText: false, perFileChars: 1, privateNames: false },
    codeRun: { on: true, timeoutMs: 1, maxOutput: 2, pyodideUrl: 'https://old.example/' },
  } })
  const remote = empty({ settings: {
    prefs: { customSearch: true, settingsHeight: 900 },
    search: { maxSnippetChars: 5 },
    docPrefs: { totalChars: 2 },
    codeRun: { maxOutput: 5 },
  } })
  const merged = mergeSyncData(local, remote, 'merge')
  assert.deepEqual(merged.settings.prefs, { enterSends: true })
  assert.equal(merged.settings.search.provider, 'exa')
  assert.deepEqual(merged.settings.search.keys, { exa: 'k' })
  assert.deepEqual(merged.settings.docPrefs, { pdfText: false })
  assert.deepEqual(merged.settings.codeRun, { on: true })
  const adopted = mergeSyncData(local, remote, 'remote')
  assert.deepEqual(adopted.settings.prefs, {})
  assert.deepEqual(adopted.settings.search, { provider: 'exa', keys: { exa: 'k' } })
  assert.deepEqual(adopted.settings.docPrefs, {})
  assert.deepEqual(adopted.settings.codeRun, {})
  for (const [key, fields] of Object.entries({ search: ['timeoutMs', 'fetchMaxChars', 'maxSnippetChars'], docPrefs: ['totalChars'], codeRun: ['maxOutput'] })) {
    for (const field of fields) assert.equal(field in merged.settings[key], false, `merge: ${key}.${field}`)
  }
  assert.deepEqual(dropRetiredSettings({ prefs: { keep: 1, settingsWidth: 800 } }).prefs, { keep: 1 })
})

