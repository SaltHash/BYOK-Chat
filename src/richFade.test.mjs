import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Rich from './components/Rich.tsx'
import { FADE_SPREAD, FADE_TAIL } from './streamFade.ts'

/* The fade's rendered output, not its plugin in isolation.
 *
 * `streamFade.test.mjs` covers the tree the plugin builds and
 * `replyFadeCss.test.mjs` the stylesheet. Neither covers what a reply actually
 * renders to: the plugin runs last in `Rich`'s pipeline, after sanitising and
 * highlighting, and the spans it adds are the ones the browser mounts. F1 —
 * every fading word losing the space after it — lived in exactly that seam and
 * was found by reading the code, not by a test. These assertions are the ones
 * that would have caught it.
 */

const render = (t, props = {}) => renderToStaticMarkup(createElement(Rich, { t, ...props }))
const plain = (html) => html.replace(/<[^>]+>/g, '')

test('a faded word keeps its trailing space outside the span', () => {
  const html = render('alpha beta gamma delta\n', { fade: 300 })
  // The span is inline-block to have a box to transform, and an inline-block
  // trims the whitespace inside it: a space that ends up in the span is a space
  // the reader never sees.
  assert.doesNotMatch(html, />\w+ <\/span>/)
  assert.match(html, /<span class="sd-fade"[^>]*>alpha<\/span> /)
  // Nothing else about the text changes: same characters, same order.
  assert.equal(plain(html).trim(), 'alpha beta gamma delta')
})

test('code is never split into word spans', () => {
  const html = render('Run `npm run build now` first.\n', { fade: 300 })
  const code = /<code[^>]*>([\s\S]*?)<\/code>/.exec(html)?.[1] ?? ''
  assert.ok(code.includes('npm run build now'), code)
  assert.doesNotMatch(code, /sd-fade/)
})

test('the duration the caller passes reaches the spans', () => {
  // A fade span animates for `--sd-fade-ms` and falls back to the stylesheet's
  // 200ms. Passing `fade` without the variable used to leave a 300ms setting
  // running at 200ms, silently.
  const html = render('one two\n', { fade: 750 })
  assert.match(html, /style="--sd-fade-ms:750ms"/)
  assert.match(html, /class="sd-fade"/)
  // Off means off: no spans, no duration.
  const off = render('one two\n')
  assert.doesNotMatch(off, /sd-fade/)
  assert.doesNotMatch(off, /--sd-fade-ms/)
})

test('only the tail fades, and its delays stay inside the spread', () => {
  const words = Array.from({ length: 200 }, (_, i) => `w${i}`)
  const html = render(`${words.join(' ')}\n`, { fade: 300, fadeFrom: 0, fadeTail: FADE_TAIL })
  const spans = html.match(/class="sd-fade"/g) ?? []
  assert.equal(spans.length, FADE_TAIL, 'the settled head of a long reply stays plain text')
  const delays = [...html.matchAll(/--sd-fade-delay:(\d+)ms/g)].map((m) => Number(m[1]))
  assert.ok(delays.length > 0, 'a release burst is staggered, not one flat flash')
  assert.ok(Math.max(...delays) <= FADE_SPREAD, `delay ${Math.max(...delays)}ms exceeds the ${FADE_SPREAD}ms spread`)
  assert.ok(delays.every((d) => d >= 0))
})
