import test from 'node:test'
import assert from 'node:assert/strict'

const { eraseLocalAppStorage, isAppStorageKey } = await import('./eraseLocal.ts')

function memoryStorage(keys, opts = {}) {
  const values = new Map(keys.map((k) => [k, 'value']))
  return {
    values,
    get length() { return values.size },
    key: (i) => [...values.keys()][i] ?? null,
    removeItem: (k) => {
      if (opts.failOn === k) throw Error('blocked')
      values.delete(k)
    },
  }
}

test('erase removes every app key, including usage, conflicts, vault and sync flags, and leaves other apps alone', () => {
  const appKeys = [
    'byok.v1',
    'byok.v1:chat:c1',
    'byok.v1:quota-full',
    'byok.v1:backup',
    'byok.v1:usage',
    'byok.vault.v1',
    'byok.sync.token',
    'byok.sync.conflicts',
    'byok.sync.rewrite',
    'byok.backup.last',
    'byok:model-discovery:v1',
  ]
  const storage = memoryStorage([...appKeys, 'other-app', 'theme-draft'])
  const removed = eraseLocalAppStorage(storage)
  assert.deepEqual([...removed].sort(), [...appKeys].sort())
  assert.deepEqual([...storage.values.keys()].sort(), ['other-app', 'theme-draft'])
})

test('erase keeps going when one key removal fails and never throws on blocked storage', () => {
  const storage = memoryStorage(['byok.v1', 'byok.v1:usage', 'byok.sync.conflicts'], { failOn: 'byok.v1:usage' })
  const removed = eraseLocalAppStorage(storage)
  assert.deepEqual(removed.sort(), ['byok.sync.conflicts', 'byok.v1'].sort())
  assert.equal(storage.values.has('byok.v1:usage'), true)

  const blocked = {
    get length() { throw Error('blocked') },
    key: () => null,
    removeItem: () => { throw Error('blocked') },
  }
  assert.deepEqual(eraseLocalAppStorage(blocked), [])
})

test('the key test matches app prefixes only', () => {
  assert.equal(isAppStorageKey('byok.v1'), true)
  assert.equal(isAppStorageKey('byok.sync.token'), true)
  assert.equal(isAppStorageKey('byok:model-discovery:v1'), true)
  assert.equal(isAppStorageKey('byok'), false)
  assert.equal(isAppStorageKey('other.byok.v1'), false)
})
