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

test('the composer shell rings while its textarea has focus', () => {
  // The textarea removes its own outline (outline-none, keeping the caret),
  // so the global :focus-visible ring never shows for the app's main input.
  // The shell carries the FIELD pattern instead: ring on focus-within.
  const composer = readFileSync(new URL('./components/Composer.tsx', import.meta.url), 'utf8')
  assert.match(composer, /composer-input mention-input[^\"]*outline-none/, 'the textarea itself stays outline-free')
  assert.match(composer, /composer-shell relative rounded-\[1\.375rem\] transition-shadow focus-within:ring-1 focus-within:ring-ac\/50/, 'the shell shows the ring the textarea gave up')
})

test('attachment controls meet the 24 px touch-target floor', () => {
  // F19: the drag handle, transcribe and remove buttons on attachment
  // thumbnails were size-5 (20 px); mis-tapping remove costs re-attaching.
  const composer = readFileSync(new URL('./components/Composer.tsx', import.meta.url), 'utf8')
  assert.match(composer, /dnd-handle grid size-7 /)
  assert.match(composer, /Transcribe text from[\s\S]{0,300}?grid size-7 place-items-center/)
  assert.match(composer, /aria-label=\{`Remove \$\{a\.name\}`\}[\s\S]{0,300}?grid size-7 place-items-center/)
  assert.doesNotMatch(composer, /grid size-5 place-items-center rounded-full bg-black/, 'no 20 px round overlay button remains')
  const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8')
  assert.match(css, /\.line-copy \{[^}]*min-height: 1\.75rem;/, 'the per-line copy button is at least 28 px tall')
})

test('message rows get bookmark state from one parent computation', () => {
  // F24: every memoised row used to run its own chats.find selector on each
  // store change (every streamed chunk). The parent computes the bookmark set
  // once and passes a boolean; a row re-renders only when its own state flips.
  const chat = readFileSync(new URL('./components/Chat.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(chat, /chats\.find\(\(c\) => c\.id === s\.chat\)\?\.bookmarks/)
  assert.match(chat, /const bookmarkedIds = useMemo\(\(\) => new Set\(c\?\.bookmarks \?\? \[\]\), \[c\?\.bookmarks\]\)/)
  assert.match(chat, /memo\(function M\(\{[^}]*bookmarked/)
  assert.equal((chat.match(/bookmarked=\{bookmarkedIds\.has\(m\.id\)\}/g) ?? []).length, 2, 'both row render paths pass the boolean')
})

test('auto read-aloud only speaks replies seen streaming', () => {
  // F32: opening a chat spoke its last finished reply aloud. The effect now
  // records which message was streaming while busy and requires that id to
  // still be the last message before speaking; `spoken` stays the once-only
  // guard.
  const chat = readFileSync(new URL('./components/Chat.tsx', import.meta.url), 'utf8')
  assert.match(chat, /const streamingId = useRef\(''\)/)
  assert.match(chat, /if \(busy\) \{ streamingId\.current = last\?\.id \?\? ''; return \}/)
  assert.match(chat, /if \(streamingId\.current !== last\.id\) return/)
  assert.match(chat, /streamingId\.current = ''\n    if \(featOn\(s, 'voice'\)/)
})

test('closing conversation find returns focus to the composer', () => {
  // F31: every find close path unmounted the focused input and dropped focus
  // to the body, so the next keystrokes were lost. All three paths now call
  // focusComposer(); the window Escape handler only does so for find, so
  // dismissing the quote popup never steals focus.
  const chat = readFileSync(new URL('./components/Chat.tsx', import.meta.url), 'utf8')
  assert.match(chat, /if \(findOpen\) \{ setFindOpen\(false\); focusComposer\(\) \}/)
  assert.match(chat, /if \(e\.key === 'Escape'\) \{ e\.preventDefault\(\); setFindOpen\(false\); focusComposer\(\) \}/)
  assert.match(chat, /title="Close find" onClick=\{\(\) => \{ setFindOpen\(false\); setFindQ\(''\); focusComposer\(\) \}\}/)
})

test('the heaviest Settings tabs load lazily and warm on intent', () => {
  // F26: Endpoints and Tools used to sit whole inside the Settings chunk.
  // They now load like the stats/arena tabs, and hovering or focusing their
  // nav button starts the fetch before the click lands.
  const settings = readFileSync(new URL('./components/Settings.tsx', import.meta.url), 'utf8')
  assert.match(settings, /lazy\(\(\) => import\('\.\/settingsEndpoints'\)/)
  assert.match(settings, /lazy\(\(\) => import\('\.\/settingsTools'\)/)
  assert.match(settings, /eps: EpsView/)
  assert.match(settings, /tools: ToolsView/)
  assert.match(settings, /onPointerEnter=\{\(\) => warmTab\(k\)\}/)
  assert.match(settings, /onFocus=\{\(\) => warmTab\(k\)\}/)
})

test('sidebar chat rows skip off-screen rendering', () => {
  // F25: the sidebar mounted a DOM row for every chat with no cap. Rows now
  // carry content-visibility:auto (the .msg-row precedent), keeping them in
  // find-in-page, tab order and the accessibility tree while off-screen.
  const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8')
  assert.match(css, /\.side-row \{\s*content-visibility: auto;\s*contain-intrinsic-size: auto 2\.5rem;/)
  const sidebar = readFileSync(new URL('./components/Sidebar.tsx', import.meta.url), 'utf8')
  assert.match(sidebar, /cx\('side-row group relative flex items-center/, 'every chat row goes through RowBody and gets the class')
})

test('SearchSelect announces its active option', () => {
  assert.match(ui, /role="combobox" aria-expanded aria-controls=\{listId\} aria-activedescendant=/)
  assert.match(ui, /id=\{listId\} role="listbox"/)
  assert.match(ui, /id=\{optId\(i\)\} role="option" aria-selected=\{active === i\}/)
  assert.match(ui, /id=\{customId\} role="option" aria-selected=\{!filtered\[active\]\}/)
})
