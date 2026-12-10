import test from 'node:test'
import assert from 'node:assert/strict'
import { GENERAL_PROMPT_TEXT, DEFAULT_FEATURES } from './store.ts'
import { DEFAULT_QUALITIES } from './flair.ts'
import { BUILTIN_SKILLS, DEFAULT_SKILL_STATE, SKILL_TOOL_NAME } from './skills.ts'
import { planRequest } from './chatPlan.ts'
import { SKILL_BACKED_SCHEMA, TOOL_REGISTRY, toolsFor } from './engine.ts'
import { DEFAULT_TOOLS } from './meta.ts'
import { citationRule } from './citations.ts'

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
 *   after trimming duplicated skill and tool prose:  7,418
 *   after moving the four heavy tool manuals into skills:  4,113
 *     (system 1,823 + tools 2,290)
 *   after giving the poll card its field names back:  4,550
 *     (system 1,823 + tools 2,727). A blank schema let a model send
 *     `questions` as a JSON string and produce a zero-question card, so the
 *     poll schema earns its ~220 tokens; the other three guides stay in skills.
 *   after the chip trim and grounding the citation rule in this guard:
 *     the rule was 775 chars (194 tok) and uncounted, putting the real
 *     default turn at 4,744; trimmed to about 275 chars and counted, the
 *     measured default turn fits the same 4,700 budget honestly.
 *   after gating create_skill behind its own off-by-default switch: the
 *     saving tool's schema (~307 tok) and the catalog sentence pointing at
 *     it no longer ride on every turn; measured default turn 4,171.
 *   after trimming the inline_poll schema to a typed skeleton (the polls
 *     skill carries the field prose): parameters 1,722 → 557 chars, and
 *     the measured default turn 3,880.
 *   after trimming the skills catalog header and the four tool-manual
 *     skill descriptions to one clause each: measured default turn 3,778.
 *   after removing the per-chat prompt presets entirely (the software
 *     engineering preset rode on every default turn): measured 3,520.
 */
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

test('the guard measures use_skill and leaves create_skill off by default', () => {
  const names = tools.map((t) => (t.function ?? t).name)
  assert.ok(names.includes('use_skill'), 'the guard must count the hidden use_skill tool')
  assert.ok(!names.includes('create_skill'), 'create_skill is opt-in, so the default request must not pay for it')
  const on = toolsFor({ ...DEFAULT_TOOLS, create_skill: true }, 'openai').map((t) => (t.function ?? t).name)
  assert.ok(on.includes('create_skill'), 'switching Save skills on offers the tool')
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

test('every tool manual is a built-in skill that is on by default', () => {
  const builtin = new Set(BUILTIN_SKILLS.map((s) => s.id))
  for (const [name, spec] of Object.entries(TOOL_REGISTRY)) {
    if (!spec.skill) continue
    assert.ok(builtin.has(spec.skill), `${name} names ${spec.skill}, which is not a built-in skill`)
    assert.ok(DEFAULT_SKILL_STATE.some((s) => s.id === spec.skill && s.enabled), `${spec.skill} must ship on`)
  }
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

test('without use_skill the full schema comes back, so nothing is lost', () => {
  const graph = toolsFor({ graph: true }, 'openai')[0].function
  assert.ok(JSON.stringify(graph.parameters).length > 1000, 'the field guide rides in the schema when no skill can be loaded')
  assert.doesNotMatch(graph.description, /use_skill/)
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
