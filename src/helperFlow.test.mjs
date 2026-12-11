import test from 'node:test'
import assert from 'node:assert/strict'
import { helperFlowModelsOf, compactionModelsOf, readerSummaryModelsOf } from './store.ts'

const ep = (id, model, models, on = true) => ({ id, name: id.toUpperCase(), model, models, url: 'https://x.test/v1', on, modelEfforts: {} })
const s = {
  eps: [ep('e1', 'a1', ['a1', 'a2']), ep('e2', 'b1', ['b1']), ep('off', 'c1', ['c1'], false)],
  pls: [{ id: 'p1', name: 'P', sys: '', e: ['e1::a2', 'e2'], cls: '', rule: '' }],
  prefs: {}, memoryPrefs: { classifierEp: '', classifierModel: '' },
}
const models = (list) => list.map((e) => `${e.id}|${e.model}`)

test('a playlist ref expands every usable entry in order; dead refs yield nothing', () => {
  assert.deepEqual(models(helperFlowModelsOf(s, 'e1', 'a2')), ['e1|a2'])
  assert.deepEqual(models(helperFlowModelsOf(s, 'e1', '')), ['e1|a1'])
  assert.deepEqual(models(helperFlowModelsOf(s, 'pl', 'p1')), ['e1|a2', 'e2|b1'])
  assert.deepEqual(models(helperFlowModelsOf(s, 'off', '')), [])
  assert.deepEqual(models(helperFlowModelsOf(s, 'pl', 'nope')), [])
  assert.deepEqual(models(readerSummaryModelsOf(s, { readerSummaryEp: 'pl', readerSummaryModel: 'p1' })), ['e1|a2', 'e2|b1'])
})

test('compaction reads main/none, a playlist, and the legacy combined ref', () => {
  assert.deepEqual(compactionModelsOf({ ...s, prefs: { compactEp: 'main' } }), [])
  assert.deepEqual(compactionModelsOf({ ...s, prefs: { compactEp: 'none' } }), [])
  assert.deepEqual(compactionModelsOf({ ...s, prefs: { compactEp: 'pl', compactModel: 'p1' } }).map((e) => e.model), ['a2', 'b1'])
  assert.deepEqual(compactionModelsOf({ ...s, prefs: { compactEp: 'e1::a2' } }).map((e) => e.model), ['a2'])
})
