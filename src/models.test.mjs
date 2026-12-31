import test from 'node:test'
import assert from 'node:assert/strict'
import { discoveredModelPatch, modelSupports, modelsOf, stripLabPrefix } from './models.ts'

test('discovered list lands picked-first with names/context, or typed-only when empty', () => {
  const patch = discoveredModelPatch([
    { id: 'acme-large', name: 'Acme Large', context: 200000 },
    { id: 'acme-small', name: 'Acme Small' },
    { id: 'acme-fast', context: 0 },
  ], 'acme-small')
  assert.deepEqual(patch.models, ['acme-small', 'acme-large', 'acme-fast'])
  assert.equal(patch.model, 'acme-small')
  assert.deepEqual(patch.modelNames, { 'acme-large': 'Acme Large', 'acme-small': 'Acme Small' })
  assert.deepEqual(patch.modelContext, { 'acme-large': 200000 })

  const empty = discoveredModelPatch([], 'my-model')
  assert.deepEqual(empty.models, ['my-model']); assert.equal(empty.model, 'my-model')
  assert.deepEqual(modelsOf({ models: patch.models, model: patch.model }), patch.models)
})

test('discoveredModelPatch carries supported params and input modalities per model', () => {
  const out = discoveredModelPatch([
    { id: 'a', supportedParams: ['temperature'], inputModalities: ['text', 'image'] },
    { id: 'b', supportedParams: ['tools'], inputModalities: ['text', 'image', 'file'] },
    { id: 'c' },
  ], 'b')
  assert.deepEqual(out.modelParams, { a: ['temperature'], b: ['tools'] })
  assert.deepEqual(out.modelModalities, { a: ['text', 'image'], b: ['text', 'image', 'file'] })
})

test('stripLabPrefix drops the lab that opens a model name, in display and id form', () => {
  for (const [name, want] of [
    ['Muse Ember 1.1', 'Ember 1.1'],
    ['Meta: Muse Ember 1.1', 'Ember 1.1'],
    ['meta/muse-ember-1.1', 'ember-1.1'],
    ['Anthropic: Claude Sonnet 4.5', 'Sonnet 4.5'],
    ['OpenAI: GPT-5', 'GPT-5'],
    ['Google: Gemini 2.5 Pro', 'Gemini 2.5 Pro'],
    ['xAI: Grok 4', 'Grok 4'],
    ['Mistral AI: Mistral Large', 'Large'],
    ['DeepSeek V3.1', 'V3.1'],
    // Family names and version-only names stay: the remainder must say more
    // than a bare version, and a lone lab word is the whole name.
    ['GPT-5 Chat', 'GPT-5 Chat'],
    ['Llama 3.3 70B', 'Llama 3.3 70B'],
    ['Muse', 'Muse'],
    ['Muse 1.1', 'Muse 1.1'],
    ['Claude 4.5', 'Claude 4.5'],
    // Word boundaries: a lab string inside a longer word is not a lab name.
    ['Metadata X1', 'Metadata X1'],
    ['ClaudeCode Thing', 'ClaudeCode Thing'],
  ]) assert.equal(stripLabPrefix(name), want, name)
  // An endpoint owner name strips the same way, in this call only.
  assert.equal(stripLabPrefix('OpenRouter: Foo 1', ['OpenRouter']), 'Foo 1')
  assert.equal(stripLabPrefix('Acme Large', ['acme']), 'Large')
  assert.equal(stripLabPrefix('Acme Large'), 'Acme Large')
})

test('modelSupports reads per-model modalities and assumes support when unknown', () => {
  const e = { modelModalities: { 'text-only': ['text'], vision: ['text', 'image'], doc: ['text', 'file'] } }
  for (const [model, kind, want] of [
    ['text-only', 'img', false], ['text-only', 'pdf', false], ['vision', 'img', true],
    ['vision', 'pdf', false], ['doc', 'pdf', true], ['doc', 'img', false],
    ['unknown', 'pdf', true],
  ]) assert.equal(modelSupports(e, model, kind), want, `${model} ${kind}`)
  assert.equal(modelSupports({}, 'x', 'img'), true)
})

test('picker filters require published capabilities and distinguish free from unknown', async () => {
  const { modelDetails, modelEffort } = await import('./models.ts')
  const ep = {
    modelModalities: { a: ['image', 'file'] }, modelContext: { a: 128000 },
    modelParams: { a: ['tools'] }, prices: { a: { input: 0, output: 0 }, b: { input: 0.25, output: 3 } },
    modelEfforts: { a: ['High', 'low', 'LOW'] },
  }
  assert.deepEqual(modelDetails(ep, 'a').filters, ['Images', 'PDF', 'Tools', 'Free'])
  assert.match(modelDetails(ep, 'a').summary, /128K/)
  assert.match(modelDetails(ep, 'b').summary, /\$0\.25.*\$3\.00/)
  assert.equal(modelDetails(ep, 'a').pricing, 'Free')
  assert.equal(modelDetails(ep, 'b').pricing, '$0.25 in / $3.00 out per 1M')
  assert.deepEqual(modelDetails(ep, 'c'), { filters: [], pricing: '', summary: '' })
  assert.deepEqual(modelEffort(ep, 'a', 'High'), { levels: ['LOW', 'High'], current: 'High' })
  assert.equal(modelEffort(ep, 'a', 'missing').current, 'LOW')
})
