/* Recall of an earlier reply's tool results.
 *
 * A completed reply drops its raw tool rounds from later requests, so the
 * model used to search or read the same page again on the next user message.
 * Instead, each new request carries a short catalogue of the earlier calls
 * (tool name plus arguments, each value cut at 100 characters) and the model
 * can pull one result back with `recall_tool_result`. The full result is
 * sent only when asked for, which keeps the standing cost to a few lines.
 *
 * Pure and structural: messages are read through the small shapes below, so
 * nothing here imports the store. */

export const RECALL_TOOL_NAME = 'recall_tool_result'

/** Argument values are compared and listed cut at this many characters. */
export const RECALL_ARG_CHARS = 100

/** Standing catalogue bounds: recent calls first, older ones dropped. */
export const RECALL_CATALOGUE_MAX_ENTRIES = 40
export const RECALL_CATALOGUE_MAX_CHARS = 6_000

/** Heading the catalogue block starts with. The token breakdown finds the
 *  block in the system prompt by this marker to count it separately. */
export const RECALL_HEADING = '# Earlier tool results (recallable)'

export type RecallCallLike = {
  name?: unknown
  arguments?: unknown
  result?: unknown
  error?: unknown
  /** Small stub kept on a saved copy in place of the dropped result (see
   *  storage/lean.ts): the truncated arguments and the result size survive,
   *  so the catalogue still lists the call after a reload. */
  recallStub?: { name?: unknown; arguments?: unknown; resultChars?: unknown; error?: unknown } | null
}
export type RecallRoundLike = { calls?: RecallCallLike[] | null } | null | undefined
export type RecallMsgLike = { toolRounds?: RecallRoundLike[] | null } | null | undefined

export type RecallEntry = {
  name: string
  /** Arguments with every value cut at RECALL_ARG_CHARS, keys sorted. */
  args: Record<string, unknown>
  /** The full earlier result, or an empty string for a stub-only entry (a
   *  saved copy whose result text was dropped). */
  result: string
  /** True when only the stub survived a save: the result must be fetched
   *  again, so recalling it brings back a note instead of the text. */
  stub: boolean
  /** Result size in characters, from the stub when the text is gone. */
  resultChars: number
  error: boolean
  /** Stable identity: tool name plus the truncated arguments. */
  key: string
}

export type RecallLookup =
  | { status: 'found'; entry: RecallEntry }
  | { status: 'ambiguous'; matches: RecallEntry[] }
  | { status: 'missing'; candidates: RecallEntry[] }

/** Cut one argument value at the shared limit. Strings longer than the limit
 *  keep their first characters plus an ellipsis, so the catalogue form and a
 *  later comparison form always agree. */
export const truncateArgValue = (value: unknown): unknown => {
  if (typeof value === 'string') return value.length > RECALL_ARG_CHARS ? `${value.slice(0, RECALL_ARG_CHARS)}…` : value
  if (Array.isArray(value)) return truncateArgValue(JSON.stringify(value.map((v) => truncateArgValue(v))))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) out[key] = truncateArgValue((value as Record<string, unknown>)[key])
    return out
  }
  return value
}

const argsObject = (raw: unknown): Record<string, unknown> => {
  let value: unknown = raw
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw || '{}') } catch { return {} }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** The truncated argument object for a raw argument string or a parsed one. */
export const truncatedArgs = (raw: unknown): Record<string, unknown> => {
  const obj = argsObject(raw)
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(obj).sort()) {
    if (obj[key] !== undefined) out[key] = truncateArgValue(obj[key])
  }
  return out
}

/** Truncated arguments as a JSON string, or null when the raw arguments do
 *  not parse into an object (a saved stub then simply carries no arguments). */
export const truncatedArgsJson = (raw: unknown): string | null => {
  if (typeof raw === 'string') {
    try {
      const value: unknown = JSON.parse(raw || '{}')
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    } catch { return null }
  } else if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  return JSON.stringify(truncatedArgs(raw))
}

export const recallKey = (name: string, args: unknown): string => `${name}\u0000${JSON.stringify(truncatedArgs(args))}`

/** Every earlier call worth recalling, oldest first, deduplicated by name
 *  plus truncated arguments (a repeated call keeps its latest result).
 *  Recall calls themselves are never listed: recalling a recall would only
 *  hand back a copy of an earlier recall. */
export function recallEntries(msgs: readonly RecallMsgLike[]): RecallEntry[] {
  const byKey = new Map<string, RecallEntry>()
  const put = (entry: RecallEntry) => {
    // A live result supersedes an older stub of the same call, never the
    // other way round: a stub seen after a full result is the same call
    // after a save, and its dropped text must not erase the live copy.
    const prev = byKey.get(entry.key)
    if (prev && !prev.stub && entry.stub) return
    byKey.set(entry.key, entry)
  }
  for (const msg of msgs ?? []) {
    for (const round of msg?.toolRounds ?? []) {
      for (const call of round?.calls ?? []) {
        if (!call || typeof call.name !== 'string' || !call.name || call.name === RECALL_TOOL_NAME) continue
        if (typeof call.result === 'string' && call.result) {
          const args = truncatedArgs(call.arguments)
          const key = `${call.name}\u0000${JSON.stringify(args)}`
          put({ name: call.name, args, result: call.result, stub: false, resultChars: call.result.length, error: call.error === true, key })
        } else if (call.recallStub && typeof call.recallStub === 'object') {
          // A saved copy of the call: the result text was dropped, but the
          // stub kept the (truncated) arguments and the size. Listed (so the
          // model can see the call happened) yet marked stub, so a recall
          // answers honestly instead of pretending to bring the text back.
          const stub = call.recallStub
          const args = truncatedArgs(stub.arguments)
          const key = `${call.name}\u0000${JSON.stringify(args)}`
          const chars = Number(stub.resultChars)
          put({
            name: call.name, args, result: '', stub: true,
            resultChars: Number.isFinite(chars) && chars > 0 ? Math.floor(chars) : 0,
            error: stub.error === true || call.error === true, key,
          })
        }
      }
    }
  }
  return [...byKey.values()]
}

const catalogueLine = (entry: RecallEntry): string => {
  const args = JSON.stringify(entry.args)
  const shown = args.length > 220 ? `${args.slice(0, 220)}…` : args
  return `- ${entry.name} ${shown} (~${entry.resultChars.toLocaleString()} chars)${entry.error ? ' (failed)' : ''}${entry.stub ? ' (summary only)' : ''}`
}

/** The compact standing list sent with a request, or an empty string when
 *  the chat has no earlier calls. Newest first; bounded in entries and
 *  characters so it stays a small fixed cost. */
export function recallCatalogue(
  msgs: readonly RecallMsgLike[],
  opts: { maxEntries?: number; maxChars?: number } = {},
): string {
  const entries = recallEntries(msgs)
  if (!entries.length) return ''
  const maxEntries = Math.max(1, Math.floor(opts.maxEntries ?? RECALL_CATALOGUE_MAX_ENTRIES))
  const maxChars = Math.max(200, Math.floor(opts.maxChars ?? RECALL_CATALOGUE_MAX_CHARS))
  const lines: string[] = []
  let used = 0
  const recentFirst = [...entries].reverse()
  for (const entry of recentFirst.slice(0, maxEntries)) {
    const line = catalogueLine(entry)
    if (lines.length && used + line.length + 1 > maxChars) break
    lines.push(line)
    used += line.length + 1
  }
  const omitted = entries.length - lines.length
  return [
    RECALL_HEADING,
    `Earlier replies in this chat made these tool calls. Before repeating a search, page read or other call, pull its result back with ${RECALL_TOOL_NAME} using the exact tool name and arguments shown here (argument values are cut at ${RECALL_ARG_CHARS} characters). Only recall when the earlier result is still relevant; otherwise make a fresh call.`,
    ...lines,
    ...(omitted > 0 ? [`…and ${omitted} older result${omitted === 1 ? '' : 's'} not listed.`] : []),
  ].join('\n')
}

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Find one earlier call by tool name and arguments. Both sides are cut at
 *  RECALL_ARG_CHARS per value first, and only the arguments given need to
 *  match, so a partial set can still find its call. Several matches are
 *  reported as ambiguous rather than guessed, and a miss carries the
 *  same-name calls so the model can correct itself in the same reply. */
export function findRecall(msgs: readonly RecallMsgLike[], name: unknown, args: unknown): RecallLookup {
  const wantedName = typeof name === 'string' ? name.trim() : ''
  const entries = recallEntries(msgs)
  const sameName = entries.filter((e) => e.name === wantedName)
  if (!wantedName || !sameName.length) return { status: 'missing', candidates: [] }
  const wanted = truncatedArgs(args)
  const wantedKeys = Object.keys(wanted)
  const matches = sameName.filter((e) => wantedKeys.every((key) => key in e.args && sameValue(e.args[key], wanted[key])))
  if (matches.length === 1) return { status: 'found', entry: matches[0] }
  if (matches.length > 1) {
    // A caller that named no arguments gets the single call back when the
    // tool was used once; with several, name them instead of picking one.
    return { status: 'ambiguous', matches: [...matches].reverse() }
  }
  return { status: 'missing', candidates: [...sameName].reverse().slice(0, 8) }
}
