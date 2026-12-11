import test from 'node:test'
import assert from 'node:assert/strict'
import { discoveredModelPatch, modelSupports, modelsOf } from './models.ts'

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

test('modelSupports reads per-model modalities and assumes support when unknown', () => {
  const e = { modelModalities: { 'text-only': ['text'], vision: ['text', 'image'], doc: ['text', 'file'] } }
  for (const [model, kind, want] of [
    ['text-only', 'img', false], ['text-only', 'pdf', false], ['vision', 'img', true],
    ['vision', 'pdf', false], ['doc', 'pdf', true], ['doc', 'img', false],
    ['unknown', 'pdf', true],
  ]) assert.equal(modelSupports(e, model, kind), want, `${model} ${kind}`)
  assert.equal(modelSupports({}, 'x', 'img'), true)
})
