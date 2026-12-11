import test from 'node:test'
import assert from 'node:assert/strict'

const { speechText, dictationAvailable, startDictation } = await import('./voice.ts')

test('speech text drops code, links, citations, and markdown noise', () => {
  const md = '# Heading\n\nHere is a [link](https://example.com/page) and some **bold** text [S1].\n\n```js\nconst x = 1\n```\n\n- item one\n- item two\n\nSee https://example.com/raw.'
  const spoken = speechText(md)
  assert.match(spoken, /Heading/)
  assert.match(spoken, /Here is a link and some bold text/)
  assert.match(spoken, /Code block\./)
  assert.match(spoken, /item one item two/)
  assert.ok(!spoken.includes('const x'))
  assert.ok(!spoken.includes('[S1]'))
  assert.ok(!spoken.includes('https://example.com/page'))
  assert.ok(!spoken.includes('**'))
  assert.ok(spoken.length <= 8000)
  assert.equal(speechText('   '), '')
})

test('dictation mirrors interim and final results and reports errors', () => {
  const created = []
  class FakeRecognition {
    constructor() { created.push(this) }
    start() { this.started = true }
    stop() { this.stopped = true }
  }
  globalThis.window = { SpeechRecognition: FakeRecognition, navigator: { language: 'en-GB' } }
  try {
    assert.equal(dictationAvailable(), true)
    const seen = []
    let ended = 0
    const d = startDictation({ lang: 'en-US', onText: (t, interim) => seen.push([t, interim]), onEnd: () => ended++ })
    const rec = created[0]
    assert.equal(rec.started, true)
    assert.equal(rec.lang, 'en-US')
    assert.equal(rec.interimResults, true)
    rec.onresult({ resultIndex: 0, results: [{ 0: { transcript: 'hello ' }, isFinal: true }, { 0: { transcript: 'wor' }, isFinal: false }] })
    assert.deepEqual(seen.at(-1), ['hello wor', true])
    d.stop()
    assert.equal(rec.stopped, true)
    assert.equal(ended, 1)
    // A later onend must not double-report.
    rec.onend()
    assert.equal(ended, 1)

    let message = ''
    const d2 = startDictation({ onText: () => {}, onError: (m) => { message = m } })
    created[1].onerror({ error: 'not-allowed' })
    assert.match(message, /Microphone access was blocked/)
    d2.stop()
  } finally {
    delete globalThis.window
  }
})

