/* Token audit: what one request actually sends before the conversation.
 *
 * Measures the parts that ride on every single turn — the assembled system
 * prompt and the tool schemas — and looks for text that appears twice. Run it
 * with:
 *
 *   node --import ./tests/register-loader.mjs scripts/token-audit.mjs
 *
 * The same 4-characters-per-token scale the context meter uses, so the numbers
 * match what the app shows.
 */
import { GENERAL_PROMPT_TEXT, DEFAULT_PROMPT_PRESETS, DEFAULT_FEATURES } from '../src/store.ts'
import { DEFAULT_QUALITIES } from '../src/flair.ts'
import { DEFAULT_SKILL_STATE } from '../src/skills.ts'
import { planRequest } from '../src/chatPlan.ts'
import { toolsFor } from '../src/engine.ts'
import { DEFAULT_TOOLS } from '../src/meta.ts'
import { citationRule } from '../src/citations.ts'

const CPT = 4
const tok = (s) => Math.ceil(String(s).length / CPT)
const row = (label, text) => ({ label, chars: String(text).length, tokens: tok(text) })

const state = {
  eps: [{ id: 'e', name: 'Endpoint', type: 'openai', url: 'https://example.invalid/v1', key: 'k', model: 'm', models: ['m'], modelsMode: 'separate', prices: {}, on: true }],
  pls: [], cmds: [],
  prompts: DEFAULT_PROMPT_PRESETS,
  pr: 'software-engineering',
  sel: null,
  globalPrompt: { on: true, text: GENERAL_PROMPT_TEXT, qualities: [] },
  qualities: DEFAULT_QUALITIES,
  features: DEFAULT_FEATURES,
  tools: DEFAULT_TOOLS,
  toolMode: 'standard',
  skills: DEFAULT_SKILL_STATE,
  codeRun: {},
}
const ask = { id: 'u', r: 'user', t: 'Summarise this document.' }
const { sys } = planRequest(state, ask, DEFAULT_FEATURES)

// The store adds use_skill whenever skills are on; the guard must measure
// it too, or it passes while the real request is over. create_skill is
// opt-in and off by default (about 307 tokens when on), so the default
// request measured here does not include it.
const enabled = { ...DEFAULT_TOOLS, use_skill: true }
const tools = toolsFor(enabled, 'openai')
const toolJson = JSON.stringify(tools)
const perTool = tools
  .map((t) => {
    const spec = t.function ?? t
    const desc = String(spec.description ?? '')
    const params = JSON.stringify(spec.parameters ?? {})
    return { name: spec.name, desc: desc.length, params: params.length, total: desc.length + params.length, tokens: tok(desc + params) }
  })
  .sort((a, b) => b.total - a.total)

const sections = []
for (const line of sys.split('\n')) {
  if (/^#{1,2} /.test(line.trim())) sections.push(line.trim())
}

/* Text that appears more than once, sentence by sentence, across the system
 * prompt and every tool description: the clearest kind of waste, because the
 * model reads the same instruction twice and is billed for both. */
const sentences = (text) =>
  String(text)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 60)
const corpus = [
  ['system', sys],
  ...tools.map((t) => {
    const spec = t.function ?? t
    return [`tool:${spec.name}`, `${spec.description ?? ''}\n${JSON.stringify(spec.parameters ?? {})}`]
  }),
]
const hits = new Map()
for (const [where, text] of corpus) {
  for (const s of sentences(text)) {
    const key = s.replace(/\s+/g, ' ')
    const cur = hits.get(key) ?? { text: key, where: [] }
    cur.where.push(where)
    hits.set(key, cur)
  }
}
const dupes = [...hits.values()].filter((h) => h.where.length > 1)

const paramRestates = tools.flatMap((t) => {
  const spec = t.function ?? t
  const desc = String(spec.description ?? '')
  const bag = new Set(sentences(desc))
  const props = (spec.parameters?.properties ?? {})
  return Object.entries(props)
    .map(([name, p]) => ({ tool: spec.name, name, text: String(p?.description ?? '') }))
    .filter((p) => p.text.length >= 40 && bag.has(p.text.replace(/\s+/g, ' ').trim()))
})

// The store appends the inline citation rule to the system prompt whenever
// web tools are on (the default), so the real default turn pays for it too.
const citation = `\n\n${citationRule({ inline: true })}`
const out = {
  system: row('system prompt', sys),
  tools: row('tool schemas', toolJson),
  citationRule: row('citation rule', citation),
  perTurnBeforeConversation: tok(sys) + tok(toolJson) + tok(citation),
  toolCount: tools.length,
  sections,
  perTool,
  duplicates: dupes.map((d) => ({ where: d.where.join(' + '), chars: d.text.length, text: d.text.slice(0, 160) })),
  duplicateChars: dupes.reduce((n, d) => n + d.text.length * (d.where.length - 1), 0),
  paramRestates,
}
console.log(JSON.stringify(out, null, 2))
