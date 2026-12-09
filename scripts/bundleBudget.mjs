#!/usr/bin/env node
/* Bundle-size budget for the production build (finding F27).
 *
 * The entry chunk grew from 302.88 to 361.28 kB gzip (+19%) between the last
 * two audits with nothing noticing: the vite warning limit only prints, and
 * CI asserted no size at all. This script is the alarm. It gzips every built
 * asset the same way `scripts/syncSize.mjs` measures payloads (node:zlib) and
 * fails the build when a ceiling is crossed.
 *
 *   npm run build && npm run bundle:budget
 *
 * Ceilings sit modestly above the measured build of 2026-12-09 (entry
 * 340.5 kB, total JS 824.4 kB, total CSS 26.1 kB gzip). Lower them as chunks
 * shrink; raise one only in a PR that says why the growth is worth it.
 */
import { gzipSync } from 'node:zlib'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const ENTRY_BUDGET = 360 * 1024
const TOTAL_JS_BUDGET = 880 * 1024
const TOTAL_CSS_BUDGET = 30 * 1024

const dist = 'dist/assets'
if (!existsSync(dist)) {
  console.error(`FAIL: ${dist} is missing — run \`npm run build\` first`)
  process.exit(1)
}

const files = readdirSync(dist)
const entryMatch = readFileSync('dist/index.html', 'utf8').match(/assets\/([A-Za-z0-9_.-]+\.js)/)
const entry = entryMatch ? entryMatch[1] : ''

const rows = []
let totalJs = 0
let totalCss = 0
for (const file of files.sort()) {
  const isJs = file.endsWith('.js')
  const isCss = file.endsWith('.css')
  if (!isJs && !isCss) continue
  const gz = gzipSync(readFileSync(join(dist, file))).length
  if (isJs) totalJs += gz
  else totalCss += gz
  rows.push({ file, gz, entry: file === entry })
}

const kb = (n) => `${(n / 1024).toFixed(1)} kB`
let failed = false
const check = (label, value, budget) => {
  const ok = value <= budget
  if (!ok) failed = true
  console.log(`${ok ? 'OK  ' : 'OVER'} ${label.padEnd(28)} ${kb(value).padStart(9)}  budget ${kb(budget)}`)
}

const entryRow = rows.find((r) => r.entry)
if (!entryRow) {
  console.error('FAIL: could not find the entry chunk in dist/index.html')
  process.exit(1)
}
check(`entry (${entryRow.file})`, entryRow.gz, ENTRY_BUDGET)
check('total JS', totalJs, TOTAL_JS_BUDGET)
check('total CSS', totalCss, TOTAL_CSS_BUDGET)

console.log('\nchunk sizes (gzip):')
for (const r of rows.filter((x) => x.file.endsWith('.js')).sort((a, b) => b.gz - a.gz)) {
  console.log(`  ${kb(r.gz).padStart(9)}  ${r.file}${r.entry ? '  <- entry' : ''}`)
}

if (failed) {
  console.error('\nFAIL: a bundle ceiling was crossed. Shrink the chunk, split it, or raise the budget in scripts/bundleBudget.mjs with a reason.')
  process.exit(1)
}
console.log('\nOK: every bundle ceiling holds')
