/* The pinned reply reached the model twice.
 *
 * A pinned reply is copied into the system prompt so it survives context
 * trimming, but it is also still an ordinary assistant message in the
 * conversation, so every request carried its full text a second time — once
 * inside the history and once inside the note, billed for both. On a long
 * pinned answer that is thousands of tokens per turn, and per tool round.
 *
 * The history copy is replaced with a stand-in that says where the text went.
 * Keeping a message in place (rather than dropping it) preserves the turn
 * structure every provider expects, and the pinned answer still cannot be
 * trimmed away because the system prompt holds it.
 */

export const PINNED_STAND_IN =
  '[Pinned reply: its full text is in the system prompt under "Pinned reply".]'

type Pinnable = { id: string; t?: string; full?: string; toolFinal?: string; toolRounds?: unknown[] }

/** Replace the pinned reply's text with a stand-in when a complete copy of it
 *  is already in the system prompt. Returns the same array otherwise, so a
 *  request without a pin pays nothing for this. A truncated note is not a
 *  complete copy: that reply keeps its history text, because the note only
 *  holds its beginning. */
export function withPinnedStandIn<T extends Pinnable>(
  msgs: T[],
  pinnedId: string | null | undefined,
  noteComplete: boolean,
): T[] {
  if (!pinnedId || !noteComplete) return msgs
  if (!msgs.some((m) => m.id === pinnedId)) return msgs
  return msgs.map((m) => (m.id === pinnedId
    ? { ...m, t: PINNED_STAND_IN, full: PINNED_STAND_IN, toolFinal: undefined, toolRounds: [] }
    : m))
}
