import test from 'node:test'
import assert from 'node:assert/strict'

const m = await import('./mentions.ts')
const opts = { cmds: [
  { id: 'c1', name: 'help', desc: 'Explains how the app works.', on: true },
  { id: 'c2', name: 'off', desc: '', on: false },
] }

test('tokenize: only a leading, enabled slash command becomes a pill', () => {
  const segs = m.tokenizeMentions('/help what is this', opts)
  assert.deepEqual(segs[0], { kind: 'mention', m: { kind: 'command', name: 'help', label: '/help', start: 0, end: 5, enabled: true, desc: 'Explains how the app works.' } })
  assert.equal(segs[1].text, ' what is this')
  assert.equal(m.tokenizeMentions('/off', opts)[0].m.enabled, false)
  for (const [text, o] of [['say /help', opts], ['/help now', { ...opts, commandsOn: false }], ['@search tomorrow', opts], ['@date tomorrow', opts]])
    assert.ok(m.tokenizeMentions(text, o).every((s) => s.kind === 'text'), text)
})

const atomic = [
  { kind: 'mention', m: { kind: 'command', name: 'help', label: '/help', start: 0, end: 5, enabled: true, desc: '' } },
  { kind: 'text', text: ' used ', start: 5, end: 11 },
  { kind: 'mention', m: { kind: 'tool', name: 'calc', label: '@calc', start: 11, end: 16, enabled: true, desc: '' } },
  { kind: 'text', text: ' now', start: 16, end: 20 },
]

test('atomic pills: arrows step over a pill; backspace/delete remove it whole', () => {
  for (const [k, a, b, pos] of [['ArrowLeft', 16, 16, 11], ['ArrowLeft', 14, 14, 11], ['ArrowRight', 11, 11, 16], ['ArrowRight', 13, 13, 16], ['ArrowLeft', 5, 5, 0]])
    assert.deepEqual(m.pillEdit(atomic, k, a, b), { kind: 'caret', pos }, `${k} ${a}`)
  for (const [k, a, b] of [['Backspace', 16, 16], ['Backspace', 14, 14], ['Delete', 11, 11], ['Delete', 13, 13], ['Backspace', 11, 16]])
    assert.deepEqual(m.pillEdit(atomic, k, a, b), { kind: 'delete', start: 11, end: 16 }, `${k} ${a}`)
  // Outside a pill, selections spanning text, and unrelated keys: browser default.
  for (const [k, a, b] of [['ArrowLeft', 11, 11], ['ArrowRight', 16, 16], ['Backspace', 10, 16], ['Backspace', 11, 11], ['Enter', 13, 13], ['a', 13, 13]])
    assert.equal(m.pillEdit(atomic, k, a, b), null, `${k} ${a}`)
})
