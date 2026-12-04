import test from 'node:test'
import assert from 'node:assert/strict'
const { summarizeToolCalls, splitToolTrail, trailCuts, liveTrailParts } = await import('./toolSummary.ts')

const sources = (n) => Array.from({ length: n }, (_, i) => `[Source S${i + 1}]`).join('\n')
const call = (name, args = {}, result = '') => ({ name, arguments: JSON.stringify(args), result })
const write = (path, action = 'create') => call('workspace_upsert', { action, path, content: 'x' })

test('web searches count the sources they brought back', () => {
  const out = summarizeToolCalls([call('search', { query: 'a' }, sources(2)), call('search', { query: 'b' }, sources(3)), call('search', { query: 'c' }, sources(3))])
  assert.equal(out.title, 'Searched 8 websites')
  assert.deepEqual(out.clauses.map((c) => c.kind), ['search'])
})

test('a search with no stored results counts the sites it fetches', () => {
  const out = summarizeToolCalls([call('search', { query: 'a' }), call('search', { query: 'b' })], { perSearch: 8 })
  assert.equal(out.title, 'Searched 16 websites')
  const mixed = summarizeToolCalls([call('search', { query: 'a' }, sources(3)), call('search', { query: 'b' })], { perSearch: 8 })
  assert.equal(mixed.title, 'Searched 11 websites')
})

test('writes name one or two files and count more', () => {
  assert.equal(summarizeToolCalls([write('index.html')]).title, 'Wrote index.html')
  assert.equal(summarizeToolCalls([write('index.html'), write('style.css')]).title, 'Wrote index.html and style.css')
  assert.equal(summarizeToolCalls([write('a.html'), write('b.css'), write('c.js')]).title, 'Wrote 3 files')
  assert.equal(summarizeToolCalls([write('src/app/main.ts')]).title, 'Wrote main.ts')
})

test('mixed tools collapse into one sentence', () => {
  const out = summarizeToolCalls([
    call('search', { query: 'x' }, sources(3)),
    call('fetch_page', { url: 'https://example.com' }, JSON.stringify({ title: 'Example', url: 'https://example.com' })),
    write('index.html'),
    write('style.css'),
  ])
  assert.equal(out.title, 'Searched 3 websites, read 1 page, wrote index.html and style.css')
})

test('reads and deletes stay distinct from writes', () => {
  const out = summarizeToolCalls([write('old.txt', 'delete'), call('workspace_upsert', { action: 'read', path: 'a.txt' })])
  assert.equal(out.title, 'Deleted old.txt, read 1 workspace file')
})

test('refused, failed and dry-run file calls never read as writes', () => {
  const refused = { ...write('index.html', 'update'), error: true }
  const read = call('workspace_upsert', { action: 'read', path: 'index.html' })
  assert.equal(summarizeToolCalls([refused, read]).title, 'Read 1 workspace file')
  // A failed delete changed nothing either.
  assert.equal(summarizeToolCalls([{ ...write('old.txt', 'delete'), error: true }]).title, 'Used 1 tool')
  // A dry-run patch shows a diff without saving it.
  assert.equal(summarizeToolCalls([call('workspace_upsert', { action: 'patch', path: 'index.html', dryRun: true })]).title, 'Used 1 tool')
  // Failed page reads are not pages that were read.
  const pages = [call('fetch_page', { url: 'https://a.test' }, JSON.stringify({ title: 'A', url: 'https://a.test' })), { ...call('fetch_page', { url: 'https://b.test' }), error: true }]
  assert.equal(summarizeToolCalls(pages).title, 'Read 1 page')
})

test('reads count distinct files, and failed searches count nothing', () => {
  const read = (path, startLine) => call('workspace_upsert', { action: 'read', path, ...(startLine ? { startLine } : {}) })
  // Paging through one file is one file read, not one per window.
  assert.equal(summarizeToolCalls([read('index.html', 1), read('index.html', 401), read('index.html', 60)]).title, 'Read 1 workspace file')
  assert.equal(summarizeToolCalls([read('a.txt'), read('b.txt')]).title, 'Read 2 workspace files')
  // A search that errored (rate limit, timeout) fetched no website.
  const failed = { ...call('search', { query: 'x' }), error: true }
  assert.equal(summarizeToolCalls([failed]).title, 'Used 1 tool')
  assert.equal(summarizeToolCalls([failed, call('search', { query: 'y' }, sources(2))]).title, 'Searched 2 websites')
})

test('other tools read as actions, not tool ids', () => {
  assert.equal(summarizeToolCalls([call('run_code', { language: 'python', code: 'print(1)' })]).title, 'Ran code')
  assert.equal(summarizeToolCalls([call('run_code', {}), call('generate_image', {})]).title, 'Used 2 tools')
  assert.equal(summarizeToolCalls([]).title, 'Tool calls')
})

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

test('a reply that opens with a tool call cuts at the very start', () => {
  const rounds = [{ text: '', calls: [call('search', { query: 'x' }, sources(1))] }]
  const cuts = trailCuts('Answer.', rounds)
  assert.ok(cuts)
  assert.equal(cuts[0].end, 0)
  assert.deepEqual(liveTrailParts('Answer.', '', rounds), [{ text: '', calls: rounds[0].calls }, { text: '', calls: [] }])
  assert.deepEqual(liveTrailParts('Answer.', 'Ans', rounds), [{ text: '', calls: rounds[0].calls }, { text: 'Ans', calls: [] }])
})

test('unmatched rounds have no cuts, so the live body shows plain prose', () => {
  assert.equal(trailCuts('Rewritten answer.', [{ text: 'Original preamble.', calls: [call('search')] }]), null)
  assert.equal(trailCuts('Answer.', []), null)
  assert.deepEqual(liveTrailParts('Answer.', 'Ans', [{ text: 'Original preamble.', calls: [call('search')] }]), [{ text: 'Ans', calls: [] }])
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

test('the growing piece is always last and never carries calls', () => {
  const rounds = [
    { text: 'First.', calls: [call('calc', { expression: '1+1' })] },
    { text: 'Second.', calls: [call('count', { text: 'a b' })] },
  ]
  const raw = 'First.\n\nSecond.\n\nThird is still writing.'
  const parts = liveTrailParts(raw, raw, rounds)
  assert.equal(parts.length, 3)
  assert.deepEqual(parts.map((p) => p.text), ['First.', 'Second.', 'Third is still writing.'])
  assert.deepEqual(parts.map((p) => p.calls.length), [1, 1, 0])
})
