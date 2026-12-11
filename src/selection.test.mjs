import test from 'node:test'
import assert from 'node:assert/strict'
import { allOrderedModels, stepModelSelection, nextThemeKey, nextThemePatch } from './selection.ts'

const eps = [
  { id: 'a', model: 'a1', models: ['a1', 'a2'] },
  { id: 'b', model: 'b1', models: ['b1'] },
]

test('every model of every endpoint, in endpoint order', () => {
  assert.deepEqual(allOrderedModels(eps), [
    { k: 'ep', id: 'a', model: 'a1' },
    { k: 'ep', id: 'a', model: 'a2' },
    { k: 'ep', id: 'b', model: 'b1' },
  ])
})

test('stepping wraps both ways', () => {
  assert.deepEqual(stepModelSelection(eps, { id: 'a', model: 'a1' }, 1), { k: 'ep', id: 'a', model: 'a2' })
  assert.deepEqual(stepModelSelection(eps, { id: 'b', model: 'b1' }, 1), { k: 'ep', id: 'a', model: 'a1' })
  assert.deepEqual(stepModelSelection(eps, { id: 'a', model: 'a2' }, -1), { k: 'ep', id: 'a', model: 'a1' })
  assert.deepEqual(stepModelSelection(eps, { id: 'a', model: 'a1' }, -1), { k: 'ep', id: 'b', model: 'b1' })
})

test('nothing selected starts at the edge opposite the direction', () => {
  // A deleted endpoint/model behaves like no selection.
  assert.deepEqual(stepModelSelection(eps, null, 1), { k: 'ep', id: 'a', model: 'a1' })
  assert.deepEqual(stepModelSelection(eps, null, -1), { k: 'ep', id: 'b', model: 'b1' })
  assert.deepEqual(stepModelSelection(eps, { id: 'gone', model: 'x' }, -1), { k: 'ep', id: 'b', model: 'b1' })
  assert.equal(stepModelSelection([], null, 1), null)
})

test('theme cycling walks the active mode and includes the custom palette', () => {
  assert.equal(nextThemeKey({ themeMode: 'dark', themeDark: 'twilight', themeLight: 'twilight-light' }), 'gold')
  assert.equal(nextThemeKey({ themeMode: 'dark', themeDark: 'plum', themeLight: 'plum-day' }), 'custom')
  assert.equal(nextThemeKey({ themeMode: 'light', themeDark: 'gold', themeLight: 'twilight-light' }), 'gold-day')
  assert.equal(nextThemePatch({ themeMode: 'dark', themeDark: 'twilight', themeLight: 'twilight-light' }).themeDark, 'gold')
})
