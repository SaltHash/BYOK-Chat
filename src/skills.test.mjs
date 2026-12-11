import test from 'node:test'
import assert from 'node:assert/strict'

const { BUILTIN_SKILLS, DEFAULT_SKILL_STATE, normSkills, resolveSkill, enabledSkills, getSkillInstructions, composeSystemPrompt, validateCustomSkill, slugifySkillId, SKILL_TOOL_NAME, SKILL_CREATE_TOOL_NAME } = await import('./skills.ts')
const { ARTIFACT_CLASSES } = await import('./artifacts.ts')
const { uniqueSkillId } = await import('./skillCatalog.ts')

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

test('a leftover entry is cleaned up, and a skill saved today is not', () => {
  // Flags left by skills an older build shipped: no instructions, so nothing
  // can be loaded from them and they only tie up the name.
  const leftover = normSkills([
    { id: 'frontend-design', enabled: true },
    { id: 'modular-code', enabled: true },
    { id: 'software-engineering', enabled: true },
    { id: 'code-review', deleted: true },
    { id: 'half-written', enabled: true, name: 'Half written', description: 'Use sometimes.', instructions: '   ' },
  ]).skills
  for (const id of ['frontend-design', 'modular-code', 'software-engineering', 'code-review', 'half-written']) {
    assert.ok(!leftover.some((s) => s.id === id), `${id} should be cleaned up`)
  }
  // An entry saved before this build under one of those names is a leftover
  // too, text or not: it is what made the name unusable.
  assert.ok(!normSkills([
    { id: 'prompt-architect', enabled: true, name: 'Prompt architect', description: 'Old skill.', instructions: 'Old text.' },
  ]).skills.some((s) => s.id === 'prompt-architect'))
  // A skill saved today under a legacy name carries the marker and survives.
  const saved = validateCustomSkill({ id: 'frontend-design', name: 'Frontend design', description: 'Use for UI work.', instructions: 'Design it.' })
  assert.equal(normSkills([saved]).skills.find((s) => s.id === 'frontend-design')?.instructions, 'Design it.')
  // A skill an earlier build saved under any other name keeps its text.
  const kept = normSkills([
    { id: 'webapp-testing', enabled: true, name: 'Webapp testing', description: 'Use for browsers.', instructions: 'Drive the page.' },
  ]).skills
  assert.equal(kept.find((s) => s.id === 'webapp-testing')?.instructions, 'Drive the page.')
  // Built-in ids keep their flag entry, which is how they stay on or off.
  assert.ok(normSkills([{ id: 'writing', enabled: false }]).skills.some((s) => s.id === 'writing'))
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

test('custom skill validation rejects bad input with useful errors', () => {
  assert.throws(() => validateCustomSkill({ id: '!!!', instructions: 'x', description: 'd' }), /letters/)
  assert.throws(() => validateCustomSkill({ id: 'writing', instructions: 'x', description: 'd' }), /built-in/)
  // A name an older build shipped and dropped is available again.
  assert.equal(validateCustomSkill({ id: 'frontend-design', instructions: 'x', description: 'd' }).id, 'frontend-design')
  assert.throws(() => validateCustomSkill({ id: 'mine', instructions: '   ', description: 'd' }), /needs instructions/)
  assert.throws(() => validateCustomSkill({ id: 'mine', instructions: 'x', description: '  ' }), /description/)
  const skill = validateCustomSkill({ id: 'API Docs!', name: 'API docs', instructions: 'Follow the docs.', description: 'Use for API docs questions.' })
  assert.equal(skill.id, 'api-docs')
  assert.equal(skill.enabled, true)
  assert.equal(skill.description, 'Use for API docs questions.')
})

test('long instructions are kept whole, on save and on load', () => {
  const long = `# Long skill\n\n${'step '.repeat(40000)}\n\nThe closing step must survive.`
  const saved = validateCustomSkill({ name: 'Long', description: 'd', instructions: long })
  assert.equal(saved.instructions, long)
  const stored = normSkills([{ id: 'long', name: 'Long', description: 'd', instructions: long }]).skills
  assert.equal(stored.find((s) => s.id === 'long').instructions, long)
  assert.match(getSkillInstructions('long', stored).instructions, /The closing step must survive\.$/)
})
