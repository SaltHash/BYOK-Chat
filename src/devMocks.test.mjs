import test from 'node:test'
import assert from 'node:assert/strict'

const { LOCAL_MOCK_MODELS, localMockEndpoint, withLocalMockModels } = await import('./devMocks')

test('the seeded endpoint lists the demo and scripted models', () => {
  const ep = localMockEndpoint()
  assert.deepEqual(ep.models, [...LOCAL_MOCK_MODELS])
  assert.deepEqual(ep.models, ['mock-demo', 'mock-script'])
  assert.equal(ep.model, 'mock-demo')
  assert.equal(ep.modelNames['mock-demo'], 'Demo stream')
  assert.equal(ep.modelNames['mock-script'], 'Scripted mock')
  assert.ok(ep.modelContext['mock-script'] > 0)
})

test('an endpoint saved before the models changed keeps its edits and drops retired ids', () => {
  const old = {
    ...localMockEndpoint(),
    models: ['mock-markdown', 'mock-tools', 'mock-script'],
    model: 'mock-markdown',
    name: 'My mocks',
    modelNames: { 'mock-script': 'My scripter', 'mock-tools': 'Caller' },
  }
  const merged = withLocalMockModels(old)
  assert.deepEqual(merged.models, ['mock-demo', 'mock-script'])
  // A name the user changed survives; the retired model's name does not.
  assert.equal(merged.modelNames['mock-script'], 'My scripter')
  assert.equal(merged.modelNames['mock-tools'], undefined)
  assert.equal(merged.name, 'My mocks')
  // A retired default falls back to the current one.
  assert.equal(merged.model, 'mock-demo')
})
