/* Optional passphrase vault for the credentials this device keeps.
 *
 * Model keys, search keys, the reader key and the Gist token otherwise sit in
 * plain text inside `byok.v1` (`localStorage`). Anyone who can read that row —
 * a malicious extension with storage access, a copied profile, a device backup
 * — has every provider credential, and rotating them is the only remedy.
 *
 * The vault is opt-in and changes nothing on the wire: keys already never
 * enter the sync envelope (src/storage/syncShaping.ts blanks them), so this is
 * strictly the at-rest copy. When enabled, the persisted payload keeps the
 * credential *fields* but blanks their values, and the real values are sealed
 * with AES-GCM-256 under a PBKDF2-SHA256 key derived from the passphrase
 * (`backupCrypto.ts`, the same audited primitive the encrypted backup uses).
 * A reload starts locked: the app has no keys until the passphrase is entered.
 *
 * What this does not do: while unlocked, a script running on the origin can
 * still read the keys out of memory. The vault raises the cost of a stored
 * profile, not of live script execution (that is SEC-02's CSP).
 */

import { decryptBackup, encryptBackup } from './backupCrypto'

export const VAULT_KEY = 'byok.vault.v1'
/** Shortest passphrase accepted. Below this the PBKDF2 stretching buys nothing
 *  worth the false sense of safety. */
export const VAULT_MIN_PASSPHRASE = 8

export type VaultSecrets = {
  /** Endpoint id -> API key. Keyed by id so reordering the list cannot
   *  reassign someone else's credential. */
  eps: Record<string, string>
  /** Search provider id -> key. */
  search: Record<string, string>
  reader: string
  gist: string
}

type StoreLike = {
  eps?: { id?: unknown; key?: unknown }[]
  search?: { keys?: Record<string, unknown>; readerKey?: unknown }
  gistToken?: unknown
}

const emptySecrets = (): VaultSecrets => ({ eps: {}, search: {}, reader: '', gist: '' })

/* The stored record is read once per module load; every write below updates
 * the cache, so `vaultEnabled()` is a synchronous check that callers on the
 * persistence write path can afford. */
let cachedRecord: string | null | undefined
let armed = false

function readRecord(): string | null {
  try { return localStorage.getItem(VAULT_KEY) } catch { return null }
}

export function vaultRecord(): string | null {
  if (cachedRecord === undefined) cachedRecord = readRecord()
  return cachedRecord
}

/** Whether this device has a vault (and therefore a stripped at-rest copy). */
export const vaultEnabled = (): boolean => vaultRecord() != null

/** Whether the persisted copy must be written with credentials blanked.
 *  Armed from the moment a vault exists: a reload before unlock must not write
 *  the (empty) keys back over the sealed copy in any case. */
export const vaultArmed = (): boolean => armed
armed = vaultEnabled()

/** The in-memory passphrase, kept only while unlocked so a key edit can reseal.
 *  Never persisted; dropping it is what "Lock now" does. */
let livePassphrase = ''

export const vaultUnlocked = (): boolean => livePassphrase.length > 0
export function rememberPassphrase(passphrase: string): void { livePassphrase = passphrase }
export function forgetPassphrase(): void { livePassphrase = '' }

/** Credentials currently held by the live store. */
export function vaultSecretsFrom(state: StoreLike): VaultSecrets {
  const out = emptySecrets()
  for (const ep of Array.isArray(state.eps) ? state.eps : []) {
    const id = typeof ep?.id === 'string' ? ep.id : ''
    const key = typeof ep?.key === 'string' ? ep.key.trim() : ''
    if (id && key) out.eps[id] = key
  }
  for (const [provider, key] of Object.entries(state.search?.keys ?? {})) {
    if (typeof key === 'string' && key) out.search[provider] = key
  }
  out.reader = typeof state.search?.readerKey === 'string' ? state.search.readerKey : ''
  out.gist = typeof state.gistToken === 'string' ? state.gistToken : ''
  return out
}

/** Blank every credential in a serialized persist payload, keeping the shape
 *  (the fields still exist, so the app reads empty keys instead of undefined).
 *  Pure; an unparseable value is returned untouched. */
export function stripVaultSecrets(raw: string): string {
  let parsed: any
  try { parsed = JSON.parse(raw) } catch { return raw }
  const envelope = parsed?.state && typeof parsed.state === 'object'
  const state: Record<string, any> = envelope ? parsed.state : parsed
  if (!state || typeof state !== 'object') return raw
  const next: Record<string, any> = { ...state }
  if (Array.isArray(state.eps)) {
    next.eps = state.eps.map((ep: any) => (ep && typeof ep === 'object' && ep.key ? { ...ep, key: '' } : ep))
  }
  if (state.search && typeof state.search === 'object') {
    const keys = state.search.keys && typeof state.search.keys === 'object'
      ? Object.fromEntries(Object.keys(state.search.keys).map((k) => [k, '']))
      : state.search.keys
    next.search = { ...state.search, keys, readerKey: '' }
  }
  if ('gistToken' in next) next.gistToken = ''
  return JSON.stringify(envelope ? { ...parsed, state: next } : next)
}

/** Seal the given credentials and store the ciphertext. The record itself is
 *  a single JSON row; the plaintext never touches storage. */
export async function sealVault(secrets: VaultSecrets, passphrase: string): Promise<void> {
  if (passphrase.length < VAULT_MIN_PASSPHRASE) throw Error(`Use at least ${VAULT_MIN_PASSPHRASE} characters for the vault passphrase.`)
  const record = await encryptBackup(JSON.stringify(secrets), passphrase)
  localStorage.setItem(VAULT_KEY, record)
  cachedRecord = record
  armed = true
}

/** Decrypt the stored record. Throws a user-facing message on a wrong
 *  passphrase or a damaged record; never partially applies keys. */
export async function openVault(passphrase: string): Promise<VaultSecrets> {
  const record = vaultRecord()
  if (!record) throw Error('There is no key vault on this device.')
  if (!passphrase) throw Error('Enter the vault passphrase.')
  let parsed: any
  try { parsed = JSON.parse(await decryptBackup(record, passphrase)) } catch { throw Error('Wrong passphrase, or the vault record is damaged.') }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.eps !== 'object' || typeof parsed.search !== 'object') {
    throw Error('That vault record is not in a format this build understands.')
  }
  return {
    eps: Object.fromEntries(Object.entries(parsed.eps as Record<string, unknown>).filter(([, v]) => typeof v === 'string')) as Record<string, string>,
    search: Object.fromEntries(Object.entries(parsed.search as Record<string, unknown>).filter(([, v]) => typeof v === 'string')) as Record<string, string>,
    reader: typeof parsed.reader === 'string' ? parsed.reader : '',
    gist: typeof parsed.gist === 'string' ? parsed.gist : '',
  }
}

/** Reseal with the passphrase remembered from the current unlock. Returns
 *  false when locked or when nothing changed, so the caller does not rewrite
 *  storage for an unrelated settings edit. */
let lastSealed = ''
export async function resealVault(secrets: VaultSecrets): Promise<boolean> {
  if (!vaultUnlocked()) return false
  const text = JSON.stringify(secrets)
  if (text === lastSealed) return false
  await sealVault(secrets, livePassphrase)
  lastSealed = text
  return true
}
export function markVaultSealed(secrets: VaultSecrets): void { lastSealed = JSON.stringify(secrets) }

/** Blank the credentials that are already on disk, e.g. right after enabling
 *  the vault. Only the settings row holds them (chat shards never do). */
export function stripStoredSecrets(): void {
  try {
    const raw = localStorage.getItem('byok.v1')
    if (raw != null) localStorage.setItem('byok.v1', stripVaultSecrets(raw))
  } catch { /* quota or blocked storage: the next write still strips */ }
}

/** Delete the vault and stop blanking. The caller must first write the
 *  credentials back from the live store, or they are gone. */
export function removeVault(): void {
  try { localStorage.removeItem(VAULT_KEY) } catch { /* ignore */ }
  cachedRecord = null
  armed = false
  lastSealed = ''
  forgetPassphrase()
}
