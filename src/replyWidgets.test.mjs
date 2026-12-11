import test from 'node:test'
import assert from 'node:assert/strict'

const { normalizePoll, initialPollAnswers, pollAnswerText, pollQuestionAnswered } = await import('./replyWidgets.ts')

test('current and legacy poll schemas both normalize', () => {
  const poll = normalizePoll({ questions: [
    { label: 'Which editor do you use?', type: 'choice', options: ['VS Code', { label: 'Other', fillBlank: true }] },
    { label: 'How many hours?', type: 'number', defaultValue: '4' },
  ] })
  assert.equal(poll.length, 2)
  assert.deepEqual(poll[0].options.map((o) => o.label), ['VS Code', 'Other'])
  assert.equal(poll[0].options[1].fillBlank, true)

  const [legacy] = normalizePoll({ question: 'Pick a path', mode: 'multiple', options: [{ label: 'A', prompt: 'Do A' }, { label: 'B', prompt: 'Do B' }] })
  assert.equal(legacy.label, 'Pick a path'); assert.equal(legacy.type, 'choice'); assert.equal(legacy.multiple, true)
})

test('tolerant parsing: JSON-string questions, whole-arg strings, lone questions; junk yields no card', () => {
  assert.equal(normalizePoll({ questions: '[{"label":"Which layout?","type":"choice","options":["Sidebar","Top bar"]}]' })[0].label, 'Which layout?')
  assert.equal(normalizePoll('{"questions":[{"label":"Tabs or splits?","type":"choice","options":["Tabs","Splits"]}]}').length, 1)
  assert.equal(normalizePoll('{"label":"How many panes?","type":"number"}')[0].type, 'number')
  for (const junk of [null, {}, 'not json', { questions: [{ type: 'choice', options: [] }] }])
    assert.deepEqual(normalizePoll(junk), [])
})

test('answers: fill-in and prompt-gated options need text before they count as answered', () => {
  const poll = normalizePoll({ questions: [{ label: 'Which editor?', type: 'choice', options: ['VS Code', { label: 'Other', fillBlank: true }] }] })
  const answers = initialPollAnswers(poll)
  answers[0] = { ...answers[0], choice: [1], text: 'Neovim' }
  assert.equal(pollAnswerText(poll, answers), 'Which editor?\nOther: Neovim')

  const gated = normalizePoll({ questions: [{ label: 'City?', type: 'choice', options: [{ label: 'Use my device location' }, { label: "I'll enter a city", prompt: 'Enter your city.' }] }] })
  const ga = initialPollAnswers(gated)
  ga[0] = { ...ga[0], choice: [1] }
  assert.equal(pollQuestionAnswered(gated[0], ga[0]), false)
  assert.equal(pollAnswerText(gated, ga), '')
  ga[0] = { ...ga[0], text: 'Austin' }
  assert.equal(pollQuestionAnswered(gated[0], ga[0]), true)
  assert.equal(pollAnswerText(gated, ga), "City?\nI'll enter a city: Austin")
})

test('slider answers start at min or the given default and can be sent', () => {
  const at = (extra) => normalizePoll({ questions: [{ label: 'Confidence?', type: 'slider', min: 1, max: 5, ...extra }] })
  assert.equal(initialPollAnswers(at({}))[0].number, '1')
  assert.equal(initialPollAnswers(at({ defaultValue: 3 }))[0].number, '3')
  const poll = at({}); const answers = initialPollAnswers(poll)
  answers[0] = { ...answers[0], number: '4' }
  assert.equal(pollAnswerText(poll, answers), 'Confidence?\n4')
})
