import test from 'node:test'
import assert from 'node:assert/strict'

const r = await import('./recall.ts')

test('chat search scopes preserve the right message and title priority', () => {
  const chats = [
    { id: 'a', title: 'Notes', msgs: [
      { id: 'p', r: 'user', t: 'Find 京都' },
      { id: 'r', r: 'assistant', t: '京都 '.repeat(120) },
    ] },
    { id: 'b', title: '京都', msgs: [] },
  ]
  const search = scope => r.searchChats(chats, '京都', 30, scope)
  assert.deepEqual(search('all').map(h => h.chatId), ['b', 'a'])
  assert.deepEqual(search('titles').map(h => h.msgId), [null])
  assert.deepEqual(search('user').map(h => h.msgId), ['p'])
  assert.deepEqual(search('assistant').map(h => h.msgId), ['r'])
  assert.equal(search('user')[0].match, '京都')
})

test('ranking puts the best match first and ignores zero scores', () => {
  const docs = [
    { id: 'a', text: 'unrelated words here' },
    { id: 'b', text: 'climate report shows warming trends in the climate data' },
    { id: 'c', text: 'climate' },
  ]
  const ranked = r.rankDocs('climate report', docs, 8)
  assert.equal(ranked[0].id, 'b')
  assert.ok(ranked.every((x) => x.score > 0))
  assert.deepEqual(r.rankDocs('', docs), [])
  assert.deepEqual(r.rankDocs('zzzqqq', docs), [])

  const chats = [
    { id: 'c1', title: 'Gardening tips', msgs: [{ id: 'm1', r: 'user', t: 'how do I prune roses in spring season' }] },
    { id: 'c2', title: 'Rose pruning guide', msgs: [{ id: 'm2', r: 'user', t: 'hello there' }] },
    { id: 'c3', title: 'Cooking', msgs: [{ id: 'm3', r: 'user', t: 'unrelated dinner plans' }] },
  ]
  const hits = r.searchChats(chats, 'rose pruning')
  assert.deepEqual(hits.map((h) => h.chatId), ['c2', 'c1'], 'title hits rank before body hits')
  assert.equal(hits[0].title, true)
  assert.deepEqual(r.searchChats(chats, '   '), [])
})

test('memory modes filter as labelled', () => {
  const mems = [
    { id: '1', text: 'user likes dark mode themes', category: 'Preferences' },
    { id: '2', text: 'project deadline is friday the 13th', category: 'Work' },
    { id: '3', text: 'favorite pizza topping is mushrooms', category: 'Food' },
  ]
  assert.equal(r.rankMemories(mems, 'q', 'holistic').length, 3)
  assert.ok(r.rankMemories(mems, 'what is my project deadline', 'contextual').some((m) => m.id === '2'))
  assert.ok(!r.rankMemories(mems, 'what is my project deadline', 'contextual').some((m) => m.id === '3'))
  assert.deepEqual(r.rankMemories([], 'q', 'contextual'), [])
})

test('near-duplicates are detected and merged; a fresh fact is appended', () => {
  const mems = [
    { id: 'a', text: 'user prefers dark mode interface themes' },
    { id: 'b', text: 'user prefers dark mode interface themes always' },
    { id: 'c', text: 'deadline friday release notes' },
  ]
  const pairs = r.findDuplicatePairs(mems, 0.75)
  assert.deepEqual(pairs.map((p) => [p.a, p.b]), [['a', 'b']])
  const base = mems.map((m) => ({ ...m, category: 'General' }))
  const merged = r.mergeMemory(base, { id: 'n', text: 'user prefers dark mode interface themes!', category: 'Prefs', createdAt: 1, updatedAt: 2 })
  assert.equal(merged.merged, true); assert.equal(merged.memories.length, 3)
  const fresh = r.mergeMemory(base, { id: 'n', text: 'completely unrelated fact xyzzy', category: 'G', createdAt: 1, updatedAt: 2 })
  assert.equal(fresh.merged, false); assert.equal(fresh.memories.length, 4)
})

test('route cache keys on normalized text, expires, and evicts past capacity', () => {
  const c = new r.RouteCache(1000, 2)
  c.set('pl', '  Hello   WORLD ', 'm1', 0)
  assert.equal(c.get('pl', 'hello world', 500), 'm1')
  assert.equal(c.get('pl', 'hello world', 1500), null)
  c.set('pl', 'a', 'm1', 0); c.set('pl', 'b', 'm2', 0); c.set('pl', 'c', 'm3', 0)
  assert.equal(c.size, 2)
})

test('ordering respects ordered/fastest/cheapest; stats accumulate', () => {
  const cands = [{ id: 'e1', model: 'slow' }, { id: 'e2', model: 'fast' }, { id: 'e3', model: 'new' }]
  const prices = { 'e1::slow': 30, 'e2::fast': 5 }
  const priceOf = (c) => prices[`${c.id}::${c.model}`]
  const stats = { 'e1::slow': { calls: 10, fails: 0, ms: 50000 }, 'e2::fast': { calls: 10, fails: 0, ms: 5000 } }
  assert.deepEqual(r.orderEndpoints(cands, {}, 'ordered', priceOf).map((c) => c.model), ['slow', 'fast', 'new'])
  assert.deepEqual(r.orderEndpoints(cands, stats, 'fastest', priceOf).map((c) => c.model), ['new', 'fast', 'slow'])
  assert.deepEqual(r.orderEndpoints(cands, stats, 'cheapest', priceOf).map((c) => c.model), ['fast', 'slow', 'new'])
  assert.ok(r.routeScore(undefined) < 0)
  const next = r.recordRoute(undefined, 120, false)
  assert.deepEqual(r.recordRoute(next, 80, true), { calls: 2, fails: 1, ms: 200 })
})
