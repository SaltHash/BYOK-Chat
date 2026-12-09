import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fadeDurationLabel } from './components/settingsPrimitives.tsx'

/* The Reply fade-in slider stores a 0–1 fraction that the renderer turns into
 * milliseconds. A sighted reader sees "Off" or "300ms" in the row; assistive
 * tech reads the slider's own value, so it needs the same words in a unit —
 * otherwise the only control for this setting announces "0.3" with no unit and
 * no "off". These checks keep the spoken text and the row's readout together. */

// The Endpoints and Tools tabs live in their own lazy modules (F26), so the
// slider sweep covers every settings surface, not just Settings.tsx.
const src = ['./components/Settings.tsx', './components/settingsEndpoints.tsx', './components/settingsTools.tsx']
  .map((p) => readFileSync(new URL(p, import.meta.url), 'utf8'))
  .join('\n')

test('the fade duration is spoken in milliseconds, and zero is off', () => {
  assert.equal(fadeDurationLabel(0), 'Off')
  assert.equal(fadeDurationLabel(100), '100 milliseconds')
  assert.equal(fadeDurationLabel(300), '300 milliseconds')
  assert.equal(fadeDurationLabel(1000), '1000 milliseconds')
  // A dragged fraction rounds to the same millisecond value the row shows.
  assert.equal(fadeDurationLabel(66.6), '67 milliseconds')
  // A missing or malformed saved value reads as off, never "NaN milliseconds".
  assert.equal(fadeDurationLabel(NaN), 'Off')
  assert.equal(fadeDurationLabel(-5), 'Off')
})

test('every Settings slider speaks its value', () => {
  const sliders = src.split('\n').filter((line) => line.includes('<RangeSlider'))
  assert.ok(sliders.length >= 10, `expected the settings sliders, found ${sliders.length}`)
  for (const line of sliders) {
    assert.match(line, /valueText=/, `a slider has no valueText, so it announces a bare number:\n${line.trim()}`)
  }
})

test('the reply fade row ties its readout to the slider', () => {
  const at = src.indexOf('id="stream-fade"')
  assert.ok(at > 0, 'the reply fade row is missing')
  const row = src.slice(at, src.indexOf('</Anchor>', at))
  assert.match(row, /valueText=\{fadeDurationLabel\(fadeMs\)\}/, 'the fade slider must announce the duration in words')
  // The visible "Off"/"300ms" repeats what the slider now says, so a screen
  // reader must not read the row twice.
  assert.match(row, /aria-hidden="true"/, 'the visible fade readout must be hidden from assistive tech')
})
