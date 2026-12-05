import { isFadeSpace } from './streamFade'

/* The decisions behind the reply fade-in, kept out of the renderer so the
 * rules can be read (and tested) without a DOM.
 *
 * One setting drives two different effects. While a reply streams, its words
 * fade in one released word at a time — including the words written after a
 * tool round, which are released from the same paced body as everything else.
 * A reply that finishes before any of those words reached the screen (a fast
 * endpoint, or an answer that arrived inside a single frame) gets one
 * whole-body fade instead. A reply must get one or the other, never both:
 * fading a body whose words already faded turns text the reader is reading
 * transparent and then fades it back in.
 */

/** Milliseconds for the 0–1 "Reply fade-in" setting; 0 turns the fade off. */
export function fadeMsOf(setting: number | null | undefined): number {
  const v = typeof setting === 'number' && Number.isFinite(setting) ? setting : 0
  return v > 0 ? Math.round(Math.min(1, v) * 1000) : 0
}

/** Duration of the single whole-body fade a just-finished reply gets, or 0 when
 *  it should not fade as a unit: it is still streaming, or its words already
 *  faded in on screen. */
export function arrivalFadeMs(opts: {
  /** The chat went from streaming to idle on this render. */
  finished: boolean
  /** The reply's live body is still mounted (chunks not committed yet). */
  live: boolean
  /** A fading word from this reply was rendered into the page. */
  painted: boolean
  setting: number | null | undefined
}): number {
  if (!opts.finished || opts.live || opts.painted) return 0
  return fadeMsOf(opts.setting)
}

/* ---- pacing: which part of the received text is allowed on screen ----
 *
 * Provider chunks land in bursts, so the paced body releases the buffer a
 * frame at a time. Both scans below run over the unreleased remainder once per
 * frame, which is why they work on char codes and allocate nothing.
 */

/** `code` is whitespace, as far as splitting into words is concerned.
 *
 *  The definition lives in the renderer (`isFadeSpace`, src/streamFade.ts),
 *  next to the unit split it has to match: the paced body may only release a
 *  unit the renderer will fade, and it only calls a word complete when the
 *  same character that ends it ends the renderer's unit. Two copies drifted
 *  before — an em space, an ideographic space or a line separator in a reply
 *  left the open word unreleasable until the hold dumped it, one burst late. */
const isSpace = isFadeSpace

/** Number of words in `text` from `from` on. */
export function wordCount(text: string, from = 0): number {
  let n = 0
  let inWord = false
  for (let i = from; i < text.length; i++) {
    if (isSpace(text.charCodeAt(i))) inWord = false
    else if (!inWord) {
      inWord = true
      n++
    }
  }
  return n
}

/** Index just past the last of `limit` complete words at or after `from`, or
 *  `from` when no complete word is left.
 *
 *  A word counts as complete only once whitespace follows it: the last word of
 *  the buffer may still be growing, and releasing it early lets its fade-in
 *  span be extended while it animates. Whitespace on its own is always safe to
 *  release. The index stops before the trailing whitespace, so the word that is
 *  still open stays out of the released text. */
export function releaseTo(text: string, from: number, limit: number): number {
  let i = from
  let seen = 0
  while (i < text.length && seen < limit) {
    if (isSpace(text.charCodeAt(i))) {
      i++
      continue
    }
    let end = i
    while (end < text.length && !isSpace(text.charCodeAt(end))) end++
    if (end >= text.length) break
    i = end
    seen++
  }
  return i
}

/** Share of the unreleased words released per frame while catching up. */
export const CATCH_UP = 0.15
/** How long a trailing, still-open word may stay hidden before it is shown.
 *  A word with no whitespace after it may still be growing, so showing it at
 *  once would have it painted half-written and then extended; hiding it for
 *  ever would lose the end of a reply that stops mid-word. One fade is the
 *  measure already used for "this pause is a pause, not a continuation". */
export const HOLD_MS = 200

/** What the paced body does on one frame. */
export type PaceFrame =
  /** Everything received is already on screen. */
  | { kind: 'idle' }
  /** The buffer was rewritten shorter: start over from what is there now. */
  | { kind: 'reset' }
  /** The stream ended: show the rest at once. */
  | { kind: 'flush'; to: number }
  /** Put text up to `to` on screen; `more` says another frame is owed. */
  | { kind: 'release'; to: number; more: boolean }
  /** Only an open word is left; look again in `ms`. */
  | { kind: 'wait'; ms: number }

/** The next frame of the paced release, as a decision the caller applies.
 *
 *  `holdFor` is how long the unreleased remainder has been waiting, measured
 *  from when the text arrived — not from the previous release. A burst is
 *  released over several frames, and timing the hold from the last one made
 *  the final word of every burst wait a full hold after its own arrival. */
export function paceFrame(text: string, at: number, opts: {
  done?: boolean
  holdFor?: number
  holdMs?: number
  catchUp?: number
} = {}): PaceFrame {
  const { done = false, holdFor = 0, holdMs = HOLD_MS, catchUp = CATCH_UP } = opts
  // A retried or rewritten reply can hand us a shorter buffer; the release
  // point has to stay inside it.
  if (at > text.length) return { kind: 'reset' }
  const from = at > 0 ? at : 0
  if (from >= text.length) return { kind: 'idle' }
  // The stream has ended: show everything at once rather than keep the reader
  // waiting for the buffer to catch up. The renderer staggers the words that
  // arrive together, so a fast reply still resolves as writing rather than
  // appearing as a finished paragraph in one frame.
  if (done) return { kind: 'flush', to: text.length }
  const words = Math.max(1, Math.ceil(wordCount(text, from) * catchUp))
  const to = releaseTo(text, from, words)
  if (to > from) return { kind: 'release', to, more: to < text.length }
  // Only a partial word is left. It is held back until whitespace follows it
  // (the next chunk schedules another frame), which is what keeps a word from
  // being shown half-written and then extended. A stream that stops mid-word
  // must not leave that word invisible, though, so once the pause outlasts one
  // fade the word is shown as it stands; the rest of it extends the same span
  // when it arrives.
  const left = holdMs - holdFor
  if (left > 0) return { kind: 'wait', ms: left }
  return { kind: 'release', to: text.length, more: false }
}
