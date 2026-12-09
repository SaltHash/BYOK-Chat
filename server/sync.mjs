/* Token sync HTTP logic (pure helpers + handlers). Token format is shared
 * with src/storage/sync.ts: `byok1-<id>-<secret>`. Route dispatch lives in
 * server/api.mjs so both the Node server and the Cloudflare Worker reuse it.
 *
 * Storage contract (see syncStore.mjs):
 *   - a small metadata row carries the sequence and the credential hash;
 *   - one encrypted settings snapshot sits at `baseSeq`;
 *   - one encrypted row per settings delta after it;
 *   - when the user opts in, one row per chat and one row per message.
 *
 * An idle poll reads the metadata row only. An incremental pull reads only the
 * delta and message rows after the caller's sequence. A full pull (a newly
 * linked device) is the only path that reads the snapshot.
 *
 * Chat storage is opt-in. Unless a push says `chatStore: true`, chat data is
 * refused and any rows stored earlier are removed: the default is that the
 * server holds settings, never conversations.
 *
 * This module also re-applies the "no heavy payloads" rule server-side, so a
 * client that forgets to shape its data still never stores file bytes, tool
 * arguments or tool results. */
import { sha256Hex, safeEqual, SYNC_MAX_CHAT_OPS, SYNC_MAX_MESSAGES_PER_PUSH } from './syncStore.mjs'
import { bearerToken, readBodyText } from './http.mjs'
import { isObj, sanitizePayload, cleanChatOps, requireSealed, pullPage, pageSeq, pageRows } from './syncShape.mjs'

const TOKEN_RE = /^byok1-([A-Za-z0-9_-]{16})-([A-Za-z0-9_-]{40,50})$/
export const SYNC_MAX_BYTES = 8_000_000
/** A token that has not been used (push or pull) for this long is pruned on
 *  read: Neon is serverless, so there is no background job to do it. */
export const SYNC_ROW_TTL_MS = 30 * 24 * 60 * 60 * 1000
/** Keep the encrypted settings delta log bounded. Once the cap is reached the
 *  pushing client is asked to compact it with one full snapshot, so a new
 *  device never has to replay an unbounded chain. Chat rows never need this:
 *  they are keyed by id and hold the latest revision of each message. */
export const SYNC_DELTA_MAX = 120
/** Upper bound on one push. Exceeding it is an error, never a silent cut: a
 *  truncated push would leave the client believing its save is stored. The
 *  same numbers bound a pull page: every row one push wrote shares a sequence,
 *  and a page never splits a sequence. */
export { SYNC_MAX_CHAT_OPS, SYNC_MAX_MESSAGES_PER_PUSH }

export function parseToken(raw) {
  const m = TOKEN_RE.exec(String(raw || '').trim())
  if (!m) { const e = Error('Invalid sync token.'); e.code = 'bad_token'; e.status = 400; throw e }
  return { id: m[1], secret: m[2] }
}

export { bearerToken }

async function readJson(req, max = SYNC_MAX_BYTES) {
  const raw = await readBodyText(req, max)
  if (raw === null) { const e = Error('Sync payload is too large (8 MB limit).'); e.code = 'too_large'; e.status = 413; throw e }
  try { return raw ? JSON.parse(raw) : {} } catch { const e = Error('Expected JSON.'); e.code = 'bad_json'; e.status = 400; throw e }
}

const asSeq = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : fallback)

/* A lost compare-and-set means another writer moved the slot. Report the
 *  sequence it actually holds, not the one this push read before losing: the
 *  409 tells the client where to resume. Best effort — a failed re-read falls
 *  back to the sequence this request started from. */
async function conflictAt(backend, id, fallback) {
  try {
    const latest = await backend.meta(id)
    return conflict(asSeq(latest?.seq, fallback))
  } catch { return conflict(fallback) }
}

const conflict = (seq) => {
  const e = Error('Another device changed this sync slot. Pull the missing changes and retry.')
  e.code = 'sync_conflict'
  e.status = 409
  e.seq = seq
  return e
}

async function authRow(backend, token) {
  const { id, secret } = parseToken(token)
  const row = await backend.meta(id)
  // A generated token that has never been pushed is an empty slot, not a bad
  // credential: the link flow seeds it from this device instead of failing.
  if (!row) {
    const e = Error('Sync slot is empty. Push from the other device first.')
    e.code = 'empty'
    e.status = 404
    throw e
  }
  if (!safeEqual(sha256Hex(secret), String(row.secretHash))) {
    const e = Error('Unknown or incorrect sync token.')
    e.code = 'bad_token'
    e.status = 401
    throw e
  }
  return { row, id, secret }
}

/* Serialize read-check-write for one slot inside this process. Without it,
 * two pushes can read the same sequence and both write seq+1, silently losing
 * one device's change. The memory backend is per process and the Node host is
 * a single process, which is the deployment this protects. */
const syncQueues = new Map()
const syncQueueDepth = new Map()
async function withSyncLock(id, fn) {
  const previous = syncQueues.get(id) ?? Promise.resolve()
  const run = previous.then(fn, fn)
  syncQueues.set(id, run.catch(() => {}))
  syncQueueDepth.set(id, (syncQueueDepth.get(id) ?? 0) + 1)
  try {
    return await run
  } finally {
    const left = (syncQueueDepth.get(id) ?? 1) - 1
    if (left <= 0) { syncQueueDepth.delete(id); syncQueues.delete(id) }
    else syncQueueDepth.set(id, left)
  }
}

async function applyChatOps(backend, id, chats, seq, at) {
  const deletes = [...(chats.del ?? [])]
  const putChats = []
  const putMessages = []
  for (const op of chats.ops ?? []) {
    // A row is written only when something about the chat itself changed; an
    // edit to one existing message must not create chat-row egress.
    if (op.meta != null || op.order != null) putChats.push({ id: op.id, meta: op.meta ?? undefined, order: op.order ?? undefined, at })
    for (const message of op.messages) putMessages.push({ chatId: op.id, id: message.id, body: message.body, ord: message.ord, at })
    for (const msgId of op.removed) putMessages.push({ chatId: op.id, id: msgId, deleted: true, at })
  }
  if (deletes.length) await backend.delChats(id, deletes, seq)
  if (putChats.length) await backend.putChats(id, putChats.filter((chat) => !deletes.includes(chat.id)), seq)
  if (putMessages.length) await backend.putMessages(id, putMessages.filter((message) => !deletes.includes(message.chatId)), seq)
}

export async function handleSyncPush(req, backend) {
  const body = await readJson(req)
  const token = body.token || bearerToken(req)
  const { id, secret } = parseToken(token)
  return withSyncLock(id, () => pushLocked(body, id, secret, backend))
}

async function pushLocked(body, id, secret, backend) {
  const secretHash = sha256Hex(secret)
  const existing = await backend.meta(id)
  if (existing && !safeEqual(secretHash, String(existing.secretHash))) {
    const e = Error('Unknown or incorrect sync token.')
    e.code = 'bad_token'
    e.status = 401
    throw e
  }

  const currentSeq = asSeq(existing?.seq, 0)
  const requestedBase = Number.isInteger(body.baseSeq) && body.baseSeq >= 0 ? body.baseSeq : null
  const storeVersion = Number(body.storeVersion ?? body.payload?.storeVersion ?? 18) || 18
  const exportVersion = Number(body.exportVersion ?? body.payload?.v ?? 4) || 4
  const chatStore = body.chatStore === true
  // Only an explicit `false` is an instruction to erase stored conversations.
  // An older client that does not know the flag must not wipe a slot another
  // (newer) device filled.
  const chatsDisabled = body.chatStore === false
  // Three states: true/false are the push's own statement, absent means "keep
  // whatever the slot decided". A no-intent device must not flip a policy just
  // because it linked or compacted.
  const policy = typeof body.chatStore === 'boolean' ? body.chatStore : undefined
  const effectiveChatStore = policy ?? (existing?.chatStore === true)
  const at = Number.isFinite(body.at) ? Number(body.at) : Date.now()
  const delta = body.delta
  const chatOps = cleanChatOps(body.chats, chatStore)

  if (body.payload != null) {
    const payload = body.payload
    if (!payload || typeof payload !== 'object') {
      const e = Error('Missing payload object.')
      e.code = 'bad_payload'
      e.status = 400
      throw e
    }
    requireSealed(payload, 'save')
    // A full push is how a new device seeds a slot and how a client compacts a
    // long delta log. When it carries `baseSeq` it must be current, so a stale
    // full snapshot cannot overwrite newer work. Legacy clients that omit it
    // keep the old overwrite behavior.
    if (existing && requestedBase != null && requestedBase !== currentSeq) throw conflict(currentSeq)

    const nextSeq = currentSeq + 1
    const written = await backend.putFull({
      id,
      secretHash,
      payload: sanitizePayload(payload, effectiveChatStore),
      storeVersion,
      exportVersion,
      seq: nextSeq,
      baseSeq: nextSeq,
      keepChats: !chatsDisabled,
      // `undefined` keeps the stored policy; a new slot defaults to off.
      chatStore: policy,
      // The sequence claim is checked inside the write itself. A legacy client
      // that did not name its base keeps the old whole-slot overwrite; one
      // that did can never overwrite a change that landed after it read.
      expectSeq: requestedBase,
    })
    if (!written) throw await conflictAt(backend, id, currentSeq)
    if (chatStore && chatOps) await applyChatOps(backend, id, chatOps, nextSeq, at)
    return {
      ok: true,
      id,
      updatedAt: Date.now(),
      storeVersion,
      exportVersion,
      backend: backend.kind,
      seq: nextSeq,
      compact: false,
      // The policy the slot now has, which is the stored one when this push
      // stated none. The client adopts this value.
      chatStore: effectiveChatStore,
    }
  }

  if (!existing) throw conflict(0)
  if (delta == null && body.chats == null) {
    const e = Error('Missing delta object.')
    e.code = 'bad_payload'
    e.status = 400
    throw e
  }
  if (requestedBase == null) {
    const e = Error('A delta push must include baseSeq.')
    e.code = 'bad_payload'
    e.status = 400
    throw e
  }
  if (delta != null && typeof delta !== 'object') {
    const e = Error('Missing delta object.')
    e.code = 'bad_payload'
    e.status = 400
    throw e
  }
  // A settings delta is sealed by current clients. The one unsealed shape that
  // must still land is a chats-only erase/tombstone push (chatStore false with
  // no settings change), which carries no readable settings data.
  const chatsOnlyErase = delta == null && body.chats != null
  if (!chatsOnlyErase) requireSealed(delta, 'change')
  if (requestedBase !== currentSeq) throw conflict(currentSeq)

  const nextSeq = currentSeq + 1
  // A delta that carries chats from an older client is stored whole so that
  // client still reads its own changes back. New clients send chat rows
  // separately, which keeps the delta log small.
  const deltaToStore = chatStore && isObj(delta) && 'chats' in delta
    ? (() => { const { chats: _chats, ...rest } = delta; return rest })()
    : (delta ?? {})
  // A client that still packs chats inside its delta (rather than in `chats`)
  // has them extracted into per-message rows too, so both shapes converge on
  // the same store instead of one of them being dropped.
  // The same policy applies to a legacy client that packs chats inside the
  // delta: with the store off it is refused, not stored inside the envelope.
  const embeddedChats = isObj(delta) && isObj(delta.chats) ? cleanChatOps(delta.chats, chatStore) : null
  const storesSettingsDelta = Object.keys(deltaToStore).some((key) => key !== 'v' && key !== 'at')
  // `at` is the client's change timestamp (used for delete tombstones). The
  // row's updatedAt is server time, so a client with a skewed clock can never
  // make its own slot look expired.
  // The push's own statement records the conversation policy when it states
  // one, so turning chats off is visible to every later pull instead of only
  // erasing the rows once.
  const deltaCount = storesSettingsDelta
    ? await backend.putDelta(id, nextSeq, deltaToStore, { storeVersion, exportVersion, chatStore: policy }, requestedBase)
    : await backend.bump(id, nextSeq, { storeVersion, exportVersion, chatStore: policy }, requestedBase)
  // The claim is re-checked inside the write: another process (a second
  // Worker isolate, a second Node process) can move the slot between our read
  // and our write, and silently replacing its change would lose that device's
  // work while both callers saw a success.
  if (deltaCount == null) throw await conflictAt(backend, id, currentSeq)
  const chatChanges = chatOps ?? embeddedChats
  if (chatChanges) await applyChatOps(backend, id, chatChanges, nextSeq, at)
  // Turning the chat store off removes every stored conversation immediately.
  if (chatsDisabled && existing) await backend.delChatRows(id)
  return {
    ok: true,
    id,
    updatedAt: at,
    storeVersion,
    exportVersion,
    backend: backend.kind,
    seq: nextSeq,
    // A slot written before the storage split has no row in sync_snapshots;
    // ask the client to send one full snapshot now so the legacy payload and
    // its (possibly chat-bearing) log leave the database immediately.
    compact: deltaCount >= SYNC_DELTA_MAX || !(await backend.hasSnapshot?.(id) ?? true),
    chatStore: effectiveChatStore,
  }
}

export async function handleSyncPull(req, backend) {
  const url = new URL(req.url || '/', 'http://localhost')
  let token = bearerToken(req)
  let sinceRaw = url.searchParams.get('since')
  // Token travels only in the Authorization header (or POST body): URLs end up
  // in logs and history. `since` is not a secret, so it may be a query param.
  if ((!token || sinceRaw == null) && req.method === 'POST') {
    const body = await readJson(req).catch(() => ({}))
    token = token || body.token || ''
    if (sinceRaw == null && body.since != null) sinceRaw = body.since
  }
  if (!token) { const e = Error('Missing sync token.'); e.code = 'bad_token'; e.status = 401; throw e }
  const { row, id } = await authRow(backend, token)

  const since = sinceRaw == null || sinceRaw === '' ? null : Number(sinceRaw)
  if (since != null && (!Number.isFinite(since) || since < 0)) {
    const e = Error('since must be a non-negative sequence number.')
    e.code = 'bad_request'
    e.status = 400
    throw e
  }

  const age = Number.isFinite(row.updatedAt) ? Date.now() - row.updatedAt : 0
  // Lazy expiry: prune a row that has been idle past its TTL instead of
  // keeping an abandoned payload (and its plaintext settings) forever.
  if (age > SYNC_ROW_TTL_MS) {
    try { await backend.del(id) } catch { /* best-effort prune */ }
    const e = Error('This sync token expired after 30 days of inactivity. Push from one of your devices to start fresh.')
    e.code = 'expired'
    e.status = 410
    throw e
  }
  // Touch rows that are halfway to expiry, so a device that only ever pulls
  // keeps the token alive while a genuinely abandoned one still expires.
  if (age > SYNC_ROW_TTL_MS / 2) {
    // Keep-alive only: never rewrite the row from this read, or a delta pushed
    // while we were reading it would be erased.
    try { await backend.touch?.(id, Date.now()) } catch { /* the next push will refresh */ }
  }

  const seq = asSeq(row.seq, 0)
  const baseSeq = asSeq(row.baseSeq, seq)
  const common = {
    ok: true,
    seq,
    baseSeq,
    storeVersion: row.storeVersion,
    exportVersion: row.exportVersion,
    updatedAt: row.updatedAt,
    backend: backend.kind,
    // The slot's conversation policy is shared state, not a per-device default:
    // a device that links to a slot which stores chats must be able to adopt
    // that policy instead of pushing its own default (off) and erasing them.
    chatStore: row.chatStore === true,
  }

  // The common idle poll: nothing but this small metadata body.
  if (since != null && since === seq) return { ...common, upToDate: true }

  // No `since` means a newly linked device (or an explicit full refresh). A
  // client ahead of the slot cannot be served incrementally either.
  const full = since == null || since === 0 || since > seq || since < baseSeq
  if (full) {
    const snapshot = await backend.snapshot(id)
    // A snapshot written before the storage split can still hold conversations
    // with file bytes, tool arguments and tool results, and a slot that never
    // opted into the chat store must not hand them to a linking device. The
    // same policy the push path enforces applies here; an encrypted payload is
    // opaque to the server and is shaped by the client after it decrypts.
    const payload = sanitizePayload(snapshot?.payload ?? {}, row.chatStore === true)
    // Deltas start at the snapshot's base; chat rows are never compacted, so a
    // device that is only behind the settings base still gets just the chats
    // it is missing.
    const entitySince = since != null && since > 0 && since < baseSeq ? since : 0
    const changes = await backend.changes(id, baseSeq, entitySince)
    const page = pullPage(changes)
    return {
      ...common,
      // A capped page stops at what it delivered, never at the slot's newest
      // sequence; `more` says to keep pulling from there.
      seq: pageSeq(page, seq),
      full: true,
      payload,
      ...pageRows(page),
    }
  }

  const changes = await backend.changes(id, since)
  const page = pullPage(changes)
  return {
    ...common,
    seq: pageSeq(page, seq),
    ...pageRows(page),
  }
}
