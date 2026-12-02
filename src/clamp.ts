/** Keep a number inside `[lo, hi]`; if a caller inverts them, the lower bound wins. */
export const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n))

/** Parse a whole number and keep it inside `[min, max]`, else `fallback`.
 *
 *  Replaces three copies that agreed on nothing: one rounded, one floored, and
 *  one rejected any value that was not already an integer (so a persisted
 *  `"5"` reset the preference to its default). The argument order here is the
 *  one two of the three used — range first, fallback last — so a call site
 *  reads as "clamp this into that range, or use this". */
export const clampInt = (value: unknown, min: number, max: number, fallback: number): number => {
  // Missing and empty are "not set", not zero: Number('') is 0, and clamping
  // that to the minimum would turn a blank field into the smallest allowed
  // value instead of the sensible default.
  if (value == null || (typeof value === 'string' && value.trim() === '')) return fallback
  const n = Math.floor(Number(value))
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback
}
