/* Sync HTTP client (same-origin /api/sync). The token travels only in the
 * Authorization header: a copy in the body was a second place the credential
 * could be logged and cost ~72 bytes on every push.
 *
 * Every request has a timeout. Browser `fetch` has none, and one stalled socket
 * (a captive portal, a half-open connection, a proxy that accepts and never
 * answers) would otherwise hold the runtime's in-flight push forever and queue
 * every later write behind it. */
import type { SyncEnvelope, SyncPayload } from './sync'
import type { SyncChatPush, SyncChatRow, SyncMessageRow } from './chatSync'

export type SyncPushBody =
  | { payload: SyncPayload | SyncEnvelope; chats?: SyncChatPush; baseSeq?: number; storeVersion?: number; exportVersion?: number; chatStore?: boolean; at?: number }
  | { delta?: SyncEnvelope; chats?: SyncChatPush; baseSeq: number; storeVersion?: number; exportVersion?: number; chatStore?: boolean; at?: number }

export type SyncPushResult = {
  updatedAt: number
  backend: string
  seq: number
  /** The delta log is full; this client should compact it with a full push. */
  compact?: boolean
  /** Whether the slot stores conversations (the client's opt-in). */
  chatStore?: boolean
}

export type SyncPullResult = {
  /** Present for a first pull, or when the server compacted past `since`. */
  payload?: SyncPayload | SyncEnvelope
  /** Encrypted settings deltas newer than `since`, oldest first. */
  deltas?: unknown[]
  /** Chat metadata rows changed after `since` (opt-in chat store only). */
  chats?: SyncChatRow[]
  /** Individual message rows changed after `since`. */
  messages?: SyncMessageRow[]
  seq: number
  /** Sequence of the full snapshot that `deltas` sit on top of. */
  baseSeq?: number
  full?: boolean
  /** The page was capped: pull again from `seq` until this is absent. `seq`
   *  is the resume token and never reports past the last row delivered. */
  more?: boolean
  /** Whether the slot stores conversations. Shared slot policy: a device that
   *  never chose one adopts it instead of erasing what another device stored. */
  chatStore?: boolean
  /** Sent when the device is already at `seq`; the response is tiny. */
  upToDate?: boolean
  storeVersion: number
  exportVersion: number
  updatedAt: number
  backend: string
}

type SyncError = Error & { status?: number; code?: string; seq?: number; data?: unknown }

type TimeoutOptions = {
  /** Overrides SYNC_REQUEST_TIMEOUT_MS; tests use a short value. */
  timeoutMs?: number
}

/** Base budget for one request, plus an allowance for the body size: a 1.4 MB
 *  chat chunk on a slow uplink is progress, not a stalled socket. Sized so a
 *  dead connection is noticed within a couple of minutes at worst, while an
 *  ordinary push on a poor link is not cut off. */
export const SYNC_REQUEST_TIMEOUT_MS = 20_000
/** Assumed floor throughput for a transfer, in bytes per second. Below this a
 *  connection is not usable for sync at all. */
export const SYNC_TIMEOUT_BYTES_PER_SEC = 32_000
/** Hard ceiling for one request, whatever its size. */
export const SYNC_REQUEST_TIMEOUT_MAX_MS = 180_000
/** A pull's response size is unknown up front, and a first link (or a device
 *  that was away for a while) can return a whole history: ~4 MB of sealed rows
 *  for 5k chats. It therefore gets the full cap rather than a size-based
 *  budget. The cost of being wrong is a queued write waiting a few minutes. */
export const SYNC_PULL_TIMEOUT_MS = SYNC_REQUEST_TIMEOUT_MAX_MS

/** Time allowed for a push of `bodyBytes`, floored at the base and capped at
 *  the ceiling. Exported so the trade is testable rather than a magic number. */
export function syncRequestTimeout(bodyBytes: number, base = SYNC_REQUEST_TIMEOUT_MS): number {
  const transfer = Math.ceil(Math.max(0, Number(bodyBytes) || 0) / SYNC_TIMEOUT_BYTES_PER_SEC) * 1000
  return Math.min(SYNC_REQUEST_TIMEOUT_MAX_MS, base + transfer)
}

const fail = (status: number, data: Record<string, unknown>, fallback: string): SyncError => {
  const error = Error(String(data?.error || fallback)) as SyncError
  error.status = status
  if (typeof data?.code === 'string') error.code = data.code
  if (typeof data?.seq === 'number') error.seq = data.seq
  error.data = data
  return error
}

/** Abort one request when it overruns. An abort is reported as a timeout, which
 *  the runtime treats as transient; the browser's own AbortError text would say
 *  nothing to the user. */
async function timedRequest(run: (signal: AbortSignal) => Promise<Response>, timeoutMs: number): Promise<Response> {
  const limit = Math.max(1, timeoutMs)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), limit)
  try {
    return await run(controller.signal)
  } catch (error) {
    if ((error as { name?: string } | null)?.name === 'AbortError') {
      const e = Error(`Sync request timed out after ${Math.max(1, Math.round(limit / 1000))} s.`) as SyncError
      e.code = 'timeout'
      throw e
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export async function syncPush(token: string, body: SyncPushBody, options: TimeoutOptions = {}): Promise<SyncPushResult> {
  const payload = JSON.stringify(body)
  // Bytes, not characters: a CJK-heavy chunk is up to 4x its length in UTF-8,
  // and the transport cap the server enforces is in bytes too.
  // The body is sealed base64 plus ASCII ids, so its length is its byte size.
  const bytes = payload.length
  const r = await timedRequest((signal) => fetch('/api/sync/push', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: payload,
    signal,
  }), options.timeoutMs ?? syncRequestTimeout(bytes))
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw fail(r.status, data, `Sync push failed (HTTP ${r.status})`)
  return data as SyncPushResult
}

/** Pull the slot. With `since`, only deltas and rows after that sequence are
 *  returned (or a full snapshot when the server compacted past it). Without
 *  `since`, the complete save is returned for a newly linked device. */
export async function syncPull(token: string, since?: number, options: TimeoutOptions = {}): Promise<SyncPullResult> {
  const query = Number.isFinite(since) && (since as number) > 0 ? `?since=${encodeURIComponent(String(since))}` : ''
  const r = await timedRequest((signal) => fetch(`/api/sync/pull${query}`, {
    headers: { authorization: `Bearer ${token}` },
    signal,
  }), options.timeoutMs ?? SYNC_PULL_TIMEOUT_MS)
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw fail(r.status, data, `Sync pull failed (HTTP ${r.status})`)
  if (!data?.payload && !Array.isArray(data?.deltas) && !Array.isArray(data?.messages) && !Array.isArray(data?.chats) && data?.upToDate !== true) {
    throw Error('Sync slot is empty. Push from the other device first.')
  }
  return data as SyncPullResult
}

export async function syncStatus(options: TimeoutOptions = {}): Promise<{ backend: string; configured: boolean; shared?: boolean }> {
  // Status is a UI nicety: a hung one must not leave the panel on "…" forever.
  const r = await timedRequest((signal) => fetch('/api/sync/status', { signal }), options.timeoutMs ?? 8000)
  return r.json().catch(() => ({ backend: 'memory', configured: false, shared: false }))
}
