import test from 'node:test'
import assert from 'node:assert/strict'

const m = await import('./memory.ts')
const prefs = (patch = {}) => ({ ...m.DEFAULT_MEMORY_PREFS, enabled: true, ...patch })

test('memory is gated off for temporary chats unless the user opted in', () => {
  assert.equal(m.memoryEnabledFor(prefs(), true, false), true)
  assert.equal(m.memoryEnabledFor(prefs({ tempChats: false }), true, true), false)
  assert.equal(m.memoryEnabledFor(prefs(), true, true), true)
  assert.equal(m.memoryEnabledFor(prefs(), false, false), false)
  assert.equal(m.memoryEnabledFor(prefs({ enabled: false }), true, false), false)
})

test('search ranks relevant memories first and caps the result', () => {
  const memories = [
    { id: 'a', text: 'Prefers TypeScript and React', category: 'Programming interests' },
    { id: 'b', text: 'Vegetarian diet with no nuts', category: 'Dietary restrictions' },
    { id: 'c', text: 'Lives in Kyoto', category: 'Location' },
  ]
  assert.equal(m.searchMemories(memories, 'typescript react')[0].id, 'a')
  assert.equal(m.searchMemories(memories, 'typescript react', 1).length, 1)
  assert.equal(m.searchMemories(memories, '').length, 3)
})
