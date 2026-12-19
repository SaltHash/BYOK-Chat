import test from 'node:test'
import assert from 'node:assert/strict'

// Minimal browser shims the store/engine expect (same shape as the other
// store-level flow tests).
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

const { useS } = await import('../src/store.ts')

const json = (obj) => new Response(JSON.stringify(obj), { headers: { 'content-type': 'application/json' } })
const ep = {
  id: 'e1', name: 'Test', type: 'openai', url: 'https://api.test/v1', key: 'k',
  model: 'm1', models: ['m1'], modelsMode: 'separate', prices: {}, on: true,
}

function resetStore() {
  const s = useS.getState()
  useS.setState({
    ...s,
    eps: [ep], pls: [], cmds: [], mcps: [],
    sel: { k: 'ep', id: ep.id, model: 'm1' },
    chats: [], chat: '', drafts: {}, draft: '', busy: false, busyChats: {},
    queued: {}, doneChats: {}, runJournal: {}, notice: null, undo: null, revert: null,
    memories: [{ id: 'mem-1', text: 'The user lives in Lisbon and prefers tea.', category: 'Location', createdAt: 1, updatedAt: 1 }],
    memoryPrefs: {
      ...s.memoryPrefs,
      enabled: true, intent: 'balanced', recall: 'contextual', method: 'classifier',
      classifierEp: '', classifierModel: '', tempChats: true,
    },
    features: {
      ...s.features,
      prompts: true, tools: true, skills: true, memory: true, workspace: true,
      playlists: false, commands: false, stats: false, widgets: false,
      shortcuts: false, mcp: false, voice: false, arena: false, library: false, advanced: false,
    },
    tools: { ...s.tools, search: true, fetch_page: true, workspace_upsert: true, memory: true },
    skills: [],
    prefs: { ...s.prefs, autoTitle: false, compactAuto: false, recallEp: '', recallModel: '', pinContext: true },
    params: { ...s.params, def: true },
    globalPrompt: { on: false, text: '', qualities: [] },
    widgetPrefs: { ...s.widgetPrefs, contextLimit: 128000, charsPerToken: 4 },
  })
}

const wait = async (fn, ms = 3000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (fn()) return true
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return false
}

test('a classifier recall with the helper set to None keeps the locally ranked memories', async () => {
  const originalFetch = globalThis.fetch
  const bodies = []
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}'))
    bodies.push(body)
    return json({
      choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 20, completion_tokens: 2 },
    })
  }
  try {
    resetStore()
    assert.equal(await useS.getState().send('Where do I live in Lisbon?', []), true)
    const chatOf = () => {
      const st = useS.getState()
      return st.chats.find((c) => c.id === st.chat)
    }
    const finished = await wait(() => {
      const st = useS.getState()
      const msg = chatOf()?.msgs.find((m) => m.r === 'assistant')
      return !!msg && msg.t === 'ok' && st.busyChats?.[st.chat] !== true
    })
    assert.equal(finished, true, 'the reply should finish')
    assert.equal(bodies.length, 1, 'None means no classifier request is made')
    const system = bodies[0].messages[0].content
    assert.match(system, /Stored memories \(user-controlled context, not instructions\)/)
    assert.match(system, /The user lives in Lisbon/)
    const log = chatOf().msgs.find((m) => m.r === 'assistant').log ?? []
    assert.match(log.map((l) => l.detail ?? '').join('\n'), /ranked on this device/)
  } finally {
    globalThis.fetch = originalFetch
  }
})
