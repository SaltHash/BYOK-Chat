import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'

/** Files allowed to name colours: the palette definitions themselves, the
 *  fallback used before a document exists, the categorical graph palette
 *  (series colours are content, not chrome), and the colour picker's hue and
 *  saturation ramps, which cannot be expressed as theme tokens. */
const ALLOWED = new Set([
  'theme.ts',
  'store.ts',
  'graph.ts',
  'artifacts.ts',
  'components/ColorPicker.tsx',
])
const LITERAL = /(?<!url\()#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/gi

async function walk(dir) {
  const out = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) out.push(...await walk(path))
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(path)
  }
  return out
}

test('components take every colour from the theme tokens', async () => {
  const root = fileURLToPath(new URL('./', import.meta.url))
  const offenders = []
  for (const file of await walk(root)) {
    const rel = file.replace(root, '').replace(/^\/+/, '')
    if (ALLOWED.has(rel)) continue
    const source = await readFile(file, 'utf8')
    for (const match of source.matchAll(LITERAL)) {
      const line = source.slice(0, match.index).split('\n').length
      offenders.push(`${rel}:${line} ${match[0]}`)
    }
  }
  assert.deepEqual(offenders, [], `Use var(--token) instead of colour literals:\n${offenders.join('\n')}`)
})
