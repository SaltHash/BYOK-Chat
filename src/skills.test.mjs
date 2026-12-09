import test from 'node:test'
import assert from 'node:assert/strict'

const { BUILTIN_SKILLS, DEFAULT_SKILL_STATE, normSkills, resolveSkill, enabledSkills, getSkillInstructions, composeSystemPrompt, validateCustomSkill, slugifySkillId, SKILL_TOOL_NAME, SKILL_CREATE_TOOL_NAME } = await import('./skills.ts')
const { ARTIFACT_CLASSES } = await import('./artifacts.ts')
const { uniqueSkillId } = await import('./skillCatalog.ts')

test('prompt writing, creative writing, artifacts, charts, polls, workspaces and PDFs ship built in', () => {
  const ids = BUILTIN_SKILLS.map((s) => s.id)
  assert.deepEqual([...ids].sort(), ['artifacts', 'charts', 'pdf', 'polls', 'prompt-writing', 'workspaces', 'writing'])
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

test('the general-purpose skills are not shipped', () => {
  const ids = BUILTIN_SKILLS.map((s) => s.id)
  for (const id of ['code-review', 'debugging', 'frontend-design', 'modular-code', 'prompt-architect', 'software-engineering', 'testing']) {
    assert.ok(!ids.includes(id), `${id} must not ship as a built-in skill`)
  }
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
  assert.equal(enabled.length, 7)
  const sys = composeSystemPrompt('Base prompt.', enabled)
  assert.match(sys, /# Available skills/)
  assert.match(sys, new RegExp(SKILL_TOOL_NAME))
  // Only the catalog (ids + descriptions) is in the prompt, not full instructions.
  assert.ok(!sys.includes('## Definition of done'), 'full instructions must not be inlined')
  // Saving is opt-in: without the Save skills switch the catalog must not
  // mention the saving tool; with it, the model is told how.
  assert.doesNotMatch(composeSystemPrompt('Base prompt.', enabled), new RegExp(SKILL_CREATE_TOOL_NAME))
  assert.match(composeSystemPrompt('Base prompt.', enabled, { createSkill: true }), new RegExp(SKILL_CREATE_TOOL_NAME))
  // The header rides on every turn: it stays a short pointer, not a manual.
  const header = composeSystemPrompt('Base prompt.', enabled).split('\n').find((l) => l.startsWith('You decide'))
  assert.ok(header && header.length <= 168, `catalog header stays within 168 chars (got ${header?.length})`)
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

test('a cleaned-up name can be used again, by the reader or by an install', () => {
  const states = normSkills([{ id: 'frontend-design', enabled: true }]).skills
  assert.ok(!states.some((s) => s.id === 'frontend-design'))
  // Writing it by hand works, and survives the next reload under that name.
  const mine = validateCustomSkill({ id: 'frontend-design', name: 'Frontend design', description: 'Use for UI work.', instructions: 'Design it.' })
  assert.equal(mine.id, 'frontend-design')
  assert.equal(normSkills([...states, mine]).skills.find((s) => s.id === 'frontend-design')?.instructions, 'Design it.')
  // And an install lands on the plain id, with no -2 suffix.
  assert.equal(uniqueSkillId('frontend-design', states.map((s) => s.id)), 'frontend-design')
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
  assert.match(composed, /- artifacts: /)
  assert.match(composed, /- workspaces: /)
  assert.match(composed, /- charts: /)
  assert.match(composed, /- polls: /)
  assert.match(composed, /- pdf: /)
})

test('the tool manuals are skills the model must load before it calls the tool', () => {
  const charts = BUILTIN_SKILLS.find((s) => s.id === 'charts')
  assert.equal(charts.name, 'Charts')
  // Every field of the graph tool is documented here, because the request no
  // longer carries the schema's prose.
  for (const field of ['expression', 'equations', 'series', 'points', 'marks', 'shapes', 'xRange', 'yRange', 'grid', 'legend', 'aspect', 'placement', 'title', 'xLabel', 'yLabel']) {
    assert.match(charts.instructions, new RegExp(`\\b${field}\\b`), `the charts skill must document ${field}`)
  }
  assert.match(charts.instructions, /^# Charts\n/)
  const polls = BUILTIN_SKILLS.find((s) => s.id === 'polls')
  assert.equal(polls.name, 'Polls')
  for (const field of ['questions', 'label', 'type', 'options', 'fillBlank', 'min', 'max', 'step', 'placeholder', 'defaultValue', 'multiline']) {
    assert.match(polls.instructions, new RegExp(`\\b${field}\\b`), `the polls skill must document ${field}`)
  }
  // The workspace tool's actions and fields live in the workspaces skill.
  const workspaces = BUILTIN_SKILLS.find((s) => s.id === 'workspaces')
  for (const field of ['action', 'revisionName', 'startLine', 'endLine', 'contextLines', 'maxResults', 'dryRun', 'against', 'continue']) {
    assert.match(workspaces.instructions, new RegExp(`\\b${field}\\b`), `the workspaces skill must document ${field}`)
  }
})

test('the PDF skill ships on, is attributed, and matches the sandbox it actually has', () => {
  const skill = BUILTIN_SKILLS.find((s) => s.id === 'pdf')
  assert.ok(skill)
  assert.equal(skill.name, 'PDF')
  assert.equal(skill.license, 'Apache-2.0')
  assert.equal(skill.source, 'github.com/anthropics/skills/skills/pdf')
  assert.match(skill.description, /PDF/i)
  assert.match(skill.instructions, /Anthropic's PDF skill/)
  assert.match(skill.instructions, /Apache-2\.0/)
  // It must teach the app's own plumbing, not Anthropic's skill folder.
  assert.match(skill.instructions, /run_code/)
  assert.match(skill.instructions, /files/)
  assert.match(skill.instructions, /outputs/)
  assert.match(skill.instructions, /pypdf/)
  assert.match(skill.instructions, /pdfplumber/)
  assert.match(skill.instructions, /reportlab/)
  assert.match(skill.instructions, /do not run code just to read text you already have/i)
  assert.doesNotMatch(skill.instructions, /REFERENCE\.md|FORMS\.md|scripts\//)
  // Enabled for a new store and for an existing one that never saw the id.
  assert.ok(DEFAULT_SKILL_STATE.some((s) => s.id === 'pdf' && s.enabled))
  const states = normSkills([{ id: 'writing', enabled: true }]).skills
  assert.ok(enabledSkills(states).some((s) => s.id === 'pdf'))
  assert.match(getSkillInstructions('pdf', states).instructions, /PdfReader/)
  assert.equal(getSkillInstructions('pdf', [{ id: 'pdf', enabled: false }]), null)
  // The catalog can still install Anthropic's copy without replacing this one.
  assert.equal(uniqueSkillId('pdf', states.map((s) => s.id)), 'pdf-2')
})

test('descriptions stay short enough to scan in the catalog', () => {
  for (const skill of BUILTIN_SKILLS) {
    assert.ok(skill.description.length <= 300, `${skill.id} description is ${skill.description.length} characters; keep it to a sentence or two`)
    const sentences = skill.description.split(/(?<=[.!?])\s+/).filter(Boolean)
    assert.ok(sentences.length <= 3, `${skill.id} description runs to ${sentences.length} sentences`)
  }
})

test('the artifacts skill ships on and teaches when and how to use artifacts', () => {
  const skill = BUILTIN_SKILLS.find((s) => s.id === 'artifacts')
  assert.ok(skill)
  assert.equal(skill.name, 'Artifacts')
  // The description is a third-person trigger, not an offer.
  assert.match(skill.description, /visual aid/i)
  assert.match(skill.description, /even if the user did not ask/i)
  // The boundary with workspaces is in the description, not only the body, so
  // the model sees it before it decides to load the skill.
  assert.match(skill.description, /not for full websites/i)
  assert.match(skill.description, /workspace/i)
  assert.doesNotMatch(skill.description, /\bI can\b|\byou can\b/i)
  assert.match(skill.instructions, /^# Artifacts\n/)
  // The user's rule, stated as an instruction rather than a preference.
  assert.match(skill.instructions, /build an artifact — even when the user did not ask/i)
  assert.match(skill.instructions, /show_artifact/)
  // It teaches the app's markup vocabulary without allowing styling.
  assert.match(skill.instructions, /artifact-table/)
  assert.match(skill.instructions, /data-series/)
  assert.match(skill.instructions, /Do not write <style>/)
  assert.match(skill.instructions, /no network access/)
  // The class vocabulary comes from the app's own list, so it cannot drift.
  const named = [...new Set([...skill.instructions.matchAll(/\bartifact-[a-z-]+\b/g)].map((m) => m[0]))]
  assert.ok(named.length >= 10)
  for (const token of named) assert.ok(ARTIFACT_CLASSES.includes(token), `${token} is not an app-owned artifact class`)
  assert.match(skill.instructions, /data-series/)
  assert.match(skill.instructions, /data-value/)
  assert.match(skill.instructions, /artifact-chart/)
  // A standalone plot belongs to the graph tool, so the skill routes to it
  // instead of teaching a competing chart default.
  assert.match(skill.instructions, /## Artifact or graph\?/)
  assert.match(skill.instructions, /Use graph\*\* when the visual is the whole answer/)
  assert.match(skill.instructions, /more than one curve or series/)
  assert.match(skill.instructions, /For a standalone plot, a static SVG chart in an artifact is the fallback/)
  assert.match(skill.instructions, /fallback, not the default/)
  assert.match(skill.instructions, /graph is not among the tools/)
  assert.match(skill.instructions, /do not draw the same series in both/)
  assert.doesNotMatch(skill.description, /\bcharts\b/i)
  // The table instruction names the class that actually styles a table.
  assert.match(skill.instructions, /<table class="artifact-table">/)
  // It still answers when the artifact tool is switched off.
  assert.match(skill.instructions, /not among the tools/)
  assert.match(skill.instructions, /closest Markdown version/)
  // Enabled for a new store and for an existing one that never saw the id.
  assert.ok(DEFAULT_SKILL_STATE.some((s) => s.id === 'artifacts' && s.enabled))
  const states = normSkills([{ id: 'writing', enabled: true }]).skills
  assert.ok(enabledSkills(states).some((s) => s.id === 'artifacts'))
  assert.match(getSkillInstructions('artifacts', states).instructions, /show_artifact/)
  assert.equal(getSkillInstructions('artifacts', [{ id: 'artifacts', enabled: false }]), null)
})

test('the workspaces skill sends file-based work to a workspace, not an artifact', () => {
  const skill = BUILTIN_SKILLS.find((s) => s.id === 'workspaces')
  assert.ok(skill)
  assert.equal(skill.name, 'Workspaces')
  assert.match(skill.description, /website/i)
  assert.match(skill.description, /workspace/i)
  assert.match(skill.description, /artifact/i)
  assert.doesNotMatch(skill.description, /\bI can\b|\byou can\b/i)
  assert.match(skill.instructions, /^# Workspaces\n/)
  assert.match(skill.instructions, /A full website is never an artifact/)
  assert.match(skill.instructions, /workspace_upsert/)
  assert.match(skill.instructions, /createNew/)
  assert.match(skill.instructions, /one page per file|one file per call/i)
  // Ships on for a new store and for an existing one that never saw the id.
  assert.ok(DEFAULT_SKILL_STATE.some((s) => s.id === 'workspaces' && s.enabled))
  const states = normSkills([{ id: 'writing', enabled: true }]).skills
  assert.match(getSkillInstructions('workspaces', states).instructions, /workspace_upsert/)
  assert.equal(getSkillInstructions('workspaces', [{ id: 'workspaces', enabled: false }]), null)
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
