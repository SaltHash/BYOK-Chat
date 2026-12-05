import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/* The fade is drawn by CSS, so the browser-side rules are the last place a
 * regression can undo the renderer's work: an animation that changes layout,
 * keeps its final state at transparent, or ignores the setting would show up
 * here rather than in the renderer tests. */
const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8')

/** The text inside the brace block that starts at `from`. */
const braces = (from) => {
  const open = css.indexOf('{', from)
  assert.ok(open > from, 'a rule is missing its opening brace')
  let depth = 0
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i)
  }
  throw new Error('unclosed rule in index.css')
}

const block = (selector) => {
  const at = css.search(selector)
  assert.ok(at >= 0, `${selector} is missing from index.css`)
  return braces(at)
}

/** The reduced-motion block that actually names `.sd-fade`. */
const reducedMotion = () => {
  const re = /@media \(prefers-reduced-motion: reduce\)/g
  for (let m; (m = re.exec(css));) {
    const body = braces(m.index)
    if (/\.sd-fade\s*\{/.test(body)) return body
  }
  assert.fail('no reduced-motion rule turns the reply fade off')
}

test('the fade animation only changes opacity and transform', () => {
  const frames = block(/@keyframes sd-fade-in/)
  const props = [...frames.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1])
  // Composited properties only: anything else (width, top, filter) would put
  // layout or paint on the hot path of every released word.
  assert.deepEqual([...new Set(props)].sort(), ['opacity', 'transform'])
  assert.match(frames, /from\s*\{\s*opacity:\s*0;\s*transform:/)
  assert.match(frames, /to\s*\{\s*opacity:\s*1;\s*transform:\s*translateY\(0\);/)
})

test('the word offset in a released burst becomes a delay', () => {
  const rule = block(/\.sd-fade\s*\{/)
  // The renderer sets --sd-fade-delay per word; a word released on its own has
  // none and starts immediately.
  assert.match(rule, /animation-delay:\s*var\(--sd-fade-delay,\s*0ms\)/)
  assert.match(rule, /cubic-bezier\(/)
})

test('a faded word always ends visible and takes its duration from the body', () => {
  const rule = block(/\.sd-fade\s*\{/)
  // The renderer sets --sd-fade-ms; the CSS never holds a duration that could
  // outlive a setting change, and `both` keeps the final opacity-1 frame.
  assert.match(rule, /animation-duration:\s*var\(--sd-fade-ms,\s*200ms\)/)
  assert.match(rule, /animation:[^;]*\bboth\b/)
})

test('the whole-body fallback only fades, on the inline container it sits in', () => {
  // The reply body is an inline container; a transform does not apply to one,
  // so this keyframe must not pretend to move it.
  const rule = block(/\.sd-fade-body\s*\{/)
  assert.match(rule, /animation:[^;]*sd-fade-body-in/)
  const frames = block(/@keyframes sd-fade-body-in/)
  const props = [...frames.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1])
  assert.deepEqual([...new Set(props)].sort(), ['opacity'])
})

test('reduced motion turns the fade off without removing the text', () => {
  assert.match(reducedMotion(), /\.sd-fade\s*\{\s*animation:\s*none;/)
  assert.match(reducedMotion(), /\.sd-fade-body\s*\{\s*animation:\s*none;/)
})

test('no other rule overrides the fade animation', () => {
  // A later `.sd-fade { animation: … }` would win the cascade while every
  // source check on the base rule still passed.
  const rules = [...css.matchAll(/\.sd-fade\s*\{([^}]*)\}/g)].filter((m) => /animation\s*:/.test(m[1]))
  assert.equal(rules.length, 2, 'the base rule and the reduced-motion opt-out')
  const off = rules.filter((m) => /animation\s*:\s*none/.test(m[1]))
  assert.equal(off.length, 1)
  assert.ok(css.lastIndexOf('@media (prefers-reduced-motion: reduce)', css.indexOf(off[0][0])) >= 0, 'the opt-out sits in the reduced-motion block')
})
