/* Token-based sync: one super-long shared token links two devices.
 * Token format: `byok1-<id>-<secret>` where id = 12 random bytes, secret =
 * 32 random bytes (base64url, no padding). The id is the DB row key; the
 * secret authenticates (server stores only sha256(secret)). The full token
 * is the only thing the user ever copies.
 * Payloads are versioned ({ v, storeVersion }) for backwards compatibility. */

import { decryptSecret, encryptSecret } from './backupCrypto'
import { utf8Bytes } from './bytes'

export const SYNC_TOKEN_PREFIX = 'byok1'
export const SYNC_EXPORT_VERSION = 4
export const SYNC_MIN_COMPAT_STORE = 11

export function b64url(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000) as unknown as number[])
  }
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function b64urlToBytes(s: string): Uint8Array {
  const norm = s.replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(norm + '='.repeat((4 - (norm.length % 4)) % 4))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function generateSyncToken(): string {
  const id = b64url(crypto.getRandomValues(new Uint8Array(12)))
  const secret = b64url(crypto.getRandomValues(new Uint8Array(32)))
  return `${SYNC_TOKEN_PREFIX}-${id}-${secret}`
}

/* Display form for a sync token: everything from three characters after the
 * first hyphen up to three characters before the end becomes asterisks, so the
 * header still reads `byok1-abc****************…xyz` without ever putting the
 * full secret on screen. The real token is only kept in the copy button. */
export function maskSyncToken(token: string): string {
  const t = String(token || '')
  const h = t.indexOf('-')
  if (h < 0) return t
  const start = h + 4
  const end = t.length - 3
  if (end <= start) return t
  return t.slice(0, start) + '*'.repeat(end - start) + t.slice(end)
}

export function parseSyncToken(token: string): { id: string; secret: string } {
  const t = String(token || '').trim()
  const m = new RegExp(`^${SYNC_TOKEN_PREFIX}-([A-Za-z0-9_-]{16})-([A-Za-z0-9_-]{40,50})$`).exec(t)
  if (!m) throw Error('That sync token is invalid. Generate a new one on the other device and copy it exactly.')
  return { id: m[1], secret: m[2] }
}

export type SyncPayload = {
  v: number
  storeVersion: number
  updatedAt: number
  settings: Record<string, unknown>
  chats: unknown
  workspaces: unknown
  selectedRevision: unknown
  encrypted?: boolean
}

export function buildSyncPayload(input: { storeVersion: number; settings: Record<string, unknown>; chats: unknown; workspaces: unknown; selectedRevision: unknown }): SyncPayload {
  return { v: SYNC_EXPORT_VERSION, storeVersion: input.storeVersion, updatedAt: Date.now(), settings: input.settings, chats: input.chats, workspaces: input.workspaces, selectedRevision: input.selectedRevision }
}

/* Backwards-compat check for an incoming payload vs this client's store
 * version. Never throws; callers surface `warning` when present. */
export function checkSyncCompat(payload: Pick<SyncPayload, 'v' | 'storeVersion'>, currentStoreVersion: number): { ok: boolean; warning: string } {
  if (typeof payload?.v !== 'number' || typeof payload?.storeVersion !== 'number') {
    return { ok: false, warning: 'That sync data is corrupt (missing version).' }
  }
  if (payload.v > SYNC_EXPORT_VERSION) return { ok: false, warning: `That sync data uses export v${payload.v}; this app reads v${SYNC_EXPORT_VERSION}. Update this device first.` }
  if (payload.storeVersion > currentStoreVersion) {
    return { ok: true, warning: `Made by a newer app (store v${payload.storeVersion} vs v${currentStoreVersion}). Settings will merge; unknown fields are ignored.` }
  }
  if (payload.storeVersion < SYNC_MIN_COMPAT_STORE) {
    return { ok: true, warning: `Made by a very old app (store v${payload.storeVersion}). It will be migrated automatically.` }
  }
  return { ok: true, warning: '' }
}

/* ---- end-to-end payload encryption ----
 *
 * The payload is encrypted on the device with the sync token itself
 * (AES-GCM-256 + PBKDF2-SHA256 via backupCrypto): the server stores an opaque
 * envelope, so even a database leak reveals no settings, chats or API keys,
 * while any device holding the token can read the slot. Plain objects pushed
 * by older builds are still accepted on pull. */
export type SyncEnvelope = { encrypted: string }

/* Worker/Node hosts cap request bodies at 8 MB. The envelope is base64 of the
 * ciphertext, so the sealed string is what has to fit — not the plaintext.
 * Since the payload is compressed before it is sealed, a history several times
 * larger than the old 5.7 MB plaintext cap can now sync, so the check measures
 * the envelope it is about to upload instead of guessing from the JSON length.
 *
 * The cap is deliberately below the transport limit: a full push carries the
 * snapshot *and* the first chat chunk in one body (`pushFull`), so the snapshot
 * must leave room for it or the request dies as a 413 after all the work. */
export const SYNC_ENVELOPE_MAX_CHARS = 5_300_000
/** Worst-case wire size of one chat chunk. Two different bounds feed it: a group
 *  of ops is capped at `CHAT_PUSH_MAX_BYTES` (1.4 M UTF-8 bytes), which seals to
 *  ~1.87 M; a single message is capped at 600 k characters by the shaper, which
 *  is up to 1.8 M UTF-8 bytes and ~2.4 M sealed. 2.6 M covers both. Keep in step
 *  with `src/storage/chatSync.ts` and `src/storage/lean.ts`. */
export const SYNC_CHAT_CHUNK_RESERVE = 2_600_000
/** Fail fast instead of JSON-stringifying and compressing an absurd local store.
 *  Chosen so the worst realistic case (text compressing ~3x) still lands under
 *  the transport cap; it is a safety bound, not the user-facing limit. */
export const SYNC_PLAINTEXT_HARD_MAX = 24_000_000

const SYNC_LIMIT_MB = (SYNC_ENVELOPE_MAX_CHARS / 1e6).toFixed(1)

async function sealForSync(json: string, token: string, purpose: 'payload' | 'delta', what: 'data' | 'change'): Promise<SyncEnvelope> {
  // UTF-16 length × 3 bounds the UTF-8 size; only encode when it might be over.
  const bytes = json.length * 3 <= SYNC_PLAINTEXT_HARD_MAX ? json.length : utf8Bytes(json)
  if (bytes > SYNC_PLAINTEXT_HARD_MAX) {
    throw Error(`This sync ${what} is too large to prepare (${(bytes / 1e6).toFixed(1)} MB; the limit is about ${(SYNC_PLAINTEXT_HARD_MAX / 1e6).toFixed(0)} MB before compression). Trim chats, or export a file backup instead.`)
  }
  const encrypted = await encryptSecret(json, token, purpose)
  if (encrypted.length > SYNC_ENVELOPE_MAX_CHARS) {
    throw Error(`This sync ${what} is too large to store (${(encrypted.length / 1e6).toFixed(1)} MB sealed; the limit is about ${SYNC_LIMIT_MB} MB). Trim chats, or export a file backup instead.`)
  }
  return { encrypted }
}

export async function encryptSyncPayload(payload: SyncPayload, token: string): Promise<SyncEnvelope> {
  return sealForSync(JSON.stringify(payload), token, 'payload', 'data')
}

/* Deltas use the same token-derived envelope as the full snapshot, one
 * envelope per push. The server only ever sees ciphertext, so a pull since a
 * sequence can hand back exactly the envelopes that device missed. */
export async function encryptSyncDelta(delta: unknown, token: string): Promise<SyncEnvelope> {
  return sealForSync(JSON.stringify(delta), token, 'delta', 'change')
}

export async function decryptSyncDelta(body: unknown, token: string): Promise<unknown> {
  if (body && typeof body === 'object' && typeof (body as SyncEnvelope).encrypted === 'string') {
    try { return JSON.parse(await decryptSecret((body as SyncEnvelope).encrypted, token, 'delta')) as unknown }
    catch (error) {
      // A record that authenticates but is not JSON must not surface as a raw
      // parser error: it is the same class of failure as a corrupt envelope.
      if (error instanceof SyntaxError) throw Error('That sync change is corrupt.')
      throw error
    }
  }
  if (body && typeof body === 'object') return body
  throw Error('That sync delta is not usable.')
}

export async function decryptSyncPayload(body: unknown, token: string): Promise<SyncPayload> {
  if (body && typeof body === 'object' && typeof (body as SyncEnvelope).encrypted === 'string') {
    try { return JSON.parse(await decryptSecret((body as SyncEnvelope).encrypted, token, 'payload')) as SyncPayload }
    catch (error) {
      if (error instanceof SyntaxError) throw Error('That sync slot is corrupt.')
      throw error
    }
  }
  // Legacy plaintext payload from a device running an older build.
  if (body && typeof body === 'object') return body as SyncPayload
  throw Error('That sync slot does not contain a usable payload.')
}

/** Seal one chat message (or chat metadata) for the per-message store. The
 *  server sees only this envelope, so per-message rows keep the same
 *  end-to-end guarantee as the settings snapshot. */
export async function encryptChatPart(value: unknown, token: string, purpose: 'message' | 'chat'): Promise<SyncEnvelope> {
  return { encrypted: await encryptSecret(JSON.stringify(value ?? null), token, purpose) }
}

export async function decryptChatPart(body: unknown, token: string, purpose: 'message' | 'chat'): Promise<unknown> {
  if (body && typeof body === 'object' && typeof (body as SyncEnvelope).encrypted === 'string') {
    try { return JSON.parse(await decryptSecret((body as SyncEnvelope).encrypted, token, purpose)) as unknown }
    catch (error) {
      if (error instanceof SyntaxError) throw Error('That synced message is corrupt.')
      throw error
    }
  }
  if (body && typeof body === 'object') return body
  return null
}
