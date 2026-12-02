import test from 'node:test'
import assert from 'node:assert/strict'

const { utf8Bytes, jsonBytes } = await import('./bytes.ts')

test('utf8Bytes counts bytes, not UTF-16 units', () => {
  assert.equal(utf8Bytes(''), 0)
  assert.equal(utf8Bytes('abc'), 3)
  assert.equal(utf8Bytes('é'), 2)
  assert.equal(utf8Bytes('漢字'), 6)
  assert.equal(utf8Bytes('🙂'), 4)
})

test('jsonBytes matches a direct encoding of the JSON text', () => {
  const value = { t: '漢字 and 🙂', n: 3 }
  assert.equal(jsonBytes(value), new TextEncoder().encode(JSON.stringify(value)).length)
  assert.equal(jsonBytes('x'), 3) // JSON string includes the quotes
})
