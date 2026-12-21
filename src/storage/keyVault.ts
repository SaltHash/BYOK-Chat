/* Optional passphrase vault for the credentials this device keeps.
 *
 * Provider keys, endpoint header blocks (usually `Authorization: Bearer …`),
 * search keys, the reader key, MCP headers and env values, share-owner tokens,
 * sandbox keys and the Gist token otherwise sit in plain text inside `byok.v1`
 * (`localStorage`). Anyone who can read that row — a malicious extension with
 * storage access, a copied profile, a device backup — has every credential,
 * and rotating them is the only remedy.
 *
 * The vault is opt-in and changes nothing on the wire: sync already blanks
 * these fields (src/storage/syncShaping.ts), so this is strictly the at-rest
 * copy. When enabled, the persisted payload keeps the credential *fields* but
 * blanks their values, and the real values are sealed by `vaultKdf.ts` in a
 * self-describing envelope (AES-GCM, with the KDF's hash, iterations, lanes,
 * memory mixing and post-quantum pin recorded and authenticated in its
 * header). The old `backupCrypto` envelope still opens, so records written by
 * earlier builds are not lost; a new or resealed record always uses the new
 * one, whose work factors the reader can raise from Settings. A reload starts
 * locked: the app has no credentials until the passphrase is entered.
 *
 * The cover list is deliberate rather than "every string that looks secret":
 * it is exactly what `syncShaping` refuses to upload, so the two boundaries
 * agree on what a credential is and a new field cannot leak from one of them.
 *
 * What this does not do: while unlocked, a script running on the origin can
 * still read the values out of memory. The vault raises the cost of a stored
 * profile, not of live script execution (that is SEC-02's CSP).
 */

import {
  isVaultEnvelope, normalizeVaultOptions, openVaultEnvelope, sealVaultEnvelope, vaultOptionsOf,
  VAULT_OPTION_DEFAULTS, type VaultOptions,
} from './vaultKdf'

export const VAULT_KEY = 'byok.vault.v1'
/** Mirror of the small persisted main record, kept so a damaged or missing
 *  `byok.v1` row can be recovered at boot without losing settings. */
export const MAIN_BACKUP_KEY = 'byok.v1:backup'
/** Shortest passphrase accepted. Below this the PBKDF2 stretching buys nothing
 *  worth the false sense of safety. */
export const VAULT_MIN_PASSPHRASE = 8

/** One local MCP server's credentials, keyed by server id. */
export type VaultMcp = { env: Record<string, string>; headers: string }

export type VaultSecrets = {
  /** Payload version. v1 (shipped first) had no headers, MCP, share or sandbox
   *  sections; reading one still works, it simply has nothing in them. */
  v: 2
  /** Endpoint id -> API key. */
  eps: Record<string, string>
  /** Endpoint id -> its `Name: value` header block, which often carries a
   *  second credential (`Authorization`, `x-api-key`, a gateway token). */
  headers: Record<string, string>
  /** Search provider id -> key. */
  search: Record<string, string>
  reader: string
  gist: string
  /** MCP server id -> env values and header block. */
  mcps: Record<string, VaultMcp>
  /** Share record id -> its owner token (it can edit or revoke the link). */
  shares: Record<string, string>
  /** Sandbox provider -> key. */
  sandbox: Record<string, string>
}

type StoreLike = {
  eps?: { id?: unknown; key?: unknown; headers?: unknown }[]
  search?: { keys?: Record<string, unknown>; readerKey?: unknown }
  gistToken?: unknown
  mcps?: { id?: unknown; headers?: unknown; env?: Record<string, unknown> }[]
  shares?: { id?: unknown; token?: unknown }[]
  codeRun?: { sandbox?: Record<string, unknown> }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
/** Sandbox providers name their key field differently (E2B uses `apiKey`,
 *  piston/judge0/custom use `key`); both are credentials. */
const SANDBOX_SECRET_FIELDS = ['key', 'apiKey'] as const
const sandboxSecretOf = (config: unknown): string => {
  const cfg = rec(config)
  for (const field of SANDBOX_SECRET_FIELDS) {
    const value = str(cfg[field]).trim()
    if (value) return value
  }
  return ''
}
const strings = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const [k, value] of Object.entries(rec(v))) if (typeof value === 'string' && value) out[k] = value
  return out
}

const emptySecrets = (): VaultSecrets => ({
  v: 2, eps: {}, headers: {}, search: {}, reader: '', gist: '', mcps: {}, shares: {}, sandbox: {},
})

/* Whether this tab has seen a vault. Another tab can create one at any time,
 * and it then holds a stripped copy of the shared `byok.v1` row; this tab must
 * notice before its next persist write or it puts credentials back in plain
 * text. `vaultRecord` therefore re-reads the small record from storage, and
 * `vaultArmed` arms itself when one appears. */
let armed = false
/** Set by armVault(false) while removal writes the plain copy back. */
let explicitOff = false
/** Bumped by removeVault so a seal already in flight cannot write it back. */
let vaultGeneration = 0

function readRecord(): string | null {
  try { return localStorage.getItem(VAULT_KEY) } catch { return null }
}

export const vaultRecord = (): string | null => readRecord()

/** Whether this device has a vault (and therefore a stripped at-rest copy). */
export const vaultEnabled = (): boolean => vaultRecord() != null

/** Whether the persisted copy must be written with credentials blanked.
 *  Armed from the moment a vault exists: a reload before unlock must not write
 *  the (empty) keys back over the sealed copy in any case. */
export function vaultArmed(): boolean {
  if (explicitOff) return false
  if (!armed && readRecord() != null) armed = true
  return armed
}
if (vaultRecord() != null) armed = true

/** Turn blanking on or off without touching the record. Removal uses this to
 *  write the plain copy first and keep the vault if that write fails. */
export function armVault(on: boolean): void { armed = on; explicitOff = !on }

/** The in-memory passphrase, kept only while unlocked so a credential edit can
 *  reseal. Never persisted; dropping it is what "Lock now" does. */
let livePassphrase = ''

/* The work factors the next reseal uses. Opening a record adopts the options it
 * was sealed with, so an edit cannot silently downgrade a vault the reader
 * hardened. A legacy record has no header; the defaults describe exactly what it
 * used, and are what its first reseal upgrades it to. */
let liveOptions: VaultOptions = VAULT_OPTION_DEFAULTS

/** The options stored in the record, or the session's when the record is a
 *  legacy one (or there is no vault yet). Public header only: no passphrase is
 *  needed to show what a vault costs to open. */
export const vaultOptions = (): VaultOptions => vaultOptionsOf(vaultRecord() ?? '') ?? liveOptions

/** Adopt the options a decrypted record declared, so reseals keep them. */
export function rememberVaultOptions(options: VaultOptions): void {
  liveOptions = normalizeVaultOptions(options)
}

export const vaultUnlocked = (): boolean => livePassphrase.length > 0
export function rememberPassphrase(passphrase: string): void { livePassphrase = passphrase }
export function forgetPassphrase(): void { livePassphrase = '' }

/** Credentials currently held by the live store. */
export function vaultSecretsFrom(state: StoreLike): VaultSecrets {
  const out = emptySecrets()
  for (const ep of Array.isArray(state.eps) ? state.eps : []) {
    const id = str(ep?.id)
    if (!id) continue
    const key = str(ep.key).trim()
    if (key) out.eps[id] = key
    const headers = str(ep.headers).trim()
    if (headers) out.headers[id] = headers
  }
  for (const [provider, key] of Object.entries(rec(state.search?.keys))) {
    if (typeof key === 'string' && key) out.search[provider] = key
  }
  out.reader = str(state.search?.readerKey)
  out.gist = str(state.gistToken)
  for (const server of Array.isArray(state.mcps) ? state.mcps : []) {
    const id = str(server?.id)
    if (!id) continue
    const env = strings(server?.env)
    const headers = str(server?.headers)
    if (Object.keys(env).length || headers) out.mcps[id] = { env, headers }
  }
  for (const share of Array.isArray(state.shares) ? state.shares : []) {
    const id = str(share?.id)
    const token = str(share?.token)
    if (id && token) out.shares[id] = token
  }
  for (const [provider, config] of Object.entries(rec(state.codeRun?.sandbox))) {
    const key = sandboxSecretOf(config)
    if (key) out.sandbox[provider] = key
  }
  return out
}

/** Whether a sealed payload has anything in it (used by the removal path, which
 *  must only insist on a write-back when there is something to write). */
export function hasSecrets(secrets: VaultSecrets): boolean {
  return Object.keys(secrets.eps).length > 0 || Object.keys(secrets.headers).length > 0 ||
    Object.keys(secrets.search).length > 0 || !!secrets.reader || !!secrets.gist ||
    Object.keys(secrets.mcps).length > 0 || Object.keys(secrets.shares).length > 0 ||
    Object.keys(secrets.sandbox).length > 0
}

/** Whether the live store holds any credential at all. */
export function hasCredentials(state: StoreLike): boolean {
  const s = vaultSecretsFrom(state)
  return Object.keys(s.eps).length > 0 || Object.keys(s.headers).length > 0 ||
    Object.keys(s.search).length > 0 || !!s.reader || !!s.gist ||
    Object.keys(s.mcps).length > 0 || Object.keys(s.shares).length > 0 ||
    Object.keys(s.sandbox).length > 0
}

/** Blank every credential in a serialized persist payload, keeping the shape
 *  (the fields still exist, so the app reads empty values instead of
 *  undefined). Pure; an unparseable value is returned untouched. */
export function stripVaultSecrets(raw: string): string {
  let parsed: any
  try { parsed = JSON.parse(raw) } catch { return raw }
  const envelope = parsed?.state && typeof parsed.state === 'object'
  const state: Record<string, any> = envelope ? parsed.state : parsed
  if (!state || typeof state !== 'object') return raw
  const next: Record<string, any> = { ...state }
  if (Array.isArray(state.eps)) {
    next.eps = state.eps.map((ep: any) => (ep && typeof ep === 'object' ? { ...ep, key: '', headers: '' } : ep))
  }
  if (state.search && typeof state.search === 'object') {
    const keys = state.search.keys && typeof state.search.keys === 'object'
      ? Object.fromEntries(Object.keys(state.search.keys).map((k) => [k, '']))
      : state.search.keys
    next.search = { ...state.search, keys, readerKey: '' }
  }
  if ('gistToken' in next) next.gistToken = ''
  if (Array.isArray(state.mcps)) {
    next.mcps = state.mcps.map((server: any) => {
      if (!server || typeof server !== 'object') return server
      const env = server.env && typeof server.env === 'object' && !Array.isArray(server.env)
        ? Object.fromEntries(Object.keys(server.env).map((k) => [k, '']))
        : server.env
      return { ...server, headers: '', ...(env ? { env } : {}) }
    })
  }
  if (Array.isArray(state.shares)) {
    next.shares = state.shares.map((share: any) => (share && typeof share === 'object' ? { ...share, token: '' } : share))
  }
  if (state.codeRun && typeof state.codeRun === 'object') {
    const sandbox = rec(state.codeRun.sandbox)
    if (Object.keys(sandbox).length) {
      next.codeRun = {
        ...state.codeRun,
        sandbox: Object.fromEntries(Object.entries(sandbox).map(([provider, config]) => {
          // `sandbox.provider` is a selector string, not a provider config.
          if (!config || typeof config !== 'object' || Array.isArray(config)) return [provider, config]
          const cfg = { ...(config as Record<string, unknown>) }
          for (const field of SANDBOX_SECRET_FIELDS) if (field in cfg) cfg[field] = ''
          return [provider, cfg]
        })),
      }
    }
  }
  return JSON.stringify(envelope ? { ...parsed, state: next } : next)
}

/** One canonical string for two payloads, so a reordered endpoint list does not
 *  look like a change and trigger a pointless (expensive) reseal. */
export function canonicalSecrets(secrets: VaultSecrets): string {
  const sorted = (o: Record<string, unknown>) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]))
  return JSON.stringify({
    v: secrets.v,
    eps: sorted(secrets.eps), headers: sorted(secrets.headers), search: sorted(secrets.search),
    reader: secrets.reader, gist: secrets.gist,
    mcps: sorted(Object.fromEntries(Object.entries(secrets.mcps).map(([id, m]) => [id, { env: sorted(m.env), headers: m.headers }]))),
    shares: sorted(secrets.shares), sandbox: sorted(secrets.sandbox),
  })
}

/** Seal the given credentials and store the ciphertext. The record itself is
 *  a single JSON row; the plaintext never touches storage. `options` defaults
 *  to the ones the current vault was opened with, so an edited credential
 *  keeps the reader's chosen work factors. */
export async function sealVault(secrets: VaultSecrets, passphrase: string, options: VaultOptions = liveOptions): Promise<void> {
  if (passphrase.length < VAULT_MIN_PASSPHRASE) throw Error(`Use at least ${VAULT_MIN_PASSPHRASE} characters for the vault passphrase.`)
  const o = normalizeVaultOptions(options)
  const gen = vaultGeneration
  const record = await sealVaultEnvelope(JSON.stringify(secrets), passphrase, o)
  if (gen !== vaultGeneration) throw Error('The vault was removed while it was being saved.')
  localStorage.setItem(VAULT_KEY, record)
  armed = true
  explicitOff = false
  liveOptions = o
}

/** Decrypt the stored record, and report the work factors it carries so the
 *  session can reseal with them. Throws a user-facing message on a wrong
 *  passphrase or a damaged record; never partially applies anything. */
export async function openVault(passphrase: string): Promise<{ secrets: VaultSecrets; options: VaultOptions }> {
  const record = vaultRecord()
  if (!record) throw Error('There is no key vault on this device.')
  if (!passphrase) throw Error('Enter the vault passphrase.')
  let parsed: any
  let options = VAULT_OPTION_DEFAULTS
  if (isVaultEnvelope(record)) {
    try {
      const opened = await openVaultEnvelope(record, passphrase)
      parsed = JSON.parse(opened.plaintext)
      options = opened.options
    } catch { throw Error('Wrong passphrase, or the vault record is damaged.') }
  } else {
    // A record from an earlier build: PBKDF2-SHA256 at 250,000, AES-256-GCM.
    try {
      const { decryptBackup } = await import('./backupCrypto')
      parsed = JSON.parse(await decryptBackup(record, passphrase))
    } catch { throw Error('Wrong passphrase, or the vault record is damaged.') }
  }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.eps !== 'object' || typeof parsed.search !== 'object') {
    throw Error('That vault record is not in a format this build understands.')
  }
  const mcps: Record<string, VaultMcp> = {}
  for (const [id, server] of Object.entries(rec(parsed.mcps))) {
    const env = strings(rec(server).env)
    const headers = str(rec(server).headers)
    if (Object.keys(env).length || headers) mcps[id] = { env, headers }
  }
  return {
    options,
    secrets: {
      v: 2,
      eps: strings(parsed.eps),
      headers: strings(parsed.headers),
      search: strings(parsed.search),
      reader: str(parsed.reader),
      gist: str(parsed.gist),
      mcps,
      shares: strings(parsed.shares),
      sandbox: strings(parsed.sandbox),
    },
  }
}

/** Reseal with the passphrase remembered from the current unlock. Returns
 *  false when locked or when nothing changed, so an unrelated settings edit
 *  does not rewrite the record. */
let lastSealed = ''
export async function resealVault(secrets: VaultSecrets): Promise<boolean> {
  if (!vaultUnlocked()) return false
  const text = canonicalSecrets(secrets)
  if (text === lastSealed) return false
  await sealVault(secrets, livePassphrase)
  lastSealed = text
  return true
}
/** Re-encrypt with the passphrase from the current unlock and new work factors.
 *  Used by Settings → Key vault → Security. `sealVault` writes the new record
 *  before it changes the in-memory account of it, so a failed write throws and
 *  leaves the previous record in place. */
export async function resealVaultWith(secrets: VaultSecrets, options: VaultOptions): Promise<void> {
  if (!vaultUnlocked()) throw Error('Unlock the vault before changing its security settings.')
  await sealVault(secrets, livePassphrase, options)
  lastSealed = canonicalSecrets(secrets)
}
export function markVaultSealed(secrets: VaultSecrets): void { lastSealed = canonicalSecrets(secrets) }

/** Capture everything a reseal needs now, so it can run after the vault is
 *  locked (locking forgets the passphrase synchronously). */
export function captureReseal(secrets: VaultSecrets): (() => Promise<void>) | null {
  if (!vaultUnlocked()) return null
  const passphrase = livePassphrase
  const text = canonicalSecrets(secrets)
  return async () => {
    if (text === lastSealed) return
    await sealVault(secrets, passphrase)
    lastSealed = text
  }
}

/** Read the persisted settings row and report whether it holds a credential.
 *  Used by the removal path to prove the write-back landed. */
export function storedHasCredentials(): boolean {
  try {
    const raw = localStorage.getItem('byok.v1')
    if (!raw) return false
    const parsed: any = JSON.parse(raw)
    return hasCredentials(parsed?.state && typeof parsed.state === 'object' ? parsed.state : parsed)
  } catch { return false }
}

/** Blank the credentials that are already on disk, e.g. right after enabling
 *  the vault. Only the settings row holds them (chat shards never do). */
export function stripStoredSecrets(): void {
  try {
    for (const key of ['byok.v1', MAIN_BACKUP_KEY]) {
      const raw = localStorage.getItem(key)
      if (raw != null) localStorage.setItem(key, stripVaultSecrets(raw))
    }
  } catch { /* quota or blocked storage: the next write still strips */ }
}

/** Delete the vault and stop blanking. The caller must have written the
 *  credentials back first (`vaultRuntime.disableVault` proves it did), or they
 *  are gone. */
export function removeVault(): void {
  vaultGeneration++
  try { localStorage.removeItem(VAULT_KEY) } catch { /* ignore */ }
  armed = false
  explicitOff = false
  lastSealed = ''
  liveOptions = VAULT_OPTION_DEFAULTS
  forgetPassphrase()
}
