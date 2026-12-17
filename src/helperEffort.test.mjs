import test from 'node:test'
import assert from 'node:assert/strict'
import { helperEffortOf } from './store.ts'

const ep = (modelEfforts) => ({ id: 'e', name: 'E', model: 'gpt', modelEfforts })

test('a configured level wins, matched to the model spelling', () => {
  const e = ep({ gpt: ['Low', 'Medium', 'High'] })
  assert.equal(helperEffortOf('title', e, 'High'), 'High')
  assert.equal(helperEffortOf('cls', e, 'high'), 'High')
  assert.equal(helperEffortOf('compact', e, ' Medium '), 'Medium')
})

test('an unsupported level falls back to the automatic level', () => {
  const e = ep({ gpt: ['low', 'high'] })
  assert.equal(helperEffortOf('title', e, 'max'), 'low')
  assert.equal(helperEffortOf('compact', e, 'max'), '')
  assert.equal(helperEffortOf('recall', e, 'max'), 'low')
  assert.equal(helperEffortOf('title', ep(undefined), 'high'), '')
})
