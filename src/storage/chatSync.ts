/* Per-message chat sync.
 *
 * The opt-in chat store keeps each message as its own row on the server, sealed
 * with the same token-derived key as the settings snapshot. A device pulls
 * only the rows after its last sequence, so it never re-downloads a message it
 * already has, and one edited message moves one row.
 *
 * The conversion between the delta engine's chat operations and the server's
 * row shape lives here so both sides stay in lockstep:
 *
 *   delta op { id, meta, order, add[], update[], del[] }
 *        <-> chat row { chatId, meta, order, seq }
 *        <-> message rows { chatId, id, body, ord, seq, deleted }
 *
 * Uploaded message bodies and chat metadata are encrypted individually; the
 * server stores opaque envelopes and can never read a conversation.
 */

import { decryptChatPart, encryptChatPart, SYNC_CHAT_CHUNK_RESERVE, type SyncEnvelope } from './sync'
import { jsonBytes } from './bytes'
import type { SyncChatOp, SyncDelta } from './syncDelta'
import { isObj } from './lean'

export type SyncSealedMessage = { id: string; body: SyncEnvelope }

export type SyncChatPushOp = {
  id: string
  meta?: SyncEnvelope
  order?: string[]
  add?: SyncSealedMessage[]
  update?: SyncSealedMessage[]
  del?: string[]
}

export type SyncChatPush = { ops?: SyncChatPushOp[]; del?: string[] }

/** Sealed chat metadata marker for a chat whose messages cannot be addressed
 *  by id (legacy chats): the whole chat travels in the meta slot and is
 *  decoded back into `op.full` on pull. */
const WHOLE_CHAT_MARKER = '__byokWholeChat'

const hasStableMessageIds = (messages: unknown[] | undefined): boolean =>
  !messages || messages.every((m) => isObj(m) && typeof m.id === 'string' && !!m.id)

/** A chat op that carries a whole chat instead of addressable messages. */
const isWholeChatOp = (op: SyncChatOp): boolean =>
  op.full !== undefined || !hasStableMessageIds(op.add) || !hasStableMessageIds(op.update)

/** Rebuild the whole chat from an op that carries no stable message ids. */
const fullChatOf = (op: SyncChatOp): unknown => {
  if (op.full !== undefined) return isObj(op.full) ? { ...op.full, id: op.id } : op.full
  const meta = isObj(op.meta) ? op.meta : {}
  return { ...meta, id: op.id, msgs: Array.isArray(op.add) ? op.add : [] }
}

const isWholeChatMeta = (meta: unknown): meta is Record<string, unknown> =>
  isObj(meta) && meta[WHOLE_CHAT_MARKER] === 1 && isObj(meta.chat)

export type SyncChatRow = {
  chatId: string
  meta?: unknown
  order?: string[]
  seq?: number
  at?: number
  deleted?: boolean
}

export type SyncMessageRow = {
  chatId: string
  id: string
  body?: unknown
  ord?: number
  seq?: number
  at?: number
  deleted?: boolean
}


/** Encrypt a delta's chat operations for upload. Returns undefined when there
 *  is nothing to send, so a settings-only push stays a settings-only push. */
export async function encryptChatPush(chats: SyncDelta['chats'], token: string): Promise<SyncChatPush | undefined> {
  if (!chats) return undefined
  const ops: SyncChatPushOp[] = []
  for (const op of chats.ops ?? []) {
    if (!op || typeof op.id !== 'string') continue
    const out: SyncChatPushOp = { id: op.id }
    if (isWholeChatOp(op)) {
      // Messages without stable ids cannot be addressed as row ids. Carry the
      // complete chat in the sealed meta slot and decode it back to `full`.
      out.meta = await encryptChatPart({ [WHOLE_CHAT_MARKER]: 1, chat: fullChatOf(op) }, token, 'chat')
      if (op.del?.length) out.del = op.del
      ops.push(out)
      continue
    }
    if (op.meta && isObj(op.meta)) out.meta = await encryptChatPart(op.meta, token, 'chat')
    if (Array.isArray(op.order)) out.order = op.order
    // Each entry keeps its id in the clear so the server can address one row
    // per message; the body is sealed. The id is a random local identifier,
    // never the message text.
    const seal = async (message: unknown) => {
      const id = isObj(message) && typeof message.id === 'string' ? message.id : ''
      return id ? { id, body: await encryptChatPart(message, token, 'message') } : null
    }
    if (op.add?.length) out.add = (await Promise.all(op.add.map(seal))).filter((m): m is SyncSealedMessage => !!m)
    if (op.update?.length) out.update = (await Promise.all(op.update.map(seal))).filter((m): m is SyncSealedMessage => !!m)
    if (op.del?.length) out.del = op.del
    ops.push(out)
  }
  const del = Array.isArray(chats.del) ? chats.del : []
  if (!ops.length && !del.length) return undefined
  return { ...(ops.length ? { ops } : {}), ...(del.length ? { del } : {}) }
}

/** A first sync can hold many thousands of messages; one request would hit
 *  the 8 MB transport cap. Chunks keep every request small enough to send and
 *  are idempotent, so a retry after a lost response is safe. */
export const CHAT_PUSH_MAX_OPS = 200
/** Budget for one chunk, measured in **UTF-8 bytes** of the plaintext ops. A
 *  string-length budget undercounts non-ASCII text by up to 3x (a CJK message is
 *  three bytes per UTF-16 unit), which would let one request exceed the
 *  transport cap after base64 inflation. */
export const CHAT_PUSH_MAX_BYTES = 1_400_000

/** Whether a sealed chat delta fits in the request that also carries it.
 *  `encryptChatPush` (unlike the chunked variant) has no internal bound, so the
 *  delta path asks this first: an oversized write must go through the chunked
 *  full push instead of becoming a permanent 413. */
export const chatPushFitsOneRequest = (push: SyncChatPush | undefined): boolean =>
  !push || jsonBytes(push) <= SYNC_CHAT_CHUNK_RESERVE

/** Ceiling on the plaintext one pull page may expand to. A page is capped by
 *  row count, not bytes, so without this a crafted page of maximum-size records
 *  could be applied as one enormous merge. Legitimate pages are far below it
 *  (5,000 one-kilobyte messages is ~5 MB). */
export const SYNC_PULL_PLAINTEXT_MAX = 96_000_000

/** One chat can be far larger than one request: a first push of a long history
 *  is a single op with every message in `add`. Split such an op into pieces for
 *  the same chat id. The first piece keeps meta and message deletions; every
 *  piece repeats the order so each request stays self-describing and idempotent. */
function splitOversizedOp(op: SyncChatOp): SyncChatOp[] {
  if (jsonBytes(op) <= CHAT_PUSH_MAX_BYTES) return [op]
  // A whole chat cannot be split into partial adds: each piece would overwrite
  // the previous one. Keep it as one sealed whole-chat record.
  if (isWholeChatOp(op)) return [op]
  const { add = [], update = [], ...head } = op
  const pieces: SyncChatOp[] = []
  const fresh = (): SyncChatOp => ({ id: op.id, ...(op.order ? { order: op.order } : {}) })
  let cur: SyncChatOp = { ...head }
  let size = jsonBytes(cur)
  const put = (kind: 'add' | 'update', msg: unknown) => {
    const msgSize = jsonBytes(msg) + 1
    if ((cur.add?.length || cur.update?.length) && size + msgSize > CHAT_PUSH_MAX_BYTES) {
      pieces.push(cur)
      cur = fresh()
      size = jsonBytes(cur)
    }
    ;(cur[kind] ??= []).push(msg)
    size += msgSize
  }
  for (const msg of update) put('update', msg)
  for (const msg of add) put('add', msg)
  pieces.push(cur)
  return pieces
}

export async function encryptChatPushChunks(chats: SyncDelta['chats'], token: string): Promise<SyncChatPush[]> {
  if (!chats) return []
  const out: SyncChatPush[] = []
  const del = Array.isArray(chats.del) ? chats.del.filter((id) => typeof id === 'string') : []
  // Deletions go first: a later chunk must never re-create a chat that this
  // push is removing.
  for (let i = 0; i < del.length; i += CHAT_PUSH_MAX_OPS) out.push({ del: del.slice(i, i + CHAT_PUSH_MAX_OPS) })

  const ops = (chats.ops ?? []).filter((op) => op && typeof op.id === 'string').flatMap(splitOversizedOp)
  let group: typeof ops = []
  let size = 0
  const flush = async () => {
    if (!group.length) return
    const push = await encryptChatPush({ ops: group }, token)
    if (push) out.push(push)
    group = []
    size = 0
  }
  for (const op of ops) {
    const opSize = jsonBytes(op)
    if (group.length && (group.length >= CHAT_PUSH_MAX_OPS || size + opSize > CHAT_PUSH_MAX_BYTES)) await flush()
    group.push(op)
    size += opSize
  }
  await flush()
  return out
}

/** Decrypt the rows a pull returned into a delta the merge engine understands.
 *  Returns null when the server sent no chat changes at all. */
export async function chatChangesToDelta(
  chatRows: SyncChatRow[] | undefined,
  messageRows: SyncMessageRow[] | undefined,
  token: string,
): Promise<SyncDelta | null> {
  const chats = Array.isArray(chatRows) ? chatRows : []
  const messages = Array.isArray(messageRows) ? messageRows : []
  if (!chats.length && !messages.length) return null

  let at = 0
  for (const row of [...chats, ...messages]) if (Number.isFinite(row?.at) && (row.at as number) > at) at = row.at as number
  const delta: SyncDelta = { v: 1, at: at || Date.now() }
  const deletedChats: string[] = []
  /* A pull mixes rows written at different times, so one delta-wide clock let
   * a delete inherit the newest unrelated row and erase a chat edited after
   * the delete. The server row already carries the tombstone's write time. */
  const deletedAt: Record<string, number> = {}
  const ops = new Map<string, { meta?: Record<string, unknown>; full?: unknown; order?: string[]; add: unknown[]; del: string[]; firstSeq: number }>()

  // Decrypt one row at a time. AES-GCM does not run in parallel across awaits,
  // and a page can hold thousands of rows: resolving them together multiplies
  // the live plaintext by the page size, which is exactly what a crafted page
  // would exploit.
  let expanded = 0
  const account = (value: unknown) => {
    if (value == null) return
    expanded += jsonBytes(value)
    if (expanded > SYNC_PULL_PLAINTEXT_MAX) {
      throw Error('This sync page is too large to apply at once. Try again after the other device compacts the slot.')
    }
  }
  const openedChats: { row: SyncChatRow; meta: unknown; full?: unknown }[] = []
  for (const row of chats) {
    if (!row || typeof row.chatId !== 'string' || row.deleted) { openedChats.push({ row, meta: null }); continue }
    const meta = isObj(row.meta) || typeof row.meta === 'string'
      ? await decryptChatPart(row.meta, token, 'chat').catch(() => null)
      : null
    account(meta)
    if (isWholeChatMeta(meta)) openedChats.push({ row, meta: null, full: meta.chat })
    else openedChats.push({ row, meta })
  }
  const openedMessages: { row: SyncMessageRow; message: unknown }[] = []
  for (const row of messages) {
    if (!row || typeof row.chatId !== 'string' || typeof row.id !== 'string' || row.deleted) { openedMessages.push({ row, message: null }); continue }
    const message = await decryptChatPart(row.body, token, 'message').catch(() => null)
    account(message)
    openedMessages.push({ row, message })
  }

  for (const { row, meta, full } of openedChats) {
    if (!row || typeof row.chatId !== 'string') continue
    if (row.deleted) {
      deletedChats.push(row.chatId)
      if (Number.isFinite(row.at)) deletedAt[row.chatId] = row.at as number
      continue
    }
    const entry = ops.get(row.chatId) ?? { add: [], del: [], firstSeq: Number(row.seq) || 0 }
    if (full !== undefined) entry.full = full
    else if (isObj(meta)) entry.meta = meta
    if (Array.isArray(row.order)) entry.order = row.order.filter((id): id is string => typeof id === 'string')
    ops.set(row.chatId, entry)
  }

  for (const { row, message } of openedMessages) {
    if (!row || typeof row.chatId !== 'string' || typeof row.id !== 'string') continue
    const entry = ops.get(row.chatId) ?? { add: [], del: [], firstSeq: Number(row.seq) || 0 }
    if (row.deleted) entry.del.push(row.id)
    else if (isObj(message)) entry.add.push({ ...message, id: row.id })
    ops.set(row.chatId, entry)
  }

  if (deletedChats.length) {
    const ids = [...new Set(deletedChats)]
    const times = Object.fromEntries(ids.filter((id) => deletedAt[id] != null).map((id) => [id, deletedAt[id]]))
    delta.chats = { del: ids, ...(Object.keys(times).length ? { delAt: times } : {}) }
  }
  const chatOps = [...ops.entries()]
    .sort((a, b) => a[1].firstSeq - b[1].firstSeq)
    .map(([id, entry]) => {
      const op: NonNullable<NonNullable<SyncDelta['chats']>['ops']>[number] = { id }
      if (entry.full !== undefined) op.full = entry.full
      else if (entry.meta) op.meta = { ...entry.meta, id }
      if (entry.add.length) op.add = entry.add
      if (entry.order?.length) op.order = entry.order
      if (entry.del.length) op.del = entry.del
      // Only a chat row carries a whole order. A message-only row set is a
      // sparse set of edits: synthesizing an order from it would tell the
      // merge engine that the edited message comes first, moving it to the top
      // of the conversation on every peer. Upserts already replace in place.
      return op
    })
    // A row that could not be opened carries nothing to apply: do not turn it
    // into an empty operation that would still bump the local sequence.
    .filter((op) => op.full !== undefined || op.meta !== undefined || op.add !== undefined || op.order !== undefined || op.del !== undefined)
  if (chatOps.length) delta.chats = { ...(delta.chats ?? {}), ops: chatOps }
  return delta.chats ? delta : null
}
