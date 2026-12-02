import test from 'node:test'
import assert from 'node:assert/strict'
import { maskSyncToken } from './sync.ts'
import { mergeSyncData } from './syncMerge.ts'

const TOKEN = 'byok1-abcdefghijklmnop-' + 'Q'.repeat(43)

test('the token mask keeps the prefix and last three characters only', () => {
  const masked = maskSyncToken(TOKEN)
  assert.equal(masked.slice(0, 9), 'byok1-abc')
  assert.equal(masked.slice(-3), TOKEN.slice(-3))
  assert.equal(masked.slice(9, -3), '*'.repeat(TOKEN.length - 12))
  assert.ok(!masked.includes('defghijklmnop'))
  assert.ok(!masked.includes('Q'.repeat(10)))
})

test('a malformed or short token is returned untouched', () => {
  assert.equal(maskSyncToken('nodash'), 'nodash')
  assert.equal(maskSyncToken('byok1-ab'), 'byok1-ab')
})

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

test('a rename or archive on the other device survives a full merge', () => {
  const msgs = [{ id: 'm1', r: 'user', t: 'hi', at: 100 }]
  const local = empty({ chats: [{ id: 'c1', title: 'Old name', msgs }] })
  const remote = empty({ chats: [{ id: 'c1', title: 'New name', archived: true, archivedAt: 500, msgs }] })
  const merged = mergeSyncData(local, remote)
  assert.equal(merged.chats[0].title, 'New name')
  assert.equal(merged.chats[0].archived, true)

  // A remote copy that is behind must not revert the newer local chat.
  const localAhead = empty({ chats: [{ id: 'c1', title: 'Local', msgs: [...msgs, { id: 'm2', r: 'assistant', t: 'newer', at: 200 }] }] })
  const remoteBehind = empty({ chats: [{ id: 'c1', title: 'Remote', msgs }] })
  assert.equal(mergeSyncData(localAhead, remoteBehind).chats[0].title, 'Local')
  assert.equal(mergeSyncData(localAhead, remoteBehind).chats[0].msgs.length, 2)

  // The local-only attempt log is still kept for an unchanged message when the
  // remote metadata is adopted.
  const log = [{ n: 'A', m: 'model', tin: 1, tout: 1, at: 100 }]
  const withLog = empty({ chats: [{ id: 'c1', title: 'Old name', msgs: [{ ...msgs[0], log }] }] })
  assert.deepEqual(mergeSyncData(withLog, remote).chats[0].msgs[0].log, log)
})

test('identical chats under different ids collapse, empty chats never do', () => {
  const twin = { ...chat('remote-id', 100), title: 'Same talk', msgs: [{ id: 'm1', r: 'user', t: 'hi', at: 100 }] }
  const orig = { ...chat('local-id', 100), title: 'Same talk', msgs: [{ id: 'm1', r: 'user', t: 'hi', at: 100 }] }
  const out = mergeSyncData(empty({ chats: [orig] }), empty({ chats: [twin] }))
  assert.equal(out.chats.length, 1)
  const empties = mergeSyncData(empty({ chats: [{ id: 'x', title: 'New chat', msgs: [] }] }), empty({ chats: [{ id: 'y', title: 'New chat', msgs: [] }] }))
  assert.equal(empties.chats.length, 2)
})

test('same-named projects merge and their chats are repointed at one project', () => {
  const local = empty({
    settings: { projects: [{ id: 'lf', name: 'Work', open: false }] },
    chats: [chat('a', 100, 'lf')],
  })
  const remote = empty({
    settings: { projects: [{ id: 'rf', name: 'work', open: true }] },
    chats: [chat('b', 100, 'rf')],
  })
  const out = mergeSyncData(local, remote)
  const projects = out.settings.projects
  assert.equal(projects.length, 1)
  assert.equal(projects[0].id, 'lf')
  assert.equal(projects[0].open, true)
  for (const c of out.chats) assert.equal(c.project, 'lf')
  // Legacy alias stays in lockstep for older clients.
  assert.equal(out.settings.folders, projects)
})

test('legacy folder payloads merge through the project path', () => {
  const local = empty({ settings: { folders: [{ id: 'lf', name: 'Work', open: false }] }, chats: [chat('a', 100, 'lf')] })
  const remote = empty({ settings: { projects: [{ id: 'rf', name: 'work', open: true }] }, chats: [chat('b', 100, 'rf')] })
  const out = mergeSyncData(local, remote)
  assert.equal(out.settings.projects.length, 1)
  assert.equal(out.settings.projects[0].id, 'lf')
  for (const c of out.chats) assert.equal(c.project, 'lf')
})

test('id-keyed collections, maps and strings union without losing either side', () => {
  const local = empty({ settings: { eps: [{ id: 'e1', key: 'k1' }], keys: { a: '1' }, snips: ['one'] } })
  const remote = empty({ settings: { eps: [{ id: 'e2' }], keys: { b: '2' }, snips: ['one', 'two'] } })
  const out = mergeSyncData(local, remote)
  assert.deepEqual(out.settings.eps.map((e) => e.id), ['e1', 'e2'])
  assert.deepEqual(out.settings.keys, { a: '1', b: '2' })
  assert.deepEqual(out.settings.snips, ['one', 'two'])
})

test('workspaces union by id and their revisions union by id in time order', () => {
  const local = empty({ workspaces: { w: { id: 'w', name: 'W', revisions: [{ id: 'r2', createdAt: 2, files: [] }] } } })
  const remote = empty({ workspaces: { w: { id: 'w', name: 'W', revisions: [{ id: 'r1', createdAt: 1, files: [] }] }, x: { id: 'x', name: 'X', revisions: [] } } })
  const out = mergeSyncData(local, remote)
  assert.deepEqual(out.workspaces.w.revisions.map((r) => r.id), ['r1', 'r2'])
  assert.ok(out.workspaces.x)
})

test('the workspace copy with the newer revision also supplies its metadata', () => {
  const local = empty({ workspaces: { w: { id: 'w', name: 'Old name', revisions: [{ id: 'r1', createdAt: 1, files: [] }] } } })
  const remote = empty({ workspaces: { w: { id: 'w', name: 'New name', revisions: [{ id: 'r2', createdAt: 2, files: [{ path: 'a', content: 'b' }] }] } } })
  const merged = mergeSyncData(local, remote)
  assert.equal(merged.workspaces.w.name, 'New name')
  assert.deepEqual(merged.workspaces.w.revisions.map((r) => r.id), ['r1', 'r2'])

  // The newer local revision keeps the local metadata and still takes the
  // remote revision into the union.
  const localNewer = empty({ workspaces: { w: { id: 'w', name: 'Mine', revisions: [{ id: 'r3', createdAt: 3, files: [] }] } } })
  const out = mergeSyncData(localNewer, remote)
  assert.equal(out.workspaces.w.name, 'Mine')
  assert.deepEqual(out.workspaces.w.revisions.map((r) => r.id), ['r2', 'r3'])
})

test('remote and local modes take one side while merge keeps both', () => {
  const local = empty({ chats: [chat('a', 1)], settings: { projects: [] } })
  const remote = empty({ chats: [chat('b', 1)], settings: { projects: [] } })
  assert.deepEqual(mergeSyncData(local, remote, 'remote').chats.map((c) => c.id), ['b'])
  assert.deepEqual(mergeSyncData(local, remote, 'local').chats.map((c) => c.id), ['a'])
  assert.deepEqual(mergeSyncData(local, remote).chats.map((c) => c.id), ['a', 'b'])
})

test('memories de-duplicate by text across different ids', () => {
  const local = empty({ settings: { memories: [{ id: 'm1', text: 'Likes tea', updatedAt: 1 }] } })
  const remote = empty({ settings: { memories: [{ id: 'm2', text: 'likes tea ', updatedAt: 2 }, { id: 'm3', text: 'Speaks French', updatedAt: 2 }] } })
  const out = mergeSyncData(local, remote)
  assert.deepEqual(out.settings.memories.map((m) => m.text), ['Likes tea', 'Speaks French'])
})

test('the open-chat pointer is repaired when the chat is gone', () => {
  const local = empty({ chats: [chat('a', 1)], settings: { chat: 'a' } })
  const remote = empty({ chats: [], settings: { chat: 'gone' } })
  const out = mergeSyncData(local, remote)
  assert.equal(out.settings.chat, 'a')
})

test('blanked remote search credentials never erase this device\'s keys', () => {
  const local = empty({
    settings: { search: { provider: 'exa', keys: { exa: 'local-secret' }, readerKey: 'local-reader' } },
  })
  const remote = empty({
    settings: { search: { provider: 'tinyfish', keys: {}, readerKey: '' } },
  })
  const out = mergeSyncData(local, remote)
  // The remote copy carries no credentials, so its default provider says
  // nothing about this device's key: keep pointing at the provider that has it.
  assert.equal(out.settings.search.provider, 'exa')
  assert.equal(out.settings.search.keys.exa, 'local-secret')
  assert.equal(out.settings.search.readerKey, 'local-reader')
})

test('a remote search copy that does carry keys still wins the provider choice', () => {
  const local = empty({ settings: { search: { provider: 'exa', keys: {}, readerProvider: 'builtin' } } })
  const remote = empty({ settings: { search: { provider: 'firecrawl', keys: { firecrawl: 'remote-secret' }, readerProvider: 'firecrawl' } } })
  const out = mergeSyncData(local, remote)
  assert.equal(out.settings.search.provider, 'firecrawl')
  assert.equal(out.settings.search.readerProvider, 'firecrawl')
  assert.equal(out.settings.search.keys.firecrawl, 'remote-secret')
})

test('adopting the other device keeps credentials that only exist here', () => {
  const local = empty({ settings: { search: { provider: 'exa', keys: { exa: 'local-secret' } } } })
  const remote = empty({ settings: { search: { provider: 'tinyfish', keys: {}, readerKey: '' }, themeMode: 'dark' } })
  const out = mergeSyncData(local, remote, 'remote')
  assert.equal(out.settings.themeMode, 'dark')
  assert.equal(out.settings.search.keys.exa, 'local-secret')
  assert.equal(out.settings.search.provider, 'exa')
})

test('adopting the other device keeps endpoint keys and MCP headers too', () => {
  const local = empty({
    settings: {
      eps: [{ id: 'e1', name: 'Mine', key: 'sk-local' }],
      mcps: [{ id: 'm1', headers: 'Bearer x' }],
    },
  })
  const remote = empty({
    settings: {
      eps: [{ id: 'e1', name: 'Renamed', key: '' }],
      mcps: [{ id: 'm1', headers: '' }],
    },
  })
  const out = mergeSyncData(local, remote, 'remote')
  assert.equal(out.settings.eps[0].name, 'Renamed')
  assert.equal(out.settings.eps[0].key, 'sk-local')
  assert.equal(out.settings.mcps[0].headers, 'Bearer x')
})

test('adopting the other device keeps share tokens that only exist here', () => {
  const local = empty({ settings: { shares: [{ id: 's1', chatId: 'c1', token: 'owner-secret' }] } })
  const remote = empty({ settings: { shares: [{ id: 's1', chatId: 'c1', token: '' }] } })
  const out = mergeSyncData(local, remote, 'remote')
  assert.equal(out.settings.shares[0].token, 'owner-secret')
})

test('adopting a remote project keeps extracted file text only this device has', () => {
  const local = empty({ settings: { projects: [{ id: 'p1', name: 'App', context: [{ id: 'f1', path: 'a.ts', text: 'const a = 1' }] }] } })
  const remote = empty({ settings: { projects: [{ id: 'p1', name: 'App renamed', context: [{ id: 'f1', path: 'a.ts', tokens: 12 }, { id: 'f2', path: 'b.ts' }] }] } })
  const out = mergeSyncData(local, remote, 'remote')
  assert.equal(out.settings.projects[0].name, 'App renamed')
  // File text never travels (shapeSyncData strips it); the local copy stays.
  assert.equal(out.settings.projects[0].context[0].text, 'const a = 1')
  assert.equal(out.settings.projects[0].context[1].text, undefined)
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

test('the newest endpoint model list wins so a deleted model does not return', () => {
  const ep = (models, modelsAt, name = 'Endpoint') => ({ id: 'e1', name, models, model: models[0] ?? '', modelsAt })
  const local = empty({ settings: { eps: [ep(['a'], 200, 'Mine')] } })
  const remote = empty({ settings: { eps: [ep(['a', 'b'], 100, 'Cloud')] } })

  const merged = mergeSyncData(local, remote)
  assert.deepEqual(merged.settings.eps[0].models, ['a'])
  assert.equal(merged.settings.eps[0].name, 'Mine')

  // The deletion also survives the initial "take the other device" link: the
  // adopted endpoint keeps the remote fields, but not the stale model row.
  const adopted = mergeSyncData(local, remote, 'remote')
  assert.deepEqual(adopted.settings.eps[0].models, ['a'])
  assert.equal(adopted.settings.eps[0].name, 'Cloud')

  // An edit made after the delete is a real re-add and must win.
  const readded = mergeSyncData(local, { ...remote, settings: { eps: [ep(['a', 'b'], 300, 'Cloud')] } })
  assert.deepEqual(readded.settings.eps[0].models, ['a', 'b'])

  // A legacy cloud copy has no stamp, so the local delete still wins.
  const legacy = mergeSyncData(local, { ...remote, settings: { eps: [{ ...ep(['a', 'b'], undefined, 'Cloud'), modelsAt: undefined }] } }, 'remote')
  assert.deepEqual(legacy.settings.eps[0].models, ['a'])
})

test('a newer cloud chat keeps local attempt logs for unchanged messages', () => {
  const log = [{ n: 'A', m: 'model', tin: 120, tout: 30, cost: 0.01, at: 1000 }]
  const local = empty({ chats: [{ id: 'c1', title: 'T', msgs: [
    { id: 'u1', r: 'user', t: 'hi', at: 900 },
    { id: 'a1', r: 'assistant', t: 'answer', at: 1000, log },
  ] }] })
  const remoteChat = (text = 'answer') => ({ id: 'c1', title: 'T', msgs: [
    { id: 'u1', r: 'user', t: 'hi', at: 900 },
    { id: 'a1', r: 'assistant', t: text, at: 1000 },
    { id: 'a2', r: 'assistant', t: 'later', at: 2000 },
  ] })

  const merged = mergeSyncData(local, empty({ chats: [remoteChat()] }))
  assert.equal(merged.chats[0].msgs[1].log, log)

  const adopted = mergeSyncData(local, empty({ chats: [remoteChat()] }), 'remote')
  assert.equal(adopted.chats[0].msgs[1].log, log)

  // A changed reply is a new answer; its old usage must not be attached to it.
  const changed = mergeSyncData(local, empty({ chats: [remoteChat('edited')] }))
  assert.equal('log' in changed.chats[0].msgs[1], false)
})

test('a model delete stamp beats a newer cloud list, and a re-add beats the stamp', () => {
  const ep = (models, modelsAt, drops) => ({ id: 'e1', name: 'Mine', models, model: models[0] ?? '', modelsAt, ...(drops ? { modelDrops: drops } : {}) })
  // "b" was deleted after the cloud copy was written, and the cloud copy was
  // edited later for something else: its list is newer but must not revive b.
  const local = empty({ settings: { eps: [ep(['a'], 200, { b: 250 })] } })
  const remote = empty({ settings: { eps: [{ id: 'e1', name: 'Cloud', models: ['a', 'b'], model: 'a', modelsAt: 300 }] } })

  const merged = mergeSyncData(local, remote)
  assert.deepEqual(merged.settings.eps[0].models, ['a'])
  assert.deepEqual(merged.settings.eps[0].modelDrops, { b: 250 })
  assert.deepEqual(mergeSyncData(local, remote, 'remote').settings.eps[0].models, ['a'])

  // A real re-add is stamped, so the row deliberately returns.
  const readd = empty({ settings: { eps: [{ ...ep(['a', 'b'], 400), modelAdds: { b: 260 } }] } })
  assert.deepEqual(mergeSyncData(readd, remote).settings.eps[0].models, ['a', 'b'])
})
