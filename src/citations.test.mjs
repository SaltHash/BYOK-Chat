import test from 'node:test'
import assert from 'node:assert/strict'

const c = await import('./citations.ts')

const evidence = (query = 'climate report', provider = 'TinyFish via api') =>
  `Web search evidence for “${query}” (${provider} · 2 sources · 2026-01-01).\n<search_evidence>\n[Source S1]\nTitle: First\nURL: https://one.example/a\nSnippet: alpha beta\n\n[Source S2]\nTitle: Second\nURL: https://two.example/b\nSnippet: gamma delta\n</search_evidence>`

test('parses evidence blocks with query and provider', () => {
  const { query, provider, sources } = c.parseSearchEvidence(evidence())
  assert.equal(query, 'climate report')
  assert.match(provider, /TinyFish/)
  assert.equal(sources.length, 2)
  assert.equal(sources[0].host, 'one.example')
})

test('collects and dedupes sources across rounds; duplicate urls keep the first id', () => {
  const rounds = [
    { calls: [{ name: 'search', arguments: '{}', result: evidence() }] },
    { calls: [{ name: 'search', arguments: '{}', result: evidence() }] },
  ]
  const sources = c.collectMessageSources(rounds)
  assert.deepEqual(sources.map((s) => s.citeId), ['S1', 'S2'])
  assert.equal(sources[0].url, 'https://one.example/a')
  assert.deepEqual(c.collectMessageSources(null), [])
  assert.deepEqual(c.collectMessageSources([{ calls: [{ name: 'search', arguments: '{}', error: true, result: 'x' }] }]), [])
})

test('absolute ids are preserved and colliding legacy ids are reassigned', () => {
  const second = evidence()
    .replace('[Source S1]', '[Source S3]').replace('https://one.example/a', 'https://three.example/c')
    .replace('[Source S2]', '[Source S4]').replace('https://two.example/b', 'https://one.example/a')
  const fresh = evidence()
    .replace('https://one.example/a', 'https://nine.example/z')
    .replace('https://two.example/b', 'https://ten.example/y')
  const withSecond = c.collectMessageSources([
    { calls: [{ name: 'search', arguments: '{}', result: evidence() }] },
    { calls: [{ name: 'search', arguments: '{}', result: second }] },
  ])
  // S4 duplicates S1's url, so only S1, S2, S3 survive.
  assert.deepEqual(withSecond.map((s) => s.citeId), ['S1', 'S2', 'S3'])
  assert.deepEqual(c.citationCoverage('see [S3]', withSecond).unknown, [])
  const withFresh = c.collectMessageSources([
    { calls: [{ name: 'search', arguments: '{}', result: evidence() }] },
    { calls: [{ name: 'search', arguments: '{}', result: fresh }] },
  ])
  // Second block reuses S1/S2 labels for new urls; newcomers become S3/S4.
  assert.deepEqual(withFresh.map((s) => s.citeId), ['S1', 'S2', 'S3', 'S4'])
})

test('extracts cited ids, checks coverage, and linkifies only known sources', () => {
  const sources = c.collectMessageSources([{ calls: [{ name: 'search', arguments: '{}', result: evidence() }] }])
  assert.deepEqual(c.extractCitedIds('see [S2] and [Source s1] plus [S1](https://x)'), ['S1', 'S2'])
  assert.equal(c.citationCoverage('no cites here', sources).uncited, true)
  assert.deepEqual(c.citationCoverage('see [S1]', sources).unknown, [])
  assert.deepEqual(c.citationCoverage('see [S9]', sources).unknown, ['S9'])
  const out = c.linkifyCitations('A [S1] and [Source S2] plus [S9] plus [S1](https://one.example/a).', sources)
  assert.match(out, /\[S1\]\(https:\/\/one\.example\/a/)
  assert.match(out, /\[S2\]\(https:\/\/two\.example\/b/)
  assert.match(out, /\[S9\]/)
  assert.equal((out.match(/one\.example\/a/g) || []).length, 2)
})

test('recalled results contribute their sources like fresh calls', () => {
  const recalledSearch = evidence().replace('[Source S1]', '[Source S7]').replace('[Source S2]', '[Source S8]')
  const sources = c.collectMessageSources([
    { calls: [{ name: 'recall_tool_result', arguments: '{"name":"search"}', result: recalledSearch }] },
  ])
  assert.deepEqual(sources.map((s) => s.citeId), ['S7', 'S8'])
  assert.equal(sources[0].url, 'https://one.example/a')
  const page = 'Page excerpt [Source S9] for https://three.example/page.\nTitle: Third\n<page_excerpt>\nbody text\n</page_excerpt>'
  const withPage = c.collectMessageSources([
    { calls: [{ name: 'recall_tool_result', arguments: '{"name":"fetch_page"}', result: page }] },
  ])
  assert.deepEqual(withPage.map((s) => s.citeId), ['S9'])
  assert.deepEqual(c.citationCoverage('see [S9]', withPage).unknown, [])
})

test('a resumed run seeds citation ids so new sources continue after the old ones', () => {
  const ids = c.createCiteIds([
    { url: 'https://one.example/a', citeId: 'S1' },
    { url: 'https://two.example/b', citeId: 'S3' },
  ])
  assert.equal(ids.idFor('https://one.example/a/'), 'S1')
  assert.equal(ids.idFor('https://two.example/b'), 'S3')
  assert.equal(ids.idFor('https://three.example/c'), 'S4')
  assert.equal(ids.idFor('https://three.example/c'), 'S4')
  // A duplicate id or URL is assigned the next free number instead of colliding.
  const dup = c.createCiteIds([
    { url: 'https://a.example/', citeId: 'S2' },
    { url: 'https://b.example/', citeId: 'S2' },
  ])
  assert.equal(dup.idFor('https://a.example/'), 'S2')
  assert.equal(dup.idFor('https://b.example/'), 'S3')
})

test('citation handling preserves code, unfinished fences and Markdown indentation', () => {
  const sources = [{ citeId: 'S1', url: 'https://one.example/a', title: 'First' }]
  const example = 'Code `[S1]`\n\n~~~js\n  [S1]\n~~~\n\n```js\n    [S1]'
  assert.equal(c.linkifyCitations(example, sources), example)
  assert.equal(c.stripCitations(example), example)
  assert.deepEqual(c.extractCitedIds(example), [])
  assert.equal(c.stripCitations('Claim [S1]\n  - nested'), 'Claim\n  - nested')
})

test('source links survive repeated local saves and matching sync merges without uploading evidence', async () => {
  const { pruneChatForPersist } = await import('./persistence.ts')
  const { shapeMessageForSync } = await import('./storage/syncShaping.ts')
  const { keepLocalAttemptLog } = await import('./storage/syncMerge.ts')
  const calls = [{ id: 'a', name: 'search', arguments: '{"query":"climate"}', result: evidence() }]
  const saved = pruneChatForPersist({ msgs: [{ r: 'assistant', t: 'Claim [S1]', toolRounds: [{ calls }] }] })
  assert.deepEqual(pruneChatForPersist(saved), saved)
  assert.ok(!JSON.stringify(saved).includes('alpha beta'))
  const local = saved.msgs[0]
  const remote = shapeMessageForSync(local)
  assert.deepEqual(remote.toolRounds[0].calls, [{ id: 'a', name: 'search' }])
  const restored = keepLocalAttemptLog(remote, local)
  assert.deepEqual(c.collectMessageSources(restored.toolRounds).map(s => s.url), ['https://one.example/a', 'https://two.example/b'])
  remote.toolRounds[0].calls[0].id = 'different'
  assert.deepEqual(c.collectMessageSources(keepLocalAttemptLog(remote, local).toolRounds), [])
})
