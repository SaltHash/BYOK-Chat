#!/usr/bin/env node
/* Browser smoke test: serves the built app (dist/) plus the real Node host,
 * opens it in Chromium, and sends a message to the local test model
 * (mock-demo, no key, no network). The demo streams text, calls two real
 * local tools, then continues from their results, so one round trip covers
 * page boot, sending, streaming, the tool loop and plain-text rendering.
 *
 * Run with `npm run smoke:app` (needs a prior `npm run build`). Skips with a
 * clear message when no browser is installed; playwright-core is an optional
 * install, so `npm test` never depends on it. One browser, one page, ~seconds.
 */
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
if (!existsSync(join(root, 'dist', 'index.html'))) {
  console.error('dist/ is missing. Run `npm run build` first.')
  process.exit(1)
}

const freePort = () => new Promise((res, rej) => {
  const s = createServer()
  s.once('error', rej)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)) })
})

let chromium
try { ({ chromium } = await import('playwright-core')) } catch {
  console.log('SKIP app smoke: playwright-core is not installed (npm i -D playwright-core).')
  process.exit(0)
}
const candidates = [process.env.CHROMIUM_PATH, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']
  .filter((p, i, a) => p && a.indexOf(p) === i && existsSync(p))

const port = await freePort()
const base = `http://127.0.0.1:${port}`
const server = spawn(process.execPath, ['server.mjs'], {
  cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, PORT: String(port), NODE_ENV: 'production' },
})
let serverLog = ''
server.stderr.on('data', (d) => { serverLog += d })
const stopServer = () => { if (server.exitCode === null) server.kill() }
const fail = async (msg) => { stopServer(); console.error(`FAIL app smoke: ${msg}\n${serverLog.slice(-800)}`); process.exit(1) }

try {
  // Wait for the host to answer before opening the page.
  const deadline = Date.now() + 15_000
  for (;;) {
    try { const r = await fetch(`${base}/api/mock/models`); if (r.ok) break } catch { /* not up yet */ }
    if (Date.now() > deadline) await fail('server did not start')
    if (server.exitCode !== null) await fail('server exited during startup')
    await new Promise((r) => setTimeout(r, 150))
  }

  let browser = null
  for (const executablePath of candidates) {
    try { browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] }); break } catch { /* try next */ }
  }
  if (!browser) {
    try { browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] }) } catch { /* no bundled browser either */ }
  }
  if (!browser) { stopServer(); console.log('SKIP app smoke: no Chromium found (set CHROMIUM_PATH).'); process.exit(0) }

  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e?.message || e)))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
    await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 20_000 })

    // Wait for the app to render first: the composer is eager, but the welcome
    // dialog loads through its own lazy chunk, so it can mount a moment later.
    const composer = page.locator('[aria-label="Message"]')
    await composer.waitFor({ timeout: 20_000 })

    // A first visit shows the setup dialog over the composer. Wait for its Skip
    // button to appear (one `isVisible()` check raced the lazy chunk and left
    // the dialog to intercept the composer click); clicking it also proves the
    // dialog opens and closes cleanly. A dialog that never loads leaves the
    // composer usable, so the short timeout keeps that working.
    const skip = page.getByRole('button', { name: 'Skip setup' })
    if (await skip.waitFor({ timeout: 5_000 }).then(() => true, () => false)) {
      await skip.click()
      await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {})
    }
    await page.waitForTimeout(300)

    // Exercise the lazy picker and search across provider, alias and context.
    await page.getByRole('button', { name: /^(Choose a model|Demo stream)$/ }).click()
    const search = page.getByLabel('Search models and playlists')
    await search.waitFor()
    const rows = page.locator('button[aria-pressed]').filter({ hasText: /Demo stream|Scripted mock/ })
    const sizes = await rows.evaluateAll(buttons => buttons.map(({ parentElement: row }) => ({
      height: row.offsetHeight, overflow: row.scrollWidth > row.clientWidth,
    })))
    if (sizes.length !== 2 || sizes.some(s => s.overflow || s.height !== sizes[0].height)) {
      throw Error('Uneven or overflowing model rows: ' + JSON.stringify(sizes))
    }
    await search.fill('no-such-model')
    await page.getByText('Clear search and filters').click()
    await search.fill('local demo 128k')
    const demo = page.locator('button[aria-pressed]').filter({ hasText: 'Demo stream' })
    if (!(await demo.getAttribute('title'))?.includes('128K context')) throw Error('Missing model context')
    await demo.click()
    await search.waitFor({ state: 'detached' })

    await composer.click()
    await composer.fill('Say hello from the smoke test\n\n```js\n' + 'const value = 1\n'.repeat(100) + '```')
    await page.getByTitle('Send', { exact: true }).click()

    // The demo calls real local tools mid-reply, then writes the follow-up.
    // A tool card plus the closing line prove the whole loop ran in the UI.
    await page.getByText('Tools returned', { exact: false }).first()
      .waitFor({ timeout: 30_000 })
    await page.getByText('nothing left the machine', { exact: false }).first()
      .waitFor({ timeout: 30_000 })
    // The user's own message is on screen too, so this is not a stale reply.
    await page.getByText('Say hello from the smoke test', { exact: false }).first()
      .waitFor({ timeout: 10_000 })

    // Scroll inside a long code sample, then check both header hit targets.
    const head = page.locator('.chat-scroll .code-head').first()
    await head.waitFor()
    await head.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await page.locator('.chat-scroll').evaluate(el => el.scrollTop += 300)
    await page.waitForFunction(() => {
      const bar = document.querySelector('#conversation > header').getBoundingClientRect()
      const code = document.querySelector('.chat-scroll .code-head').getBoundingClientRect()
      return Math.abs(code.top - bar.bottom) < 2
    }, null, { timeout: 3000 })
    if (!await page.locator('#conversation > header').evaluate(el => {
      const left = el.firstElementChild.getBoundingClientRect()
      const right = el.lastElementChild.getBoundingClientRect()
      return document.elementFromPoint((left.right + right.left) / 2, el.getBoundingClientRect().top + 15)?.closest('.chat-scroll') != null
    })) throw Error('Top bar blocks the transcript')

    if (!await head.evaluate(el => {
      const { left, width, top } = el.getBoundingClientRect()
      return document.elementFromPoint(left + width / 2, top / 2) === el
    })) throw Error('Scrolled code reappeared above the sticky header')

    // Scope the same query to each side of the conversation.
    const history = page.getByLabel('Search titles and messages')
    const chats = page.getByRole('navigation', { name: 'Chats', exact: true })
    await history.fill('smoke')
    await chats.getByRole('button', { name: 'You', exact: true }).click()
    await chats.locator('mark').filter({ hasText: 'smoke' }).first().waitFor()
    await chats.getByRole('button', { name: 'Replies', exact: true }).click()
    await history.fill('machine')
    await chats.locator('mark').filter({ hasText: 'machine' }).first().waitFor()
    await history.press('Escape')
    await chats.getByRole('group', { name: 'Search in' }).waitFor({ state: 'detached' })
    // Opening Settings loads its chunk through `retryable`, and the
    // Endpoints tab it opens by default is another lazy chunk inside it.
    // A panel component stored bare in state was once invoked by React as
    // an updater with the previous (null) state, so Settings crashed on
    // first open with "Cannot destructure property 'tab' …". Open it twice:
    // the second pass exercises the already-cached chunk path.
    const openSettings = async () => {
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const nav = page.getByRole('navigation', { name: 'Settings sections' })
      await nav.waitFor({ timeout: 15_000 })
      await nav.getByText('Features', { exact: true }).click()
      await page.getByText('Feature switches', { exact: false }).first().waitFor({ timeout: 15_000 })
      await page.getByTitle('Close settings').click()
      await nav.waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {})
    }
    await openSettings()
    await openSettings()

    // Exercise the real slider, then check the named palette survives a
    // family switch, a reload, and selection from the sidebar.
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('navigation', { name: 'Settings sections' }).getByText('Appearance', { exact: true }).click()
    const pick = name => page.getByRole('button', { name, exact: true }).click()
    await pick('Custom')
    const slider = page.getByRole('slider', { name: 'Custom theme contrast' })
    const surface = () => page.evaluate(() => globalThis.getComputedStyle(globalThis.document.documentElement).getPropertyValue('--surf'))
    await slider.press('Home')
    const soft = await surface()
    await slider.press('End')
    const crisp = await surface()
    if (soft === crisp) throw Error('Custom contrast had no effect')
    await page.getByLabel('Saved theme name').fill('Smoke palette')
    await pick('Save')
    await pick('Gold')
    await page.getByTitle('Close settings').click()
    await page.reload()
    await page.getByTitle(/^Theme: /).click()
    await page.getByRole('menuitem', { name: 'Smoke palette' }).click()
    await page.waitForFunction(expected => globalThis.getComputedStyle(globalThis.document.documentElement).getPropertyValue('--surf') === expected, crisp)

    // Restored tool indicators have no full payloads and start collapsed.
    const trail = page.locator('button.trail-row').first()
    await trail.waitFor({ timeout: 5000 })
    const rowsAfterReload = page.locator('.chat-transcript [data-outcome]')
    if (await rowsAfterReload.count() || /stopped before finishing/.test(await trail.innerText())) throw Error('Restored tool calls look interrupted or expanded')
    await trail.click()
    await rowsAfterReload.first().waitFor({ timeout: 3000 })
    await trail.click()
    await rowsAfterReload.first().waitFor({ state: 'detached', timeout: 3000 })

    const fatal = errors.filter((e) => !/favicon|404/.test(e))
    if (fatal.length) await fail(`page errors:\n${fatal.join('\n')}`)
    console.log('PASS app smoke: sent a message, streamed a reply, ran local tools, opened Settings')
  } finally {
    await browser.close().catch(() => {})
  }
  stopServer()
} catch (error) {
  await fail(error?.message || String(error))
}
