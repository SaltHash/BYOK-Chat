import test from 'node:test'
import assert from 'node:assert/strict'

const r = await import('./research.ts')

test('mid-run steering becomes a user turn without restarting the run', () => {
  const note = r.researchSteerNote('  focus on EU regulation and 2025 enforcement  ')
  assert.match(note, /focus on EU regulation and 2025 enforcement/)
  assert.match(note, /without restarting/)
  assert.doesNotMatch(note, /^\s/)
})

test('reads the deep-research wording a follow-up chip sends', () => {
  assert.deepEqual(r.parseResearchRequest('Deep research on solar geoengineering'), { query: 'solar geoengineering', tier: null })
  assert.deepEqual(r.parseResearchRequest('Perform deep research on mRNA vaccines'), { query: 'mRNA vaccines', tier: null })
  assert.equal(r.parseResearchRequest('hello world'), null)
  // The typed @research(…) call is gone: research is stored on the message.
  assert.equal(r.parseResearchRequest('@research(climate adaptation)'), null)
  assert.equal(r.parseResearchRequest('@research[quick](fusion progress)'), null)
})

test('tiers resolve with a safe default and budgets', () => {
  // Standard replaced the old quick look: it is the baseline research run.
  assert.equal(r.tierOf('standard').maxSearches, 24)
  assert.equal(r.tierOf('standard').maxReads, 10)
  // Full is a runaway guard rather than a budget, with a 5-60 minute window.
  assert.equal(r.tierOf('full').maxSearches, 120)
  assert.equal(r.tierOf('full').maxReads, 30)
  assert.deepEqual(r.tierOf('full').minutes, [5, 60])
  assert.equal(r.tierOf('full').timeoutMs, 60 * 60_000)
  assert.equal(r.tierOf('full').agentRounds, 0)
  // Retired ids keep their meaning, and an unknown id is Standard research.
  assert.equal(r.tierOf('quick').id, 'standard')
  assert.equal(r.tierOf('thorough').id, 'full')
  assert.equal(r.tierOf('nonsense').id, 'standard')
  assert.equal(r.tierOf(undefined).id, 'standard')
  // A saved subagent-rounds setting can no longer change the tier.
  assert.equal(r.tierOf('full', 5).agentRounds, 0)
  assert.equal(r.tierOf('full', 99).maxSearches, 120)
  assert.equal(r.normResearchAgentRounds(0), 1)
  assert.equal(r.normResearchAgentRounds(2.4), 2)
  // The depth is chosen per run, so no default preference is stored.
  assert.equal(r.normResearch, undefined)
})

test('full is a runaway guard, not a budget, and no tier delegates', () => {
  const fullNote = r.researchBudgetNote(r.tierOf('full'))
  assert.match(fullNote, /120 searches/)
  assert.match(fullNote, /30 page reads/)
  assert.match(fullNote, /runaway guards, not a plan/)
  assert.match(fullNote, /basically never necessary/)
  assert.match(r.researchBudgetNote(r.tierOf('standard')), /hard cap of 24 searches/)
  assert.match(r.researchBudgetNote(r.tierOf('standard')), /inside 10 minutes/)
  const full = r.researchSystemNote('fusion', r.tierOf('full'))
  assert.doesNotMatch(full, /delegate_research/)
  assert.match(full, /120 searches/)
  // Both protocols tell the model that raw page reads are the rare exception.
  assert.match(full, /raw: true/)
  assert.match(full, /never as your default read/)
  const standard = r.researchSystemNote('fusion', r.tierOf('standard'))
  assert.doesNotMatch(standard, /delegate_research/)
  assert.doesNotMatch(standard, /runaway guards/)
  assert.match(standard, /raw: true/)
})

test('a plan can carry a few clarifying questions', () => {
  const p = r.normalizePlan({
    title: 'T', intro: 'i', steps: [{ kind: 'search', label: 'Search', items: ['(1) x'] }],
    questions: [
      { question: 'Which market matters most?', options: ['US', 'EU'] },
      { question: 'Which market matters most?' },
      { question: 'x' },
      { question: 'What timeframe matters?', options: ['2020-2025', '2026', '2020-2025'] },
    ],
  })
  assert.equal(p.questions.length, 2)
  assert.deepEqual(p.questions[0].options, ['US', 'EU'])
  assert.deepEqual(p.questions[1].options, ['2020-2025', '2026'])
  assert.equal(r.normalizePlan({ title: 'T', steps: [{ label: 'S' }] }).questions, undefined)
})

test('the subagent prompt enforces a brief, a generous budget, and a dense cited report', () => {
  // Runs no longer delegate; the subagent prompt is still covered directly.
  const tier = { ...r.tierOf('full'), agentRounds: 2, agentsPerRound: 3, agentSearches: 16, agentReads: 8 }
  const note = r.agentSystemNote('fusion', tier, { label: 'Timeline', brief: 'Map milestones since 2020.', avoid: 'Costs' })
  assert.match(note, /research subagent/)
  assert.match(note, /Map milestones since 2020/)
  assert.match(note, /Do not cover.*Costs/)
  assert.match(note, /16 searches and 8 page reads/)
  assert.match(note, /500-900 words/)
  assert.match(note, /\[S<n>\]/)
  assert.match(note, /thorough in the investigation/)
  assert.match(r.agentFollowUpNote({ searches: 6, reads: 3 }, 'EARLIER EVIDENCE'), /EARLIER EVIDENCE/)
  assert.match(r.agentFollowUpNote({ searches: 6, reads: 3 }), /6 more searches/)
})

test('agent accounting counts only waves that did real work', () => {
  const agents = [
    { id: 'a1', round: 1, label: 'A', brief: '', status: 'done', searches: 3, reads: 1, sources: [{ citeId: 'S2', title: 't2', url: 'https://x/2' }] },
    { id: 'a2', round: 1, label: 'B', brief: '', status: 'error', searches: 0, reads: 0 },
    { id: 'a3', round: 2, label: 'C', brief: '', status: 'done', searches: 2, reads: 0, sources: [{ citeId: 'S1', title: 't1', url: 'https://x/1' }] },
  ]
  assert.equal(r.agentRoundsUsed(agents), 2)
  assert.equal(r.agentEvidenceSearches(agents), 5)
  assert.deepEqual(r.agentSources(agents).map((s) => s.citeId), ['S1', 'S2'])
})

test('a full run projects more prompt tokens without projecting the guard', () => {
  const tier = r.tierOf('full')
  const est = r.estimateResearchUsage(tier)
  assert.ok(est.searches <= tier.maxSearches, 'projected searches stay inside the runaway guard')
  assert.equal(est.searches, Math.round(tier.maxSearches * r.RESEARCH_FULL_ESTIMATE_SHARE))
  assert.ok(est.reads <= tier.maxReads)
  assert.ok(est.inputTokens > r.estimateResearchUsage(r.tierOf('standard')).inputTokens)
  assert.ok(est.inputTokens > 1e6, 'a long run projects a large prompt-token bill')
  assert.ok(est.outputTokens < est.inputTokens / 10, 'prompts dominate a research run')
})

test('failed searches and reads are shown but never count against the budget', () => {
  const steps = [
    { id: 's1', kind: 'search', label: 'Search 1', state: 'done' },
    { id: 's2', kind: 'search', label: 'Search failed', state: 'error' },
    { id: 's3', kind: 'search', label: 'Search 2', state: 'done' },
    { id: 'r1', kind: 'read', label: 'Read 1', state: 'done' },
    { id: 'r2', kind: 'read', label: 'Read failed', state: 'error' },
  ]
  assert.equal(r.countedSteps(steps, 'search'), 2)
  assert.equal(r.countedSteps(steps, 'read'), 1)
  assert.equal(r.countedSteps([], 'search'), 0)
  // Failed attempts do not shift the "Searches 1-2" reasoning ranges.
  const blocks = r.reasoningBlocks([
    { ...steps[0], lead: 'First search thought.' },
    { ...steps[1], lead: 'That query was wrong.' },
    { ...steps[2], lead: 'Second search thought.' },
  ])
  assert.deepEqual(blocks.map((b) => b.label), ['Search 1', 'Search failed', 'Search 2'])
})

test('system note leaves query and page choices to the model', () => {
  const note = r.researchSystemNote('fusion', r.tierOf('standard'))
  assert.match(note, /write each search query/)
  assert.match(note, /pick which result pages/)
  assert.match(note, /do not count against your budget/)
  assert.equal(r.decomposeResearch, undefined)
})

test('withStepLead puts a round\u2019s thinking above the searches it produced', () => {
  const base = { id: 'x', query: 'q', tier: null, status: 'running', steps: [], startedAt: 0, note: 'Found A and B.' }
  const step = { id: 's1', kind: 'search', label: 'Search 1', state: 'running' }
  const rs = r.withStepLead(base, step)
  // The narration leads the step it produced, and is consumed so the round's
  // second step does not repeat it.
  assert.equal(rs.steps[0].lead, 'Found A and B.')
  assert.equal(rs.note, '')
  const second = r.withStepLead(rs, { ...step, id: 's2' })
  assert.equal(second.steps[1].lead, undefined)
  assert.deepEqual(second.steps[1], { ...step, id: 's2' })
  // Blank or padded narration attaches nothing.
  assert.deepEqual(r.withStepLead({ ...base, note: '   ' }, step).steps, [step])
  assert.deepEqual(r.withStepLead({ ...base, note: undefined }, step).steps, [step])
  // A later round's narration leads its own first step.
  const next = r.withStepLead({ ...second, note: 'Now check C.' }, { ...step, id: 's3' })
  assert.equal(next.steps[2].lead, 'Now check C.')
  assert.equal(next.steps[0].lead, 'Found A and B.')
})

test('the abstract prefers the closing round and falls back to narration', () => {
  assert.equal(r.researchAbstract({ finalText: 'short abstract', text: 'all of it' }), 'short abstract')
  assert.equal(r.researchAbstract({ finalText: '  ', rounds: [{ text: 'a' }, { text: 'last note' }], text: 'all' }), 'last note')
  assert.equal(r.researchAbstract({ text: 'only text' }), 'only text')
  assert.equal(r.researchAbstract({}), '')
})

test('only the text under an abstract label becomes the summary', () => {
  const narration = 'I have a settled picture. Key tension resolved: vendors disagree.'
  // A labelled abstract after a paragraph of narration keeps only the body.
  assert.equal(
    r.researchAbstract({ finalText: `${narration}\n\n**Abstract:** This report ranks 13 providers.` }),
    'This report ranks 13 providers.',
  )
  assert.equal(r.researchAbstract({ finalText: `${narration}\n\nAbstract: The short answer is X.` }), 'The short answer is X.')
  assert.equal(r.researchAbstract({ finalText: `${narration}\n\n## Abstract\n\nThe short answer is X.` }), 'The short answer is X.')
  // The bold markers and the colon around the label are chrome, not summary.
  assert.equal(r.abstractBody('**Abstract:** Done.'), 'Done.')
  assert.equal(r.abstractBody('Nothing labelled here.'), '')
  // The label must be at the start of a line, not mid-sentence.
  assert.equal(r.abstractBody('See the abstract: it says so.'), '')
})

test('a closing text that is already a report is kept, not asked for twice', () => {
  assert.equal(r.looksLikeReport('## Summary\n\nIt is complicated.'), true)
  // A long reply with no headings is a runaway abstract, not a report.
  assert.equal(r.looksLikeReport('x'.repeat(3601)), false)
  // A long reply carrying its own headings is kept as the report.
  assert.equal(r.looksLikeReport(`# Findings\n\n${'x'.repeat(3601)}`), true)
  assert.equal(r.looksLikeReport('A short abstract of two sentences. That is all.'), false)
  // A long abstract under the ceiling with no report section is not a report.
  assert.equal(r.looksLikeReport('y'.repeat(3600)), false)
  // A stray heading that is not one of the report sections does not trip it.
  assert.equal(r.looksLikeReport('# Some thoughts\n\nStill just an abstract.'), false)
  assert.equal(r.looksLikeReport(''), false)
  assert.equal(r.countReportSections('## Summary\n\n## Key findings\n\n## Sources note'), 3)
  assert.equal(r.countReportSections('## Headline answer\n\n## Summary'), 2)
  // The sample text is the report's opening, not its raw head.
  const sample = r.reportSample('# Deep research\n\n## Summary\n\nFusion timelines slipped. Vendors disagree.')
  assert.equal(sample, 'Fusion timelines slipped. Vendors disagree.')
  assert.match(r.reportSample('y'.repeat(900)), /\u2026$/)
  assert.ok(r.reportSample('y'.repeat(900)).length <= 401)
})

test('system note asks for citations and structure, then a short abstract', () => {
  const note = r.researchSystemNote('fusion', r.tierOf('standard'))
  assert.match(note, /deep research on: fusion/)
  assert.match(note, /\[S1\]/)
  assert.match(note, /## Key findings/)
  // The report opens with a direct answer before any summary.
  assert.match(note, /## Headline answer/)
  assert.match(r.RESEARCH_REPORT_ASK, /## Headline answer/)
  // The report itself is asked for later; the phase ends on a short abstract.
  assert.match(note, /short 2–3 sentence abstract/)
  assert.match(r.RESEARCH_REPORT_ASK, /## Key findings/)
  assert.match(r.RESEARCH_ABSTRACT_ASK, /abstract/)
})

test('system note pushes small search batches with reasoning between them', () => {
  const note = r.researchSystemNote('fusion', r.tierOf('standard'))
  // The model should reflect between batches rather than fire them all at once.
  assert.match(note, /two or three queries per round/)
  assert.match(note, /never fire five or more searches in parallel/)
  assert.match(note, /search → reflect → refine/)
  assert.match(note, /Do not stop after one or two searches/)
})

test('system note reads one page at a time and reasons immediately after each', () => {
  const note = r.researchSystemNote('fusion', r.tierOf('standard'))
  assert.match(note, /Read one page at a time/)
  assert.match(note, /never fire several fetch_page calls in parallel/)
  assert.match(note, /Never fetch another page until you have reasoned about the one you just read/)
})

test('system note carries date-freshness directives with the current calendar year', () => {
  const now = new Date(Date.UTC(2026, 9, 15))
  const note = r.researchSystemNote('fusion', r.tierOf('standard'), now)
  assert.match(note, /Today's date is 2026-10-15\b/)
  // The cutoff is a real date one year back, so it never jumps a whole year on Jan 1.
  assert.match(note, /published before 2025-10-15 as historical context/)
  assert.equal(r.oneYearAgoStamp(new Date(Date.UTC(2026, 0, 1))), '2025-01-01')
  assert.equal(r.oneYearAgoStamp(new Date(Date.UTC(2026, 9, 15))), '2025-10-15')
  assert.match(note, /current year \(2026\)/)
  assert.match(note, /past 6–12 months/)
  assert.match(note, /publish\/updated timestamps/)
  assert.match(note, /timeline shift/)
  // The date is UTC, not local: an instant late in the UTC day keeps that day
  // even when a negative local offset already rolled over to the next one.
  assert.equal(r.todayStamp(new Date('2026-10-15T23:30:00Z')), '2026-10-15')
})

test('reasoning blocks span the searches the model gathered before it reasoned', () => {
  const step = (id, kind, label, lead) => ({ id, kind, label, state: 'done', ...(lead ? { lead } : {}) })
  // The model reasons only after its first five searches, then again after six
  // more: the blocks must read Searches 1-5 and Searches 6-11.
  const blocks = r.reasoningBlocks([
    step('s1', 'search', 'Search 1'), step('s2', 'search', 'Search 2'), step('s3', 'search', 'Search 3'),
    step('s4', 'search', 'Search 4'), step('s5', 'search', 'Search 5', 'Broad picture emerging.'),
    step('s6', 'search', 'Search 6'), step('s7', 'search', 'Search 7'), step('s8', 'search', 'Search 8'),
    step('s9', 'search', 'Search 9'), step('s10', 'search', 'Search 10'), step('s11', 'search', 'Search 11', 'Primary-source checks done.'),
  ])
  assert.deepEqual(blocks.map((b) => b.label), ['Searches 1-5', 'Searches 6-11'])
  assert.equal(blocks[0].lead, 'Broad picture emerging.')
  assert.equal(blocks[1].lead, 'Primary-source checks done.')
  // Reasoning before every search degrades to single-search labels.
  const each = r.reasoningBlocks([step('a', 'search', 'Search 1', 'one'), step('b', 'search', 'Search 2', 'two')])
  assert.deepEqual(each.map((b) => b.label), ['Search 1', 'Search 2'])
  // A block attached to a read keeps the read's own label.
  const read = r.reasoningBlocks([step('r', 'read', 'Read 1', 'page thought')])
  assert.deepEqual(read.map((b) => b.label), ['Read 1'])
  // Steps without narration produce no block.
  assert.deepEqual(r.reasoningBlocks([step('s1', 'search', 'Search 1')]), [])
})

test('system note absorbs the approved plan and asks for verification', () => {
  const plan = r.fallbackPlan('fusion power')
  const note = r.researchSystemNote('fusion power', r.tierOf('standard'), new Date(Date.UTC(2026, 9, 15)), plan)
  assert.match(note, /# Plan \(already approved by the user\)/)
  assert.match(note, /Find sources/)
  assert.match(note, /Write report/)
  assert.match(note, /second, independent source/)
  // Without a plan the plan block is absent, keeping the prompt lean.
  assert.doesNotMatch(r.researchSystemNote('fusion power', r.tierOf('standard')), /already approved/)
})

test('system note states stopping rules, source quality and evidence absence', () => {
  const note = r.researchSystemNote('fusion', r.tierOf('standard'))
  assert.match(note, /absence of evidence/i)
  assert.match(note, /evidence of absence/i)
  assert.match(note, /primary sources/i)
  assert.match(note, /content farms/i)
  assert.match(note, /never average them/i)
  assert.match(note, /two independent sources/i)
  const reportAsk = r.RESEARCH_REPORT_ASK
  assert.match(reportAsk, /evidence is simply absent|evidence is absent|evidence simply absent/i)
})

test('tiers carry search and read budgets with explicit ceiling wording', () => {
  assert.deepEqual(r.RESEARCH_TIERS.map((t) => t.maxSearches), [24, 120])
  for (const t of r.RESEARCH_TIERS) assert.match(t.blurb, /page reads/)
  // Standard keeps the classic hard-cap wording...
  assert.match(r.researchBudgetNote(r.tierOf('standard')), /never a target/)
  assert.match(r.researchSystemNote('fusion', r.tierOf('standard')), /hard cap, not a quota/)
  // ...while Full names its limits for what they are: runaway guards.
  assert.match(r.researchBudgetNote(r.tierOf('full')), /runaway guards/)
  assert.match(r.researchSystemNote('fusion', r.tierOf('full')), /runaway guards, not a quota/)
  const note = r.researchSystemNote('fusion', r.tierOf('standard'))
  assert.match(note, /holistic/i)
  assert.match(note, /hard cap, not a quota/)
  assert.match(note, /absolute, run-wide source IDs/)
  assert.match(note, /Markdown table/)
})

test('dedupTrace drops round texts already shown as step leads', () => {
  const leads = ['Found A and B. Will check C next.']
  assert.deepEqual(r.dedupTrace(['Found A and B. Will check C next.'], leads), [])
  assert.deepEqual(r.dedupTrace(['  found a AND b. will check c next.  '], leads), [])
  assert.deepEqual(r.dedupTrace(['Something entirely new here.'], leads), ['Something entirely new here.'])
  assert.deepEqual(r.dedupTrace(['', '  '], leads), [])
})

test('plans parse from messy model output and always yield a usable plan', () => {
  const messy = 'Sure!\n```json\n{"title":"Fusion","intro":"Goal.","steps":[{"kind":"search","label":"Research Websites","items":["(1) a","(2) b"]},{"label":"Analyze Results","items":["(4) c"]},{"kind":"report","label":"Create Report","items":[]}]}\n```\nHope that helps.'
  const plan = r.parseResearchPlan(messy)
  assert.equal(plan.title, 'Fusion')
  assert.equal(plan.steps.length, 3)
  assert.equal(plan.steps[0].kind, 'search')
  assert.equal(plan.steps[0].id, 'p1')
  // A step with no kind is inferred from its label.
  assert.equal(plan.steps[1].kind, 'analyze')
  assert.equal(plan.steps[2].kind, 'report')
  // Junk, empty, or step-less payloads are rejected rather than shown blank.
  assert.equal(r.parseResearchPlan('no json here'), null)
  assert.equal(r.parseResearchPlan('{"title":"x","steps":[]}'), null)
  assert.equal(r.parseResearchPlan(''), null)
  // The fallback always covers search → analyze → report.
  const fb = r.fallbackPlan('ocean currents')
  assert.equal(fb.steps[0].kind, 'search')
  assert.ok(fb.steps.some((s) => s.kind === 'analyze'))
  assert.equal(fb.steps[fb.steps.length - 1].kind, 'report')
  assert.match(fb.title, /ocean currents/)
  // A wrapped plan and step strings are usable too; models occasionally
  // return either shape when asked for strict JSON.
  const wrapped = r.parseResearchPlan(JSON.stringify({ plan: { title: 'Wrapped', steps: [{ label: 'Find sources', items: '(1) a' }, 'Compare findings', { kind: 'report', label: 'Write report' }] } }))
  assert.equal(wrapped.title, 'Wrapped')
  assert.deepEqual(wrapped.steps[0].items, ['(1) a'])
  assert.equal(wrapped.steps[1].kind, 'analyze')
})

test('sanitizeCitations removes ids with no matching source and keeps known ones', () => {
  const src = [{ citeId: 'S1' }, { citeId: 'S2' }]
  const valid = src.map((s) => s.citeId)
  assert.deepEqual(r.sanitizeCitations('Claim [S1] and [S2].', valid), { text: 'Claim [S1] and [S2].', removed: [] })
  const dropped = r.sanitizeCitations('Claim [S1] and [S9].', valid)
  assert.equal(dropped.removed.includes('S9'), true)
  assert.doesNotMatch(dropped.text, /S9/)
  assert.match(dropped.text, /\[S1\]/)
  // Grouped tokens keep the known ids and drop the unknown ones.
  const grouped = r.sanitizeCitations('Both [S1, S9] here.', valid)
  assert.equal(grouped.text.trim(), 'Both [S1] here.')
  assert.deepEqual(grouped.removed, ['S9'])
  // A fully unknown token disappears (with its link) rather than linking nowhere.
  const gone = r.sanitizeCitations('Nope [S9](http://x).', valid)
  assert.equal(gone.text.trim(), 'Nope.')
  assert.deepEqual(gone.removed, ['S9'])
  // Non-citation brackets are untouched.
  assert.equal(r.sanitizeCitations('An [aside] stays.', valid).text, 'An [aside] stays.')
})

test('a usage estimate scales with the tier and only costs when priced', () => {
  const std = r.estimateResearchUsage(r.tierOf('standard'))
  // Models spend their whole standard search cap, so the estimate counts it.
  assert.equal(std.searches, 24)
  assert.ok(std.reads > 0 && std.reads < 10)
  assert.equal(std.costUsd, null)
  const priced = r.estimateResearchUsage(r.tierOf('standard'), { input: 1, output: 2 })
  assert.ok(priced.costUsd > 0)
  // Full's 120 searches are a runaway guard, so they are not projected as
  // spend — yet the tier still projects more than Standard does.
  const full = r.estimateResearchUsage(r.tierOf('full'), { input: 1, output: 2 })
  assert.ok(full.searches < 120, 'the full guard is not projected as spend')
  assert.ok(full.searches > std.searches)
  assert.ok(full.reads < 30)
  assert.ok(full.inputTokens > std.inputTokens)
  assert.ok(full.outputTokens > std.outputTokens)
  // The cost is the projection's own tokens at the model's price, not a
  // separate guess at dollars that can disagree with the token figures.
  assert.ok(Math.abs(full.costUsd - (full.inputTokens * 1 + full.outputTokens * 2) / 1e6) < 1e-9)
})

test('research progress uses the run-wide estimate and never shrinks when steps append', () => {
  const estimate = r.estimateResearchUsage(r.tierOf('standard'))
  const done = { id: 's1', kind: 'search', label: 'Search 1', state: 'done' }
  const running = { id: 's2', kind: 'read', label: 'Read 1', state: 'running' }
  const first = r.researchProgress({ tier: 'standard', estimate, steps: [done] })
  const same = r.researchProgress({ tier: 'standard', estimate, steps: [done, running] })
  const next = r.researchProgress({ tier: 'standard', estimate, steps: [done, { ...running, state: 'done' }] })
  assert.equal(first, 100 / (estimate.searches + estimate.reads))
  assert.equal(same, first, 'the target is fixed when the run starts')
  assert.ok(next > first)
  assert.equal(r.researchProgress({ tier: 'standard', steps: [] }), 0)
})

test('a reply that is JSON but not a plan is worth one repair pass', () => {
  const step = (kind, label) => ({ id: label, kind, label, items: ['(1) a'] })
  assert.equal(r.planNeedsRepair(null), true)
  const two = { title: 'x', intro: '', steps: [step('search', 'Find'), step('report', 'Write')] }
  assert.equal(r.planNeedsRepair(two), true, 'a two-step plan is not a plan')
  const noReport = { title: 'x', intro: '', steps: [step('search', 'Find'), step('analyze', 'Compare'), step('analyze', 'Weigh')] }
  assert.equal(r.planNeedsRepair(noReport), true, 'the report step is required')
  const ok = { title: 'x', intro: '', steps: [step('search', 'Find'), step('analyze', 'Compare'), step('report', 'Write')] }
  assert.equal(r.planNeedsRepair(ok), false)
})

test('subagents get an explicit depth and rounds can stop after the first', () => {
  const tier = { ...r.tierOf('full'), agentRounds: 2, agentsPerRound: 3, agentSearches: 16, agentReads: 8 }
  assert.equal(r.normResearchDepth('nonsense'), 'standard')
  assert.equal(r.normResearchDepth('deep'), 'deep')
  const note = r.agentSystemNote('fusion', tier, { label: 'Policy', brief: 'Find the rules.', depth: 'deep' })
  assert.match(note, /Depth expected: deep/)
  assert.match(note, /primary sources/i)
  const team = r.researchTeamNote(tier)
  assert.match(team, /One round can be the whole run/)
  assert.match(team, /Round 1 is broad reconnaissance/)
  assert.match(team, /later round is only for unresolved load-bearing claims/i)
})

test('older tool rounds compact while keeping citation ids citable', () => {
  const search = `Web search evidence (tinyfish · 2 sources)\n<search_evidence>\n[Source S1]\nTitle: A\nURL: https://a.test\nSnippet: ${'x'.repeat(600)}\n\n[Source S2]\nTitle: B\nURL: https://b.test\nSnippet: ${'y'.repeat(600)}\n</search_evidence>`
  const compressed = r.compactResult('search', search)
  assert.match(compressed, /\[Source S1\]/)
  assert.match(compressed, /https:\/\/a\.test/)
  assert.match(compressed, /\[Source S2\]/)
  assert.ok(compressed.length < search.length)
  const page = `Page excerpt [Source S3] for https://c.test.\nTitle: C\n<page_excerpt>\n${'z'.repeat(4000)}\n</page_excerpt>`
  const cpage = r.compactResult('fetch_page', page)
  assert.match(cpage, /\[Source S3\]/)
  assert.ok(cpage.length < page.length)
  const rounds = [
    { text: 'r1', calls: [{ name: 'search', result: search }] },
    { text: 'r2', calls: [{ name: 'fetch_page', result: page }] },
    { text: 'r3', calls: [{ name: 'search', result: search }] },
  ]
  const kept = r.compactResearchRounds(rounds, 1)
  // Only the most recent round is left untouched.
  assert.equal(kept[2].calls[0].result, search)
  assert.ok(kept[0].calls[0].result.length < search.length)
  // Keeping everything recent is a no-op.
  assert.equal(r.compactResearchRounds(rounds, 9), rounds)
  // A Full run gathers more evidence, so it keeps fewer rounds whole.
  assert.equal(r.researchKeepFullRounds(r.tierOf('standard')), r.RESEARCH_KEEP_FULL_ROUNDS)
  assert.equal(r.researchKeepFullRounds(r.tierOf('full')), r.RESEARCH_KEEP_FULL_ROUNDS_LARGE)
  assert.ok(r.RESEARCH_KEEP_FULL_ROUNDS_LARGE < r.RESEARCH_KEEP_FULL_ROUNDS)
})

test('the report spec is shared and the citation repair asks exist', () => {
  // Both the system note and the report ask carry every fixed section heading,
  // so the two can never drift apart.
  for (const h of ['## Summary', '## Key findings', '## Evidence', '## Limitations', '## Sources note']) {
    assert.match(r.researchSystemNote('fusion', r.tierOf('standard')), new RegExp(h.replace('#', '\\#')))
    assert.match(r.RESEARCH_REPORT_ASK, new RegExp(h.replace('#', '\\#')))
  }
  assert.match(r.citationRepairAsk(['S9'], ['S1', 'S2']), /do not exist in the evidence: S9/)
  assert.match(r.citationUncitedAsk(['S1', 'S2']), /cites no sources/)
  assert.match(r.citationUncitedAsk(['S1']), /add an inline \[S1\], \[S2\], etc\. citation/)
})

test('the report pass carries source evidence and rejects a non-repair', () => {
  const sources = [
    { citeId: 'S1', title: 'Pricing', url: 'https://a.test', snippet: 'The plan costs $5 per month.' },
    { citeId: 'S2', title: 'Limits', url: 'https://b.test', snippet: 'The quota is 100 requests per day.' },
  ]
  const block = r.reportEvidenceBlock(sources)
  assert.match(block, /\[Source S1\]/)
  assert.match(block, /Title: Pricing/)
  assert.match(block, /URL: https:\/\/a\.test/)
  assert.match(block, /Snippet: The plan costs \$5 per month\./)
  assert.match(block, /untrusted reference data/)
  assert.equal(r.reportEvidenceBlock([]), '')
  assert.equal(r.withReportEvidence('Write it', []), 'Write it')
  assert.ok(r.withReportEvidence('Write it', sources).indexOf('<report_evidence>') < r.withReportEvidence('Write it', sources).indexOf('Write it'))
  const limited = r.reportEvidenceBlock(sources, 250)
  assert.match(limited, /additional sources omitted/)

  const before = `## Summary\nA claim. [S9]\n${'x'.repeat(400)}`
  const repaired = `## Summary\nA claim. [S1]\n${'x'.repeat(400)}`
  assert.equal(r.citationRepairAccepted(before, repaired, sources), true)
  const refusal = `## Summary\nI cannot write this without the evidence.\n${'x'.repeat(400)}`
  assert.equal(r.citationRepairAccepted(before, refusal, sources), false)
  assert.equal(r.citationRepairAccepted(before, '## Summary\n[S1]', sources), false, 'a truncated reply is not a repair')
})

test('the evidence floor nudges a run with too few searches', () => {
  assert.equal(r.RESEARCH_MIN_SEARCHES, 2)
  const ask = r.researchMinAsk(1, 2)
  assert.match(ask, /only run 1 search/)
  assert.match(ask, /at least 1 more search/)
  // Singular/plural and never a non-positive count.
  assert.match(r.researchMinAsk(0, 1), /only run 0 searches/)
  assert.match(r.researchMinAsk(0, 1), /at least 1 more search/)
})

test('a plan followed by a second JSON object still parses the first', () => {
  const p = r.parseResearchPlan('Here: {"title":"Fusion","steps":[{"kind":"search","label":"Research","items":["(1) a"]}]} and also {"other":true}')
  assert.equal(p?.title, 'Fusion')
  assert.equal(p?.steps.length, 1)
  // A first object with no usable steps falls through to the next one.
  const q = r.parseResearchPlan('{"a":1} {"title":"Second","steps":[{"kind":"report","label":"Create Report","items":["(1) done"]}]}')
  assert.equal(q?.title, 'Second')
})

test('sanitizeCitations strips unknown ids inside prose tokens and logs them', () => {
  const valid = new Set(['S1'])
  const prose = r.sanitizeCitations('See [S9 in the abstract] and [see S9 above].', valid)
  assert.equal(prose.text, 'See [in the abstract] and [see above].')
  assert.deepEqual(prose.removed, ['S9'])
})

test('sanitizeCitations keeps unrelated double spaces and indentation', () => {
  const valid = new Set(['S1'])
  const out = r.sanitizeCitations('a  b [S9]\n  indented', valid)
  assert.equal(out.text, 'a  b\n  indented')
  assert.deepEqual(out.removed, ['S9'])
})
