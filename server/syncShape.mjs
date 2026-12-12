/* Pure protocol shaping and pull paging for token sync.
 *
 * Nothing here reads a request, a backend or module state: the handlers in
 * sync.mjs call these to decide what may be stored, what a pull row looks like
 * and where a page ends. Kept apart from the transport so a policy change has
 * one home and a reviewer does not have to re-read the HTTP layer to find it.
 * Contract and storage layout: sync.mjs and syncStore.mjs. */
import { SYNC_MAX_CHAT_OPS, SYNC_MAX_MESSAGES_PER_PUSH, SYNC_PULL_MAX_CHATS, SYNC_PULL_MAX_DELTAS, SYNC_PULL_MAX_MESSAGES } from './syncStore.mjs'

export const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const clip = (v, n) => (typeof v === 'string' && v.length > n ? `${v.slice(0, n)}…` : v)
const MAX_TEXT = 400_000
const MAX_TOOL_TEXT = 4000

/* ---- what is allowed to be stored ---- */

const cleanAttachment = (value) => {
  if (!isObj(value)) return null
  // File bytes and extracted text are the single largest thing a message can
  // carry. They stay on the device that attached them, always.
  const { data, text, ...rest } = value
  return rest
}

const cleanCall = (value) => {
  if (!isObj(value)) return null
  // Keep the indicator (which tool ran, whether it failed, how long it took),
  // never its input or output.
  const { arguments: _args, result: _result, recallStub: _stub, ...rest } = value
  return rest
}

const cleanResearch = (value) => {
  if (!isObj(value)) return value
  const out = {
    id: value.id, query: clip(value.query, 2000), tier: value.tier, status: value.status,
    startedAt: value.startedAt, finishedAt: value.finishedAt,
    summary: clip(value.summary, 8000),
    note: clip(value.note, 4000),
    steer: clip(value.steer, 800),
    plan: isObj(value.plan) ? {
      title: clip(value.plan.title, 400), intro: clip(value.plan.intro, 1200),
      steps: Array.isArray(value.plan.steps) ? value.plan.steps.slice(0, 12).map((step) => isObj(step) ? { id: step.id, label: clip(step.label, 400), state: step.state, items: Array.isArray(step.items) ? step.items.slice(0, 12).map((item) => clip(item, 400)) : undefined } : null) : undefined,
    } : undefined,
    steps: Array.isArray(value.steps) ? value.steps.slice(-120).map((step) => isObj(step) ? {
      id: step.id, kind: step.kind, label: clip(step.label, 400), state: step.state,
      lead: clip(step.lead, 2000), queries: Array.isArray(step.queries) ? step.queries.slice(0, 12).map((q) => clip(q, 400)) : undefined,
    } : null) : undefined,
  }
  return out
}

/** Keep only the reader-facing conversation: text, identity, timings, tool
 *  indicators and research narration. Pure and idempotent. */
export function cleanMessage(value) {
  if (!isObj(value)) return null
  const out = { ...value }
  for (const key of ['full', 'sys', 'log', 'fx', 'ctx', 'alts', 'historyTokens', 'explicitTokens', 'reasoning', 'reasoningKind', 'finalReasoning', 'finalReasoningKind']) delete out[key]
  if (typeof out.t === 'string') out.t = clip(out.t, MAX_TEXT)
  if (typeof out.toolFinal === 'string') out.toolFinal = clip(out.toolFinal, MAX_TEXT)
  if (out.toolFinal === out.t) delete out.toolFinal
  if (Array.isArray(out.att)) out.att = out.att.map(cleanAttachment).filter(Boolean)
  if (Array.isArray(out.toolRounds)) {
    out.toolRounds = out.toolRounds.slice(0, 64).map((round) => isObj(round)
      ? (() => { const { reasoning: _r, reasoningKind: _rk, ...rest } = round; return { ...rest, text: clip(round.text, MAX_TOOL_TEXT), calls: Array.isArray(round.calls) ? round.calls.map(cleanCall).filter(Boolean) : [] } })()
      : null).filter(Boolean)
  }
  if (isObj(out.research)) out.research = cleanResearch(out.research)
  if (isObj(out.fork)) {
    out.fork = {
      ai: typeof out.fork.ai === 'number' ? out.fork.ai : 0,
      paths: Array.isArray(out.fork.paths) ? out.fork.paths.slice(0, 32).map((path) => (Array.isArray(path) ? path.slice(0, 500).map(cleanMessage).filter(Boolean) : [])) : [],
    }
  }
  return out
}

export function cleanChatMeta(value) {
  if (!isObj(value)) return {}
  const out = { ...value }
  delete out.msgs
  for (const key of ['title', 'name']) if (typeof out[key] === 'string') out[key] = clip(out[key], 400)
  return out
}

/* The server must never store readable sync data (audit F9): current clients
 * always seal, so a push that arrives unsealed is a legacy or buggy client and
 * is refused with a clear message. Stored legacy rows stay readable on pull
 * (sanitizePayload below), so old slots migrate by being re-pushed sealed. */
export const badPayload = (message) => {
  const e = Error(message)
  e.code = 'bad_payload'
  e.status = 400
  return e
}

export const isSealed = (value) => isObj(value) && typeof value.encrypted === 'string'

export function requireSealed(value, what) {
  if (!isSealed(value)) throw badPayload(`This sync ${what} is not sealed. Update the app, then try again.`)
}

/** Strip chat data from a plaintext snapshot unless the slot opted in. */
export function sanitizePayload(payload, chatStore) {
  if (!isObj(payload) || typeof payload.encrypted === 'string') return payload
  const out = { ...payload }
  if (!chatStore) { out.chats = []; out.workspaces = {}; out.selectedRevision = {}; return out }
  if (Array.isArray(out.chats)) out.chats = out.chats.map((chat) => isObj(chat) ? { ...chat, msgs: Array.isArray(chat.msgs) ? chat.msgs.map(cleanMessage).filter(Boolean) : [] } : null).filter(Boolean)
  return out
}

export const tooLarge = (message) => {
  const e = Error(message)
  e.code = 'too_large'
  e.status = 413
  return e
}

export const cleanChatOps = (chats, chatStore) => {
  if (!isObj(chats)) return null
  const del = Array.isArray(chats.del) ? chats.del.filter((id) => typeof id === 'string') : []
  const rawOps = Array.isArray(chats.ops) ? chats.ops.filter((op) => isObj(op) && typeof op.id === 'string') : []
  if (!chatStore) {
    // Conversation changes sent to a slot that does not store conversations
    // must not look successful: the rows would vanish without a trace. A
    // deletions-only push is the deliberate "clear what an older build left
    // here" path and is handled by the `chatStore: false` erase.
    if (rawOps.length) {
      const e = Error('Conversation sync is off, so this change was not stored. Turn it on in Settings → Data, or remove the chat changes.')
      e.code = 'chat_store_off'
      e.status = 400
      throw e
    }
    return null
  }
  // A delete writes a tombstone chat row at this sequence exactly like an op
  // does, and one page can only read 5001 of them. Counting both keeps a push
  // below the read limit, so a page never has to split a sequence it cannot
  // resume inside.
  if (rawOps.length + del.length > SYNC_MAX_CHAT_OPS) throw tooLarge('This sync change touches too many chats for one request. Try again after the chat store finishes its first sync.')
  const ops = []
  let messageCount = 0
  for (const raw of rawOps) {
    // `order` is null when the client only edited an existing message: the
    // server keeps the stored order and the message's position instead of
    // overwriting them with an empty list.
    const order = Array.isArray(raw.order) ? raw.order.filter((id) => typeof id === 'string') : null
    const ordOf = new Map((order ?? []).map((id, index) => [id, index]))
    const messages = []
    for (const entry of [...(Array.isArray(raw.update) ? raw.update : []), ...(Array.isArray(raw.add) ? raw.add : [])]) {
      if (!isObj(entry)) continue
      // New clients send `{ id, body }`; the body is a sealed envelope the
      // server must store verbatim. Older clients send the message object
      // itself, which is cleaned before storage.
      const sealed = isObj(entry.body) && typeof entry.body.encrypted === 'string'
      if (!sealed) throw badPayload('This sync change carries an unsealed message. Update the app, then try again.')
      const body = entry.body
      const id = typeof entry.id === 'string' ? entry.id : (isObj(body) && typeof body.id === 'string' ? body.id : '')
      if (!body || !id) continue
      messageCount++
      if (messageCount > SYNC_MAX_MESSAGES_PER_PUSH) throw tooLarge('This sync change carries too many messages for one request.')
      messages.push({ id, body, ...(order ? { ord: ordOf.get(id) ?? 0 } : {}) })
    }
    const removed = Array.isArray(raw.del) ? raw.del.filter((id) => typeof id === 'string') : []
    // A removal writes a tombstone row at this sequence just like an add does,
    // so it counts against the per-push row bound too. Otherwise one push could
    // write more rows at a single sequence than a pull can read, and the page
    // would look complete. Exceeding it is an error, never a silent cut.
    messageCount += removed.length
    if (messageCount > SYNC_MAX_MESSAGES_PER_PUSH) throw tooLarge('This sync change carries too many messages for one request.')
    if (raw.meta !== undefined && !isSealed(raw.meta)) throw badPayload('This sync change carries unsealed chat data. Update the app, then try again.')
    ops.push({ id: raw.id, meta: raw.meta !== undefined ? raw.meta : null, order, messages, removed })
  }
  return { ops, del }
}

/* ---- one pull page ----
 *
 * A store read is capped per row kind. Serving that cap at the slot's newest
 * sequence would tell the client it is caught up while the rows behind the cap
 * were never sent: the client would advance its baseline past them and never
 * ask again. A capped page therefore stops at the last sequence it fully
 * delivers, drops anything past it, and reports `more`; the next pull, from
 * that same sequence, resumes exactly where this one stopped. */
const lastSeqOf = (rows) => rows.reduce((max, row) => Math.max(max, Number(row?.seq) || 0), 0)
const seqOf = (row) => Number(row?.seq) || 0

/** Rows in sequence order. A store is free to return them in any order (the
 *  memory backend keeps insertion order, so an edit to an old row can move its
 *  seq behind newer neighbours). Grouping below is only correct on a sorted
 *  list, so the ordering is fixed here rather than assumed of every backend. */
function inSeqOrder(rows) {
  for (let i = 1; i < rows.length; i++) if (seqOf(rows[i - 1]) > seqOf(rows[i])) {
    return [...rows].sort((a, b) => seqOf(a) - seqOf(b))
  }
  return rows
}

/** Keep whole sequences, in order, until the page is full. A sequence is the
 *  unit a client can resume from (`since`), so cutting one in half would strand
 *  the rest: rows written by a single push share a seq and there is no way to
 *  ask for the rest of seq 7. One sequence is therefore always delivered
 *  whole, even when it alone exceeds the soft cap. */
function pageGroups(rows, cap) {
  const kept = []
  let count = 0
  let i = 0
  while (i < rows.length) {
    const seq = Number(rows[i]?.seq) || 0
    let end = i + 1
    while (end < rows.length && (Number(rows[end]?.seq) || 0) === seq) end++
    const size = end - i
    if (kept.length && count + size > cap) break
    for (let j = i; j < end; j++) kept.push(rows[j])
    count += size
    i = end
  }
  return kept
}

export function pullPage(changes) {
  const caps = { deltas: SYNC_PULL_MAX_DELTAS, chats: SYNC_PULL_MAX_CHATS, messages: SYNC_PULL_MAX_MESSAGES }
  const page = { deltas: [], chats: [], messages: [] }
  const bounds = []
  let truncated = false
  for (const key of ['deltas', 'chats', 'messages']) {
    const rows = inSeqOrder(Array.isArray(changes?.[key]) ? changes[key] : [])
    const kept = pageGroups(rows, caps[key])
    page[key] = kept
    if (kept.length < rows.length) { truncated = true; bounds.push(lastSeqOf(kept)) }
  }
  if (!truncated) return { ...page, more: false, cursor: null }
  const cursor = Math.min(...bounds)
  for (const key of ['deltas', 'chats', 'messages']) {
    page[key] = page[key].filter((row) => seqOf(row) <= cursor)
  }
  return { ...page, more: true, cursor }
}

/** The sequence a client may store after this page: the slot's own when the
 *  page is complete, the last delivered sequence when it is not. */
export const pageSeq = (page, slotSeq) => (page.more ? Math.min(page.cursor, slotSeq) : slotSeq)

/* A pull row carries only what a reader consumes. `deleted: false`, an empty
 * `order` and an empty `meta` are the store's defaults, and `ord` is storage
 * bookkeeping (the chat row's `order` is the authoritative message order), so
 * none of them need to ride every row on every pull. */
const wireChatRow = (row) => {
  if (!isObj(row)) return row
  const out = { chatId: row.chatId, seq: row.seq, at: row.at }
  if (isObj(row.meta) ? Object.keys(row.meta).length > 0 : typeof row.meta === 'string' && row.meta) out.meta = row.meta
  if (Array.isArray(row.order) && row.order.length) out.order = row.order
  if (row.deleted === true) out.deleted = true
  return out
}
const wireMessageRow = (row) => {
  if (!isObj(row)) return row
  const out = { chatId: row.chatId, id: row.id, body: row.body, seq: row.seq, at: row.at }
  if (row.deleted === true) out.deleted = true
  return out
}
export const pageRows = (page) => ({
  ...(page.deltas.length ? { deltas: page.deltas } : {}),
  ...(page.chats.length ? { chats: page.chats.map(wireChatRow) } : {}),
  ...(page.messages.length ? { messages: page.messages.map(wireMessageRow) } : {}),
  ...(page.more ? { more: true } : {}),
})

