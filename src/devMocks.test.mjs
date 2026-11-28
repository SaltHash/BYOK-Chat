import test from 'node:test'
import assert from 'node:assert/strict'

const { LOCAL_MOCK_MODELS, localMockEndpoint, withLocalMockModels } = await import('./devMocks')

test('the seeded endpoint lists every test model, including the scripted one', () => {
  const ep = localMockEndpoint()
  assert.deepEqual(ep.models, [...LOCAL_MOCK_MODELS])
  assert.ok(ep.models.includes('mock-script'))
  assert.equal(ep.modelNames['mock-script'], 'Scripted mock')
  assert.ok(ep.modelContext['mock-script'] > 0)
})

test('an endpoint saved before a model existed gains it on load, keeping edits', () => {
  const old = { ...localMockEndpoint(), models: ['mock-markdown', 'mock-tools'], name: 'My mocks', modelNames: { 'mock-tools': 'Caller' } }
  const merged = withLocalMockModels(old)
  assert.deepEqual(merged.models, ['mock-markdown', 'mock-tools', 'mock-deep-research', 'mock-script'])
  // A name the user changed survives, and the new model is named too.
  assert.equal(merged.modelNames['mock-tools'], 'Caller')
  assert.equal(merged.modelNames['mock-script'], 'Scripted mock')
  assert.equal(merged.name, 'My mocks')
  assert.equal(merged.model, 'mock-markdown')
})
