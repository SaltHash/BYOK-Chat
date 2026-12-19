/* Context-window and cost reporting for the header meter.
 *
 * The derivation lives outside the component so it can be memoized on *log
 * identity*: a streamed chunk replaces a message's text but keeps its `log`
 * array, so the meter (and the popover) only recompute when a reply actually
 * reports usage — not once per token. */

import { modelsOf, modelNameOf } from './models'
import type { Attempt, Chat, Ep, Message } from './store'
import type { UsageRow } from './usageStats'

export type Selection = { k?: string; id?: string; model?: string } | null | undefined

/** Shared empty result: reference-stable, so selectors never churn on it. */
export const NO_LOGS: Attempt[][] = []

/** Start of the current page load, used by the "this session" usage period. */
export const SESSION_START = Date.now()

/* Endpoint names carry a suffix for a helper call that spent real tokens
 * against that endpoint; report the spend against the endpoint the user
 * configured. Every suffix the store writes must be listed here, or the helper
 * becomes a phantom endpoint of its own: an unpriced row in Stats, and — for a
 * suffix that lands after the reply in the same log — a context meter that
 * shows the helper's prompt instead of the reply's final round.
 *
 * `subagent` and `follow-up` no longer get written (delegation was removed),
 * but older logs and kept ledger rows still carry them. `retry` is a failed
 * transport retry of the same endpoint, logged with the real name before it. */
export const HELPER_NAME_SUFFIX = / \((?:classifier|effort|title|recall|subagent|follow-up|retry)\)$/

export const endpointNameOf = (n: string) => String(n ?? '').replace(HELPER_NAME_SUFFIX, '')

const endpointByName = (eps: Ep[], n: string) => eps.find((e) => e.name === endpointNameOf(n))

/** Attempt logs of every assistant message in the chat, oldest first. Only
 *  changes when a reply adds or replaces a log, never when a chunk replaces
 *  message text. */
export function chatAttemptLogs(chats: Chat[], chatId: string | null | undefined): Attempt[][] {
  const chat = chatId ? chats.find((c) => c.id === chatId) : undefined
  if (!chat) return NO_LOGS
  const out: Attempt[][] = []
  for (const m of chat.msgs) if (m.r === 'assistant' && m.log?.length) out.push(m.log)
  return out
}

/** Rebuild per-message attempt logs from the permanent ledger. Sync shaping
 *  deliberately leaves process logs out of the cloud copy, so a message that
 *  came back from sync can have no `log` while the ledger still has its
 *  tokens and cost. Rows are already oldest-first, so grouping by message id
 *  preserves the order the meter needs. */
export function attemptLogsFromRows(rows: UsageRow[], chatId: string | null | undefined): Attempt[][] {
  if (!chatId) return NO_LOGS
  const grouped = new Map<string, Attempt[]>()
  for (const row of rows) {
    if (row.chatId !== chatId) continue
    const attempt: Attempt = {
      n: row.endpoint,
      m: row.model,
      tin: row.tin,
      tout: row.tout,
      ...(row.cacheRead ? { cacheRead: row.cacheRead } : {}),
      ...(row.cacheWrite ? { cacheWrite: row.cacheWrite } : {}),
      cost: row.cost,
      at: row.at,
      ...(row.failed ? { err: 'failed' } : {}),
    }
    const list = grouped.get(row.messageId)
    if (list) list.push(attempt)
    else grouped.set(row.messageId, [attempt])
  }
  return grouped.size ? [...grouped.values()] : NO_LOGS
}

/** `by` of the newest assistant message that reported usage (tooltip
 *  fallback when no log entry maps to a display name). */
export function lastReplyBy(chats: Chat[], chatId: string | null | undefined): string {
  const chat = chatId ? chats.find((c) => c.id === chatId) : undefined
  if (!chat) return ''
  for (let i = chat.msgs.length - 1; i >= 0; i--) {
    const m = chat.msgs[i]
    if (m.r === 'assistant' && m.log?.length) return m.by ?? ''
  }
  return ''
}

/** Newest assistant message that reported usage, by reference. Reference
 *  equality is what keeps "last reply" panels off the streamed-chunk path. */
export function lastLogMessage(chats: Chat[], chatId: string | null | undefined): Message | undefined {
  const chat = chatId ? chats.find((c) => c.id === chatId) : undefined
  if (!chat) return undefined
  for (let i = chat.msgs.length - 1; i >= 0; i--) {
    const m = chat.msgs[i]
    if (m.r === 'assistant' && m.log?.length) return m
  }
  return undefined
}

/** Attempt logs of every message in every chat, oldest chat first. Paired
 *  index-wise with `allAttemptAts`. */
export function allAttemptLogs(chats: Chat[]): Attempt[][] {
  const out: Attempt[][] = []
  for (const chat of chats) for (const m of chat.msgs) if (m.log?.length) out.push(m.log)
  return out
}

/** `at` of the message owning each entry of `allAttemptLogs`, for entries that
 *  carry no timestamp of their own (e.g. engine-level failures). */
export function allAttemptAts(chats: Chat[]): number[] {
  const out: number[] = []
  for (const chat of chats) for (const m of chat.msgs) if (m.log?.length) out.push(m.at ?? 0)
  return out
}

/* ---- usage widget: time-windowed roll-up per endpoint (or per model) ---- */

export type UsageGroup = { key: string; ok: number; bad: number; tin: number; tout: number }

export type UsageWindow = { period?: string; from?: string; to?: string; now: number }

/** Parse a date input as local midnight, so a custom range matches the user's
 *  calendar rather than UTC. Bare dates are also compared as plain strings by
 *  the stats page's validator, so the two views agree. */
const dayStart = (s: string): number => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return new Date(s).getTime()
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()
}

/** Half-open [start, end] window for the configured usage period. `end` is
 *  open-ended unless a custom range sets it; a custom `to` date is inclusive,
 *  so the window ends at the following local midnight. */
export function usageRange({ period, from, to, now }: UsageWindow): { start: number; end: number } {
  const start = period === 'session' ? SESSION_START
    : period === 'day' ? now - 86400000
      : period === 'week' ? now - 7 * 86400000
        : period === 'month' ? now - 30 * 86400000
          : period === 'custom' ? (from ? dayStart(from) : 0)
            : 0
  const end = period === 'custom' && to ? dayStart(to) + 86400000 : Infinity
  return { start, end }
}

export function groupUsage(logs: Attempt[][], ats: number[], group: string | undefined, range: { start: number; end: number }): UsageGroup[] {
  const grouped = new Map<string, UsageGroup>()
  for (let i = 0; i < logs.length; i++) {
    const fallback = ats[i] ?? 0
    for (const t of logs[i]) {
      const at = t.at ?? fallback
      if (at < range.start || at > range.end) continue
      const endpoint = endpointNameOf(t.n)
      const key = group === 'model' ? `${endpoint} · ${t.m || 'unknown model'}` : endpoint
      const v = grouped.get(key) ?? { key, ok: 0, bad: 0, tin: 0, tout: 0 }
      if (t.err) v.bad++
      else v.ok++
      v.tin += t.tin ?? 0
      v.tout += t.tout ?? 0
      grouped.set(key, v)
    }
  }
  return [...grouped.values()]
}

export type UsageSource = {
  /** Oldest-first attempt logs (see `chatAttemptLogs`). */
  logs: Attempt[][]
  /** Newest reporting message's provider label (see `lastReplyBy`). */
  lastBy: string
  eps: Ep[]
  sel: Selection
  /** Fallback limit from Appearance settings when the model reports none. */
  manualLimit: number
}

export type Usage = {
  /** The chat has at least one reply with reported usage. */
  hasReply: boolean
  /** Estimated context size after the last reply: the final tool round's
   *  prompt plus the reply's output, not the sum of every round's prompt. */
  tok: number
  /** Effective context window for the last reply's model. */
  limit: number
  pct: number
  over: boolean
  /** Cumulative prompt tokens across every tool round (billing/usage). */
  tin: number
  /** Prompt tokens of the final tool round (context-window size). */
  contextTin: number
  /** Reply tokens of the final tool round (not every round's output). */
  contextTout: number
  tout: number
  cacheRead: number
  cacheWrite: number
  uncached: number
  replyCost: number
  chatCost: number
  /** Whole-chat token totals across every reply, in the same categories as
   *  the last reply's breakdown. `chatTin` counts uncached prompt tokens
   *  only (like `tin`), so `chatUncached` equals it. */
  chatTin: number
  chatTout: number
  chatCacheRead: number
  chatCacheWrite: number
  chatUncached: number
  modelLabel: string
}

/* Billable = the provider reported usage and the attempt did not fail. */
const billable = (t: Attempt) => !t.err && (t.tin != null || t.tout != null)

const priceOf = (eps: Ep[], t: Attempt) => (t.m ? endpointByName(eps, t.n)?.prices?.[t.m] : undefined)

/** Per-attempt spend: provider-reported first, endpoint price table second.
 *  Cached prompt tokens bill at their own discounted rate when the table has
 *  one (cache reads are cheaper than input; cache writes usually dearer), and
 *  fall back to the input rate when it does not. `tin` counts uncached input
 *  only (see `usageFrom`), so nothing is charged twice. */
/** Per-attempt spend and whether it came from the price table.
 *  Provider-reported spend wins; the price table is a labelled estimate; no
 *  price at all is `null` (unknown), never a fabricated zero. */
export function attemptCost(eps: Ep[], t: Attempt, zeroIsKnown = false): { cost: number | null; estimated: boolean } {
  // A provider that reports `cost: 0` has reported a real charge of zero, as a
  // free model does. Only callers that know the attempt carried a report pass
  // `zeroIsKnown`; a ledger row written without one keeps the old rule, so an
  // old zero can never masquerade as priced usage.
  if (Number.isFinite(t.cost) && ((t.cost ?? 0) > 0 || zeroIsKnown)) return { cost: t.cost as number, estimated: false }
  const price = priceOf(eps, t)
  if (!price) return { cost: null, estimated: false }
  const read = t.cacheRead ?? 0, write = t.cacheWrite ?? 0
  const cost = ((t.tin ?? 0) * price.input + read * (price.cacheRead ?? price.input) + write * (price.cacheWrite ?? price.input) + (t.tout ?? 0) * price.output) / 1e6
  return { cost, estimated: true }
}

/** Cost used by the header meter: unknown pricing contributes nothing. */
const costOf = (eps: Ep[], t: Attempt) => attemptCost(eps, t).cost ?? 0

/** Model-reported context window, or 0 when the endpoint has no entry. */
const contextLimit = (ep: Ep | undefined, model: string | undefined) => {
  if (!ep || !model) return 0
  const n = Number(ep.modelContext?.[model])
  return Number.isFinite(n) && n > 0 ? n : 0
}

export function deriveUsage({ logs, lastBy, eps, sel, manualLimit }: UsageSource): Usage {
  const last = logs.length ? logs[logs.length - 1] : undefined
  const entries = (last ?? []).filter(billable)
  // Routing-classifier, auto-effort, auto-title and memory-recall calls are
  // logged as helper entries on the reply they helped (`<name> (classifier)`,
  // `<name> (title)`, …). They are billable, but they are not the model that
  // answered, so they must not set the context limit or the header label —
  // and a title call, which lands after the reply in the same log, must not
  // replace the reply's final-round context with its own 24-token prompt.
  const main = entries.filter((t) => !HELPER_NAME_SUFFIX.test(t.n))
  const first = main[0] ?? entries[0]
  const replyEp = first ? endpointByName(eps, first.n) : undefined
  const selEp = sel?.k === 'ep' ? eps.find((e) => e.id === sel.id) : undefined
  // Max context follows the model: last reply's endpoint/model first, then the
  // current selection, then the manual limit from Appearance settings.
  const limit = contextLimit(replyEp, first?.m) || contextLimit(selEp, sel?.model) || Math.max(1000, manualLimit)

  // Header names the model that answered (display name, not id), preferring a
  // log entry whose model belongs to its endpoint over classifier/effort
  // entries whose `m` is a level or a routing pick.
  const nameEntry = main.find((t) => { const ep = endpointByName(eps, t.n); return !!ep && !!t.m && modelsOf(ep).includes(t.m) }) ?? first
  const nameEp = nameEntry ? endpointByName(eps, nameEntry.n) : undefined
  const modelLabel = nameEp && nameEntry?.m ? modelNameOf(nameEp, nameEntry.m) : lastBy

  let tin = 0, tout = 0, cacheRead = 0, cacheWrite = 0, reported = 0
  for (const t of entries) {
    tin += t.tin ?? 0
    tout += t.tout ?? 0
    cacheRead += t.cacheRead ?? 0
    cacheWrite += t.cacheWrite ?? 0
    reported += t.cost ?? 0
  }
  // `tin`/`tout` are cumulative across tool rounds because that is what the
  // provider billed. The context ring must show the final request's size;
  // older logs without context fields fall back to the cumulative values.
  const contextEntry = main.length ? main[main.length - 1] : entries[entries.length - 1]
  const hasContext = contextEntry?.contextTin != null
  const contextTin = contextEntry?.contextTin ?? contextEntry?.tin ?? 0
  // The final prompt already contains every earlier round's output, so adding
  // cumulative `tout` would count that text twice.
  const contextTout = hasContext ? contextEntry?.contextTout ?? 0 : contextEntry?.tout ?? 0
  // Prefer provider-reported spend for the reply; fall back to the price
  // table only when the provider reported none at all.
  const priced = tin > 0 || tout > 0 ? entries.reduce((a, t) => a + costOf(eps, t), 0) : 0
  const replyCost = reported > 0 ? reported : priced

  // Whole-chat totals: every logged entry in the chat (not just the last
  // reply), per entry preferring reported spend and falling back to the price
  // table. Tokens use the same categories the last reply's breakdown shows.
  let chatCost = 0, chatTin = 0, chatTout = 0, chatCacheRead = 0, chatCacheWrite = 0
  for (const log of logs) for (const t of log) if (billable(t)) {
    chatCost += costOf(eps, t)
    chatTin += t.tin ?? 0
    chatTout += t.tout ?? 0
    chatCacheRead += t.cacheRead ?? 0
    chatCacheWrite += t.cacheWrite ?? 0
  }

  const tok = contextTin + contextTout
  return {
    hasReply: entries.length > 0,
    tok,
    limit,
    pct: Math.max(0, Math.min(1, tok / limit)),
    over: tok > limit,
    tin,
    contextTin,
    contextTout,
    tout,
    cacheRead,
    cacheWrite,
    uncached: tin,
    replyCost,
    chatCost,
    chatTin,
    chatTout,
    chatCacheRead,
    chatCacheWrite,
    chatUncached: chatTin,
    modelLabel,
  }
}
