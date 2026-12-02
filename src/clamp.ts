/** Keep a number inside `[lo, hi]`; if a caller inverts them, the lower bound wins. */
export const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n))
