import test from 'node:test'
import assert from 'node:assert/strict'
import { searchSettings, splitSettingTarget } from './settingsCatalog.ts'

test('search finds a section by name, ranked above its individual settings', () => {
  assert.equal(searchSettings('appearance')[0]?.target, 'look')
  assert.deepEqual(searchSettings('   '), [])
})

test('search reaches deep links by what a user would type', () => {
  assert.ok(searchSettings('api key').some((r) => r.target === 'eps#credentials'), 'api key → credentials')
  assert.ok(searchSettings('dark theme').some((r) => r.target === 'look'), 'dark theme → appearance')
  assert.ok(searchSettings('edit message').some((r) => r.target === 'chats#revert-send'), 'revert by behaviour')
  assert.deepEqual(splitSettingTarget('eps#credentials'), { tab: 'eps', anchor: 'credentials' })
  assert.deepEqual(splitSettingTarget('look'), { tab: 'look', anchor: '' })
})
