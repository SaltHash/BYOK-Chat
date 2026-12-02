/* Visible sync conflicts.
 *
 * Smart merge resolves most divergence silently, but when both devices added
 * different messages to the same chat there is no objectively correct answer.
 * Instead of quietly keeping the "richer" side, the runtime records both
 * versions here and the Data settings tab shows them, so the user can restore
 * the side they meant to keep. Detection is pure; persistence is a small,
 * bounded localStorage list. */

import { leanChat } from './lean'

export const CONFLICTS_KEY = 'byok.sync.conflicts'
export const CONFLICTS_MAX = 6

export type ConflictSide = {
  updatedAt: number
  msgs: number
  /** The last message, trimmed: enough to recognise the fork at a glance. */
  last: string
  chat: string
}

export type SyncConflict = {
  id: string
  at: number
  chatId: string
  title: string
  local: ConflictSide
  remote: ConflictSide
}

type AnyMsg = { id?: unknown; t?: unknown; at?: unknown }
type AnyChat = { id?: string; title?: unknown; msgs?: unknown[]; [k: string]: unknown }

const msgIds = (c: AnyChat): string[] => (Array.isArray(c.msgs) ? c.msgs : []).map((m) => String((m as AnyMsg)?.id ?? '')).filter(Boolean)

const recency = (c: AnyChat): number => {
  let t = 0
  for (const m of Array.isArray(c.msgs) ? c.msgs : []) {
    const at = (m as AnyMsg)?.at
    if (typeof at === 'number' && at > t) t = at
  }
  return t
}

const lastText = (c: AnyChat): string => {
  const msgs = Array.isArray(c.msgs) ? c.msgs : []
  for (let i = msgs.length - 1; i >= 0; i--) {
    const t = String((msgs[i] as AnyMsg)?.t ?? '').replace(/\s+/g, ' ').trim()
    if (t) return t.slice(0, 240)
  }
  return ''
}

/* The recoverable copy of one side is what a reader sees, not the local-only
 * payloads (attachment bytes, tool arguments/results, the composed prompt,
 * process logs). Those never travel to the slot either, so a remote side never
 * has them; keeping them here let one attachment make the whole record
 * unstorable, and the record is the only copy of the side a merge dropped. */
const CONFLICT_CHAT_OPTIONS = { toolResultChars: 0, toolArgChars: 0, reasoningChars: 0, researchChars: 0, toolTextChars: 1200, alternatives: false }
/** Small chats keep their exact bytes: leaning one would add the summary fields
 *  to a record that already fits. Above this size the local-only payloads are
 *  what makes the record unstorable, so the visible conversation is kept. */
const CONFLICT_LEAN_AT = 16_384

const storedChat = (c: AnyChat): string => {
  let raw: string
  try { raw = JSON.stringify(c) } catch { return '' }
  if (raw.length <= CONFLICT_LEAN_AT) return raw
  try { return JSON.stringify(leanChat(c, CONFLICT_CHAT_OPTIONS)) } catch { return raw }
}

const sideOf = (c: AnyChat): ConflictSide => ({
  updatedAt: recency(c),
  msgs: Array.isArray(c.msgs) ? c.msgs.length : 0,
  last: lastText(c),
  chat: storedChat(c),
})

/** The summary fields are derivable from `chat`; storing both would repeat up
 *  to 240 chars per side inside a quota that is already tight. `detectChatConflicts`
 *  still hands callers a complete record; only the persisted copy is slimmed,
 *  and `readSyncConflicts` rebuilds the fields it dropped. */
const slimSide = (side: ConflictSide): ConflictSide => (side.chat ? { ...side, updatedAt: 0, msgs: 0, last: '' } : side)

const hydrateSide = (side: ConflictSide): ConflictSide => {
  if (!side || typeof side.chat !== 'string' || !side.chat) return side
  if (side.last && side.msgs) return side
  try {
    const chat = JSON.parse(side.chat) as AnyChat
    return {
      updatedAt: recency(chat),
      msgs: Array.isArray(chat.msgs) ? chat.msgs.length : 0,
      last: lastText(chat),
      chat: side.chat,
    }
  } catch { return side }
}

const isPrefix = (a: string[], b: string[]): boolean => a.length <= b.length && a.every((id, i) => id === b[i])

/** Both sides gained different messages: neither message list is a prefix of
 *  the other. A side that is merely behind (a prefix of the other) is not a
 *  conflict; it is ordinary catching-up. */
export function detectChatConflicts(localChats: unknown[], remoteChats: unknown[], now = Date.now()): SyncConflict[] {
  const remote = new Map<string, AnyChat>()
  for (const c of remoteChats) if (c && typeof c === 'object' && typeof (c as AnyChat).id === 'string') remote.set((c as AnyChat).id as string, c as AnyChat)
  const out: SyncConflict[] = []
  for (const c of localChats) {
    if (!c || typeof c !== 'object') continue
    const l = c as AnyChat
    if (typeof l.id !== 'string') continue
    const r = remote.get(l.id)
    if (!r) continue
    const li = msgIds(l), ri = msgIds(r)
    if (li.join('\n') === ri.join('\n')) continue
    if (isPrefix(li, ri) || isPrefix(ri, li)) continue
    out.push({
      id: `conflict-${l.id}-${now}`,
      at: now,
      chatId: l.id,
      title: String(l.title ?? r.title ?? 'Untitled chat'),
      local: sideOf(l),
      remote: sideOf(r),
    })
  }
  return out
}

export function readSyncConflicts(): SyncConflict[] {
  try {
    const raw = localStorage.getItem(CONFLICTS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((x): x is SyncConflict => !!x && typeof x === 'object' && typeof x.chatId === 'string' && !!x.local && !!x.remote)
      .map((c) => ({ ...c, local: hydrateSide(c.local), remote: hydrateSide(c.remote) }))
  } catch { return [] }
}

const write = (list: SyncConflict[]): boolean => {
  try { localStorage.setItem(CONFLICTS_KEY, JSON.stringify(list)); return true } catch { return false }
}

/** Persist the conflict list without ever losing the newest record silently.
 *
 * localStorage is a shared, small quota: a conflict snapshot is two whole
 * chats and can be megabytes. `setItem` then throws, the old code swallowed
 * it, and the only copy of the side the merge dropped was gone with no trace.
 * Degrade in a fixed order instead: drop older records first (the newest is
 * the one the user just hit), and if even one record cannot fit, keep its
 * summary with empty restore payloads so the Data tab can still say what was
 * lost instead of showing nothing. */
function writeSyncConflicts(list: SyncConflict[]): void {
  const bounded = list.slice(0, CONFLICTS_MAX)
  const slim = bounded.map((c) => ({ ...c, local: slimSide(c.local), remote: slimSide(c.remote) }))
  if (write(slim)) return
  for (let keep = slim.length - 1; keep >= 1; keep--) {
    if (write(slim.slice(0, keep))) return
  }
  const [newest] = bounded
  if (!newest) return
  const summary = (side: ConflictSide): ConflictSide => ({ ...side, last: side.last.slice(0, 240), chat: '' })
  write([{ ...newest, title: newest.title.slice(0, 120), local: summary(newest.local), remote: summary(newest.remote) }])
}

/** Record new conflicts, replacing an older record for the same chat. */
export function recordSyncConflicts(conflicts: SyncConflict[]): SyncConflict[] {
  if (!conflicts.length) return readSyncConflicts()
  const ids = new Set(conflicts.map((c) => c.chatId))
  const next = [...conflicts, ...readSyncConflicts().filter((c) => !ids.has(c.chatId))].slice(0, CONFLICTS_MAX)
  writeSyncConflicts(next)
  return next
}

export function dismissSyncConflict(id: string): SyncConflict[] {
  const next = readSyncConflicts().filter((c) => c.id !== id)
  writeSyncConflicts(next)
  return next
}

export function clearSyncConflicts(): void {
  try { localStorage.removeItem(CONFLICTS_KEY) } catch { /* blocked storage */ }
}

/** Parse the stored chat JSON for one side, for the restore action. */
export function conflictChat(conflict: SyncConflict, side: 'local' | 'remote'): AnyChat | null {
  try {
    const chat = JSON.parse(conflict[side].chat)
    return chat && typeof chat === 'object' && typeof chat.id === 'string' ? chat : null
  } catch { return null }
}
