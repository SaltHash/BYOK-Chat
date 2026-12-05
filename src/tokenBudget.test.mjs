import test from 'node:test'
import assert from 'node:assert/strict'
import { GENERAL_PROMPT_TEXT, DEFAULT_PROMPT_PRESETS, DEFAULT_FEATURES } from './store.ts'
import { DEFAULT_QUALITIES } from './flair.ts'
import { DEFAULT_SKILL_STATE } from './skills.ts'
import { planRequest } from './chatPlan.ts'
import { toolsFor } from './engine.ts'
import { DEFAULT_TOOLS } from './meta.ts'

/* Every turn pays for the system prompt and every enabled tool schema before
 * it pays for a single message, and a long chat pays again on every tool
 * round. Both are text, so they grow silently: a rewritten tool description
 * once added thousands of characters to every request without anyone noticing.
 * This ceiling is the guard. Raise it deliberately, with the audit script
 * (`scripts/token-audit.mjs`) showing why the extra tokens earn their place.
 *
 * Measured at 4 characters per token, the same scale as the context meter:
 *   before the 2026-12 audit:  8,072 (system 1,848 + tools 6,224, including
 *     the two hidden skill tools the store always adds)
 *   after trimming duplicated skill and tool prose:  7418
 */
const BUDGET = 7_500
const CPT = 4
const tokens = (text) => Math.ceil(String(text).length / CPT)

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

const { sys } = planRequest(state, { id: 'u', r: 'user', t: 'hi' }, DEFAULT_FEATURES)
const enabled = { ...DEFAULT_TOOLS, use_skill: true, create_skill: true }
const tools = toolsFor(enabled, 'openai')
const overhead = tokens(sys) + tokens(JSON.stringify(tools))

test('the fixed cost of a default turn stays within its budget', () => {
  assert.ok(
    overhead <= BUDGET,
    `a default turn now costs ${overhead} tokens before any message (${tokens(sys)} system + ${tokens(JSON.stringify(tools))} tools), over the ${BUDGET} budget`,
  )
})

test('the guard measures the hidden skill tools the request sends', () => {
  const names = tools.map((t) => (t.function ?? t).name)
  assert.ok(names.includes('use_skill') && names.includes('create_skill'), 'the guard must count both hidden skill tools')
})

test('no tool spends more than 600 tokens describing itself', () => {
  // The schema has to repeat its field names and types: the model reads those
  // in the request, not in the prose. So the prose is where the cost hides,
  // and a description that restates its own schema is pure waste.
  for (const t of tools) {
    const spec = t.function ?? t
    const size = tokens(spec.description ?? '')
    assert.ok(size <= 600, `${spec.name}'s description is ${size} tokens; let the schema carry the detail instead`)
  }
})
