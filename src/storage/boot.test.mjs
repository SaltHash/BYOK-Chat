import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { hydrateDurable, blobIdFor, clearByokLocalKeys } from './boot.ts'
import { durableEraseAll, durableGetChats, durablePutChats, durableSetMeta, blobPut } from './durable.ts'
import { MAIN_BACKUP_KEY, planPersistShards, QUOTA_FLAG } from '../persistence.ts'

const originalStorage = globalThis.localStorage
const memoryStorage = () => {
  const values = new Map()
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key), key: index => [...values.keys()][index] ?? null, get length() { return values.size } }
}
const chat = (id, messages = 1) => ({ id, title: id, msgs: Array.from({ length: messages }, (_, i) => ({ id: `${id}-${i}`, r: 'user', t: `${id} ${i}` })) })
const putSharded = chats => {
  const plan = planPersistShards(JSON.stringify({ version: 22, state: { chats, workspaces: {}, chat: chats[0]?.id ?? '' } }), new Map())
  localStorage.setItem('byok.v1', plan.main)
  for (const write of plan.writes) localStorage.setItem(write.key, write.value)
}

/* Boot reports a recovery once per session, so each scenario that checks the
 * warning runs in its own process: the module-level message is sticky. */
const shardedPairs = chats => {
  const plan = planPersistShards(JSON.stringify({ version: 22, state: { chats, workspaces: {}, chat: chats[0]?.id ?? '' } }), new Map())
  return [['byok.v1', plan.main], ...plan.writes.map(w => [w.key, w.value])]
}
const bootInChild = (pairs, durableChats = null, backups = null) => {
  const script = `
    const values = new Map(${JSON.stringify(pairs)})
    globalThis.localStorage = { getItem: k => values.has(k) ? values.get(k) : null, setItem: (k, v) => { values.set(k, String(v)) }, removeItem: k => { values.delete(k) }, key: i => [...values.keys()][i] ?? null, get length() { return values.size } }
    const { hydrateDurable } = await import('./src/storage/boot.ts')
    ${durableChats ? `const { durablePutChats, durableSetMeta } = await import('./src/storage/durable.ts'); await durablePutChats(${JSON.stringify(durableChats)}); await durableSetMeta({ migratedAt: 1 })` : ''}
    ${backups ? `const d = await import('./src/storage/durable.ts'); for (const b of ${JSON.stringify(backups)}) await d.durablePutBackup(b)` : ''}
    let patch = {}
    await hydrateDurable(p => { patch = { ...patch, ...p } })
    const { getStorageWarning } = await import('./src/persistence.ts')
    console.log(JSON.stringify({ ids: (patch.chats ?? []).map(c => c.id), patched: 'chats' in patch, warning: getStorageWarning(), themeMode: patch.themeMode ?? null }))
  `
  const result = spawnSync(process.execPath, ['--import', './tests/register-loader.mjs', '--input-type=module', '-e', script], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}

test('erase clears every app key and leaves unrelated origin keys alone', () => {
  globalThis.localStorage = memoryStorage()
  try {
    for (const key of [
      'byok.v1', 'byok.v1:backup', 'byok.v1:chat:a', 'byok.v1:usage', 'byok.vault.v1',
      'byok.sync.conflicts', 'byok.sync.token', 'byok.backup.auto', 'byok.gist.token', 'byok:chunk-reloads',
    ]) localStorage.setItem(key, 'x')
    localStorage.setItem('vite:dep', 'keep')
    localStorage.setItem('other-app', 'keep')
    assert.equal(clearByokLocalKeys(), 10)
    const left = []
    for (let i = 0; i < localStorage.length; i++) left.push(localStorage.key(i))
    assert.deepEqual(left.sort(), ['other-app', 'vite:dep'])
  } finally { globalThis.localStorage = originalStorage }
})

test('a healthy sharded store boots without asking for a backup', () => {
  const out = bootInChild(shardedPairs([chat('a'), chat('b')]))
  assert.equal(out.warning, '')
  assert.equal(out.patched, false)
})

test('a malformed chat index is rebuilt silently: no data was lost', () => {
  const pairs = shardedPairs([chat('a'), chat('b')])
  const main = JSON.parse(pairs[0][1])
  main.state.__byokChatIds = 'bad-index'
  const out = bootInChild([['byok.v1', JSON.stringify(main)], ...pairs.slice(1)])
  assert.deepEqual(out.ids, ['a', 'b'])
  assert.equal(out.warning, '')
})

test('a missing row nothing can restore is reported as lost data', () => {
  const pairs = shardedPairs([chat('kept'), chat('missing')]).filter(([key]) => key !== 'byok.v1:chat:missing')
  const out = bootInChild(pairs)
  assert.deepEqual(out.ids, ['kept'])
  assert.match(out.warning, /could not be read/)
})

test('an unreadable main record is reported: settings went with it', () => {
  const out = bootInChild([['byok.v1', '{broken'], ...shardedPairs([chat('a')]).slice(1)])
  assert.deepEqual(out.ids, ['a'])
  assert.match(out.warning, /could not be read/)
})

test('durable hydration reconciles sharded storage without resurrecting deleted chats', async () => {
  globalThis.localStorage = memoryStorage()
  try {
    await durableEraseAll()
    const local = [chat('kept')]
    putSharded(local)
    await durablePutChats([chat('kept'), chat('deleted', 3)])
    // Missing migration metadata must not overwrite the existing mirror.
    let patch = {}
    await hydrateDurable(p => { patch = p })
    assert.equal(patch.chats, undefined)
    assert.deepEqual((await durableGetChats()).map(c => c.id), ['kept', 'deleted'])

    // Quota recovery must not restore a chat absent from the local index.
    localStorage.setItem(QUOTA_FLAG, '1')
    patch = {}
    await hydrateDurable(p => { patch = p })
    assert.deepEqual(patch.chats.map(c => c.id), ['kept'])
  } finally { await durableEraseAll(); globalThis.localStorage = originalStorage }
})

test('missing local shards boot with the remaining rows when no durable copy exists', async () => {
  globalThis.localStorage = memoryStorage()
  try {
    await durableEraseAll()
    putSharded([chat('kept'), chat('missing')])
    localStorage.removeItem('byok.v1:chat:missing')
    await durableSetMeta({ migratedAt: 1 })
    let patch = {}
    await hydrateDurable(p => { patch = { ...patch, ...p } })
    assert.deepEqual(patch.chats.map(c => c.id), ['kept'])
  } finally { await durableEraseAll(); globalThis.localStorage = originalStorage }
})

test('quota recovery takes a same-count durable edit over the stale local shard', async () => {
  globalThis.localStorage = memoryStorage()
  try {
    await durableEraseAll()
    putSharded([{ id: 'a', title: 'a', msgs: [{ id: 'a-0', r: 'user', t: 'LOCAL STALE' }] }])
    await durablePutChats([{ id: 'a', title: 'a', msgs: [{ id: 'a-0', r: 'user', t: 'DURABLE NEW' }] }])
    await durableSetMeta({ migratedAt: 1 })
    localStorage.setItem(QUOTA_FLAG, '1')
    let patch = {}
    await hydrateDurable(p => { patch = { ...patch, ...p } })
    assert.equal(patch.chats?.[0]?.msgs?.[0]?.t, 'DURABLE NEW')
  } finally { await durableEraseAll(); globalThis.localStorage = originalStorage }
})

test('an unreadable snapshot with no recoverable rows still boots', async () => {
  globalThis.localStorage = memoryStorage()
  try {
    await durableEraseAll()
    localStorage.setItem('byok.v1', '{broken')
    let patch = {}
    await hydrateDurable(p => { patch = { ...patch, ...p } })
    assert.deepEqual(patch.chats, [])
    assert.equal(localStorage.getItem('byok.v1'), '{broken')
  } finally { await durableEraseAll(); globalThis.localStorage = originalStorage }
})

test('a missing local snapshot falls back to durable chats', async () => {
  globalThis.localStorage = memoryStorage()
  try {
    await durableEraseAll()
    await durablePutChats([chat('recover')])
    await durableSetMeta({ migratedAt: 1 })
    let patch = {}
    await hydrateDurable(p => { patch = p })
    assert.deepEqual(patch.chats.map(c => c.id), ['recover'])
  } finally { await durableEraseAll(); globalThis.localStorage = originalStorage }
})

test('an unreadable main record recovers settings from its mirror without a backup prompt', () => {
  const pairs = shardedPairs([chat('a')])
  const main = JSON.parse(pairs[0][1])
  main.state.themeMode = 'dark'
  const out = bootInChild([['byok.v1', '{broken'], [MAIN_BACKUP_KEY, JSON.stringify(main)], ...pairs.slice(1)])
  assert.deepEqual(out.ids, ['a'])
  assert.equal(out.warning, '')
  assert.equal(out.themeMode, 'dark')
})

test('a missing main record recovers from its mirror and keeps every valid row', () => {
  const pairs = shardedPairs([chat('a')])
  const main = JSON.parse(pairs[0][1])
  main.state.themeMode = 'light'
  const out = bootInChild([[MAIN_BACKUP_KEY, JSON.stringify(main)], ...pairs.slice(1)])
  assert.deepEqual(out.ids, ['a'])
  assert.equal(out.warning, '')
  assert.equal(out.themeMode, 'light')
})

test('a missing row is restored from a local backup without resurrecting deleted chats', () => {
  const pairs = shardedPairs([chat('kept'), chat('missing')]).filter(([key]) => key !== 'byok.v1:chat:missing')
  const backup = { id: 'backup-1', at: 1, bytes: 1, json: JSON.stringify({ chats: [chat('missing'), chat('deleted')], themeMode: 'dark' }) }
  const out = bootInChild(pairs, null, [backup])
  assert.deepEqual(out.ids, ['kept', 'missing'])
  assert.equal(out.warning, '')
})

test('settings are restored from a local backup when the main record has no mirror', () => {
  const pairs = shardedPairs([chat('a')])
  const backup = { id: 'backup-1', at: 1, bytes: 1, json: JSON.stringify({ chats: [chat('a')], themeMode: 'dark' }) }
  const out = bootInChild([['byok.v1', '{broken'], ...pairs.slice(1)], null, [backup])
  assert.deepEqual(out.ids, ['a'])
  assert.equal(out.warning, '')
  assert.equal(out.themeMode, 'dark')
})

