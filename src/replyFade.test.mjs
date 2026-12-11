import test from 'node:test'
import assert from 'node:assert/strict'

const { arrivalFadeMs, paceFrame, releaseTo } = await import('./replyFade.ts')

test('only words a following space has closed are released', () => {
  assert.equal(releaseTo('one two', 0, 2), 4)
  assert.equal(releaseTo('one two ', 0, 2), 7)
  assert.equal(releaseTo('one', 0, 1), 0, 'the still-open word stays out')
  assert.equal(releaseTo('one two three', 4, 1), 7)
})

test('a burst drains to the end instead of stalling on the open word', () => {
  const text = 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu '
  let at = 0, frames = 0
  for (;;) {
    const frame = paceFrame(text, at); frames++
    assert.equal(frame.kind, 'release')
    at = frame.to
    if (!frame.more) break
  }
  assert.equal(at, text.length)
  assert.ok(frames <= 12)
})

test('a finished reply shows everything, open word included', () => {
  assert.deepEqual(paceFrame('one two', 4, { done: true }), { kind: 'flush', to: 7 })
  assert.deepEqual(paceFrame('one two ', 8, { done: true }), { kind: 'idle' })
})

test('no arrival fade while streaming or when the setting is off', () => {
  const base = { finished: true, live: false, painted: false, setting: 0.3 }
  assert.equal(arrivalFadeMs({ ...base, live: true }), 0)
  assert.equal(arrivalFadeMs({ ...base, finished: false }), 0)
  assert.equal(arrivalFadeMs({ ...base, setting: 0 }), 0)
  assert.equal(arrivalFadeMs({ ...base, painted: true }), 0, 'already faded words do not fade again')
  assert.equal(arrivalFadeMs(base), 300)
})
