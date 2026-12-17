import test from 'node:test'
import assert from 'node:assert/strict'
import { normStylePreset, normDensity, normChatLayout, normSpacing, resolveSpacing, spacingVars, pairTurns, CHAT_LAYOUT_IDS, CHAT_LAYOUTS } from './style.ts'

test('unknown style values fall back instead of breaking the shell', () => {
  assert.equal(normStylePreset('neon'), 'modern')
  assert.equal(normStylePreset(undefined), 'modern')
  assert.equal(normDensity('wide'), 'comfortable')
  assert.equal(normDensity('compact'), 'compact')
})

test('imported spacing overrides are clamped, rounded and stripped of junk', () => {
  assert.deepEqual(normSpacing({ headerPad: '8', chatPad: Number.NaN, messageGap: 24, extra: 4 }), { messageGap: 24 })
  const s = resolveSpacing('comfortable', { headerPad: -5, chatPad: 11.6, messageGap: 999 })
  assert.equal(s.headerPad, 0)
  assert.equal(s.chatPad, 12)
  assert.equal(s.messageGap, 96)
})

test('the vertical gutter keeps the density proportion when the margin is custom', () => {
  // Comfortable is 24/16 = 1.5x, compact 12/12 = 1x.
  assert.equal(resolveSpacing('comfortable', { chatPad: 40 }).chatPadY, 60)
  assert.equal(resolveSpacing('compact', { chatPad: 20 }).chatPadY, 20)
  assert.equal(resolveSpacing('spacious', { messageGap: 50 }).chatPad, 28)
})

test('spacingVars emits every shell token in pixels', () => {
  const vars = spacingVars('comfortable')
  assert.equal(vars['--ui-chat-pad-x'], '16px')
  assert.equal(vars['--ui-msg-gap'], '32px')
  assert.equal(Object.keys(vars).length, 15)
})

test('chat layout normalizer falls back to classic, maps legacy timeline to tree, and covers every layout id', () => {
  assert.equal(normChatLayout('unknown'), 'classic')
  assert.equal(normChatLayout('ledger'), 'classic')
  assert.equal(normChatLayout('repl'), 'classic')
  assert.equal(normChatLayout('timeline'), 'tree')
  assert.equal(normChatLayout(undefined), 'classic')
  for (const id of CHAT_LAYOUT_IDS) {
    assert.equal(normChatLayout(id), id)
    assert.ok(CHAT_LAYOUTS[id].label && CHAT_LAYOUTS[id].category)
  }
})

test('pairTurns groups user prompts with their assistant replies', () => {
  const msgs = [
    { id: 'u1', r: 'user' },
    { id: 'a1', r: 'assistant' },
    { id: 'u2', r: 'user' },
    { id: 'a2', r: 'assistant' },
    { id: 'a3', r: 'assistant' },
  ]
  const turns = pairTurns(msgs)
  assert.equal(turns.length, 2)
  assert.equal(turns[0].index, 1)
  assert.equal(turns[0].user?.id, 'u1')
  assert.deepEqual(turns[0].replies.map((r) => r.id), ['a1'])
  assert.equal(turns[1].index, 2)
  assert.deepEqual(turns[1].replies.map((r) => r.id), ['a2', 'a3'])
})
