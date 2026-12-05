import test from 'node:test'
import assert from 'node:assert/strict'

const { arrivalFadeMs, fadeMsOf, paceFrame, releaseTo, wordCount } = await import('./replyFade.ts')
const { splitFadeUnits } = await import('./streamFade.ts')

test('the reply fade setting becomes a duration in milliseconds', () => {
  assert.equal(fadeMsOf(0.3), 300)
  assert.equal(fadeMsOf(1), 1000)
  assert.equal(fadeMsOf(4), 1000) // clamped to the slider's range
  assert.equal(fadeMsOf(0), 0)
  assert.equal(fadeMsOf(undefined), 0)
  assert.equal(fadeMsOf(NaN), 0)
})

test('a reply that faded its words does not fade as a whole afterwards', () => {
  assert.equal(arrivalFadeMs({ finished: true, live: false, painted: true, setting: 0.3 }), 0)
})

test('a reply that never put a fading word on screen fades as one unit', () => {
  assert.equal(arrivalFadeMs({ finished: true, live: false, painted: false, setting: 0.3 }), 300)
})

test('no arrival fade while the reply is still streaming or the setting is off', () => {
  assert.equal(arrivalFadeMs({ finished: true, live: true, painted: false, setting: 0.3 }), 0)
  assert.equal(arrivalFadeMs({ finished: false, live: false, painted: false, setting: 0.3 }), 0)
  assert.equal(arrivalFadeMs({ finished: true, live: false, painted: false, setting: 0 }), 0)
})

test('words are counted from any offset', () => {
  assert.equal(wordCount(''), 0)
  assert.equal(wordCount('   '), 0)
  assert.equal(wordCount('one two three'), 3)
  assert.equal(wordCount('one two three', 4), 2)
  assert.equal(wordCount('two  three\n\nfour'), 3)
  assert.equal(wordCount('one two\u00a0three'), 3) // a no-break space still splits
})

test('only words a following space has closed are released', () => {
  // The index stops before the trailing space, so the word that is still open
  // stays out of the released text and its span is never extended mid-fade.
  assert.equal(releaseTo('one two', 0, 1), 3)
  assert.equal(releaseTo('one two', 0, 2), 4)
  assert.equal(releaseTo('one two ', 0, 2), 7)
  assert.equal(releaseTo('one', 0, 1), 0)
  assert.equal(releaseTo('   ', 0, 1), 3)
  assert.equal(releaseTo('a\n\nb c', 0, 2), 4)
})

test('releasing from a point releases only what follows it', () => {
  assert.equal(releaseTo('one two three', 4, 1), 7)
  assert.equal(releaseTo('one two three ', 4, 5), 14)
})

/* The paced body and the renderer must agree on what ends a word: the body may
 * only release a unit the renderer will fade, and a word is complete only when
 * the character after it is the same one the renderer treats as a boundary. */
const SPACES = ['\t', '\n', '\v', '\f', '\r', ' ', '\u00a0', '\u1680', '\u2000', '\u2003', '\u200a', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff']

test('the paced body and the renderer split words on the same whitespace', () => {
  for (const space of SPACES) {
    const run = `one${space}two`
    assert.equal(wordCount(run), 2, `wordCount splits on ${JSON.stringify(space)}`)
    assert.equal(splitFadeUnits(run).filter((u) => u.fade).length, 2, `the renderer splits on ${JSON.stringify(space)}`)
    // The first word is closed, so the frame after it can be released at once
    // instead of waiting for the next ASCII space.
    assert.ok(releaseTo(`${run} `, 0, 1) > 0, `releaseTo closes a word at ${JSON.stringify(space)}`)
  }
  // Characters JS does not call whitespace stay inside the word in both.
  for (const inner of ['\u200b', '\u180e', '\u2060']) {
    assert.equal(wordCount(`one${inner}two`), 1, `${JSON.stringify(inner)} is not a word break`)
    assert.equal(splitFadeUnits(`one${inner}two`).filter((u) => u.fade).length, 1)
  }
})

test('a frame with nothing left to release does nothing, and a shorter buffer resets', () => {
  assert.deepEqual(paceFrame('one two ', 8), { kind: 'idle' })
  assert.deepEqual(paceFrame('one two ', 9), { kind: 'reset' })
  assert.deepEqual(paceFrame('', 0), { kind: 'idle' })
})

test('a frame releases a share of the backlog and says whether more is owed', () => {
  const text = Array.from({ length: 20 }, (_, i) => `w${i} `).join('')
  const frame = paceFrame(text, 0)
  assert.equal(frame.kind, 'release')
  // 15% of 20 words, at least one: three words, stopping before the fourth's
  // trailing space so the open word is never rewritten while it animates.
  assert.equal(frame.to, releaseTo(text, 0, 3))
  assert.ok(frame.to > 0 && frame.to < text.length)
  assert.equal(frame.more, true)
})

test('an open word is held for a moment, then shown rather than lost', () => {
  assert.deepEqual(paceFrame('one two', 4), { kind: 'wait', ms: 200 })
  assert.deepEqual(paceFrame('one two', 4, { holdFor: 60 }), { kind: 'wait', ms: 140 })
  assert.deepEqual(paceFrame('one two', 4, { holdFor: 200 }), { kind: 'release', to: 7, more: false })
  // A coarse clock can overshoot the hold; the word is still shown.
  assert.deepEqual(paceFrame('one two', 4, { holdFor: 900 }), { kind: 'release', to: 7, more: false })
})

test('a finished reply shows everything at once, open word included', () => {
  assert.deepEqual(paceFrame('one two', 4, { done: true }), { kind: 'flush', to: 7 })
  assert.deepEqual(paceFrame('one two ', 8, { done: true }), { kind: 'idle' })
})

test('whitespace on its own is always safe to release', () => {
  assert.deepEqual(paceFrame('one\n\n', 3), { kind: 'release', to: 5, more: false })
  // The word a space closed comes out first; the run of spaces after it is the
  // next frame, and it is always releasable.
  assert.deepEqual(paceFrame('one two   ', 4), { kind: 'release', to: 7, more: true })
  assert.deepEqual(paceFrame('one two   ', 7), { kind: 'release', to: 10, more: false })
})

test('pacing a burst reaches its end without stalling on the open word', () => {
  const text = 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu '
  let at = 0
  let frames = 0
  for (;;) {
    const frame = paceFrame(text, at)
    frames++
    if (frame.kind === 'release' && frame.more) {
      at = frame.to
      continue
    }
    // Anything but a release here would leave text hidden with no chunk
    // coming: the end of a burst must always be shown on its own.
    assert.equal(frame.kind, 'release')
    at = frame.to
    break
  }
  assert.equal(at, text.length)
  assert.ok(frames <= 12, 'a burst is caught up in a handful of frames')
})
