/* End-to-end citation flow for a normal chat: the standing citation rule,
 * run-wide citation ids across searches, and citable page reads, through the
 * real store and engine with a fake fetch. */
import test from 'node:test'
import assert from 'node:assert/strict'

const storeMap = new Map()
globalThis.localStorage = {
  get length() { return storeMap.size },
  key: (i) => [...storeMap.keys()][i] ?? null,
  getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
  setItem: (k, v) => { storeMap.set(k, String(v)) },
  removeItem: (k) => { storeMap.delete(k) },
}
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0)
globalThis.cancelAnimationFrame = (id) => clearTimeout(id)

const json = (obj) => new Response(JSON.stringify(obj), { headers: { 'content-type': 'application/json' } })
const openai = (message) => json({ choices: [{ message }], usage: { prompt_tokens: 20, completion_tokens: 10 } })
const call = (id, name, args) => openai({ content: name, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] })

let searchN = 0
let systems = []
const realFetch = globalThis.fetch
const mockFetch = async (url, init) => {
  const u = String(url)
  if (u.includes('/api/search')) {
    searchN++
    // The server numbers every response from S1, so the app must renumber.
    return json({ query: 'fusion', searchedAt: 'now', provider: 'tinyfish', results: [
      { id: 'S1', title: `A${searchN}`, url: `https://a${searchN}.test/p`, snippet: `snippet a${searchN}` },
      { id: 'S2', title: `B${searchN}`, url: `https://b${searchN}.test/p`, snippet: `snippet b${searchN}` },
    ] })
  }
  if (u.includes('/api/extract')) return json({ url: 'https://extra.test/p', title: 'Extra page', text: 'A page body about fusion.', truncated: false })
  if (u.includes('/chat/completions')) {
    const body = JSON.parse(init.body)
    const sys = body.messages[0]?.content ?? ''
    if (sys.startsWith('Create a brief, specific topic label')) return openai({ content: 'Fusion Progress' })
    systems.push(sys)
    const rounds = body.messages.filter((m) => m.role === 'tool').length
    if (rounds === 0) return call('c1', 'search', { query: 'first' })
    if (rounds === 1) return call('c2', 'search', { query: 'second' })
    if (rounds === 2) return call('c3', 'fetch_page', { url: 'https://extra.test/p' })
    return openai({ content: 'Fusion improves [S1], and the page confirms it [S5].' })
  }
  throw new Error('unexpected fetch ' + u)
}

const { useS } = await import('../src/store.ts')
const { collectMessageSources, citationCoverage } = await import('../src/citations.ts')

const lastAssistant = () => {
  const s = useS.getState()
  const c = s.chats.find((x) => x.id === s.chat)
  return [...(c?.msgs ?? [])].reverse().find((m) => m.r === 'assistant')
}
const wait = async (fn, ms = 5000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 10)) }
  return false
}
const replied = () => !useS.getState().busy && !!lastAssistant()?.t
const resetStore = (search = {}) => {
  const s = useS.getState()
  useS.setState({
    eps: [{ id: 'e1', name: 'Test', type: 'openai', url: 'https://api.test/v1', key: 'k', model: 'm1', models: ['m1'], modelsMode: 'separate', on: true }],
    sel: { k: 'ep', id: 'e1', model: 'm1' }, chats: [], chat: '', busy: false, notice: null,
    search: { ...s.search, provider: 'tinyfish', citeStyle: 'inline', keys: { tinyfish: 'k', you: '', exa: '', firecrawl: '', brightdata: '' }, reader: true, ...search },
    tools: { ...s.tools, search: true, fetch_page: true },
    features: { ...s.features, tools: true, playlists: false },
    params: { ...s.params, def: true },
    widgetPrefs: { ...s.widgetPrefs, charsPerToken: 4, contextLimit: 128000 },
  })
}
const sendFusion = async (search = {}) => {
  globalThis.fetch = mockFetch
  searchN = 0
  systems = []
  resetStore(search)
  assert.equal(await useS.getState().send('what is happening with fusion?', []), true)
  assert.equal(await wait(replied), true, 'the reply should finish')
}
test.after(() => { globalThis.fetch = realFetch })

test('the citation rule is re-sent in every round of a grounded chat, and inverted when citations are off', async () => {
  await sendFusion()
  assert.ok(systems.length >= 4, `expected at least 4 rounds, saw ${systems.length}`)
  for (const sys of systems) {
    assert.match(sys, /cite every factual claim from web evidence inline/)
    assert.match(sys, /never invent an id/i)
  }
  assert.doesNotMatch(systems[0], /Web search evidence/)

  await sendFusion({ citeStyle: 'off' })
  for (const sys of systems) assert.match(sys, /do not put \[S1\]/)
  const page = lastAssistant().toolRounds[2].calls[0].result
  assert.match(page, /\[Source S5\]/)
  assert.doesNotMatch(page, /Cite this page as/)
  assert.deepEqual(collectMessageSources(lastAssistant().toolRounds).map((s) => s.citeId), ['S1', 'S2', 'S3', 'S4', 'S5'])
})

test('citations in a grounded chat resolve to the source the model was shown', async () => {
  await sendFusion()
  const m = lastAssistant()
  const rounds = m.toolRounds ?? []
  assert.equal(rounds.length, 3)
  assert.match(rounds[0].calls[0].result, /\[Source S1\]/)
  assert.match(rounds[0].calls[0].result, /\[Source S2\]/)
  assert.match(rounds[1].calls[0].result, /\[Source S3\]/)
  assert.match(rounds[1].calls[0].result, /\[Source S4\]/)
  assert.doesNotMatch(rounds[1].calls[0].result, /\[Source S1\]/)
  const page = rounds[2].calls[0].result
  assert.match(page, /\[Source S5\]/)
  assert.match(page, /Cite this page as \[S5\]/)
  const sources = collectMessageSources(m.toolRounds)
  assert.deepEqual(sources.map((s) => s.citeId), ['S1', 'S2', 'S3', 'S4', 'S5'])
  assert.deepEqual(citationCoverage(m.toolFinal ?? m.t, sources).unknown, [])
})
