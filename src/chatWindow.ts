/* Which slice of a long transcript is mounted.
 *
 * Past a couple hundred messages, mounting every row makes typing and
 * scrolling feel old: each row is a whole markdown document — headings,
 * tables, code with a control on every line — so the transcript keeps a moving
 * window instead of the entire history. The arithmetic lives here, away from
 * the component, so the window can be checked without a DOM.
 *
 * The window starts at the newest messages on the very first render, not after
 * an effect has corrected it: starting at 0 and trimming a frame later mounted
 * a transcript's whole history once, which is the slowest thing a long chat
 * does when it is opened.
 */

/** Message rows the transcript keeps mounted at once. */
export const WINDOW_SIZE = 120

/** First message index of the newest window; 0 for a transcript that fits. */
export function newestWindow(total: number, size = WINDOW_SIZE): number {
  const n = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0
  const s = Number.isFinite(size) ? Math.max(1, Math.floor(size)) : WINDOW_SIZE
  return Math.max(0, n - s)
}

/** An already-open window, trimmed only as far as the transcript's growth
 *  requires, so messages a reader revealed are never taken away by a reply
 *  that still fits beside them. */
export function trimWindow(from: number, total: number, size = WINDOW_SIZE): number {
  const f = Number.isFinite(from) ? Math.max(0, Math.floor(from)) : 0
  return Math.min(f, newestWindow(total, size))
}
