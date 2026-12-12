/* Reply fade-in, as a rehype plugin.
 *
 * Each word (with the whitespace that follows it) becomes an inline
 * `<span class="sd-fade">`, and the CSS animation runs once, when that span is
 * created. A re-parse of the growing document produces the same spans in the
 * same order, so React keeps the existing DOM nodes: only words that are new
 * since the last frame mount, so only they fade.
 *
 * Words that arrived in the same release carry a small increasing delay (see
 * `fadeDelay`), so a paragraph handed over in one frame resolves as a wave
 * instead of one flat flash. A word released on its own starts immediately.
 * The delay is a per-span CSS variable, not a timer: the browser owns it, and
 * the animation stays on the compositor (opacity and transform only).
 *
 * Only the newest words of a document keep a span (see `fadeCutoff`). A word
 * needs one only while it is new, and the block still being written is
 * re-parsed for every released word: wrapping a whole long paragraph or list
 * made the cost of a reply grow with its length on the hottest path in the
 * app, and made any re-parse of that block (a half-typed marker closing, math
 * arriving) replay the animation over all of it.
 *
 * Code, keyboard keys, SVG and math are skipped whole: a token split into two
 * spans would break syntax highlighting and KaTeX, and fading a highlighted
 * token individually reads as noise. Their block wrappers (pre, table,
 * blockquote, img) get the class once instead, so a code block or table fades
 * in as one unit when it appears.
 *
 * The plugin runs after `rehype-sanitize` (see REHYPE_BASE in Rich.tsx), so
 * the spans it adds are the ones that reach the DOM, not markup the sanitizer
 * would strip. It only wraps text that is already there: textContent is
 * unchanged, so copying and selecting the reply, and its reading order, are
 * exactly as before.
 */

const FADE = 'sd-fade'

/** Never descend into these: a word split inside one would corrupt it. */
const SKIP = new Set(['code', 'pre', 'kbd', 'samp', 'svg', 'math', 'script', 'style', 'textarea'])
/** Faded as a single unit instead of word by word. */
const WHOLE = new Set(['pre', 'table', 'blockquote', 'img'])
/** KaTeX and Mermaid output: skipped whole, never wrapped. */
const MATH = /(^|\s)(katex|katex-display|math|math-inline|math-display|mermaid)(\s|$)/

/** How many of a document's most recent units keep a fade span. */
export const FADE_TAIL = 480
/** The largest window a single burst may fade. A fast model can hand over a
 *  whole page in one frame; staggering that many words is still cheap because
 *  each span animates only opacity and transform, but past this the wave is
 *  longer than a reader will wait, so it is capped. */
export const FADE_MAX_TAIL = 640
/** Milliseconds between neighbouring words inside one release burst. */
export const FADE_STEP = 9
/** Longest delay any word in a burst may carry. */
export const FADE_SPREAD = 280

/** The first unit that still fades; every unit before it stays plain text. A
 *  unit is a word (with the whitespace that follows it) or a whole block. */
export function fadeCutoff(total: number, tail: number = FADE_TAIL): number {
  return Math.max(0, total - Math.max(0, tail))
}

/** Delay for the unit at `index`, measured from the first unit of the release
 *  burst. Words released one at a time start at once; a paragraph that arrived
 *  in a single frame resolves as a short wave instead of one flat flash. */
export function fadeDelay(index: number, from: number, count = 0, step: number = FADE_STEP, spread: number = FADE_SPREAD): number {
  const dx = Math.max(0, index - from)
  if (dx === 0) return 0
  /* A wide burst compresses its step instead of clamping its tail. With a
   * fixed step every word past `spread / step` shared the last delay, so the
   * end of a fast paragraph arrived as one flat clump; this way the wave takes
   * the same wall time whatever the burst size. */
  const per = count > 1 ? Math.min(step, spread / (count - 1)) : step
  return Math.round(Math.min(dx * per, spread))
}

/* The window start slides in steps, not one word at a time. react-markdown
 *  keys generated siblings `tag-count`, so every time the first span collapses
 *  into plain text all later spans are renumbered and React hands the newest
 *  word the DOM node of an older, finished one: it shows with no fade. Fewer,
 *  larger steps make that (rare) renumbering a once-per-64-words event. */
export const FADE_SNAP = 64
export function fadeWindowStart(total: number, tail: number = FADE_TAIL): number {
  return Math.floor(fadeCutoff(total, tail) / FADE_SNAP) * FADE_SNAP
}

/** A unit's delay is decided once, when its span first appears. Recomputing it
 *  on later frames changed `animation-delay` on a running animation, which
 *  rewinds or fast-forwards it. */
export type DelayMemo = { map: Map<number, number>; len: number }
export const newDelayMemo = (): DelayMemo => ({ map: new Map(), len: 0 })
/** Forget everything when the document restarted (a retry rewrote it shorter). */
export function resetDelayMemo(memo: DelayMemo, len: number): void {
  if (len < memo.len) memo.map.clear()
  memo.len = len
}
export function delayFor(memo: DelayMemo | undefined, index: number, burst: number, count: number): number {
  const fresh = fadeDelay(index, burst, count)
  if (!memo) return fresh
  const known = memo.map.get(index)
  if (known !== undefined) return known
  memo.map.set(index, fresh)
  if (memo.map.size > 4096) {
    for (const k of memo.map.keys()) {
      if (k < index - 1024) memo.map.delete(k)
      else break
    }
  }
  return fresh
}

type Node = {
  type: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: Node[]
}

/** One place in the tree that may fade, and where it sits in the document's
 *  running count of units. */
type Unit = { parent: Node; index: number; start: number; units?: FadeUnit[]; node?: Node }

const classOf = (n: Node): string => {
  const c = n.properties?.className
  return Array.isArray(c) ? c.join(' ') : typeof c === 'string' ? c : ''
}

const addFadeClass = (n: Node, delay = 0) => {
  const props = (n.properties ??= {})
  const current = props.className
  const list = Array.isArray(current)
    ? [...current] as unknown[]
    : typeof current === 'string' && current
      ? current.split(/\s+/)
      : []
  if (!list.includes(FADE)) list.push(FADE)
  props.className = list
  /* The block may already carry an inline style; the delay is added to it. */
  if (delay > 0) {
    const style = typeof props.style === 'string' ? props.style.trim().replace(/;?$/, ';') : ''
    props.style = `${style}--sd-fade-delay:${delay}ms`
  }
}

/** The units a reply fades in as: a word with the whitespace that follows it,
 *  or a run of whitespace standing on its own. Both the markdown plugin here
 *  and the plain-text live body (components/Chat.tsx) use these, so a reply
 *  fades the same way whichever branch renders it. */
export type FadeUnit = { t: string; fade: boolean }

export function splitFadeUnits(value: string): FadeUnit[] {
  const out: FadeUnit[] = []
  for (const part of value.split(/(\S+\s*)/)) {
    if (part) out.push({ t: part, fade: /^\S/.test(part) })
  }
  return out
}

/** `code` is whitespace, as the unit splitter defines it: exactly the set `\s`
 *  matches. The pacer (src/replyFade.ts) uses this same predicate, so the two
 *  can never disagree about where a word ends. */
export function isFadeSpace(code: number): boolean {
  return code === 32 || (code >= 9 && code <= 13) || code === 0xa0 || code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029 ||
    code === 0x202f || code === 0x205f || code === 0x3000 || code === 0xfeff
}

/** A fade unit split into the word and the whitespace that followed it.
 *
 *  A word span is inline-block so it has a box to transform, and an
 *  inline-block trims the whitespace at the end of its own content. The gap
 *  therefore has to be rendered as plain text outside the span, or a fading
 *  reply loses the spaces between its words until each word settles back into
 *  plain text. */
export function splitWordGap(unit: FadeUnit): { word: string; gap: string } {
  const t = unit.t
  if (!unit.fade) return { word: '', gap: t }
  let end = t.length
  while (end > 0 && isFadeSpace(t.charCodeAt(end - 1))) end--
  return { word: t.slice(0, end), gap: t.slice(end) }
}

/** Collect every place that may fade, in document order, and count the units.
 *  Nothing is changed yet: the cutoff is only known once the total is. */
function collect(n: Node, out: Unit[], from: number): number {
  const kids = n.children
  if (!kids?.length) return from
  let total = from
  for (let i = 0; i < kids.length; i++) {
    const child = kids[i]
    if (child.type === 'text') {
      const units = splitFadeUnits(child.value ?? '')
      if (!units.length) continue
      out.push({ parent: n, index: i, start: total, units })
      total += units.length
      continue
    }
    if (child.type !== 'element') continue
    const tag = child.tagName ?? ''
    const math = MATH.test(classOf(child))
    if (!math && WHOLE.has(tag)) {
      out.push({ parent: n, index: i, start: total, node: child })
      total++
      continue
    }
    if (math || SKIP.has(tag)) continue
    total = collect(child, out, total)
  }
  return total
}

/** Wrap (or class-name) only the units at or after `keep`'s cutoff. `from` is
 *  the first unit of the newest release burst: units before it still keep a
 *  span (so a re-parse reuses their DOM), but they carry no delay. */
function fadeTail(tree: Node, keep: number, from: number, memo?: DelayMemo): void {
  const units: Unit[] = []
  const total = collect(tree, units, 0)
  const cutoff = fadeWindowStart(total, keep)
  if (total <= cutoff) return
  /* `Infinity` means "nothing was released now": every delay is 0. */
  const burst = from === Infinity ? Infinity : Math.max(cutoff, Number.isFinite(from) ? Math.max(0, from) : 0)
  /* How many units this burst released: the delay wave is fitted to it. */
  const count = burst === Infinity ? 0 : Math.max(0, total - burst)
  /* Replacements are applied per parent, from the last child backwards, so the
   * offsets of the ones still to do stay valid. */
  const edits = new Map<Node, { index: number; nodes: Node[] }[]>()
  const edit = (parent: Node, index: number, nodes: Node[]) => {
    const list = edits.get(parent)
    if (list) list.push({ index, nodes })
    else edits.set(parent, [{ index, nodes }])
  }

  for (const unit of units) {
    if (!unit.units) {
      if (unit.start >= cutoff && unit.node) addFadeClass(unit.node, delayFor(memo, unit.start, burst, count))
      continue
    }
    const from = cutoff - unit.start
    if (from >= unit.units.length) continue
    const nodes: Node[] = []
    let plain = ''
    let faded = false
    for (let u = 0; u < unit.units.length; u++) {
      const part = unit.units[u]
      if (part.fade && u >= from) {
        faded = true
        if (plain) {
          nodes.push({ type: 'text', value: plain })
          plain = ''
        }
        const delay = delayFor(memo, unit.start + u, burst, count)
        const { word, gap } = splitWordGap(part)
        nodes.push({ type: 'element', tagName: 'span', properties: { className: [FADE], ...(delay > 0 ? { style: `--sd-fade-delay:${delay}ms` } : {}) }, children: [{ type: 'text', value: word }] })
        // The gap is its own text node, never part of the span: see splitWordGap.
        if (gap) nodes.push({ type: 'text', value: gap })
      } else plain += part.t
    }
    // Nothing in this node fades (whitespace only): leave it exactly as it is.
    if (!faded) continue
    if (plain) nodes.push({ type: 'text', value: plain })
    edit(unit.parent, unit.index, nodes)
  }

  for (const [parent, list] of edits) {
    list.sort((a, b) => b.index - a.index)
    for (const e of list) parent.children?.splice(e.index, 1, ...e.nodes)
  }
}

export function rehypeFade(tail: number = FADE_TAIL, from = 0, memo?: DelayMemo) {
  const keep = typeof tail === 'number' && Number.isFinite(tail) && tail > 0 ? tail : FADE_TAIL
  return (tree: Node) => { fadeTail(tree, keep, from, memo) }
}
