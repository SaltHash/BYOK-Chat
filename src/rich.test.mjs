import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { linkifyCitations } from './citations.ts'
import Rich from './components/Rich.tsx'

const render = (t) => renderToStaticMarkup(createElement(Rich, { t }))

/* A model that emits `id="setting-tools"` (or `id="composer"`) must not be able
 * to shadow an app anchor: the sanitizer prefixes every incoming id with
 * `user-content-`, so deep links and the composer keep their identities. */
test('markdown ids are prefixed so model HTML cannot shadow app anchors', () => {
  const html = render('<h2 id="setting-tools">Head</h2>\n\n<a id="composer" href="#setting-tools">x</a>\n')
  assert.ok(!html.includes('id="setting-tools"'), html)
  assert.ok(!html.includes('id="composer"'), html)
  assert.match(html, /id="user-content-setting-tools"/)
})

/* Remote images are click-to-load by default: a reply must not beacon the
 * reader's IP to a host the model chose. (SSR renders the store's initial
 * snapshot, so the preference itself cannot be flipped mid-render here; the
 * enabled path is the plain `<img>` branch covered by the test below.) */
test('remote images are click-to-load by default', () => {
  const html = render('![diagram](https://evil.example/x.png)\n')
  assert.ok(!html.includes('<img'), html)
  assert.match(html, /Remote image/)
  assert.match(html, /evil\.example/)
  assert.match(html, /Load image/)
  assert.match(html, /Always load/)
})

/* A reply about pricing is prose, not math. Pairing two dollar signs used to
 * hand a price list to KaTeX, which renders what it cannot parse in the error
 * colour (errorColor: var(--er)): "Pro is $20/mo, Max is $100/mo" came out red. */
test('prices stay prose and never become math', () => {
  for (const t of [
    'Pro is $20/mo, Max is $100/mo, Ultra is $200/mo.\n',
    'Opus is $4/$20 per 1M input/output tokens.\n',
    'Gemini is $0.75–$2.00 input / $3.75–$10.00 output per 1M tokens.\n',
    'Copilot is $10–$39 a month, and $5 and $10 are both cheap.\n',
  ]) {
    const html = render(t)
    assert.ok(!/class="[^"]*math/.test(html), `${t}\n${html}`)
    assert.ok(html.includes('$'), html)
  }
})

/* Prices must not cost real math its own rendering: inline and display math
 * keep working, including a span that ends right before a digit. */
test('real math still renders as math', () => {
  assert.match(render('Euler wrote $e^{i\\pi} + 1 = 0$ for us.\n'), /math-inline/)
  assert.match(render('Cost per token: $x$ of $y$ here.\n'), /math-inline/)
  // Display math is left for KaTeX (a code block until its chunk loads in the
  // browser); what matters is that the price rule did not escape its dollars.
  const display = render('$$\na^2 + b^2 = c^2\n$$\n')
  assert.match(display, /a\^2 \+ b\^2 = c\^2/, display)
  assert.ok(!display.includes('$$'), display)
})

/* A model that opens a display block on its own line but closes it at the end
 * of the last line ("$$L=\\int…\\approx 15.3$$") writes *flow* math to the
 * parser: the rest of the opening line is dropped as a fence info string and
 * the block only ends at a `$$` that starts a line, so it swallowed the rest of
 * the reply and KaTeX painted all of it in the error colour. */
/* `$$…$$` inside a sentence is inline math and must stay that way, whether the
 * model closed it on the same line or wrapped it onto the next one. */
/* A model that escapes a digit while writing a numeric range ("~5–\\6") is
 * not writing markdown or math; the stray backslash must not reach the page. */

/* KaTeX 0.19 (the advisory fix) must still produce real rendered math, not the
 * error colour, for the expressions the chat's math plugin hands it. */
test('katex renders real math without errors', async () => {
  const katex = (await import('katex')).default
  assert.match(katex.version, /^0\.19\./)
  for (const expr of ['e^{i\\pi} + 1 = 0', '\\int_0^1 x^2\\,dx = \\tfrac13', '\\frac{a}{b}']) {
    const out = katex.renderToString(expr, { throwOnError: false, strict: 'ignore' })
    assert.match(out, /class="katex"/, expr)
    assert.ok(!out.includes('katex-error'), expr)
  }
})

test('live and finished citations use the same source pills even with word fades', () => {
  const sources = [{ citeId: 'S1', url: 'https://one.example/a', title: 'First source', host: 'one.example' }]
  for (const live of [true, false]) {
    const t = linkifyCitations('**Answer** [S1]. More [S1](https://one.example/a).', sources)
    const html = renderToStaticMarkup(createElement(Rich, { t, live, fade: live ? 300 : 0, cites: { sources } }))
    assert.equal(html.match(/Jump to source S1:/g)?.length, 2, html)
    assert.match(html, /<strong>/)
  }
})
