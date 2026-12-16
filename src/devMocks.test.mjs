import test from 'node:test'
import assert from 'node:assert/strict'

const { isLocalMockEndpoint, LOCAL_MOCK_ENDPOINT_ID } = await import('./devMocks.ts')
const realLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
const setLocation = (value) => Object.defineProperty(globalThis, 'location', { configurable: true, value })

test.afterEach(() => {
  if (realLocation) Object.defineProperty(globalThis, 'location', realLocation)
  else delete globalThis.location
})

test('only this app\'s own mock path counts as the local mock endpoint', () => {
  setLocation({ origin: 'http://localhost:5173', hostname: 'localhost' })
  assert.equal(isLocalMockEndpoint({ id: LOCAL_MOCK_ENDPOINT_ID }), true)
  assert.equal(isLocalMockEndpoint({ url: 'http://localhost:5173/api/mock' }), true)
  assert.equal(isLocalMockEndpoint({ url: '/api/mock' }), true)
  assert.equal(isLocalMockEndpoint({ url: 'https://gateway.example/api/mock' }), false, 'a remote endpoint with the same path is not the local mock')
  setLocation({ origin: 'https://app.example', hostname: 'app.example' })
  assert.equal(isLocalMockEndpoint({ url: 'https://app.example/api/mock' }), false, 'the mock is not exposed on a public deployment')
  delete globalThis.location
  assert.equal(isLocalMockEndpoint({ url: 'http://localhost/api/mock' }), true)
  assert.equal(isLocalMockEndpoint({ url: 'https://gateway.example/api/mock' }), false)
})
