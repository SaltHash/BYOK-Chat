import test from 'node:test'
import assert from 'node:assert/strict'

const { BUILTIN_SKILLS, RETIRED_SKILL_IDS, DEFAULT_SKILL_STATE, normSkills, resolveSkill, enabledSkills, getSkillInstructions, composeSystemPrompt, validateCustomSkill, slugifySkillId, SKILL_TOOL_NAME, SKILL_CREATE_TOOL_NAME } = await import('./skills.ts')

test('only prompt writing and creative writing ship built in', () => {
  const ids = BUILTIN_SKILLS.map((s) => s.id)
  assert.deepEqual([...ids].sort(), ['prompt-writing', 'writing'])
  for (const id of ids) {
    assert.ok(ids.includes(id), `missing built-in skill: ${id}`)
  }
  for (const skill of BUILTIN_SKILLS) {
    assert.ok(skill.name.trim(), `${skill.id} needs a name`)
    assert.ok(skill.description.trim(), `${skill.id} needs a description`)
    assert.ok(skill.instructions.trim(), `${skill.id} needs instructions`)
    assert.ok(!('triggers' in skill), `${skill.id} must not have triggers`)
  }
  assert.deepEqual(DEFAULT_SKILL_STATE.map((s) => s.id).sort(), ids.sort())
  assert.ok(DEFAULT_SKILL_STATE.every((s) => s.enabled))
  assert.ok(DEFAULT_SKILL_STATE.every((s) => !('auto' in s)), 'no auto/always modes')
})

test('the general-purpose skills are retired, not shipped', () => {
  const ids = BUILTIN_SKILLS.map((s) => s.id)
  assert.deepEqual([...RETIRED_SKILL_IDS].sort(), ['code-review', 'debugging', 'frontend-design', 'modular-code', 'prompt-architect', 'software-engineering', 'testing'])
  for (const id of RETIRED_SKILL_IDS) assert.ok(!ids.includes(id), `${id} must not ship as a built-in skill`)
})

test('prompt-writing is the single prompt-authoring skill, and writing stays creative prose', () => {
  const promptSkill = BUILTIN_SKILLS.find((s) => s.id === 'prompt-writing')
  assert.equal(promptSkill.name, 'Prompt writing')
  assert.match(promptSkill.description, /prompt/i)
  assert.match(promptSkill.instructions, /^# Prompt writing\n/)
  assert.match(promptSkill.instructions, /## Definition of done/)
  assert.match(promptSkill.instructions, /placeholders/)
  assert.equal(BUILTIN_SKILLS.filter((s) => /prompt/i.test(s.name)).length, 1)
  const writing = BUILTIN_SKILLS.find((s) => s.id === 'writing')
  assert.equal(writing.name, 'Creative writing')
  assert.match(writing.description, /creative/i)
  assert.doesNotMatch(writing.description, /README|summaries/)
})

test('model decides: catalog lists skills, instructions load by id', () => {
  const states = normSkills(undefined).skills
  const enabled = enabledSkills(states)
  assert.equal(enabled.length, 2)
  const sys = composeSystemPrompt('Base prompt.', enabled)
  assert.match(sys, /# Available skills/)
  assert.match(sys, new RegExp(SKILL_TOOL_NAME))
  // Only the catalog (ids + descriptions) is in the prompt, not full instructions.
  assert.ok(!sys.includes('## Definition of done'), 'full instructions must not be inlined')
  // The model is told it can save one of its own, and how.
  assert.match(sys, new RegExp(SKILL_CREATE_TOOL_NAME))
  const writing = getSkillInstructions('writing', states)
  assert.ok(writing?.instructions.includes('## Choose images over abstractions'))
  assert.equal(getSkillInstructions('nope', states), null)
  const disabled = states.map((s) => (s.id === 'writing' ? { ...s, enabled: false } : s))
  assert.deepEqual(enabledSkills(disabled).filter((x) => x.id === 'writing'), [])
  assert.equal(getSkillInstructions('writing', disabled), null)
})

test('built-in skills can be deleted and restored', () => {
  const { skills } = normSkills([{ id: 'writing', deleted: true }])
  const writing = skills.find((s) => s.id === 'writing')
  assert.equal(writing.deleted, true)
  assert.equal(resolveSkill(writing), null)
  assert.equal(getSkillInstructions('writing', skills), null)
  assert.ok(!enabledSkills(skills).some((s) => s.id === 'writing'))
  assert.doesNotMatch(composeSystemPrompt('Base prompt.', enabledSkills(skills)), /- writing: /)
  const restored = normSkills([{ id: 'writing', deleted: false }]).skills
  assert.ok(enabledSkills(restored).some((s) => s.id === 'writing'))
  assert.equal(restored.find((s) => s.id === 'writing').deleted, undefined)
})

test('stored state for retired skills is dropped instead of becoming a custom skill', () => {
  const { skills } = normSkills([
    { id: 'frontend-design', enabled: true },
    { id: 'prompt-architect', enabled: true, name: 'Prompt architect', description: 'Old skill.', instructions: 'Old text.' },
    { id: 'modular-code', enabled: true },
    { id: 'software-engineering', enabled: true },
    { id: 'code-review', enabled: true },
  ])
  for (const id of RETIRED_SKILL_IDS) assert.ok(!skills.some((s) => s.id === id), `${id} should be dropped`)
})

test('malformed stored skills are skipped with useful warnings', () => {
  const { skills, warnings } = normSkills([
    null,
    { id: '' },
    { id: 'writing', enabled: false },
    { id: 'writing', enabled: true },
    { id: 'custom', name: 'Custom', description: 'Use for custom things.', instructions: '  Do custom things.  ' },
    { id: 'broken', enabled: true, name: 'Broken', description: 'Broken skill.', instructions: '   ' },
  ])
  assert.equal(warnings.length, 3)
  assert.equal(skills.find((s) => s.id === 'writing').enabled, false)
  const custom = skills.find((s) => s.id === 'custom')
  assert.equal(resolveSkill(custom)?.instructions, 'Do custom things.')
  // A skill without instructions never resolves, so it is never offered.
  assert.equal(resolveSkill(skills.find((s) => s.id === 'broken')), null)
  assert.ok(enabledSkills(skills).some((x) => x.id === 'custom'))
  assert.ok(!enabledSkills(skills).some((x) => x.id === 'broken'))
})

test('prompt composition lists the catalog instead of inlining instructions', () => {
  assert.equal(composeSystemPrompt('  Base prompt.  ', []), 'Base prompt.')
  const states = normSkills(undefined).skills
  const applied = enabledSkills(states)
  const composed = composeSystemPrompt('Base prompt.', applied)
  assert.match(composed, /^Base prompt\.\n\n# Available skills\n/)
  assert.match(composed, /- writing: /)
  assert.match(composed, /- prompt-writing: /)
})

test('custom skill validation rejects bad input with useful errors', () => {
  assert.throws(() => validateCustomSkill({ id: '!!!', instructions: 'x', description: 'd' }), /letters/)
  assert.throws(() => validateCustomSkill({ id: 'writing', instructions: 'x', description: 'd' }), /built-in/)
  assert.throws(() => validateCustomSkill({ id: 'frontend-design', instructions: 'x', description: 'd' }), /retired/)
  assert.throws(() => validateCustomSkill({ id: 'mine', instructions: '   ', description: 'd' }), /needs instructions/)
  assert.throws(() => validateCustomSkill({ id: 'mine', instructions: 'x', description: '  ' }), /description/)
  const skill = validateCustomSkill({ id: 'API Docs!', name: 'API docs', instructions: 'Follow the docs.', description: 'Use for API docs questions.' })
  assert.equal(skill.id, 'api-docs')
  assert.equal(skill.enabled, true)
  assert.equal(skill.description, 'Use for API docs questions.')
})

test('a name alone is enough: the id is derived from it', () => {
  assert.equal(slugifySkillId('  Webapp  Testing! '), 'webapp-testing')
  assert.equal(slugifySkillId('--x--'), 'x')
  const skill = validateCustomSkill({ name: 'Data cleanup', description: 'Use for spreadsheets.', instructions: 'Tidy the rows.' })
  assert.equal(skill.id, 'data-cleanup')
  assert.equal(skill.name, 'Data cleanup')
})

test('a skill remembers where it was installed from', () => {
  const skill = validateCustomSkill({
    name: 'Webapp testing',
    description: 'Use when a real browser is needed.',
    instructions: 'Drive the page.',
    source: 'github.com/anthropics/skills/skills/webapp-testing',
  })
  const { skills } = normSkills([skill])
  const def = resolveSkill(skills.find((s) => s.id === skill.id))
  assert.equal(def.source, 'github.com/anthropics/skills/skills/webapp-testing')
  assert.equal(def.builtin, undefined)
  // A stored source survives a reload; a built-in keeps the source it ships with.
  assert.equal(normSkills([skill]).skills.find((s) => s.id === skill.id).source, 'github.com/anthropics/skills/skills/webapp-testing')
  assert.equal(resolveSkill(normSkills(undefined).skills[0]).source, undefined)
})

test('long instructions are kept whole, on save and on load', () => {
  const long = `# Long skill\n\n${'step '.repeat(40000)}\n\nThe closing step must survive.`
  const saved = validateCustomSkill({ name: 'Long', description: 'd', instructions: long })
  assert.equal(saved.instructions, long)
  const stored = normSkills([{ id: 'long', name: 'Long', description: 'd', instructions: long }]).skills
  assert.equal(stored.find((s) => s.id === 'long').instructions, long)
  assert.match(getSkillInstructions('long', stored).instructions, /The closing step must survive\.$/)
})
