import test from 'node:test'
import assert from 'node:assert/strict'

const { buildStreamRequest, usesMaxCompletionTokens } = await import('./streamRequest.ts')

const ep = { id: 'e', name: 'E', type: 'openai', url: 'https://provider.example/v1', key: 'k', model: 'm', on: true }

test('the OpenAI-compatible request honors the output cap like Anthropic does', () => {
  const capped = buildStreamRequest(ep, '', [{ role: 'user', content: 'hi' }], [], { cap: 24 }).body
  assert.equal(capped.max_tokens, 24)
  const both = buildStreamRequest(ep, '', [{ role: 'user', content: 'hi' }], [], { max: 4096, cap: 24 }).body
  assert.equal(both.max_tokens, 4096, 'an explicit max wins over the helper cap')
  const an = buildStreamRequest({ ...ep, type: 'anthropic' }, '', [{ role: 'user', content: 'hi' }], [], { cap: 24 }).body
  assert.equal(an.max_tokens, 24)
})

test('OpenAI reasoning/GPT-5 models and published params use max_completion_tokens', () => {
  const o3 = buildStreamRequest({ ...ep, url: 'https://api.openai.com/v1', model: 'o3-mini' }, '', [{ role: 'user', content: 'hi' }], [], { max: 2048 }).body
  assert.equal(o3.max_completion_tokens, 2048)
  assert.equal(o3.max_tokens, undefined)

  const gpt5 = buildStreamRequest({ ...ep, url: 'https://api.openai.com/v1', model: 'gpt-5-mini' }, '', [{ role: 'user', content: 'hi' }], [], { cap: 128 }).body
  assert.equal(gpt5.max_completion_tokens, 128)
  assert.equal(gpt5.max_tokens, undefined)

  const published = buildStreamRequest({ ...ep, modelParams: { m: ['max_completion_tokens'] } }, '', [{ role: 'user', content: 'hi' }], [], { max: 512 }).body
  assert.equal(published.max_completion_tokens, 512)
  assert.equal(published.max_tokens, undefined)

  assert.equal(usesMaxCompletionTokens('https://api.openai.com/v1', 'gpt-5.1'), true)
  assert.equal(usesMaxCompletionTokens('https://api.openai.com/v1', 'gpt-4.1'), false)
})

test('Anthropic defaults max_tokens sensibly and caches multi-turn history without mutating input', () => {
  const anEp = {
    ...ep,
    type: 'anthropic',
    url: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-4-5',
    modelEfforts: { 'claude-sonnet-4-5': ['low', 'medium', 'high'] },
    modelEffortSource: { 'claude-sonnet-4-5': 'auto' },
  }
  const normal = buildStreamRequest(anEp, 'sys', [{ role: 'user', content: 'hi' }]).body
  assert.equal(normal.max_tokens, 8192)
  assert.equal(normal.messages[0].content, 'hi', 'single-turn history does not add a history cache breakpoint')

  const thinking = buildStreamRequest(anEp, 'sys', [{ role: 'user', content: 'hi' }], [], { effort: 'high' }).body
  assert.equal(thinking.max_tokens, 16384)

  const msgs = [
    { role: 'user', content: 'First question' },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: 'First answer' }] },
    { role: 'user', content: 'Follow up' },
  ]
  const multi = buildStreamRequest(anEp, 'sys', msgs).body
  assert.deepEqual(multi.messages[1].content[1].cache_control, { type: 'ephemeral' })
  assert.equal(multi.messages[1].content[0].cache_control, undefined, 'thinking blocks are skipped for cache_control')
  assert.equal(msgs[1].content[1].cache_control, undefined, 'caller message array is not mutated')
})

test('Anthropic requests keep the documented top_p setting, unless thinking replaces it', () => {
  const anEp = {
    ...ep,
    type: 'anthropic',
    url: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-4-5',
    modelEfforts: { 'claude-sonnet-4-5': ['low', 'medium', 'high'] },
    modelEffortSource: { 'claude-sonnet-4-5': 'auto' },
  }
  // The Top p control is shared by both provider shapes; the Anthropic
  // request used to drop it while the OpenAI-compatible request sent it.
  const sampling = buildStreamRequest(anEp, '', [{ role: 'user', content: 'hi' }], [], { temp: 0.4, topp: 0.85 }).body
  assert.equal(sampling.temperature, 0.4)
  assert.equal(sampling.top_p, 0.85)
  // A published parameter list that omits top_p still gates it off.
  const gated = buildStreamRequest({ ...anEp, modelParams: { 'claude-sonnet-4-5': ['temperature'] } }, '', [{ role: 'user', content: 'hi' }], [], { topp: 0.85 }).body
  assert.equal(gated.top_p, undefined)
  assert.equal(gated.temperature, undefined)
  // Adaptive thinking rejects temperature/top_p together, so both stay off.
  const thinking = buildStreamRequest(anEp, '', [{ role: 'user', content: 'hi' }], [], { temp: 0.4, topp: 0.85, effort: 'high' }).body
  assert.equal(thinking.temperature, undefined)
  assert.equal(thinking.top_p, undefined)
})
