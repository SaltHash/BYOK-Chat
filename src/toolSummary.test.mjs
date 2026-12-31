import test from 'node:test'
import assert from 'node:assert/strict'
const { summarizeToolCalls, splitToolTrail, trailCuts, liveTrailParts, trailSummary, stepKey, SLOW_STEP_MS } = await import('./toolSummary.ts')

const sources = (n) => Array.from({ length: n }, (_, i) => `[Source S${i + 1}]`).join('\n')
const call = (name, args = {}, result = '') => ({ name, arguments: JSON.stringify(args), result })
const write = (path, action = 'create') => call('workspace_upsert', { action, path, content: 'x' })

test('the reply splits at its tool rounds and merges silent ones', () => {
  const rounds = [
    { text: 'Let me check the docs.\n\n', calls: [call('search', { query: 'x' }, sources(2))] },
    { text: '', calls: [write('index.html')] },
    { text: '', calls: [write('style.css')] },
  ]
  const text = 'Let me check the docs.\n\n\n\nHere is the result.'
  const segs = splitToolTrail(text, rounds)
  assert.ok(segs)
  assert.equal(segs.length, 2)
  assert.equal(segs[0].text, 'Let me check the docs.')
  assert.equal(segs[0].calls.length, 3, 'silent rounds join the previous run')
  assert.equal(segs[1].text, 'Here is the result.')
  assert.deepEqual(segs[1].calls, [])
})

test('a reply with no preamble keeps one tool run before its answer', () => {
  const rounds = [{ text: '', calls: [call('search', { query: 'x' }, sources(1))] }]
  const segs = splitToolTrail('Answer.', rounds)
  assert.ok(segs)
  assert.equal(segs[0].text, '')
  assert.equal(segs[0].calls.length, 1)
  assert.equal(segs[1].text, 'Answer.')
})

test('unmatched rounds fall back to plain rendering', () => {
  assert.equal(splitToolTrail('Rewritten answer.', [{ text: 'Original preamble.', calls: [call('search')] }]), null)
  assert.equal(splitToolTrail('Answer.', []), null)
})

test('streamed trail cuts land where the saved rounds end their prose', () => {
  const rounds = [
    { text: 'Let me check the docs.', calls: [call('search', { query: 'x' }, sources(2))] },
    { text: '', calls: [write('index.html')] },
    { text: 'Writing it now.', calls: [write('style.css')] },
  ]
  const raw = 'Let me check the docs.\n\n\n\nWriting it now.\n\nHere is the result.'
  const cuts = trailCuts(raw, rounds)
  assert.ok(cuts)
  // Offsets, not strings: silent rounds join the run before them, so the first
  // cut carries two calls and ends just past the opening prose.
  assert.deepEqual(cuts.map((c) => c.calls.length), [2, 1])
  assert.equal(raw.slice(0, cuts[0].end), 'Let me check the docs.')
  assert.equal(raw.slice(cuts[0].end, cuts[1].end).trim(), 'Writing it now.')
  // The string splitter still describes the same reply.
  const segs = splitToolTrail(raw, rounds)
  assert.deepEqual(segs.map((s) => s.text), ['Let me check the docs.', 'Writing it now.', 'Here is the result.'])
})

test('a trail waits until the paced text has actually reached it', () => {
  const rounds = [{ text: 'Checking.', calls: [call('search', { query: 'x' }, sources(1))] }]
  const raw = 'Checking.\n\nAnswer is coming.'
  // The round has committed, but the reader has only seen part of the prose:
  // showing the trail now would push it under text that is still arriving.
  assert.deepEqual(liveTrailParts(raw, 'Check', rounds), [{ text: 'Check', calls: [] }])
  assert.deepEqual(liveTrailParts(raw, 'Checking.', rounds), [{ text: 'Checking.', calls: rounds[0].calls }, { text: '', calls: [] }])
  const later = liveTrailParts(raw, 'Checking.\n\nAnswer is', rounds)
  assert.deepEqual(later, [{ text: 'Checking.', calls: rounds[0].calls }, { text: 'Answer is', calls: [] }])
  // Nothing releases prose the reader has not been given.
  assert.equal(later[1].text, 'Answer is')
  assert.equal(later.reduce((n, p) => n + p.text.length, 0), 'Checking.\n\nAnswer is'.length - 2)
})

test('splitToolTrail merges silent rounds into the previous segment', () => {
  const rounds = [
    { text: 'Let me check.', calls: [call('search', { query: 'x' }, sources(1))] },
    { text: '', calls: [call('calc')] },
    { text: 'Here is the result.', calls: [] },
  ]
  const segs = splitToolTrail('Let me check.\n\nHere is the result.', rounds)
  assert.ok(segs)
  assert.equal(segs[0].calls.length, 2)
  assert.equal('reasoning' in segs[0], false)
})

test('trailCuts mark where tool calls sit in the live body', () => {
  const rounds = [{ text: 'Let me check.', calls: [call('search', { query: 'x' }, sources(1))] }]
  const cuts = trailCuts('Let me check.\n\nDone.', rounds)
  assert.ok(cuts)
  assert.equal(cuts.length, 1)
  const parts = liveTrailParts('Let me check.\n\nDone.', 'Let me check.\n\nDo', rounds)
  assert.equal(parts[0].calls.length, 1)
  assert.equal('reasoning' in parts[0], false)
})

/* ---- Step rows: live and saved trails ---- */

const hits = (q, urls) => {
  const body = urls.map((u, i) => `[Source S${i + 1}]\nTitle: Page ${i + 1} about ${q}\nURL: ${u}\nSnippet: text`).join('\n\n')
  return `Search evidence for "${q}" (Brave · ${urls.length} source${urls.length === 1 ? '' : 's'})\n\n${body}`
}
const withId = (id, c) => ({ id, ...c })
// A call still in flight: no result yet, as a live delta carries it.
const pending = (id, name, args) => ({ id, name, arguments: JSON.stringify(args) })
const sWith = (id, q, urls, extra = {}) => withId(id, { ...call('search', { query: q }, hits(q, urls)), ...extra })

test('parallel calls each get a row with their own target and outcome', () => {
  const calls = [
    sWith('a', 'rust async', ['https://a.dev/x', 'https://b.dev/y'], { ms: 900 }),
    sWith('b', 'zig comptime', ['https://c.dev/z'], { ms: 1400 }),
    pending('c', 'fetch_page', { url: 'https://d.dev/p' }),
  ]
  const t = trailSummary(calls, { running: true })
  assert.deepEqual(t.rows.map((r) => [r.key, r.outcome, r.target]), [
    ['a', 'done', 'rust async'],
    ['b', 'done', 'zig comptime'],
    ['c', 'running', 'https://d.dev/p'],
  ])
  assert.equal(t.rows[0].detail, '2 results · Brave')
  // Three sources across two finished searches; the running page read adds none yet.
  assert.match(t.title, /^Searched 3 websites/)
  assert.equal(t.rows[2].detail, 'running')
})

test('a failed call keeps its message, and its retry counts toward the title', () => {
  const calls = [
    withId('a', { ...call('search', { query: 'docs' }, 'Search failed: HTTP 503'), error: true, ms: 800 }),
    sWith('b', 'docs', ['https://docs.dev/one', 'https://docs.dev/two'], { ms: 1200 }),
  ]
  const t = trailSummary(calls)
  assert.deepEqual(t.rows.map((r) => r.outcome), ['failed', 'done'])
  assert.equal(t.rows[0].detail, 'failed: Search failed: HTTP 503')
  assert.equal(t.rows[0].links.length, 0)
  assert.equal(t.rows[1].links.length, 2)
  // The failure stays in the title beside the sources that came back.
  assert.equal(t.title, 'Searched 2 websites, a web search failed')
})

test('a failure with no retry stays a failed row', () => {
  const t = trailSummary([withId('x', { ...call('workspace_upsert', { action: 'create', path: 'a.html', content: 'x' }, 'disk full'), error: true })])
  assert.equal(t.rows[0].outcome, 'failed')
  assert.equal(t.rows[0].target, 'a.html')
  assert.equal(t.rows[0].detail, 'failed: disk full')
})

test('denied calls are their own clause and never count as searched', () => {
  const calls = [
    withId('a', { ...call('search', { query: 'q' }, 'The user denied permission to run this tool, so it was not executed.'), error: true, denied: true, ms: 0 }),
    sWith('b', 'q', ['https://q.dev/1'], { ms: 300 }),
  ]
  const t = trailSummary(calls)
  assert.equal(t.rows[0].outcome, 'denied')
  assert.equal(t.rows[0].detail, 'permission denied')
  assert.equal(t.title, 'Searched 1 website, 1 step denied')
})

test('interrupted runs show stopped steps, not running ones, and never count them as searched', () => {
  const calls = [
    sWith('a', 'alpha', ['https://a.dev/1']),
    pending('b', 'search', { query: 'beta' }),
    pending('c', 'fetch_page', { url: 'https://e.dev/2' }),
  ]
  const live = trailSummary(calls, { running: true })
  const stopped = trailSummary(calls, { running: false })
  assert.deepEqual(live.rows.map((r) => r.outcome), ['done', 'running', 'running'])
  assert.deepEqual(stopped.rows.map((r) => r.outcome), ['done', 'stopped', 'stopped'])
  assert.equal(stopped.rows[1].detail, 'stopped before finishing')
  assert.equal(stopped.title, 'Searched 1 website, 2 steps stopped before finishing')
})

test('a settled reply renders the same rows live and after a reload', () => {
  const calls = [
    sWith('a', 'rust', ['https://a.dev/x', 'https://b.dev/y'], { ms: 900 }),
    withId('b', { ...call('search', { query: 'nope' }, 'Search failed: timeout'), error: true, ms: 7000 }),
    sWith('c', 'rust', ['https://b.dev/y', 'https://c.dev/z'], { ms: 1100 }),
    withId('d', { ...call('fetch_page', { url: 'https://a.dev/x' }, 'Page: A\nURL: https://a.dev/x\n\nbody'), ms: 2000 }),
    withId('e', { ...call('workspace_upsert', { action: 'create', path: 'index.html', content: 'x' }, 'ok'), ms: 40 }),
  ]
  // Same calls, reloaded from storage: identical rows and title, since every
  // call has its result and the saved `ms` is all the timing there is.
  const live = trailSummary(calls, { running: true })
  const saved = trailSummary(calls.map((c) => ({ ...c })))
  assert.deepEqual(saved.rows, live.rows)
  assert.equal(saved.title, live.title)
  assert.equal(saved.kind, live.kind)
  // A repeated source is listed once, on the first row that shows it.
  assert.deepEqual(saved.rows[2].links.map((l) => l.url), ['https://c.dev/z'])
})

test('a live call under the slow threshold shows no timer, one over it does', () => {
  const calls = [pending('a', 'search', { query: 'q' }), pending('b', 'search', { query: 'r' })]
  const at = { a: 4000, b: SLOW_STEP_MS + 1 }
  const t = trailSummary(calls, { running: true, elapsed: (k) => at[k] })
  assert.deepEqual(t.rows.map((r) => [r.ms, r.timer]), [[4000, false], [SLOW_STEP_MS + 1, true]])
})

test('a settled step is timed from its saved ms, and only above the threshold', () => {
  const t = trailSummary([
    withId('a', { ...call('search', { query: 'q' }, hits('q', ['https://x.dev/1'])), ms: SLOW_STEP_MS }),
    withId('b', { ...call('search', { query: 'r' }, hits('r', ['https://x.dev/2'])), ms: SLOW_STEP_MS + 1 }),
  ])
  assert.deepEqual(t.rows.map((r) => r.timer), [false, true])
  assert.equal(t.rows[1].ms, SLOW_STEP_MS + 1)
})

test('step keys come from the call id, else from name and position', () => {
  assert.equal(stepKey({ id: 'abc', name: 'search' }, 3), 'abc')
  assert.equal(stepKey({ name: 'search' }, 3), 'search#3')
})

test('lean history stays collapsible without inventing stopped searches or website counts', async () => {
  const { pruneChatForPersist } = await import('./persistence.ts')
  const { shapeMessageForSync } = await import('./storage/syncShaping.ts')
  const calls = [sWith('a', 'alpha', ['https://a.dev/1']), sWith('b', 'beta', ['https://b.dev/2'])]
  const saved = pruneChatForPersist({ msgs: [{ r: 'assistant', t: 'Answer', toolRounds: [{ calls }] }] })
  assert.deepEqual(pruneChatForPersist(saved), saved)
  const local = trailSummary(saved.msgs[0].toolRounds[0].calls)
  assert.equal(local.title, '2 web searches')
  assert.deepEqual(local.rows.map(r => r.target), ['alpha', 'beta'])
  const remote = shapeMessageForSync(saved.msgs[0])
  assert.ok(!JSON.stringify(remote).includes('alpha'))
  const synced = trailSummary(remote.toolRounds[0].calls)
  assert.equal(synced.title, local.title)
  assert.equal(synced.rows[0].target, '')
})
