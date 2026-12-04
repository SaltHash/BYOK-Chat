import test from 'node:test'
import assert from 'node:assert/strict'

const { arrivalFadeMs, fadeMsOf, releaseTo, wordCount } = await import('./replyFade.ts')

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
