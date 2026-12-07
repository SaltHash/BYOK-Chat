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

test('pre-paint boot follows the OS for System mode, dark by default', () => {
  const light = boot(JSON.stringify({ state: { themeMode: 'system', themeLight: 'gold-day', themeDark: 'gold' } }), { prefersDark: false })
  assert.equal(light.root.dataset.mode, 'light')
  assert.equal(light.root.dataset.theme, 'gold')
  assert.equal(light.root.style.backgroundColor, '#FAF6EC')
  const dark = boot(JSON.stringify({ state: { themeMode: 'system', themeLight: 'gold-day', themeDark: 'gold' } }))
  assert.equal(dark.root.dataset.mode, 'dark')
  assert.equal(dark.root.dataset.t, 'gold')
})

test('pre-paint boot applies saved custom colors and fonts before React mounts', () => {
  const colors = {
    bg: '#20242c', side: '#181c22', surf: '#2a303a', hov: '#343b46',
    tx: '#f0f2f5', mu: '#a0a8b3', ac: '#7c9cff', ach: '#93aeff', acp: '#647fd6', acx: '#101010',
    ac2: '#f2b98b', ok: '#8fe3b0', warn: '#f2c97d', er: '#ff5566', info: '#8fb9ff',
    code: '#20242c', codeh: '#2e3440', c2: '#8fe3b0', c3: '#f2b98b', c4: '#8fb9ff', c5: '#c7a6ff',
    bor: '#20242c', bors: '#6d7684',
  }
  const { root, properties, attributes } = boot(JSON.stringify({
    state: {
      themeMode: 'dark', themeDark: 'custom', customDarkColors: colors,
      customDarkTheme: { fonts: { display: 'Fraunces', body: 'Figtree', mono: 'DM Mono' } },
    },
  }))
  assert.equal(root.dataset.t, 'custom')
  assert.equal(root.dataset.theme, 'custom')
  assert.equal(root.dataset.mode, 'dark')
  assert.equal(properties['--bg'], colors.bg)
  assert.equal(properties['--ac'], colors.ac)
  assert.equal(properties['--bors'], colors.bors)
  assert.match(properties['--font-display'], /Fraunces/)
  assert.match(properties['--font-body'], /Figtree/)
  assert.equal(root.style.backgroundColor, colors.bg)
  assert.equal(root.style.colorScheme, 'dark')
  assert.equal(attributes.content, colors.bg)
})

test('pre-paint boot migrates legacy theme keys into a family', () => {
  assert.equal(boot(JSON.stringify({ state: { themeMode: 'dark', themeDark: 'nord' } })).root.dataset.theme, 'gold')
  assert.equal(boot(JSON.stringify({ state: { themeMode: 'light', themeLight: 'sage' } })).root.dataset.t, 'verdigris-day')
})

test('pre-paint boot falls back to Twilight dark for missing or invalid themes', () => {
  for (const stored of [
    null,
    '{broken',
    JSON.stringify({ state: { themeMode: 'dark', themeDark: 'nope' } }),
    JSON.stringify({ state: { themeMode: 'dark', themeDark: 'custom', customDarkColors: { bg: '#fff' } } }),
  ]) {
    const { root, attributes } = boot(stored)
    assert.equal(root.dataset.theme, 'twilight')
    assert.equal(root.dataset.mode, 'dark')
    assert.equal(root.dataset.t, 'twilight')
    assert.equal(root.style.backgroundColor, '#0F1020')
    assert.equal(root.style.colorScheme, 'dark')
    assert.equal(attributes.content, '#0F1020')
  }
})
