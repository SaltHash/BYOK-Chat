import test from 'node:test'
import assert from 'node:assert/strict'
import { hexToHsl, hslToHex, accentHue, adjustThemeColors, customPalette, CUSTOM_PALETTE_KEYS, isHexColor, inkOn, contrastRatio, colorSuggestions, hexToOklch, oklchToHex, oklchLightness, mixOklch, SYNTAX_COLOR_KEYS, TEXT_COLOR_KEYS, UNADJUSTED_KEYS } from './theme'

test('contrast 50 is the balanced default, 0 is genuinely flat, and 100 separates further', () => {
  const opts = { accent: '#7c9cff', text: '#f8f8f8', background: '#141416' }
  const flat = customPalette({ ...opts, contrast: 0 })
  const balanced = customPalette({ ...opts, contrast: 50 })
  const high = customPalette({ ...opts, contrast: 100 })
  for (const key of ['side', 'surf', 'hov', 'code', 'codeh']) assert.equal(flat[key], flat.bg, `${key} disappears at 0%`)
  assert.equal(flat.bor, flat.bg, 'the border disappears at 0%')
  // The default step is measured in OKLCH lightness, the axis the eye reads as
  // even: below ~0.04 a surface change stops being reliably visible, which is
  // the regression this guards against.
  const step = (a, b) => oklchLightness(a) - oklchLightness(b)
  assert.ok(step(balanced.side, balanced.bg) >= 0.018, `the sidebar clears the main background (${step(balanced.side, balanced.bg).toFixed(3)})`)
  assert.ok(step(balanced.surf, balanced.side) >= 0.025, `panels clear the sidebar (${step(balanced.surf, balanced.side).toFixed(3)})`)
  assert.ok(step(balanced.hov, balanced.surf) >= 0.03, `hover clears the panel (${step(balanced.hov, balanced.surf).toFixed(3)})`)
  // The ladder is roughly evenly spaced, and the sidebar-to-canvas step is the
  // smallest one: cards, hover and soft buttons need room between themselves,
  // while the sidebar should read as the same room as the conversation.
  for (const palette of [balanced, high]) {
    const gaps = [step(palette.side, palette.bg), step(palette.surf, palette.side), step(palette.hov, palette.surf)]
    assert.ok(gaps[0] <= gaps[1] && gaps[1] <= gaps[2] + 0.005, `surface steps stay in order: ${gaps.map((g) => g.toFixed(3)).join(', ')}`)
    assert.ok(Math.max(...gaps) - Math.min(...gaps) < 0.03, `surface steps stay even: ${gaps.map((g) => g.toFixed(3)).join(', ')}`)
  }
  assert.ok(hexToHsl(balanced.surf).l > hexToHsl(flat.surf).l, 'the balanced surface lifts off the background')
  const light = customPalette({ accent: '#3b5bdb', text: '#1d1d1b', background: '#f0f0ee', contrast: 50 })
  // Light mode follows the shipped scales: a tinted sidebar below the canvas,
  // white-leaning panels above it, and raised just off the panel.
  assert.ok(oklchLightness(light.side) < oklchLightness(light.bg), 'the light sidebar tints below the canvas')
  assert.ok(oklchLightness(light.surf) > oklchLightness(light.bg), 'light panels lift above the canvas')
  assert.ok(oklchLightness(light.hov) < oklchLightness(light.surf), 'raised sits below the panel')
  assert.ok(oklchLightness(light.hov) > oklchLightness(light.side), 'raised stays above the sidebar')
  assert.ok(hexToHsl(high.surf).l > hexToHsl(balanced.surf).l, 'higher contrast separates further')
  // Surfaces lose chroma as they move away from the canvas; they must keep the
  // theme's tint instead of reading grey at high contrast.
  assert.ok(hexToOklch(high.side).c > hexToOklch(high.bg).c, 'the sidebar keeps the canvas tint at full contrast')
  assert.ok(Math.abs(hexToHsl(high.mu).l - hexToHsl(high.tx).l) < Math.abs(hexToHsl(balanced.mu).l - hexToHsl(balanced.tx).l), 'muted text moves toward the text colour')
})

test('light palettes keep responding across the whole contrast range', () => {
  const opts = { accent: '#3b5bdb', text: '#1d1d1b', background: '#f0f0ee' }
  const at = (contrast) => customPalette({ ...opts, contrast })
  const [flat, balanced, high] = [at(0), at(50), at(100)]
  const sideStep = oklchLightness(balanced.side) - oklchLightness(flat.side)
  assert.ok(sideStep <= -0.02, `the sidebar separates below the default (${sideStep.toFixed(3)})`)
  assert.ok(oklchLightness(high.side) < oklchLightness(balanced.side), 'the sidebar keeps deepening above the default')
  const surfStep = oklchLightness(balanced.surf) - oklchLightness(flat.surf)
  const hovStep = oklchLightness(balanced.hov) - oklchLightness(flat.hov)
  assert.ok(surfStep >= 0.015, `panels separate above the default (${surfStep.toFixed(3)})`)
  assert.ok(Math.abs(hovStep) >= 0.005, `raised separates from the canvas (${hovStep.toFixed(3)})`)
  assert.ok(oklchLightness(high.surf) >= oklchLightness(balanced.surf), 'panels keep lifting toward white')
  assert.ok(oklchLightness(high.hov) < oklchLightness(balanced.hov), 'raised keeps deepening above the default')
  assert.ok(oklchLightness(high.surf) > oklchLightness(high.hov), 'the light hierarchy holds at 100%')
  assert.ok(oklchLightness(high.hov) > oklchLightness(high.side), 'raised stays above the sidebar at 100%')
  assert.ok(!/^#ffffff$/i.test(high.side), 'the sidebar never saturates at white')

  // The same holds for a canvas that is already almost white.
  const near = customPalette({ accent: '#3b5bdb', text: '#1d1d1b', background: '#fdfdfc', contrast: 50 })
  assert.ok(oklchLightness(near.side) < oklchLightness(near.bg), `sidebar darkens (${near.side} vs ${near.bg})`)
  assert.ok(oklchLightness(near.surf) > oklchLightness(near.bg), `panels lift (${near.surf} vs ${near.bg})`)
  assert.ok(oklchLightness(near.hov) < oklchLightness(near.surf), `hover stays visible (${near.hov})`)
})

test('accent ink restores dark text on mid-tone accents and stays readable', () => {
  for (const accent of ['#d97757', '#dc8ad8', '#0d9488', '#16a34a', '#ea580c', '#ef4444', '#eab308']) {
    assert.equal(inkOn(accent), '#101010', `${accent} uses dark ink`)
    assert.ok(contrastRatio(inkOn(accent), accent) >= 4.5, `${accent} keeps readable ink`)
  }
  for (const accent of ['#3b5bdb', '#2563eb', '#111827']) {
    assert.equal(inkOn(accent), '#ffffff', `${accent} keeps white ink`)
    assert.ok(contrastRatio(inkOn(accent), accent) >= 4.5, `${accent} keeps readable ink`)
  }
})

test('advanced overrides win only when they are valid colours', () => {
  const palette = customPalette({
    accent: '#7c9cff', text: '#f8f8f8', background: '#141416', contrast: 50,
    overrides: { c2: '#00ff99', er: '#ff3355', tx: 'not-a-colour' },
  })
  assert.equal(palette.c2, '#00ff99')
  assert.equal(palette.er, '#ff3355')
  assert.equal(palette.tx, '#f8f8f8')
})
