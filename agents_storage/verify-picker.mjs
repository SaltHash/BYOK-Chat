/* Drive the colour picker with real mouse input and capture evidence.
 * Run: node agents_storage/verify-picker.mjs  (dev server on :5173) */
import { chromium } from 'playwright'

const OUT = 'agents_storage/screenshots'
const BASE = process.argv[2] || 'http://localhost:5173/#settings/appearance'
const TAG = process.argv[3] || 'picker'

const hexOf = async (page) => {
  const label = await page.locator('button[aria-label*="Open color picker"]').first().getAttribute('aria-label')
  return (label.match(/#[0-9a-f]{6}/i) || [''])[0]
}
const sat = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b)
  return hi === 0 ? 0 : Math.round(((hi - lo) / hi) * 100) / 100
}

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2 })
await page.goto(BASE)
await page.waitForLoadState('networkidle')
if (await page.locator('[aria-labelledby="welcome-title"]').count()) {
  await page.getByRole('button', { name: 'Skip setup' }).click()
  await page.waitForTimeout(300)
}
const settings = page.locator('[role="dialog"][aria-labelledby="settings-title"]')
if (!(await settings.count())) await page.getByRole('button', { name: 'Settings', exact: true }).click()
await settings.waitFor()
await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').trim() === 'Custom')
  if (b) b.click()
})
await page.waitForTimeout(300)
await page.locator('button[aria-label*="Open color picker"]').first().click()
const panel = page.locator('[role="dialog"][aria-label$="picker"]')
await panel.waitFor()
const area = page.locator('[role="slider"][aria-label*="saturation"]')
await area.waitFor()
let box = await area.boundingBox()

console.log('start            ', await hexOf(page))

/* issue 1: keep the button down and drag off two edges */
const cx = box.x + box.width * 0.7
const cy = box.y + box.height * 0.45
await page.mouse.move(cx, cy)
await page.mouse.down()
await page.waitForTimeout(120)
const inside = await hexOf(page)
await page.mouse.move(cx, box.y - 10, { steps: 4 })       // a few pixels past the top edge
await page.waitForTimeout(150)
const nearTop = await hexOf(page)
await panel.screenshot({ path: `${OUT}/${TAG}-1-clamp-top.png` })
await page.mouse.move(box.x - 10, cy, { steps: 4 })       // a few pixels past the left edge
await page.waitForTimeout(150)
const nearLeft = await hexOf(page)
await panel.screenshot({ path: `${OUT}/${TAG}-1-clamp-left.png` })
await page.mouse.move(cx, cy, { steps: 4 })
await page.waitForTimeout(120)
const back = await hexOf(page)
await page.mouse.move(2, 2, { steps: 6 })                 // off the square entirely
await page.waitForTimeout(150)
const farAway = await hexOf(page)
await panel.screenshot({ path: `${OUT}/${TAG}-1-far-away.png` })
await page.mouse.up()
console.log('back inside      ', back)
console.log('far away         ', farAway, farAway === back ? '(unchanged)' : '(CHANGED)')
console.log('drag inside      ', inside, 'sat', sat(inside))
console.log('10px past top    ', nearTop, 'sat', sat(nearTop))
console.log('10px past left   ', nearLeft, 'sat', sat(nearLeft))

/* issue 2: the top of the square must show colour, not white */
await page.mouse.click(box.x + box.width * 0.5, box.y + 3)
await page.waitForTimeout(150)
const topMid = await hexOf(page)
await page.mouse.click(box.x + box.width - 4, box.y + 3)
await page.waitForTimeout(150)
const topRight = await hexOf(page)
await panel.screenshot({ path: `${OUT}/${TAG}-2-top.png` })
await area.screenshot({ path: `${OUT}/${TAG}-2-square.png` })
console.log('top centre       ', topMid, 'sat', sat(topMid))
console.log('top right        ', topRight, 'sat', sat(topRight))

/* issue 3: the square's edges, captured big for a close look */
await page.mouse.click(box.x + box.width * 0.62, box.y + box.height * 0.28)
await page.waitForTimeout(150)
box = await area.boundingBox()
await area.screenshot({ path: `${OUT}/${TAG}-3-square.png` })
console.log('square box       ', JSON.stringify({ x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) }))

/* put the reader's theme back */
await page.keyboard.press('Escape')
await page.evaluate(() => {
  const input = document.querySelector('[role="dialog"][aria-label$="picker"] input')
  if (input) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, '#d68cf0')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
})
await page.waitForTimeout(150)
await page.evaluate(() => {
  const plum = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').trim() === 'Plum')
  if (plum) plum.click()
})
await page.waitForTimeout(200)
console.log('restored theme   ', await page.evaluate(() => document.documentElement.dataset.t))
await browser.close()
