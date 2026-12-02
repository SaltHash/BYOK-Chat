import test from 'node:test'
import assert from 'node:assert/strict'

const { uid } = await import('./uid.ts')

test('uid is eight lowercase base36 characters and does not repeat', () => {
  const seen = new Set()
  for (let i = 0; i < 5000; i++) {
    const id = uid()
    assert.match(id, /^[0-9a-z]{8}$/)
    seen.add(id)
  }
  assert.equal(seen.size, 5000)
})

test('uid still yields a well-formed id without Web Crypto', () => {
  for (let i = 0; i < 100; i++) assert.match(uid(null), /^[0-9a-z]{8}$/)
})
