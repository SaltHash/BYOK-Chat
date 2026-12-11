import test from 'node:test'
import assert from 'node:assert/strict'
import { ARENA_HISTORY_MAX, normArena, parseVerdict, verdictWinner } from './arena.ts'

test('a judge reply is parsed into structured scores and a complete ranking', () => {
  const raw = 'Here you go:\n```json\n{"scores":[{"label":"A","accuracy":8,"completeness":7,"clarity":9,"notes":"  solid  "},{"label":"b","accuracy":4,"completeness":3,"clarity":6,"notes":"thin"}],"ranking":["B"],"verdict":"A was complete."}\n```'
  const v = parseVerdict(raw, ['A', 'B'])
  assert.equal(v.error, undefined)
  assert.deepEqual(v.scores.map((s) => s.label), ['A', 'B'])
  assert.equal(v.scores[0].score, 7.9) // 8*.5 + 7*.3 + 9*.2
  assert.equal(v.scores[0].notes, 'solid')
  // A partial ranking is completed from the scores, best first.
  assert.deepEqual(v.ranking, ['B', 'A'])
  assert.equal(v.verdict, 'A was complete.')
})

test('unusable judge replies say why instead of inventing a verdict', () => {
  assert.match(parseVerdict('no json here', ['A']).error ?? '', /JSON/)
  assert.match(parseVerdict('{"scores":[]}', ['A']).error ?? '', /score/)
  // Unknown labels and duplicates are dropped, and impossible values clamp.
  const v = parseVerdict('{"scores":[{"label":"Z","accuracy":9},{"label":"A","accuracy":99,"completeness":-3,"clarity":"nope"},{"label":"A","accuracy":5}]}', ['A', 'B'])
  assert.deepEqual(v.scores.map((s) => s.label), ['A'])
  assert.equal(v.scores[0].accuracy, 10)
  assert.equal(v.scores[0].completeness, 0)
  assert.equal(v.scores[0].clarity, 0)
  assert.equal(verdictWinner(v), 'A')
  assert.equal(verdictWinner(null), '')
})

test('arena state normalizes to a safe, bounded shape', () => {
  const blank = normArena(undefined)
  assert.deepEqual(blank.contestants, [])
  assert.deepEqual(blank.history, [])
  assert.equal(blank.benchmark, 'general')
  assert.equal(blank.judgeEp, '')

  const many = Array.from({ length: ARENA_HISTORY_MAX + 5 }, (_, i) => ({ id: `r${i}`, at: i, benchmark: 'general', prompt: 'p', answers: [] }))
  const state = normArena({ judgeEp: 'e1', judgeModel: 'm1', contestants: ['a::1', 'b::2', 7], benchmark: 'page-summary', customPrompt: 'x'.repeat(9000), history: many })
  assert.equal(state.judgeEp, 'e1')
  assert.deepEqual(state.contestants, ['a::1', 'b::2'])
  assert.equal(state.benchmark, 'page-summary')
  assert.equal(state.customPrompt.length, 4000)
  assert.equal(state.history.length, ARENA_HISTORY_MAX)
  assert.equal(state.history[0].id, 'r0')
})
