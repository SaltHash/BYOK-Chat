import test from 'node:test'
import assert from 'node:assert/strict'
import { normStylePreset, normDensity, normUiLayout, normSpacing, resolveSpacing, spacingVars } from './style.ts'

test('unknown style values fall back instead of breaking the shell', () => {
  assert.equal(normStylePreset('neon'), 'modern')
  assert.equal(normStylePreset(undefined), 'modern')
  assert.equal(normDensity('wide'), 'comfortable')
  assert.equal(normDensity('compact'), 'compact')
  assert.equal(normUiLayout('folio'), 'folio')
  assert.equal(normUiLayout('classic'), 'classic')
  assert.equal(normUiLayout('unknown'), 'classic')
  assert.equal(normUiLayout(undefined), 'classic')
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
