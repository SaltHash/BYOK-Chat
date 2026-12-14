/* Per-chat model and sampling settings.
 *
 * A chat may carry its own selection, parameters and effort levels. When it
 * does not, it inherits the global ones, and the UI says so. New chats take a
 * snapshot of the global choices on their first send, so a later global
 * change cannot change what the next send in an older chat does. Helper
 * tasks (titles, recall, compaction) keep reading the global settings: they
 * are background work, not part of the conversation the reader is steering.
 *
 * The fields live on the chat itself so they persist and sync with it. An
 * absent field means "inherit"; a present selection may still be null, which
 * means this chat is pinned to the all-endpoints pool.
 */

import { normToolMode, type ToolMode } from './toolApprovals'

export type ChatSel = { k: 'ep' | 'pl'; id: string; model?: string }

export type ChatParams = {
  def: boolean
  temp: number
  topp: number
  max: number
  maxToolRounds: number
  highToolsUnlocked: boolean
}

export type GlobalSettingsView = {
  sel: ChatSel | null
  params: ChatParams
  effort: Record<string, string>
  toolMode?: unknown
  toolApproval?: Record<string, boolean>
}

/** The per-chat fields a chat may carry. Kept apart from the Chat type so
 *  this module stays free of store imports (and import cycles). */
export type ChatSettingsFields = {
  chatSel?: ChatSel | null
  chatParams?: ChatParams
  chatEffort?: Record<string, string>
  chatToolMode?: ToolMode
  chatToolAllow?: Record<string, boolean>
}

const num = (v: unknown, fallback: number): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

export function normChatSel(value: unknown): ChatSel | null | undefined {
  if (value === null) return null
  if (!value || typeof value !== 'object') return undefined
  const v = value as { k?: unknown; id?: unknown; model?: unknown }
  if ((v.k !== 'ep' && v.k !== 'pl') || typeof v.id !== 'string' || !v.id) return undefined
  return { k: v.k, id: v.id, ...(typeof v.model === 'string' && v.model ? { model: v.model } : {}) }
}

export function normChatParams(value: unknown, fallback?: ChatParams): ChatParams | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Partial<ChatParams>
  const base = fallback ?? { def: true, temp: 0.7, topp: 1, max: 4096, maxToolRounds: 8, highToolsUnlocked: false }
  return {
    def: typeof v.def === 'boolean' ? v.def : base.def,
    temp: clamp(num(v.temp, base.temp), 0, 2),
    topp: clamp(num(v.topp, base.topp), 0, 1),
    max: Math.round(clamp(num(v.max, base.max), 256, 32768)),
    maxToolRounds: Math.round(clamp(num(v.maxToolRounds, base.maxToolRounds), 1, 64)),
    highToolsUnlocked: v.highToolsUnlocked === true,
  }
}

export function normChatEffort(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const out: Record<string, string> = {}
  for (const [model, level] of Object.entries(value as Record<string, unknown>)) {
    if (!model || typeof level !== 'string' || !level.trim()) continue
    const clean = level.trim()
    if (clean === 'auto' || clean.toLowerCase() === 'off') continue
    out[model] = clean
  }
  return out
}

/** Per-tool approval overrides for one chat. Unlike the global map, an
 *  explicit false is kept: it means "do not ask again in this chat". */
export function normChatToolAllow(value: unknown): Record<string, boolean> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const out: Record<string, boolean> = {}
  for (const [name, on] of Object.entries(value as Record<string, unknown>)) {
    if (on === true || on === false) out[name] = on
  }
  return Object.keys(out).length ? out : undefined
}

/** Clean a chat loaded from storage or sync. Unknown or malformed pinned
 *  values are dropped, so the chat falls back to inheriting the global
 *  settings instead of carrying a broken pin. */
export function normChatSettingsFields<C extends ChatSettingsFields>(chat: C): C {
  const sel = chat.chatSel !== undefined ? normChatSel(chat.chatSel) : undefined
  const params = chat.chatParams !== undefined ? normChatParams(chat.chatParams) : undefined
  const effort = chat.chatEffort !== undefined ? normChatEffort(chat.chatEffort) : undefined
  const allow = chat.chatToolAllow !== undefined ? normChatToolAllow(chat.chatToolAllow) : undefined
  return {
    ...chat,
    chatSel: sel,
    chatParams: params,
    chatEffort: effort,
    chatToolMode: chat.chatToolMode !== undefined ? normToolMode(chat.chatToolMode) : undefined,
    chatToolAllow: allow,
  }
}

/** Snapshot the global choices into per-chat fields. */
export function snapshotChatSettings(g: GlobalSettingsView): Required<Pick<ChatSettingsFields, 'chatSel' | 'chatParams' | 'chatEffort'>> {
  return {
    chatSel: g.sel ? { ...g.sel } : null,
    chatParams: { ...g.params },
    chatEffort: { ...g.effort },
  }
}

export const hasChatPin = (chat: ChatSettingsFields | null | undefined): boolean =>
  !!chat && (chat.chatSel !== undefined || chat.chatParams !== undefined || chat.chatEffort !== undefined)

export const effectiveSel = (chat: ChatSettingsFields | null | undefined, globalSel: ChatSel | null): ChatSel | null =>
  chat?.chatSel !== undefined ? chat.chatSel : globalSel

export const effectiveParams = (chat: ChatSettingsFields | null | undefined, globalParams: ChatParams): ChatParams =>
  chat?.chatParams ?? globalParams

export function effectiveEffortMap(
  chat: ChatSettingsFields | null | undefined,
  globalEffort: Record<string, string>,
): Record<string, string> {
  return chat?.chatEffort ?? globalEffort
}

export const effectiveEffortFor = (
  chat: ChatSettingsFields | null | undefined,
  globalEffort: Record<string, string>,
  model: string,
): string => effectiveEffortMap(chat, globalEffort)[model] ?? ''

export const effectiveToolMode = (
  chat: ChatSettingsFields | null | undefined,
  globalMode: unknown,
): ToolMode => (chat?.chatToolMode !== undefined ? normToolMode(chat.chatToolMode) : normToolMode(globalMode))

/** Global approval switches with this chat's overrides laid over them. */
export function effectiveToolApproval(
  chat: ChatSettingsFields | null | undefined,
  globalApproval: Record<string, boolean> | undefined,
): Record<string, boolean> {
  return { ...(globalApproval ?? {}), ...(chat?.chatToolAllow ?? {}) }
}

/** The selection a chat would use, expressed against the global view: handy
 *  for "use this chat's model for new chats". */
export function chatSettingsAsGlobal(
  chat: ChatSettingsFields,
  g: GlobalSettingsView,
): { sel: ChatSel | null; params: ChatParams; effort: Record<string, string> } {
  return {
    sel: effectiveSel(chat, g.sel),
    params: { ...effectiveParams(chat, g.params) },
    effort: { ...effectiveEffortMap(chat, g.effort) },
  }
}
