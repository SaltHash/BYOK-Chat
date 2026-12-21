import test from 'node:test'
import assert from 'node:assert/strict'
import { buildExportPayload, mergeImportedSearch, withoutRetiredPrefs } from './configIO.ts'
import { normSearch } from './store.ts'

/* A save's search credentials are only ever exported when the user ticks
 * "Include API keys", so an import must treat a blank key as "not included"
 * rather than "cleared" — otherwise moving or restoring a save silently wipes
 * the search keys and the page-reader key it could not carry. */

const OFF = { eps: false, prompts: false, pls: false, cmds: false, skills: false, memory: false, keys: false, appearance: false, features: false, tools: true, tuning: false, widgets: false, stats: false, chats: false }
const state = {
  search: normSearch({ provider: 'exa', keys: { exa: 'sk-exa', jina: 'jina-key' }, readerProvider: 'jina', readerKey: 'reader-key' }),
}
const exportSearch = (withKeys) => buildExportPayload(
  { ...state, eps: [], tools: {}, mcps: [] }, OFF, withKeys, (v) => ({ skills: v }), normSearch,
).search

test('a keyless export blanks every search provider key and the reader key', () => {
  const search = exportSearch(false)
  for (const [id, value] of Object.entries(search.keys)) assert.equal(value, '', `${id} key must not be exported`)
  assert.equal(search.readerKey, '')
  // The provider choice is not a credential and still travels.
  assert.equal(search.provider, 'exa')
  assert.equal(search.readerProvider, 'jina')
  // With keys ticked, the same export keeps them.
  assert.equal(exportSearch(true).keys.exa, 'sk-exa')
  assert.equal(exportSearch(true).readerKey, 'reader-key')
})

test('a keyless export blanks endpoint headers and sandbox provider keys too', () => {
  const state = {
    eps: [{ id: 'e1', name: 'E1', key: 'sk-ep', headers: 'Authorization: Bearer ep-header' }],
    mcps: [],
    tools: {},
    search: normSearch({}),
    codeRun: { on: true, sandbox: { provider: 'piston', piston: { key: 'sb-secret', endpoint: '' }, e2b: { apiKey: 'e2b-secret' } } },
  }
  const keyless = buildExportPayload({ ...state, mcps: [] }, { ...OFF, eps: true, tools: true }, false, (v) => ({ skills: v }), normSearch)
  assert.equal(keyless.eps[0].key, '')
  assert.equal(keyless.eps[0].headers, '')
  assert.equal(keyless.codeRun.sandbox.provider, 'piston')
  assert.equal(keyless.codeRun.sandbox.piston.key, '')
  assert.equal(keyless.codeRun.sandbox.e2b.apiKey, '')
  const full = buildExportPayload({ ...state, mcps: [] }, { ...OFF, eps: true, tools: true }, true, (v) => ({ skills: v }), normSearch)
  assert.equal(full.eps[0].key, 'sk-ep')
  assert.equal(full.eps[0].headers, 'Authorization: Bearer ep-header')
  assert.equal(full.codeRun.sandbox.provider, 'piston')
  assert.equal(full.codeRun.sandbox.piston.key, 'sb-secret')
  assert.equal(full.codeRun.sandbox.e2b.apiKey, 'e2b-secret')
})

test('importing a copy without credentials keeps the keys this device holds', () => {
  const current = normSearch({ provider: 'exa', keys: { exa: 'sk-local' }, readerProvider: 'jina', readerKey: 'reader-local' })
  for (const incoming of [
    normSearch({ provider: 'exa', keys: {}, readerProvider: 'jina', readerKey: '' }),
    normSearch({ keys: { exa: '   ' }, readerKey: '  ' }),
    null,
  ]) {
    const merged = mergeImportedSearch(current, incoming)
    assert.equal(merged.keys.exa, 'sk-local')
    assert.equal(merged.readerKey, 'reader-local')
  }
})

test('credentials the file does carry replace the stored ones', () => {
  const current = normSearch({ provider: 'exa', keys: { exa: 'sk-old' }, readerProvider: 'jina', readerKey: 'reader-old' })
  const incoming = normSearch({ provider: 'tinyfish', keys: { tinyfish: 'tf-new' }, readerProvider: 'direct', readerKey: 'reader-new' })
  const merged = mergeImportedSearch(current, incoming)
  assert.equal(merged.keys.tinyfish, 'tf-new')
  assert.equal(merged.readerKey, 'reader-new')
  assert.equal(merged.provider, 'tinyfish')
})

test('retired preferences are stripped from exports and imports', () => {
  const prefs = { enterSends: true, customSearch: false, pinContextPercent: 20, paletteMax: 720, modalBlur: 0 }
  assert.deepEqual(withoutRetiredPrefs(prefs), { enterSends: true })
  const payload = buildExportPayload(
    { ...state, eps: [], tools: {}, mcps: [], prefs },
    { ...OFF, appearance: true },
    false,
    (v) => ({ skills: v }),
    normSearch,
  )
  assert.deepEqual(payload.prefs, { enterSends: true })
  // Old search knobs do not travel in exports either.
  const exported = exportSearch(false)
  for (const k of ['timeoutMs', 'maxSnippetChars', 'maxRetries', 'retryBaseMs', 'fetchTimeoutMs', 'fetchMaxChars', 'fetchMaxRetries', 'fetchRetryBaseMs']) {
    assert.equal(k in exported, false, `${k} must not be exported`)
  }
})
