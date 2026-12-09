import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/* The message rail used to put one Tab stop per reply (up to 160) between
 * the header and the composer, each a 10 px target with only a colour change
 * for focus. The contract from F16: one roving Tab stop with arrow-key
 * movement, a 24 px hit box around the 10 px dot, and a real focus ring.
 * Chat.tsx needs a DOM to render, so the contract is pinned at the source. */
const chat = readFileSync(new URL('./components/Chat.tsx', import.meta.url), 'utf8')

test('the rail has one tab stop with arrow-key movement', () => {
  assert.match(chat, /aria-label="Message rail" onKeyDown=\{onRailKey\}/)
  assert.match(chat, /tabIndex=\{i === railActive \? 0 : -1\}/, 'only the active dot is in the Tab order')
  assert.match(chat, /onFocus=\{\(\) => setRailIdx\(i\)\}/, 'the tab stop follows focus')
  for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End']) {
    assert.match(chat, new RegExp(`'${key}'`), `${key} moves between dots`)
  }
})

test('each dot keeps a 24 px hit box and a visible focus ring', () => {
  // size-6 is the 24 px box; the negative margin keeps the dense rail's
  // pitch unchanged so the dots do not spread past the viewport.
  assert.match(chat, /grid size-6 shrink-0 -my-\[7px\] place-items-center rounded-full/)
  assert.match(chat, /focus-visible:ring-2 focus-visible:ring-ac\/60/, 'focus shows a ring, not only a colour change')
  assert.match(chat, /size-\[10px\] rounded-full/, 'the visible dot stays 10 px')
})
