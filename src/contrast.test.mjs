import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { THEME_COLORS, themeFamilyOf, themeModeOf } from './store.ts'
import { contrastRatio, customPalette, oklchLightness } from './theme.ts'

const css = await readFile(new URL('./index.css', import.meta.url), 'utf8')
const KEYS = Object.keys(THEME_COLORS)
const surfaces = ['bg', 'side', 'surf', 'hov']

/** Every `[data-theme][data-mode]` block, keyed by its store palette key. */
function cssThemes() {
  const out = new Map()
  const re = /\[data-theme="([^"]+)"\]\[data-mode="([^"]+)"\]\s*\{([^}]*)\}/g
  for (const match of css.matchAll(re)) {
    const [, family, mode, body] = match
    const tokens = {}
    for (const token of body.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+)/g)) tokens[token[1]] = token[2].trim()
    out.set(`${family}|${mode}`, tokens)
  }
  return out
}

test('the font-display class resolves to the active theme display face', () => {
  assert.match(css, /@utility font-display\s*\{\s*font-family:\s*var\(--font-display,\s*var\(--font-body\)\);/)
})

test('text, accent, status and syntax colours stay readable on every built-in surface', () => {
  for (const key of KEYS) {
    const c = THEME_COLORS[key]
    for (const surface of surfaces) {
      assert.ok(contrastRatio(c.tx, c[surface]) >= 4.5, `${key}: fg on ${surface} is ${contrastRatio(c.tx, c[surface]).toFixed(2)}:1`)
      assert.ok(contrastRatio(c.mu, c[surface]) >= 4.5, `${key}: fg-muted on ${surface} is ${contrastRatio(c.mu, c[surface]).toFixed(2)}:1`)
      assert.ok(contrastRatio(c.ac, c[surface]) >= 3, `${key}: accent on ${surface} is ${contrastRatio(c.ac, c[surface]).toFixed(2)}:1`)
      assert.ok(contrastRatio(c.bors, c[surface]) >= 3, `${key}: border-strong on ${surface} is ${contrastRatio(c.bors, c[surface]).toFixed(2)}:1`)
    }
    assert.ok(contrastRatio(c.acx, c.ac) >= 4.5, `${key}: on-accent`)
    assert.ok(contrastRatio(c.ac2, c.surf) >= 4.5, `${key}: accent-2`)
    for (const status of ['ok', 'warn', 'er', 'info']) {
      assert.ok(contrastRatio(c[status], c.surf) >= 4.5, `${key}: ${status}`)
    }
    for (const syntax of ['c2', 'c3', 'c4', 'c5']) {
      assert.ok(contrastRatio(c[syntax], c.code) >= 4.5, `${key}: ${syntax} on code`)
    }
  }
})

test('the surface ladder reads as depth, not a stack of shadows', () => {
  for (const key of KEYS) {
    const c = THEME_COLORS[key]
    const l = (token) => oklchLightness(c[token])
    if (themeModeOf(key) === 'dark') {
      assert.ok(l('side') - l('bg') >= 0.012, `${key}: the sidebar lifts off the canvas`)
      assert.ok(l('surf') - l('side') >= 0.012, `${key}: panels sit above the sidebar`)
      assert.ok(l('hov') - l('surf') >= 0.03, `${key}: hover sits above panels`)
    } else {
      assert.ok(l('bg') - l('side') >= 0.02, `${key}: the sidebar tints below the light canvas`)
      assert.ok(l('surf') - l('bg') >= 0.01, `${key}: panels lift above the light canvas`)
      assert.ok(l('surf') - l('hov') >= 0.025, `${key}: hover is distinct from panels`)
    }
  }
})

test('every theme token stays in sync with the runtime palette', () => {
  const blocks = cssThemes()
  for (const key of KEYS) {
    const tokens = blocks.get(`${themeFamilyOf(key)}|${themeModeOf(key)}`)
    assert.ok(tokens, `${key} has a CSS block`)
    for (const [name, value] of Object.entries(THEME_COLORS[key])) {
      assert.equal(tokens[name]?.toLowerCase(), value.toLowerCase(), `${key}: --${name} matches the store`)
    }
    assert.equal(tokens['focus-ring'], 'var(--ac)', `${key}: the focus ring is the accent`)
    assert.equal(tokens['border-strong'], 'var(--bors)', `${key}: border-strong exposes --bors`)
  }
})

test('a custom palette seeded from a shipped scale follows that scale', () => {
  for (const key of KEYS) {
    const c = THEME_COLORS[key]
    const p = customPalette({ accent: c.ac, text: c.tx, background: c.bg, contrast: 50 })
    for (const token of ['side', 'surf', 'hov']) {
      const delta = Math.abs(oklchLightness(p[token]) - oklchLightness(c[token]))
      assert.ok(delta <= 0.04, `${key}: generated ${token} lands within 0.04 L of the scale (${delta.toFixed(3)})`)
    }
    for (const surface of surfaces) {
      assert.ok(contrastRatio(p.tx, p[surface]) >= 4.5, `${key}: generated fg on ${surface}`)
      assert.ok(contrastRatio(p.mu, p[surface]) >= 4.5, `${key}: generated fg-muted on ${surface}`)
      assert.ok(contrastRatio(p.ac, p[surface]) >= 3, `${key}: generated accent on ${surface}`)
      assert.ok(contrastRatio(p.bors, p[surface]) >= 3, `${key}: generated border-strong on ${surface}`)
    }
    assert.ok(contrastRatio(p.acx, p.ac) >= 4.5, `${key}: generated on-accent`)
    for (const status of ['ok', 'warn', 'er', 'info', 'ac2']) {
      assert.ok(contrastRatio(p[status], p.surf) >= 4.5, `${key}: generated ${status}`)
    }
    for (const syntax of ['c2', 'c3', 'c4', 'c5']) {
      assert.ok(contrastRatio(p[syntax], p.code) >= 4.5, `${key}: generated ${syntax}`)
    }
  }
})

test('custom edits update inherited colours without losing advanced choices', async () => {
  const { defaultCustomTheme, normCustomTheme, customThemeColors, themePatch } = await import('./store.ts')
  for (const base of KEYS) {
    const seed = defaultCustomTheme(base)
    const legacy = { ...seed, overrides: { ...THEME_COLORS[base], c2: '#13579b' } }
    const theme = normCustomTheme(legacy, seed)
    assert.deepEqual(theme.overrides, { c2: '#13579b' })
    const flat = customThemeColors({ ...theme, contrast: 0 })
    const high = customThemeColors({ ...theme, contrast: 100, accent: '#123abc' })
    assert.equal(flat.side.toLowerCase(), flat.bg.toLowerCase())
    assert.notEqual(high.side, flat.side)
    assert.equal(high.ac, '#123abc')
    assert.equal(high.c2, '#13579b')
    assert.equal(customThemeColors({ ...seed, text: '#192a3b' }).tx, '#192a3b')
  }
  const state = { themeMode: 'system', themeLight: 'gold-day', themeDark: 'gold' }
  assert.deepEqual(themePatch(state, 'custom', 'light'), { themeLight: 'custom' })
  assert.deepEqual(themePatch(state, 'custom', 'dark'), { themeDark: 'custom' })
})
