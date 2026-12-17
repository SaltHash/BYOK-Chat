import test from 'node:test'
import assert from 'node:assert/strict'
import { SETTING_LINKS, groupForTab, linksForTab, searchSettings, splitSettingTarget } from './settingsCatalog.ts'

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

test('retired settings have no catalog links left behind', () => {
  const anchors = new Set(SETTING_LINKS.map((l) => l.anchor))
  for (const anchor of [
    'search-timeout', 'search-snippet', 'search-retries', 'search-retry-delay',
    'fetch-timeout', 'fetch-chars', 'fetch-retries', 'fetch-retry-delay',
    'code-timeout', 'code-output', 'code-pyodide-url',
    'per-file-chars', 'total-file-chars', 'private-file-names',
    'custom-search', 'pinned-share', 'palette-height', 'model-picker-height',
    'settings-size', 'settings-height', 'overlay', 'chars-per-token', 'workspace-view',
  ]) assert.equal(anchors.has(anchor), false, anchor)
})

test('linksForTab and groupForTab expose per-tab jumps and category labels', () => {
  const lookLinks = linksForTab('look')
  assert.ok(lookLinks.length > 0 && lookLinks.every((l) => l.tab === 'look'))
  assert.equal(groupForTab('look'), 'Essentials')
  assert.equal(groupForTab('data'), 'System')
  assert.equal(groupForTab('features'), '')
})
