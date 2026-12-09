import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/* The palette and SearchSelect move a visual-only highlight with the arrow
 * keys; without the combobox contract a screen reader hears nothing and
 * Enter acts on an unannounced selection (F17). The contract: the input is
 * a combobox naming the active descendant, options are listbox options with
 * aria-selected tied to the active index. Both components need a DOM to
 * render, so the contract is pinned at the source. */
const palette = readFileSync(new URL('./components/Palette.tsx', import.meta.url), 'utf8')
const ui = readFileSync(new URL('./components/ui.tsx', import.meta.url), 'utf8')

test('the palette announces its highlighted command', () => {
  assert.match(palette, /role="combobox" aria-expanded aria-controls="palette-list"/)
  assert.match(palette, /aria-activedescendant=\{L\[i\] \? `palette-opt-\$\{i\}` : undefined\}/)
  assert.match(palette, /id="palette-list" role="listbox"/)
  assert.match(palette, /id=\{`palette-opt-\$\{n\}`\} role="option" aria-selected=\{n === i\}/)
})

test('SearchSelect announces its active option', () => {
  assert.match(ui, /role="combobox" aria-expanded aria-controls=\{listId\} aria-activedescendant=/)
  assert.match(ui, /id=\{listId\} role="listbox"/)
  assert.match(ui, /id=\{optId\(i\)\} role="option" aria-selected=\{active === i\}/)
  assert.match(ui, /id=\{customId\} role="option" aria-selected=\{!filtered\[active\]\}/)
})
