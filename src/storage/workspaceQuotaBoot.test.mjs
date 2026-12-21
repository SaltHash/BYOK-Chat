import test from 'node:test'
import assert from 'node:assert/strict'
import { hydrateDurable } from './boot.ts'
import { durableEraseAll, durablePutChats, durablePutWorkspaces, durableSetMeta } from './durable.ts'
import { planPersistShards, QUOTA_FLAG } from '../persistence.ts'

const originalStorage = globalThis.localStorage
const memoryStorage = () => {
  const values = new Map()
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key), key: index => [...values.keys()][index] ?? null, get length() { return values.size } }
}

test('quota boot restores full workspace history from durable while keeping a newer local revision', async () => {
  globalThis.localStorage = memoryStorage()
  try {
    await durableEraseAll()
    const localWorkspaces = {
      w1: {
        id: 'w1', name: 'Renamed locally',
        revisions: [
          { id: 'r2', name: 'two', msgId: 'm2', files: [{ path: 'a.js', language: 'js', content: 'short local' }], createdAt: 2 },
          { id: 'r3', name: 'three', msgId: 'm3', files: [{ path: 'a.js', language: 'js', content: 'newer local edit' }], createdAt: 4 },
        ],
      },
    }
    const durableWorkspaces = {
      w1: {
        id: 'w1', name: 'Old name',
        revisions: [
          { id: 'r1', name: 'one', msgId: 'm1', files: [{ path: 'a.js', language: 'js', content: 'old history' }], createdAt: 1 },
          { id: 'r2', name: 'two', msgId: 'm2', files: [{ path: 'a.js', language: 'js', content: 'full durable body' }], createdAt: 2 },
          { id: 'r3', name: 'three', msgId: 'm3', files: [{ path: 'a.js', language: 'js', content: 'old durable r3' }], createdAt: 3 },
        ],
      },
    }
    const chats = [{ id: 'c', title: 'c', msgs: [{ id: 'c-0', r: 'user', t: 'hi' }] }]
    const plan = planPersistShards(JSON.stringify({ version: 40, state: { chats, workspaces: localWorkspaces } }), new Map())
    localStorage.setItem('byok.v1', plan.main)
    for (const write of plan.writes) localStorage.setItem(write.key, write.value)
    localStorage.setItem(QUOTA_FLAG, '1')
    await durablePutChats([])
    await durablePutWorkspaces(durableWorkspaces)
    await durableSetMeta({ migratedAt: 1 })
    let patch = {}
    await hydrateDurable(p => { patch = { ...patch, ...p } })
    const ws = patch.workspaces?.w1
    assert.ok(ws, 'boot restored workspaces from durable')
    assert.deepEqual(ws.revisions.map(r => r.id), ['r1', 'r2', 'r3'])
    assert.equal(ws.name, 'Renamed locally')
    assert.equal(ws.revisions[1].files[0].content, 'full durable body')
    assert.equal(ws.revisions[2].files[0].content, 'newer local edit')
  } finally {
    await durableEraseAll()
    globalThis.localStorage = originalStorage
  }
})
