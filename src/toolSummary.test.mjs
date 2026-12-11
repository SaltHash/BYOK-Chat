import test from 'node:test'
import assert from 'node:assert/strict'
const { summarizeToolCalls, splitToolTrail, trailCuts, liveTrailParts } = await import('./toolSummary.ts')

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
