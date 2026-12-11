import test from 'node:test'
import assert from 'node:assert/strict'
import { GENERAL_PROMPT_TEXT, DEFAULT_FEATURES } from './store.ts'
import { DEFAULT_QUALITIES } from './flair.ts'
import { BUILTIN_SKILLS, DEFAULT_SKILL_STATE, SKILL_TOOL_NAME } from './skills.ts'
import { planRequest } from './chatPlan.ts'
import { SKILL_BACKED_SCHEMA, TOOL_REGISTRY, toolsFor } from './engine.ts'
import { DEFAULT_TOOLS } from './meta.ts'
import { citationRule } from './citations.ts'

/* Guard: default-turn system+tool text must stay under BUDGET; measure with scripts/token-audit.mjs. */
const BUDGET = 4_700
const CPT = 4
const tokens = (text) => Math.ceil(String(text).length / CPT)

const state = {
  eps: [{ id: 'e', name: 'Endpoint', type: 'openai', url: 'https://example.invalid/v1', key: 'k', model: 'm', models: ['m'], modelsMode: 'separate', prices: {}, on: true }],
  pls: [], cmds: [],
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
// use_skill rides whenever skills are on. create_skill is opt-in and off by
// default, so the default-turn measurement must not include it.
const enabled = { ...DEFAULT_TOOLS, use_skill: true }
const tools = toolsFor(enabled, 'openai')
// The store appends the inline citation rule whenever web tools are on
// (fetch_page is on by default), so the guard must count it or it passes
// while the real default request is over budget.
const overhead = tokens(sys) + tokens(JSON.stringify(tools)) + tokens(`\n\n${citationRule({ inline: true })}`)

test('the fixed cost of a default turn stays within its budget', () => {
  assert.ok(
    overhead <= BUDGET,
    `a default turn now costs ${overhead} tokens before any message (${tokens(sys)} system + ${tokens(JSON.stringify(tools))} tools), over the ${BUDGET} budget`,
  )
})

test('a tool whose manual is a skill sends a pointer, not the manual', () => {
  const sent = new Map(toolsFor(enabled, 'openai').map((t) => [t.function.name, t.function]))
  const guided = Object.entries(TOOL_REGISTRY).filter(([, spec]) => spec.skill)
  // The four tools that used to carry a manual: the plot, the question card,
  // the workspace editor and the artifact.
  assert.deepEqual(guided.map(([name]) => name).sort(), ['graph', 'inline_poll', 'show_artifact', 'workspace_upsert'])
  for (const [name, spec] of guided) {
    const def = sent.get(name)
    assert.ok(def, `${name} must be in a default request`)
    assert.ok(
      def.description.includes(`"${spec.skill}" skill with ${SKILL_TOOL_NAME}`),
      `${name} must tell the model to load its skill first`,
    )
    if (spec.schemaInSkill) {
      assert.deepEqual(def.parameters, SKILL_BACKED_SCHEMA, `${name} must not resend its field guide`)
      // The real schema still validates the call, so the registry keeps it.
      assert.ok(JSON.stringify(spec.parameters).length > 500, `${name} keeps its schema for validation`)
    }
  }
  // The poll card is the tool models get wrong: its field names ride in the
  // request, because a blank object let one send `questions` as a JSON string.
  // But the field prose lives in the polls skill now: the schema is a typed
  // skeleton (557 chars), not the manual it used to resend (1,722 chars).
  const poll = sent.get('inline_poll').parameters
  assert.ok(poll.properties?.questions, 'inline_poll must send its questions field')
  assert.ok(JSON.stringify(poll).length <= 600, 'inline_poll sends a skeleton, not the field guide')
  assert.deepEqual(poll.properties.questions.items.required, ['label', 'type'])
})

test('a manual whose skill is off falls back to the full schema', () => {
  // Turning Charts off in Settings → Skills must not leave the plot with an
  // empty schema and an instruction to load a skill use_skill refuses.
  const ids = DEFAULT_SKILL_STATE.filter((s) => s.enabled && s.id !== 'charts').map((s) => s.id)
  const graph = toolsFor(enabled, 'openai', ids).find((t) => t.function.name === 'graph').function
  assert.ok(JSON.stringify(graph.parameters).length > 1000, 'the field guide rides in the schema when its skill is off')
  assert.doesNotMatch(graph.description, /use_skill/)
  // The skills that are still on keep their pointer and save the tokens.
  const artifact = toolsFor(enabled, 'openai', ids).find((t) => t.function.name === 'show_artifact').function
  assert.match(artifact.description, /"artifacts" skill with use_skill/)
})

