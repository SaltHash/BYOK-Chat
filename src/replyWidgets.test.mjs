import test from 'node:test'
import assert from 'node:assert/strict'

const { normalizePoll, initialPollAnswers, pollAnswerText, pollQuestionAnswered } = await import('../src/replyWidgets.ts')

test('normalizes the current questions schema', () => {
  const poll = normalizePoll({
    questions: [
      {
        label: 'Which editor do you use?',
        type: 'choice',
        options: ['VS Code', { label: 'Other', fillBlank: true }],
      },
      { label: 'How many hours?', type: 'number', defaultValue: '4' },
    ],
  })
  assert.equal(poll.length, 2)
  assert.equal(poll[0].type, 'choice')
  assert.deepEqual(poll[0].options.map((o) => o.label), ['VS Code', 'Other'])
  assert.equal(poll[0].options[1].fillBlank, true)
  assert.equal(poll[1].type, 'number')
})

test('keeps legacy single-question polls renderable', () => {
  const [poll] = normalizePoll({
    question: 'Pick a path',
    mode: 'multiple',
    options: [{ label: 'A', prompt: 'Do A' }, { label: 'B', prompt: 'Do B' }],
  })
  assert.equal(poll.label, 'Pick a path')
  assert.equal(poll.type, 'choice')
  assert.equal(poll.multiple, true)
  assert.equal(poll.options.length, 2)
})

test('answers include the typed value attached to a fill-in option', () => {
  const poll = normalizePoll({
    questions: [{
      label: 'Which editor?',
      type: 'choice',
      options: ['VS Code', { label: 'Other', fillBlank: true }],
    }],
  })
  const answers = initialPollAnswers(poll)
  answers[0] = { ...answers[0], choice: [1], text: 'Neovim' }
  assert.equal(pollAnswerText(poll, answers), 'Which editor?\nOther: Neovim')
})

test('an option-level prompt opens a required secondary answer', () => {
  const poll = normalizePoll({
    questions: [{
      label: 'What city or neighborhood are you in, or should I use your device location?',
      type: 'choice',
      options: [
        { label: 'Use my device location' },
        { label: 'I’ll enter a city or neighborhood', prompt: 'Enter your city or neighborhood.' },
      ],
    }],
  })
  assert.equal(poll[0].options[1].prompt, 'Enter your city or neighborhood.')
  const answers = initialPollAnswers(poll)
  answers[0] = { ...answers[0], choice: [1] }
  assert.equal(pollQuestionAnswered(poll[0], answers[0]), false)
  assert.equal(pollAnswerText(poll, answers), '')
  answers[0] = { ...answers[0], text: 'Austin' }
  assert.equal(pollQuestionAnswered(poll[0], answers[0]), true)
  assert.equal(pollAnswerText(poll, answers), 'What city or neighborhood are you in, or should I use your device location?\nI’ll enter a city or neighborhood: Austin')
})

test('slider answers start at their minimum and can be sent', () => {
  const poll = normalizePoll({ questions: [{ label: 'Confidence?', type: 'slider', min: 1, max: 5 }] })
  const answers = initialPollAnswers(poll)
  assert.equal(answers[0].number, '1')
  answers[0] = { ...answers[0], number: '4' }
  assert.equal(pollAnswerText(poll, answers), 'Confidence?\n4')
})

test('a numeric slider default is honored', () => {
  const poll = normalizePoll({ questions: [{ label: 'Confidence?', type: 'slider', min: 1, max: 5, defaultValue: 3 }] })
  assert.equal(initialPollAnswers(poll)[0].number, '3')
})

test('invalid or empty poll arguments do not produce a card', () => {
  assert.deepEqual(normalizePoll(null), [])
  assert.deepEqual(normalizePoll({}), [])
  assert.deepEqual(normalizePoll({ questions: [{ type: 'choice', options: [] }] }), [])
})

test('a questions array sent as a JSON string still renders', () => {
  const poll = normalizePoll({
    questions: '[{"label": "Which layout?", "type": "choice", "options": ["Sidebar", "Top bar"]}]',
  })
  assert.equal(poll.length, 1)
  assert.equal(poll[0].label, 'Which layout?')
  assert.deepEqual(poll[0].options.map((o) => o.label), ['Sidebar', 'Top bar'])
})

test('whole arguments as one JSON string, or a lone question, still render', () => {
  const wrapped = normalizePoll('{"questions":[{"label":"Tabs or splits?","type":"choice","options":["Tabs","Splits"]}]}')
  assert.equal(wrapped.length, 1)
  assert.equal(wrapped[0].label, 'Tabs or splits?')
  const lone = normalizePoll('{"label":"How many panes?","type":"number"}')
  assert.equal(lone.length, 1)
  assert.equal(lone[0].type, 'number')
  assert.deepEqual(normalizePoll('not json'), [])
})
