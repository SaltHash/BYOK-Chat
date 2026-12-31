import test from 'node:test'
import assert from 'node:assert/strict'
import { migratePersisted } from './store.ts'

/* Persisted-state migration runs once per version bump on every existing
 * install. These fixtures pin each version gate so a careless edit fails
 * here instead of silently dropping somebody's settings. */

const ep = (id, extra = {}) => ({ id, name: id, url: 'https://x.test/v1', model: 'mod', ...extra })

test('v<2 drops the demo seeds but keeps a seeded endpoint that has a key', () => {
  const p = migratePersisted({
    eps: [ep('e1'), ep('e2', { key: 'secret' }), ep('e9', { key: 'k' })],
    pls: [{ id: 'p1', e: [] }, { id: 'p2', e: [] }],
    chats: [{ id: 'c1', msgs: [] }, { id: 'c2', msgs: [] }, { id: 'c3', msgs: [] }, { id: 'c9', title: 'real', msgs: [] }],
    sel: 'e9::mod', chat: 'c9', prompts: [], pr: 'software-engineering',
  }, 1)
  assert.deepEqual(p.eps.map((e) => e.id), ['e2', 'e9'])
  assert.deepEqual(p.pls.map((x) => x.id), ['p2'])
  assert.deepEqual(p.chats.map((c) => c.id), ['c9'])
  assert.equal(p.sel, null); assert.equal(p.chat, '')
})

test('v<11 derives setupDone from real saved data; v11+ leaves it alone', () => {
  assert.equal(migratePersisted({ eps: [], chats: [], pls: [], prompts: [] }, 10).setupDone, false)
  assert.equal(migratePersisted({ eps: [ep('e9')], chats: [{ id: 'c9', msgs: [] }], pls: [], prompts: [] }, 10).setupDone, true)
  assert.equal(migratePersisted({ eps: [], chats: [], pls: [], prompts: [] }, 11).setupDone, undefined)
})

test('v<18 splits the single theme into dark/light slots and custom colours', () => {
  const p = migratePersisted({ theme: 'plum', customColors: { accent: '#123456' } }, 17)
  assert.equal(p.themeDark, 'plum'); assert.equal(p.themeLight, 'ridge-day'); assert.equal(p.themeMode, 'dark')
  assert.equal(p.customDarkColors.accent, '#123456')
  assert.equal('theme' in p, false); assert.equal('customColors' in p, false)
  assert.equal(migratePersisted({ theme: 'custom' }, 17).themeDark, 'custom')
  assert.equal(migratePersisted({ theme: 'plum' }, 18).theme, 'plum', 'v18+ keeps the stored theme for merge to handle')
})

test('v<21 renames folders to projects and rewires chats', () => {
  const p = migratePersisted({
    folders: [
      { id: 'f1', name: 'Work', open: false, createdAt: 123, shareWorkspaces: true, context: [{ id: 'a', name: 'n', text: 't' }, { id: 'b' }] },
      { id: '', name: 'no id' },
    ],
    chats: [{ id: 'c1', folder: 'f1', msgs: [] }, { id: 'c2', project: 'keep', folder: 'f1', msgs: [] }],
  }, 20)
  assert.deepEqual(p.projects, [{ id: 'f1', name: 'Work', open: false, createdAt: 123, context: [{ id: 'a', name: 'n', text: 't' }], shareWorkspaces: true }])
  assert.equal('folders' in p, false)
  assert.equal(p.chats[0].project, 'f1')
  assert.equal(p.chats[1].project, 'keep', 'an existing project wins over the old folder')
  const at21 = migratePersisted({ folders: [{ id: 'f1', name: 'Work' }] }, 21)
  assert.equal(at21.projects, undefined); assert.equal(at21.folders.length, 1)
})

test('v<39 keeps project descriptions and drops session-only organizer state', () => {
  const p = migratePersisted({
    projects: [{ id: 'p1', name: 'Work', description: '  client roadmap  ', open: true }, { id: 'p2', name: 'Home', open: true }],
    projectSuggestions: [{ id: 's', name: 'X', chatIds: [] }],
    organizeBusy: true,
  }, 38)
  assert.equal(p.projects[0].description, 'client roadmap')
  assert.equal(p.projects[1].description, undefined)
  assert.equal('projectSuggestions' in p, false)
  assert.equal('organizeBusy' in p, false)
})

test('removed settings are dropped at every version', () => {
  for (const v of [10, 25, 32]) {
    const p = migratePersisted({ prompts: [{ id: 'x' }], pr: 'x', researchRounds: 4 }, v)
    assert.equal('prompts' in p, false, `v${v}`); assert.equal('pr' in p, false); assert.equal('researchRounds' in p, false)
  }
})

test('retired tuning settings are dropped from current saved state', () => {
  const p = migratePersisted({
    prefs: { customSearch: false, pinContextPercent: 20, paletteMax: 700, settingsWidth: 1200, settingsHeight: 900, modelPickerHeight: 600, modalBlur: 0, fontBody: 'system', fontMono: 'system', fontHeader: 'system', enterSends: true },
    search: { provider: 'exa', timeoutMs: 1000, maxSnippetChars: 500, maxRetries: 4, retryBaseMs: 50, fetchTimeoutMs: 1000, fetchMaxChars: 2000, fetchMaxRetries: 4, fetchRetryBaseMs: 50, maxResults: 6 },
    docPrefs: { perFileChars: 10000, totalChars: 90000, privateNames: false, pdfText: true },
    codeRun: { timeoutMs: 1000, maxOutput: 100000, pyodideUrl: 'https://old.example/', on: true },
  }, 32)
  for (const k of ['customSearch', 'pinContextPercent', 'paletteMax', 'settingsWidth', 'settingsHeight', 'modelPickerHeight', 'modalBlur', 'fontBody', 'fontMono', 'fontHeader']) {
    assert.equal(k in p.prefs, false, `prefs.${k}`)
  }
  for (const k of ['timeoutMs', 'maxSnippetChars', 'maxRetries', 'retryBaseMs', 'fetchTimeoutMs', 'fetchMaxChars', 'fetchMaxRetries', 'fetchRetryBaseMs']) {
    assert.equal(k in p.search, false, `search.${k}`)
  }
  assert.equal(p.search.maxResults, 6)
  for (const k of ['perFileChars', 'totalChars', 'privateNames']) assert.equal(k in p.docPrefs, false, `docPrefs.${k}`)
  for (const k of ['timeoutMs', 'maxOutput', 'pyodideUrl']) assert.equal(k in p.codeRun, false, `codeRun.${k}`)
  assert.equal(p.codeRun.on, true)
  assert.equal(p.prefs.enterSends, true)
})

test('font overrides keep only chosen roles and drop the v37 Ridge fill', () => {
  const empty = migratePersisted({ prefs: { fontOverrides: {} } }, 37)
  assert.equal(empty.prefs.fontOverrides, undefined)
  const filled = migratePersisted({ prefs: { fontOverrides: { display: 'Fraunces', body: 'Figtree', mono: 'IBM Plex Mono' } } }, 37)
  assert.equal(filled.prefs.fontOverrides, undefined, 'the migration fill is gone; Twilight can use Gabarito again')
  const partial = migratePersisted({ prefs: { fontOverrides: { display: 'Young Serif', body: 'bogus' } } }, 37)
  assert.deepEqual(partial.prefs.fontOverrides, { display: 'Young Serif' }, 'an absent role inherits the active theme')
  const kept = migratePersisted({ prefs: { fontOverrides: { display: 'Young Serif' } } }, 38)
  assert.deepEqual(kept.prefs.fontOverrides, { display: 'Young Serif' })
})

test('current-version state survives migration with defaults filled (v31)', () => {
  const p = migratePersisted({
    settingsScope: {}, allow: {}, fetchMode: 'direct',
    tools: { fetch: true, search: false },
    favs: ['a::b', 'junk', 42, 'c::d'],
    effort: { m1: 50, m2: 'auto', m3: 0, m4: 'low' },
    prefs: { hideFavoriteProvider: true },
    eps: [ep('e9', { key: 'k', name: 'Mine' })],
    pls: [{ id: 'p2', e: ['e9'] }],
    chats: [{ id: 'c9', title: 'Keep me', msgs: [] }],
  }, 31)
  assert.equal('settingsScope' in p, false); assert.equal('allow' in p, false); assert.equal('fetchMode' in p, false)
  assert.equal('fetch' in p.tools, false)
  assert.equal(p.tools.search, false, 'an explicit off survives the defaults merge')
  assert.equal(p.tools.create_skill, false)
  assert.deepEqual(p.favs, ['a::b', 'c::d'])
  assert.deepEqual(p.effort, { m1: 'medium', m4: 'low' })
  assert.equal(p.prefs.autoTitle, true); assert.equal(p.prefs.hideFavoriteProvider, true)
  assert.equal(p.eps[0].key, 'k'); assert.equal(p.eps[0].name, 'Mine')
  assert.equal(p.eps[0].modelsMode, 'separate'); assert.deepEqual(p.eps[0].models, ['mod'])
  assert.deepEqual(p.pls[0].e, ['e9::mod'])
  assert.equal(p.chats[0].title, 'Keep me')
  assert.ok(p.customDarkColors && typeof p.customDarkColors === 'object')
})

test('v41 retires the alternate layout, floating style and old display type', () => {
  const { prefs } = migratePersisted({ prefs: { uiLayout: 'folio', stylePreset: 'floating', fontOverrides: { display: 'Fraunces', mono: 'DM Mono' } } }, 40)
  assert.ok(!('uiLayout' in prefs))
  assert.equal(prefs.stylePreset, 'modern')
  assert.deepEqual(prefs.fontOverrides, { mono: 'DM Mono' })
})

test('v42 keeps inline pricing independent of endpoint price controls', () => {
  const { prefs } = migratePersisted({ prefs: { showModelPricing: true } }, 41)
  assert.equal(prefs.showPickerPricing, false)
  assert.equal(prefs.showModelPricing, true)
})
