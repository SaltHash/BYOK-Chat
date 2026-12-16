/* Localhost-only test models. The endpoint is a real same-origin API route
 * (`/api/mock/chat/completions`) served by the Node host in development; the
 * browser never calls a provider. These helpers are shared by the store (to
 * offer the endpoint) and the research tool loop (to return canned evidence
 * instead of calling a search provider).
 *
 * `mock-demo` streams text, calls a couple of real local tools in the middle of
 * the reply and continues from their results. `mock-script` plays a script
 * instead: a fenced ```mock block in the message you send (text, tool
 * calls, delays, errors, usage, raw chunks), one step per assistant turn. The
 * mock's own reply explains the schema whenever a script is missing or
 * malformed, so nothing has to be looked up elsewhere. The endpoint executes
 * real app tools, so a script can call any tool that exists now or later without
 * the mock knowing it. Deep research is answered by the mock itself, since its
 * plan call happens before any chat turn and cannot carry a script. */

export const LOCAL_MOCK_ENDPOINT_ID = 'local-test-models'
export const LOCAL_MOCK_MODELS = ['mock-demo', 'mock-script'] as const

export const isLocalHost = (): boolean => {
  if (typeof location === 'undefined') return false
  return location.hostname === 'localhost' || location.hostname === '127.0.0.1' || location.hostname === '[::1]' || location.hostname === '::1'
}

export const isLocalMockEndpoint = (e: { id?: string; url?: string } | null | undefined): boolean => {
  if (e?.id === LOCAL_MOCK_ENDPOINT_ID) return true
  const raw = String(e?.url ?? '').trim()
  if (!raw) return false
  try {
    const base = typeof location !== 'undefined' ? location.origin : 'http://localhost'
    const u = new URL(raw, base)
    if (u.pathname !== '/api/mock' && !u.pathname.startsWith('/api/mock/')) return false
    if (u.origin !== new URL(base).origin) return false
    return typeof location === 'undefined' || isLocalHost()
  } catch { return false }
}

export function localMockEndpoint() {
  const origin = typeof location !== 'undefined' ? location.origin : ''
  return {
    id: LOCAL_MOCK_ENDPOINT_ID,
    name: 'Local test models',
    type: 'openai' as const,
    url: `${origin}/api/mock`,
    key: '',
    model: LOCAL_MOCK_MODELS[0],
    models: [...LOCAL_MOCK_MODELS],
    modelsAt: Date.now(),
    modelsMode: 'separate' as const,
    modelNames: {
      'mock-demo': 'Demo stream',
      'mock-script': 'Scripted mock',
    },
    modelContext: { 'mock-demo': 128000, 'mock-script': 128000 },
    prices: {},
    preset: '',
    on: true,
  }
}

/** The seeded endpoint with exactly the current test models. `merge` applies
 *  this on load, so a model added to (or retired from) the mock arrives on the
 *  next reload without a provider refresh or a reset — while an endpoint the
 *  user edited (name, key, model names) keeps those edits. */
export function withLocalMockModels<T extends { models?: string[]; modelNames?: Record<string, string>; modelContext?: Record<string, number>; model?: string }>(ep: T): T {
  const seeded = localMockEndpoint()
  const names: Record<string, string> = { ...seeded.modelNames }
  const context: Record<string, number> = { ...seeded.modelContext }
  for (const id of LOCAL_MOCK_MODELS) {
    if (ep.modelNames?.[id]) names[id] = ep.modelNames[id]
    if (ep.modelContext?.[id]) context[id] = ep.modelContext[id]
  }
  return {
    ...ep,
    models: [...LOCAL_MOCK_MODELS],
    modelNames: names,
    modelContext: context,
    model: LOCAL_MOCK_MODELS.includes(ep.model as (typeof LOCAL_MOCK_MODELS)[number]) ? (ep.model as string) : seeded.model,
  }
}

const MOCK_SOURCES = [
  {
    title: 'Mock Research Brief: Local Demonstration Dataset',
    url: 'https://example.com/mock-research/brief',
    snippet: 'A synthetic research brief used by the local test model. It reports a clear three-part finding and notes the limits of its fictional sample.',
  },
  {
    title: 'Mock Field Notes: Secondary Analysis',
    url: 'https://example.com/mock-research/field-notes',
    snippet: 'Independent secondary notes that corroborate the brief on two points and disagree on one. Useful for testing how a report handles contested evidence.',
  },
  {
    title: 'Mock Dataset Documentation',
    url: 'https://example.com/mock-research/dataset',
    snippet: 'Documentation for the fictional dataset behind the local demo. Primary-source style, with definitions, method notes and a dated revision history.',
  },
]

/** Canned search evidence for deep research while a local mock endpoint runs.
 *  It keeps the whole research flow exercised without touching a provider. */
export function mockSearchData(query: string) {
  return {
    query,
    provider: 'local test model',
    searchedAt: new Date().toISOString().replace('T', ' ').slice(0, 16),
    results: MOCK_SOURCES.map((source, i) => ({ ...source, id: `S${i + 1}` })),
  }
}
