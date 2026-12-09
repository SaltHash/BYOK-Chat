import test from 'node:test'
import assert from 'node:assert/strict'
import { migratePersisted } from './store.ts'

/* F23: the persisted-state migration runs once per version bump on every
 * existing install, and had no tests at all. These fixtures pin each version
 * gate in migratePersisted (store.ts) plus the always-run normalisations, so
 * a careless edit to a gate fails here instead of silently dropping somebody's
 * settings. Behaviour is pinned as-is, quirks included. */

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
  assert.equal(p.sel, null)
  assert.equal(p.chat, '')
})

test('v<11 derives setupDone from real saved data (eps, chats, playlists)', () => {
  // Per-chat prompt presets no longer exist, so their old clause in this
  // check is gone: an empty install now correctly reports setup as not done.
  const empty = migratePersisted({ eps: [], chats: [], pls: [], prompts: [] }, 10)
  assert.equal(empty.setupDone, false)
  const withUser = migratePersisted({ eps: [ep('e9')], chats: [{ id: 'c9', msgs: [] }], pls: [], prompts: [] }, 10)
  assert.equal(withUser.setupDone, true)
  const untouched = migratePersisted({ eps: [], chats: [], pls: [], prompts: [] }, 11)
  assert.equal(untouched.setupDone, undefined, 'v11+ leaves setupDone alone')
})

test('v<18 splits the single theme into dark/light slots and custom colours', () => {
  const p = migratePersisted({ theme: 'plum', customColors: { accent: '#123456' } }, 17)
  assert.equal(p.themeDark, 'plum')
  assert.equal(p.themeLight, 'twilight-light')
  assert.equal(p.themeMode, 'dark')
  assert.equal(p.customDarkColors.accent, '#123456')
  assert.equal('theme' in p, false)
  assert.equal('customColors' in p, false)
  const custom = migratePersisted({ theme: 'custom' }, 17)
  assert.equal(custom.themeDark, 'custom')
  const later = migratePersisted({ theme: 'plum' }, 18)
  assert.equal(later.theme, 'plum', 'v18+ keeps the stored theme for merge to handle')
})

test('v<21 renames folders to projects and rewires chats', () => {
  const p = migratePersisted({
    folders: [
      { id: 'f1', name: 'Work', open: false, createdAt: 123, shareWorkspaces: true, context: [{ id: 'a', name: 'n', text: 't' }, { id: 'b' }] },
      { id: '', name: 'no id' },
    ],
    chats: [{ id: 'c1', folder: 'f1', msgs: [] }, { id: 'c2', project: 'keep', folder: 'f1', msgs: [] }],
  }, 20)
  assert.equal(p.projects.length, 1)
  assert.deepEqual(p.projects[0], {
    id: 'f1', name: 'Work', open: false, createdAt: 123,
    context: [{ id: 'a', name: 'n', text: 't' }], shareWorkspaces: true,
  })
  assert.equal('folders' in p, false)
  assert.equal(p.chats[0].project, 'f1')
  assert.equal(p.chats[1].project, 'keep', 'an existing project wins over the old folder')
  const at21 = migratePersisted({ folders: [{ id: 'f1', name: 'Work' }] }, 21)
  assert.equal(at21.projects, undefined, 'v21+ does not touch folders')
  assert.equal(at21.folders.length, 1)
})

test('saved chat prompt presets are dropped at every version', () => {
  // The preset layer was removed outright: migration strips any saved copy
  // instead of rewriting it, so the main prompt and qualities carry on alone.
  const p = migratePersisted({
    prompts: [{ id: 'custom9', name: 'Mine', text: 'drop-me' }],
    pr: 'custom9',
  }, 25)
  assert.equal('prompts' in p, false)
  assert.equal('pr' in p, false)
  const atNew = migratePersisted({ prompts: [{ id: 'junk', name: 'Junk', text: 'x' }], pr: 'junk' }, 32)
  assert.equal('prompts' in atNew, false)
  assert.equal('pr' in atNew, false)
})

test('a saved researchRounds setting is dropped (delegation is gone)', () => {
  const p = migratePersisted({ researchRounds: 4, eps: [ep('e9', { key: 'k' })] }, 32)
  assert.equal('researchRounds' in p, false)
  const old = migratePersisted({ researchRounds: 2 }, 10)
  assert.equal('researchRounds' in old, false)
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
  assert.equal('settingsScope' in p, false)
  assert.equal('allow' in p, false)
  assert.equal('fetchMode' in p, false)
  assert.equal('fetch' in p.tools, false, 'the removed fetch tool flag is dropped')
  assert.equal(p.tools.search, false, 'an explicit off survives the defaults merge')
  assert.equal(p.tools.create_skill, false, 'new default-off tools arrive off')
  assert.deepEqual(p.favs, ['a::b', 'c::d'])
  assert.deepEqual(p.effort, { m1: 'medium', m4: 'low' }, 'numeric effort remaps; auto/off drop out')
  assert.equal(p.prefs.autoTitle, true)
  assert.equal(p.prefs.hideFavoriteProvider, true)
  assert.equal(p.eps[0].key, 'k')
  assert.equal(p.eps[0].name, 'Mine')
  assert.equal(p.eps[0].modelsMode, 'separate')
  assert.deepEqual(p.eps[0].models, ['mod'])
  assert.deepEqual(p.pls[0].e, ['e9::mod'], 'bare endpoint refs expand to endpoint::model')
  assert.equal(p.chats[0].title, 'Keep me')
  assert.ok(p.customDarkColors && typeof p.customDarkColors === 'object')
})
