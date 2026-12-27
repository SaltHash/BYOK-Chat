import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8')
const script = /<script data-theme-boot>([\s\S]*?)<\/script>/.exec(html)?.[1]
assert.ok(script, 'index.html contains the pre-paint theme script')

function boot(stored, { prefersDark = true } = {}) {
  const properties = {}
  const attributes = {}
  const root = {
    dataset: {},
    style: {
      setProperty: (name, value) => { properties[name] = value },
    },
  }
  const document = {
    documentElement: root,
    querySelector: (selector) => selector === 'meta[name="theme-color"]'
      ? { setAttribute: (name, value) => { attributes[name] = value } }
      : null,
  }
  vm.runInNewContext(script, {
    localStorage: { getItem: () => stored },
    document,
    matchMedia: (query) => ({ matches: query === '(prefers-color-scheme: dark)' ? prefersDark : false }),
  })
  return { root, properties, attributes }
}

test('pre-paint boot applies the saved light family before React mounts', () => {
  const { root, properties, attributes } = boot(JSON.stringify({ state: { themeMode: 'light', themeLight: 'verdigris-day' } }))
  assert.equal(root.dataset.theme, 'verdigris')
  assert.equal(root.dataset.mode, 'light')
  assert.equal(root.dataset.t, 'verdigris-day')
  assert.equal(root.style.backgroundColor, '#F3F8F6')
  assert.equal(root.style.colorScheme, 'light')
  assert.equal(attributes.content, '#F3F8F6')
  assert.match(properties['--font-display'], /Bricolage Grotesque/)
})

test('removed layout preferences are ignored before React mounts', () => {
  const { root } = boot(JSON.stringify({ state: { prefs: { uiLayout: 'folio' } } }))
  assert.equal(root.dataset.ui, undefined)
})

test('pre-paint boot falls back to Ridge dark for missing or invalid themes', () => {
  for (const stored of [
    null,
    '{broken',
    JSON.stringify({ state: { themeMode: 'dark', themeDark: 'nope' } }),
    JSON.stringify({ state: { themeMode: 'dark', themeDark: 'custom', customDarkColors: { bg: '#fff' } } }),
  ]) {
    const { root, attributes } = boot(stored)
    assert.equal(root.dataset.theme, 'ridge')
    assert.equal(root.dataset.mode, 'dark')
    assert.equal(root.dataset.t, 'ridge')
    assert.equal(root.style.backgroundColor, '#161210')
    assert.equal(root.style.colorScheme, 'dark')
    assert.equal(attributes.content, '#161210')
  }
})

test('pre-paint display fonts agree with Ridge and Gold after a font upgrade', () => {
  for (const [family, display] of [['ridge', 'Bricolage Grotesque'], ['gold', 'Gabarito']]) {
    const { properties } = boot(JSON.stringify({ state: { themeMode: 'dark', themeDark: family, prefs: { fontOverrides: { display: 'Fraunces' } } } }))
    assert.ok(properties['--font-display'].startsWith(`"${display}"`))
  }
})
