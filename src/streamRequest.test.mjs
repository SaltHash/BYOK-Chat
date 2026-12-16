import test from 'node:test'
import assert from 'node:assert/strict'

const { buildStreamRequest } = await import('./streamRequest.ts')

const ep = { id: 'e', name: 'E', type: 'openai', url: 'https://provider.example/v1', key: 'k', model: 'm', on: true }

test('the OpenAI-compatible request honors the output cap like Anthropic does', () => {
  const capped = buildStreamRequest(ep, '', [{ role: 'user', content: 'hi' }], [], { cap: 24 }).body
  assert.equal(capped.max_tokens, 24)
  const both = buildStreamRequest(ep, '', [{ role: 'user', content: 'hi' }], [], { max: 4096, cap: 24 }).body
  assert.equal(both.max_tokens, 4096, 'an explicit max wins over the helper cap')
  const an = buildStreamRequest({ ...ep, type: 'anthropic' }, '', [{ role: 'user', content: 'hi' }], [], { cap: 24 }).body
  assert.equal(an.max_tokens, 24)
})
