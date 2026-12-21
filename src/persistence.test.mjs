import test from 'node:test'
import assert from 'node:assert/strict'

const { pruneChatForPersist, planPersistShards, joinPersistShards, compactChatForQuota, CHAT_SHARD_PREFIX } = await import('./persistence.ts')
const chat = (id, t) => ({ id, title: id, msgs: [{ id: `${id}-1`, r: 'user', t }] })
const persist = (chats) => JSON.stringify({ version: 22, state: { prefs: { showBy: true }, chats } })

test('chats shard per-chat, reassemble exactly, rewrite only the changed one, delete removed ones', () => {
  const prev = new Map()
  const plan = planPersistShards(persist([chat('a', 'one'), chat('b', 'two')]), prev)
  assert.equal(plan.writes.length, 2)
  for (const w of plan.writes) prev.set(w.key, w.value)
  assert.equal(JSON.parse(plan.main).state.chats.length, 0)
  assert.deepEqual(JSON.parse(plan.main).state.__byokChatIds, ['a', 'b'])

  const joined = JSON.parse(joinPersistShards(plan.main, (k) => prev.get(k) ?? null))
  assert.deepEqual(joined.state.chats.map((c) => c.id), ['a', 'b'])
  assert.equal(joined.state.prefs.showBy, true); assert.equal(joined.version, 22)

  const second = planPersistShards(persist([chat('a', 'one'), chat('b', 'two changed')]), prev)
  assert.deepEqual(second.writes.map((w) => w.key), [`${CHAT_SHARD_PREFIX}b`], 'only the changed chat is rewritten')
  assert.deepEqual(planPersistShards(persist([chat('a', 'one')]), prev).deletes, [`${CHAT_SHARD_PREFIX}b`])
})

test('prune keeps handoff and real messages, drops empty placeholders and attachment bytes', () => {
  const compact = { text: 'memo', through: 'a1', at: 1, messages: 2, tokens: 3, before: 40 }
  const out = pruneChatForPersist({
    compact,
    msgs: [
      { id: 'u1', r: 'user', t: 'see file', att: [{ name: 'a.pdf', kind: 'pdf', size: '2 KB', mime: 'application/pdf', source: 'upload', pages: 3, data: 'BASE64BYTES', text: 'extracted', modelName: 'file-3.pdf', truncated: true, chars: 48000 }] },
      { id: 'a1', r: 'assistant', t: '' },
      { id: 'a2', r: 'assistant', t: '', err: true },
      { id: 'a3', r: 'assistant', t: '', research: { id: 'r' } },
      { id: 'a4', r: 'assistant', t: 'answer', sys: 'SYSTEM', full: 'BODY', log: [{ n: 'model', ms: 900, cost: 0.002, err: 'boom', detail: 'd'.repeat(5000) }] },
    ],
  })
  assert.deepEqual(out.compact, compact)
  assert.deepEqual(out.msgs.map((m) => m.id), ['u1', 'a2', 'a3', 'a4'])
  assert.deepEqual(out.msgs[0].att, [{ name: 'a.pdf', kind: 'pdf', size: '2 KB', mime: 'application/pdf', source: 'upload', pages: 3, modelName: 'file-3.pdf', truncated: true, chars: 48000 }])
  const [ans] = [out.msgs[3]]
  assert.equal('sys' in ans, false); assert.equal('full' in ans, false)
  assert.equal(ans.log[0].err, 'boom'); assert.equal(ans.log[0].cost, 0.002)
  assert.equal(ans.log[0].detail.length, 2001, 'saved log detail is capped; the live copy is untouched')
})

test('quota compaction keeps the newest visible messages and drops regenerable payloads', () => {
  const c = { id: 'a', msgs: Array.from({ length: 120 }, (_, i) => ({ id: `m${i}`, r: 'user', t: `t${i}`, toolRounds: [{ calls: [] }], log: [{ n: 'x' }] })) }
  const small = compactChatForQuota(c, 80)
  assert.equal(small.msgs.length, 80); assert.equal(small.msgs[0].t, 't40')
  assert.equal('toolRounds' in small.msgs[0], false); assert.equal('log' in small.msgs[0], false)
})

// Storage-tier behaviour that needs a fresh module registry runs as a child
// process so the coalesced writer starts clean.
const child = async (script) => {
  const { spawnSync } = await import('node:child_process')
  const result = spawnSync(process.execPath, ['--import', './tests/register-loader.mjs', '--input-type=module', '-e', script], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
}
const shim = `
  globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
  const values = new Map([['byok.v1', 'original']]); let failKey = '';
  globalThis.localStorage = {
    getItem: k => values.get(k) ?? null,
    setItem: (k, v) => { if (k === failKey) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e } values.set(k, String(v)) },
    removeItem: k => values.delete(k), key: i => [...values.keys()][i] ?? null, get length() { return values.size } };
  const { persistStorage, allowPersistWritesAfterBoot } = await import('./src/persistence.ts');
`

test('boot blocks queued writes until recovery completes', async () => {
  await child(shim + `
    persistStorage.setItem('byok.v1', { version: 22, state: { chats: [] } }); persistStorage.flush();
    if (values.get('byok.v1') !== 'original') throw Error('boot overwrote original');
    allowPersistWritesAfterBoot();
    persistStorage.setItem('byok.v1', { version: 22, state: { chats: [] } }); persistStorage.flush();
    if (!JSON.parse(values.get('byok.v1')).state.__byokSharded) throw Error('write did not resume');`)
})

test('a failed rewrite still drops deleted rows; a failed index write deletes nothing', async () => {
  await child(shim + `
    allowPersistWritesAfterBoot();
    const chat = (id, t = 'hi') => ({ id, msgs: [{ id: id + '-m', r: 'user', t }] });
    const write = chats => { persistStorage.setItem('byok.v1', { version: 27, state: { chats } }); persistStorage.flush() };
    const ids = () => JSON.parse(values.get('byok.v1')).state.__byokChatIds;
    write([chat('a'), chat('b')]);
    failKey = 'byok.v1:chat:a'; write([chat('a', 'newer')]); failKey = '';
    if (values.has('byok.v1:chat:b')) throw Error('deleted chat left an orphaned row');
    if (!values.has('byok.v1:chat:a')) throw Error('previous row was lost when its rewrite failed');
    write([chat('a', 'newer'), chat('c')]);
    failKey = 'byok.v1'; write([chat('a', 'newer')]); failKey = '';
    if (!values.has('byok.v1:chat:c')) throw Error('row deleted while the stored index still listed it');
    if (JSON.stringify(ids()) !== '["a","c"]') throw Error('failed index write changed the stored index');`)
})

test('a settings-only change writes the main record immediately and leaves chat rows alone', async () => {
  await child(shim + `
    allowPersistWritesAfterBoot();
    const chats = [{ id: 'a', msgs: [{ id: 'm', r: 'user', t: 'hi' }] }];
    const workspaces = {};
    persistStorage.setItem('byok.v1', { version: 26, state: { prefs: { showBy: true }, chats, workspaces } });
    persistStorage.flush();
    const shard = values.get('byok.v1:chat:a');
    persistStorage.setItem('byok.v1', { version: 26, state: { prefs: { showBy: false }, chats, workspaces } });
    if (JSON.parse(values.get('byok.v1')).state.prefs.showBy !== false) throw Error('settings were not written immediately');
    if (values.get('byok.v1:chat:a') !== shard) throw Error('chat row was rewritten for a settings change');
    if (persistStorage.hasPending()) throw Error('settings write waited for the coalescing window');
    if (values.get('byok.v1:backup') !== values.get('byok.v1')) throw Error('main record mirror was not updated');`)
})

test('a new chat row that cannot be written is kept out of the index and in the main record', async () => {
  await child(shim + `
    allowPersistWritesAfterBoot();
    const chat = (id, t = 'hi') => ({ id, msgs: [{ id: id + '-m', r: 'user', t }] });
    const write = chats => { persistStorage.setItem('byok.v1', { version: 27, state: { chats } }); persistStorage.flush() };
    write([chat('old')]);
    failKey = 'byok.v1:chat:new'; write([chat('old'), chat('new')]); failKey = '';
    const mainRaw = values.get('byok.v1');
    const main = JSON.parse(mainRaw).state;
    if (main.__byokChatIds.includes('new')) throw Error('index names a row that was not written');
    if (!Array.isArray(main.chats) || !main.chats.some(c => c.id === 'new')) throw Error('unwritten chat was not embedded in the main record');
    const { joinPersistShards } = await import('./src/persistence.ts');
    const joined = JSON.parse(joinPersistShards(mainRaw, k => values.get(k) ?? null));
    if (!joined.state.chats.some(c => c.id === 'new')) throw Error('chat did not survive reassembly');
    if (values.get('byok.v1:backup') !== mainRaw) throw Error('main record mirror was not updated');
    persistStorage.removeItem('byok.v1');
    if (values.has('byok.v1:backup')) throw Error('main record mirror survived clear');`)
})

test('the first save after boot persists recovered chats instead of reusing a damaged index', async () => {
  await child(shim + `
    const chat = (id) => ({ id, msgs: [{ id: id + '-m', r: 'user', t: 'hi ' + id }] });
    values.set('byok.v1:chat:a', JSON.stringify(chat('a')));
    values.set('byok.v1:chat:b', JSON.stringify(chat('b')));
    values.set('byok.v1', JSON.stringify({ version: 40, state: { prefs: { showBy: true }, __byokSharded: true, __byokChatIds: 'bad-index', chats: [] } }));
    const recovered = { version: 40, state: { prefs: { showBy: true }, chats: [chat('a'), chat('b')], workspaces: {} } };
    persistStorage.setItem('byok.v1', recovered);
    persistStorage.flush();
    allowPersistWritesAfterBoot();
    persistStorage.setItem('byok.v1', { version: 40, state: { prefs: { showBy: true }, chats: recovered.state.chats, workspaces: recovered.state.workspaces } });
    persistStorage.flush();
    const mainRaw = values.get('byok.v1');
    const main = JSON.parse(mainRaw).state;
    if (JSON.stringify(main.__byokChatIds) !== '["a","b"]') throw Error('repaired index was not saved: ' + mainRaw);
    const { joinPersistShards } = await import('./src/persistence.ts');
    const joined = JSON.parse(joinPersistShards(mainRaw, k => values.get(k) ?? null));
    if (joined.state.chats.map(c => c.id).join(',') !== 'a,b') throw Error('recovered chats were lost on next load');`)
})

test('a quota-full main record compacts workspace history instead of losing the save', async () => {
  await child(`
    globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
    const values = new Map(); const cap = 150000;
    const total = () => [...values].reduce((n, [k, v]) => n + k.length + String(v).length, 0);
    globalThis.localStorage = {
      getItem: k => values.has(k) ? values.get(k) : null,
      setItem: (k, v) => {
        const old = values.has(k) ? k.length + String(values.get(k)).length : 0;
        if (total() - old + k.length + String(v).length > cap) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e }
        values.set(k, String(v));
      },
      removeItem: k => { values.delete(k) },
      key: i => [...values.keys()][i] ?? null,
      get length() { return values.size },
    };
    const { persistStorage, allowPersistWritesAfterBoot } = await import('./src/persistence.ts');
    allowPersistWritesAfterBoot();
    const big = 'x'.repeat(200000);
    const workspaces = { w1: { id: 'w1', name: 'Big', revisions: Array.from({ length: 5 }, (_, i) => ({
      id: 'r' + i, name: 'v' + i, msgId: 'm' + i, files: [{ path: 'a.js', language: 'js', content: big }], createdAt: i,
    })) } };
    const chats = [{ id: 'c', msgs: [{ id: 'm', r: 'user', t: 'hi' }] }];
    persistStorage.setItem('byok.v1', { version: 40, state: { prefs: {}, chats, workspaces } });
    persistStorage.flush();
    const mainRaw = values.get('byok.v1');
    if (!mainRaw) throw Error('main record not written');
    const main = JSON.parse(mainRaw).state;
    if (!main.__byokChatIds.includes('c')) throw Error('chat index lost under quota');
    const ws = main.workspaces.w1;
    if (!ws || ws.revisions.length !== 2) throw Error('workspace history was not compacted');
    if (!ws.revisions[1].files[0].truncated) throw Error('capped workspace file was not marked truncated');
    if (values.get('byok.v1:backup') !== mainRaw) throw Error('main record mirror was not compacted');
    if (values.get('byok.v1:quota-full') == null) throw Error('quota flag was not kept for boot restore');
    const { joinPersistShards } = await import('./src/persistence.ts');
    const joined = JSON.parse(joinPersistShards(mainRaw, k => values.get(k) ?? null));
    if (!joined.state.chats.some(c => c.id === 'c')) throw Error('chat missing after reassembly');
  `)
})
