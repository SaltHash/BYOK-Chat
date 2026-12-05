import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Rich from './components/Rich.tsx'

/* A deep-research report is written into the side panel one chunk at a time,
 * so most of what the reader sees while it writes ends in a half-typed marker:
 * `**bold`, `code`, [link](https://exa. Chat replies hand their live body to
 * the renderer with `live`, which closes those markers (the `remend` pass in
 * Rich.tsx) so the text wears the formatting it will finish with. The panel
 * did not, so the same characters were rendered as literal punctuation until
 * the closing marker arrived. */

const render = (t, live) => renderToStaticMarkup(createElement(Rich, { t, ...(live ? { live: true } : {}) }))

test('live rendering closes a half-typed marker; settled rendering leaves it literal', () => {
  assert.match(render('This is **half', true), /<strong>half<\/strong>/)
  assert.match(render('This is **half', false), /\*\*half/)
  assert.match(render('A `code', true), /<code>code<\/code>/)
  assert.doesNotMatch(render('A `code', false), /<code>/)
})

/* The wiring the behaviour above cannot reach: `<Md>` is a lazy boundary, so a
 * server render of the panel only ever shows its plain-text fallback. Every
 * part of the panel that streams the report must therefore mark itself live
 * while the run is writing, or a reader sees the markers again. */
test('the research panel renders its streaming report as live markdown', () => {
  const src = readFileSync(new URL('./components/Research.tsx', import.meta.url), 'utf8')
  const start = src.indexOf('export function ResearchPanel(')
  assert.ok(start > 0, 'ResearchPanel is missing from Research.tsx')
  const next = src.indexOf('\nexport function ', start + 10)
  const panel = next < 0 ? src.slice(start) : src.slice(start, next)
  const bodies = [...panel.matchAll(/<Md\b[^>]*\/>/g)].map((m) => m[0])
  assert.ok(bodies.length >= 2, 'the panel renders the report body and its inline blocks')
  for (const body of bodies) {
    assert.match(body, /\blive=\{writing\}/, `a streaming report body must pass live={writing}: ${body}`)
  }
})
