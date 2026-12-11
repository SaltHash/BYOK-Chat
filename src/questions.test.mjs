import test from 'node:test'
import assert from 'node:assert/strict'
import { answerUserQuestion, cancelUserQuestions, clearOrphanQuestions, normalizeQuestionInput, queueOrphanQuestion, requestUserQuestion, resetUserQuestions, useQuestions } from './questions.ts'

test.beforeEach(() => resetUserQuestions())
test.after(() => resetUserQuestions())

test('a live question queues, resolves with the trimmed answer, then is gone', async () => {
  const pending = requestUserQuestion({ chatId: 'c1', question: 'Which branch?', options: ['main', 'next'], allowText: true })
  const card = useQuestions.getState().queue[0]
  assert.equal(card.chatId, 'c1'); assert.deepEqual(card.options, ['main', 'next'])
  assert.equal(answerUserQuestion(card.id, '  next  '), true)
  assert.equal(await pending, 'next')
  assert.equal(useQuestions.getState().queue.length, 0)
  assert.equal(answerUserQuestion(card.id, 'main'), false)
})

test('stop rejects that chat waiters only; restored orphans queue once and clear on a new message', async () => {
  const first = requestUserQuestion({ chatId: 'c1', question: 'One?', options: [], allowText: true })
  const second = requestUserQuestion({ chatId: 'c1', question: 'Two?', options: [], allowText: true })
  const other = requestUserQuestion({ chatId: 'c2', question: 'Other?', options: [], allowText: true })
  cancelUserQuestions('c1')
  await assert.rejects(first, /stopped/i); await assert.rejects(second, /stopped/i)
  assert.deepEqual(useQuestions.getState().queue.map((q) => q.chatId), ['c2'])
  answerUserQuestion(useQuestions.getState().queue[0].id, 'kept')
  assert.equal(await other, 'kept')

  const orphan = { id: 'q-restored', chatId: 'c3', question: 'Resume?', options: ['Yes'], allowText: true, at: 1 }
  queueOrphanQuestion(orphan); queueOrphanQuestion(orphan)
  assert.deepEqual(useQuestions.getState().queue, [{ ...orphan, orphan: true }])
  assert.equal(answerUserQuestion('q-restored', 'Yes'), false, 'an orphan has no waiter to resolve')
  queueOrphanQuestion({ id: 'q-old', chatId: 'c1', question: 'Old?', options: [], allowText: true, at: 1 })
  const live = requestUserQuestion({ chatId: 'c1', question: 'Live?', options: [], allowText: true })
  clearOrphanQuestions('c1')
  assert.ok(useQuestions.getState().queue.some((q) => q.question === 'Live?'))
  assert.ok(!useQuestions.getState().queue.some((q) => q.question === 'Old?'))
  answerUserQuestion(useQuestions.getState().queue.find((q) => q.question === 'Live?').id, 'kept')
  assert.equal(await live, 'kept')
})

test('normalize caps and dedupes what the card can show', () => {
  assert.equal(normalizeQuestionInput(null), null)
  assert.equal(normalizeQuestionInput({ question: '   ' }), null)
  assert.deepEqual(normalizeQuestionInput({ question: '  Which   one? ', options: ['A', ' a ', '', 3, 'B'], allowText: false }),
    { question: 'Which one?', options: ['A', 'B'], allowText: false })
  assert.equal(normalizeQuestionInput({ question: 'Pick', options: ['1', '2', '3', '4', '5', '6', '7'] }).options.length, 6)
  assert.equal(normalizeQuestionInput({ question: 'x'.repeat(900) }).question.length, 600)
})
