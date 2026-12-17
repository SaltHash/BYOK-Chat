import test from 'node:test'
import assert from 'node:assert/strict'

const { parseModelProviders, fetchModelProviders } = await import('./catalog.ts')
const { buildStreamRequest } = await import('./streamRequest.ts')
const jsonResponse = (value) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })
const orEp = { id: 'e1', name: 'OR', type: 'openai', url: 'https://openrouter.ai/api/v1', key: 'k', model: 'anthropic/claude-sonnet-4.5', on: true }

test('parseModelProviders normalizes pricing and tiers, omitting invalid numbers', () => {
  const providers = parseModelProviders({ data: { endpoints: [
    { provider_name: 'Amazon Bedrock', tag: 'amazon-bedrock', context_length: 200000, pricing: { prompt: '0.000003', completion: '0.000015', input_cache_read: '0.0000003' }, throughput_last_30m: 84.7, quantization: 'fp8' },
    { provider_name: 'OpenAI', tag: 'openai/fast', service_tier: 'priority', pricing: { prompt: '0.00000125', completion: '0.0000000375' } },
    { provider_name: 'No tag here' },
  ] } })
  assert.deepEqual(providers[0], { tag: 'amazon-bedrock', name: 'Amazon Bedrock', context: 200000, inputPrice: 3, outputPrice: 15, cacheReadPrice: 0.3, throughput: 84.7, quantization: 'fp8' })
  assert.equal(providers[1].tierLabel, 'Fast')
  assert.equal(providers[1].inputPrice, 1.25)
  assert.equal(providers[1].outputPrice, 0.0375)
  assert.deepEqual(parseModelProviders(null), [])
})

test('fetchModelProviders forwards the key, strips routing variants, rejects non-OpenRouter bases', async () => {
  const seen = []
  const fetchFn = async (url, init) => { seen.push({ url, init }); return jsonResponse({ data: { endpoints: [{ provider_name: 'Amazon Bedrock', tag: 'amazon-bedrock' }] } }) }
  const ok = await fetchModelProviders('deepseek/deepseek-r1:free:nitro', { url: 'https://openrouter.ai/api/v1', key: 'sk-test' }, fetchFn)
  assert.equal(ok.error, undefined)
  assert.equal(seen[0].url, 'https://openrouter.ai/api/v1/models/deepseek/deepseek-r1:free/endpoints')
  assert.equal(seen[0].init.headers.authorization, 'Bearer sk-test')

  const off = await fetchModelProviders('anthropic/claude-sonnet-4.5', { url: 'https://api.openai.com/v1' }, fetchFn)
  assert.equal(off.providers.length, 0); assert.match(off.error, /OpenRouter/)
})

test('a provider pin applies only on OpenRouter; routing tier rides as a variant suffix', () => {
  const pinned = buildStreamRequest({ ...orEp, modelProviders: { [orEp.model]: { tag: 'amazon-bedrock' } } }, '', [{ role: 'user', content: 'hi' }])
  assert.deepEqual(pinned.body.provider, { order: ['amazon-bedrock'], allow_fallbacks: false })
  assert.equal(buildStreamRequest(orEp, '', [{ role: 'user', content: 'hi' }]).body.provider, undefined)
  assert.equal(buildStreamRequest({ ...orEp, url: 'https://api.openai.com/v1' }, '', [{ role: 'user', content: 'hi' }]).body.provider, undefined)

  const tiered = (tier, e = orEp) => buildStreamRequest({ ...e, modelTiers: { [orEp.model]: tier } }, '', [{ role: 'user', content: 'hi' }]).body.model
  assert.equal(tiered('nitro'), 'anthropic/claude-sonnet-4.5:nitro')
  assert.equal(tiered(undefined), orEp.model)
  assert.equal(tiered('nitro', { ...orEp, url: 'https://api.openai.com/v1' }), orEp.model)
})

test('sampling and thinking fields are gated by what the model accepts', () => {
  const noTemp = { ...orEp, model: 'meta/muse-ember-1.1:free', modelParams: { 'meta/muse-ember-1.1:free': ['max_tokens', 'tools'] } }
  const dropped = buildStreamRequest(noTemp, '', [{ role: 'user', content: 'hi' }], [], { temp: 0.7, topp: 0.9 }).body
  assert.equal(dropped.temperature, undefined); assert.equal(dropped.top_p, undefined)
  assert.equal(buildStreamRequest({ ...noTemp, modelParams: { 'meta/muse-ember-1.1:free': ['temperature', 'top_p'] } }, '', [{ role: 'user', content: 'hi' }], [], { temp: 0.7, topp: 0.9 }).body.temperature, 0.7)

  const an = { id: 'e2', name: 'A', type: 'anthropic', url: 'https://api.anthropic.com/v1', key: 'k', model: 'claude-sonnet-4-5', on: true }
  assert.equal(buildStreamRequest(an, '', [{ role: 'user', content: 'hi' }]).body.thinking, undefined)
  const effortEp = { ...an, modelEffortSource: { 'claude-sonnet-4-5': 'auto' }, modelEfforts: { 'claude-sonnet-4-5': ['high'] } }
  const body = buildStreamRequest(effortEp, '', [{ role: 'user', content: 'hi' }], [], { effort: 'high' }).body
  assert.deepEqual(body.thinking, { type: 'adaptive' }); assert.deepEqual(body.output_config, { effort: 'high' })
})

test('Anthropic requests mark system prompt and final tool with ephemeral prompt caching', () => {
  const an = { id: 'e2', name: 'A', type: 'anthropic', url: 'https://api.anthropic.com/v1', key: 'k', model: 'claude-sonnet-4-5', on: true }
  const tools = [
    { name: 'calc', description: 'Math', input_schema: { type: 'object', properties: {} } },
    { name: 'time', description: 'Time', input_schema: { type: 'object', properties: {} } },
  ]
  const body = buildStreamRequest(an, 'You are helpful.', [{ role: 'user', content: 'hi' }], tools).body
  assert.deepEqual(body.system, [{ type: 'text', text: 'You are helpful.', cache_control: { type: 'ephemeral' } }])
  assert.equal(body.tools[0].cache_control, undefined)
  assert.deepEqual(body.tools[1].cache_control, { type: 'ephemeral' })
  // Caller's tools array must not be mutated
  assert.equal(tools[1].cache_control, undefined)
})

test('the live-provider scripts use the app\'s own request builder and stream reader', async () => {
  const { readFile } = await import('node:fs/promises')
  for (const file of ['scripts/provider-smoke.mjs', 'scripts/freeModelE2E.mjs']) {
    const text = await readFile(new URL(`../${file}`, import.meta.url), 'utf8')
    // providerAdapter's streamChatCompletion / chatCompletion have no app
    // caller: a script that uses them can stay green while the real path
    // (streamRequest.ts + engine.stream) is broken against the provider.
    assert.match(text, /\{[^}]*\bstream\b[^}]*\}\s*(?:from\s+'\.\.\/src\/engine\.ts'|=\s*await\s+import\('\.\.\/src\/engine\.ts'\))/, `${file} should import the app's stream()`)
    assert.match(text, /\bstream\(\s*(?:ep\b|epFor\()/, `${file} should call the app's stream()`)
    assert.doesNotMatch(text, /\b(?:streamChatCompletion|chatCompletion)\b/, `${file} must not exercise providerAdapter's parallel stream path`)
  }
})
