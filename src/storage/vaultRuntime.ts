/* Store glue for the optional key vault (see keyVault.ts).
 *
 * The vault itself is storage-only and knows nothing about the app state; this
 * module is the one place that moves credentials between the sealed record and
 * the live store, reseals when a credential changes, and refuses to let a
 * credential land in plain storage.
 *
 * Kept out of store.ts so the store has no dependency on the vault, and out of
 * keyVault.ts so that module stays importable from persistence.ts without a
 * cycle.
 */

import { useSyncExternalStore } from 'react'
import { useS } from '../store'
import { persistStorage } from '../persistence'
import {
  armVault, canonicalSecrets, captureReseal, forgetPassphrase, hasCredentials, hasSecrets, markVaultSealed, openVault,
  rememberPassphrase, rememberVaultOptions, removeVault, resealVault, resealVaultWith, sealVault,
  storedHasCredentials, stripStoredSecrets, vaultEnabled, vaultSecretsFrom, vaultUnlocked, type VaultSecrets,
} from './keyVault'
import type { VaultOptions } from './vaultKdf'

const SEAL_DEBOUNCE_MS = 600

export type VaultStatus = { enabled: boolean; unlocked: boolean }
export const vaultStatus = (): VaultStatus => ({ enabled: vaultEnabled(), unlocked: vaultUnlocked() })

/** A vault that exists but has not been unlocked this session. Every
 *  credential field is read-only in this state: a value typed now cannot be
 *  sealed (no passphrase-derived key) and is not written in plain text either,
 *  so accepting it would quietly lose it on the next reload. */
export const vaultLocked = (): boolean => vaultEnabled() && !vaultUnlocked()

const listeners = new Set<() => void>()
function notify(): void { for (const listener of listeners) listener() }
export function subscribeVault(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
/** Re-render a component when the vault is enabled, unlocked, locked or
 *  removed. The vault state is module state, not store state. */
export const useVaultLocked = (): boolean => useSyncExternalStore(subscribeVault, vaultLocked, () => false)

const nonEmpty = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** Put decrypted credentials back into the live store.
 *
 *  A value already in memory wins over the sealed one: if a credential got into
 *  the store while the vault was locked (a config import, a console call), the
 *  user typed or imported it on purpose and it must not be silently replaced by
 *  the older sealed value. Whatever ends up here is resealed by `unlockVault`.
 */
function mergeSecrets(secrets: VaultSecrets): void {
  const s = useS.getState()
  const keys = { ...s.search.keys }
  for (const [provider, key] of Object.entries(secrets.search)) {
    if (!keys[provider as keyof typeof keys]) keys[provider as keyof typeof keys] = key
  }
  const mcps = s.mcps.map((server) => {
    const sealed = secrets.mcps[server.id]
    if (!sealed) return server
    const env: Record<string, string> = { ...sealed.env }
    for (const [name, value] of Object.entries(server.env ?? {})) if (nonEmpty(value)) env[name] = value
    return {
      ...server,
      headers: nonEmpty(server.headers) ? server.headers : sealed.headers,
      ...(Object.keys(env).length ? { env } : {}),
    }
  })
  const sandboxConfigs = s.codeRun.sandbox as unknown as Record<string, unknown>
  const sandbox = Object.fromEntries(Object.entries(sandboxConfigs).map(([provider, config]) => {
    // `sandbox.provider` is a selector string, not a provider config.
    if (!config || typeof config !== 'object' || Array.isArray(config)) return [provider, config]
    const cfg = config as Record<string, unknown>
    // E2B stores its key as `apiKey`; the other providers use `key`.
    const field = 'apiKey' in cfg && !('key' in cfg) ? 'apiKey' : 'key'
    const current = nonEmpty(cfg[field])
    return [provider, { ...cfg, [field]: current ? cfg[field] : (secrets.sandbox[provider] ?? '') }]
  })) as unknown as typeof s.codeRun.sandbox
  s.patch({
    eps: s.eps.map((ep) => {
      const key = nonEmpty(ep.key) ? ep.key : (secrets.eps[ep.id] ?? '')
      const headers = nonEmpty(ep.headers) ? (ep.headers as string) : (secrets.headers[ep.id] ?? '')
      return key === ep.key && headers === (ep.headers ?? '') ? ep : { ...ep, key, headers }
    }),
    search: {
      ...s.search,
      keys: keys as typeof s.search.keys,
      ...(secrets.reader && !nonEmpty(s.search.readerKey) ? { readerKey: secrets.reader } : {}),
    },
    ...(secrets.gist && !nonEmpty(s.gistToken) ? { gistToken: secrets.gist } : {}),
    mcps,
    shares: s.shares.map((share) => (secrets.shares[share.id] && !nonEmpty(share.token) ? { ...share, token: secrets.shares[share.id] } : share)),
    codeRun: { ...s.codeRun, sandbox },
  })
}

/** Turn the vault on for this device: seal what is in memory, then blank the
 *  copy already on disk. The plaintext stays in the live store, so the app
 *  keeps working until the next reload; that reload starts locked. The options
 *  are normalized by the vault, so even a caller that skips the UI's clamping
 *  cannot ask for unbounded work. */
export async function enableVault(passphrase: string, options: VaultOptions): Promise<void> {
  const secrets = vaultSecretsFrom(useS.getState())
  await sealVault(secrets, passphrase, options)
  rememberPassphrase(passphrase)
  rememberVaultOptions(options)
  markVaultSealed(secrets)
  stripStoredSecrets()
  notify()
  /* Start watching for credential edits now, not at the next boot: a key
   * entered right after this call would otherwise never be resealed and would
   * be gone at the next reload. `startVaultRuntime` is idempotent. */
  startVaultRuntime()
}

/** Decrypt and restore. Throws on a wrong passphrase, and applies nothing in
 *  that case, so a failed unlock cannot half-fill the settings. If a credential
 *  arrived while locked, it is kept and sealed along with the rest. */
export async function unlockVault(passphrase: string): Promise<void> {
  const { secrets, options } = await openVault(passphrase)
  rememberPassphrase(passphrase)
  // Keep the reader's work factors for every later reseal of this record.
  rememberVaultOptions(options)
  markVaultSealed(secrets)
  mergeSecrets(secrets)
  notify()
  const merged = vaultSecretsFrom(useS.getState())
  if (canonicalSecrets(merged) !== canonicalSecrets(secrets)) {
    await resealVault(merged)
    markVaultSealed(merged)
  }
}

/** Change the vault's work factors without locking it, re-encrypting the
 *  credentials currently in the store. Only while unlocked: a new envelope
 *  needs the passphrase-derived key, and the plaintext has to be re-read from
 *  memory. Values are normalized inside the vault, so an absurd number can
 *  never reach the KDF. */
export async function changeVaultSecurity(options: VaultOptions): Promise<void> {
  if (!vaultUnlocked()) throw Error('Unlock the vault before changing its security settings.')
  /* A credential edit may have a reseal pending or already in flight with the
   * old options. Cancel the timer, let any running seal land, and block new
   * ones while this write happens, so the new record cannot be overwritten by
   * an older seal finishing late. */
  if (timer) { clearTimeout(timer); timer = null }
  changing = true
  try {
    if (sealTask) await sealTask
    const secrets = vaultSecretsFrom(useS.getState())
    await resealVaultWith(secrets, options)
    markVaultSealed(secrets)
  } finally {
    changing = false
    // An edit made during the change still needs a seal of its own.
    scheduleSeal()
  }
  notify()
}

/** Drop every credential from memory and from the live store. The sealed
 *  record stays, so the next unlock restores them. */
export function lockVault(): void {
  // An edit made in the last moment may still sit inside the reseal debounce;
  // sealing it has to happen before the passphrase is forgotten, or the edit
  // is lost at the next reload even though the reader saw it accepted.
  flushPendingSeal()
  forgetPassphrase()
  const s = useS.getState()
  const keys = { ...s.search.keys }
  for (const provider of Object.keys(keys) as (keyof typeof keys)[]) keys[provider] = ''
  s.patch({
    eps: s.eps.map((ep) => ({ ...ep, key: '', headers: '' })),
    search: { ...s.search, keys, readerKey: '' },
    ...(s.gistToken ? { gistToken: '' } : {}),
    mcps: s.mcps.map((server) => {
      if (!server.headers && !server.env) return server
      const env = server.env ? Object.fromEntries(Object.keys(server.env).map((name) => [name, ''])) : undefined
      return { ...server, headers: '', ...(env ? { env } : {}) }
    }),
    shares: s.shares.map((share) => (share.token ? { ...share, token: '' } : share)),
    codeRun: {
      ...s.codeRun,
      sandbox: Object.fromEntries(Object.entries(s.codeRun.sandbox as unknown as Record<string, unknown>).map(([provider, config]) => {
        if (!config || typeof config !== 'object' || Array.isArray(config)) return [provider, config]
        const cfg = { ...(config as Record<string, unknown>) }
        if ('key' in cfg) cfg.key = ''
        if ('apiKey' in cfg) cfg.apiKey = ''
        return [provider, cfg]
      })) as unknown as typeof s.codeRun.sandbox,
    },
  })
  notify()
}

/** Remove the vault permanently. Only while unlocked, because the plaintext has
 *  to be written back first.
 *
 *  Order matters: stop blanking, force a settings write, and read it back. Only
 *  when the plain copy is really on disk is the sealed record deleted; a failed
 *  write leaves the vault in place, so nothing is lost. */
export function disableVault(): void {
  if (!vaultUnlocked()) throw Error('Unlock the vault before removing it, so the keys can be kept.')
  const live = vaultSecretsFrom(useS.getState())
  armVault(false)
  // A new state object makes zustand persist serialize the current credentials,
  // and `flush` lands any deferred write before the read-back below.
  useS.setState({})
  persistStorage.flush()
  if (hasSecrets(live) && !storedHasCredentials()) {
    armVault(true)
    throw Error('Could not write the keys back to browser storage, so the vault was kept. Free some space or check storage permissions, then try again.')
  }
  removeVault()
  notify()
}

/** Tell the user once when a credential arrives while the vault is locked. The
 *  value is held in memory and sealed at the next unlock; the notice is what
 *  keeps that from being invisible. */
let warnedLocked = false
function warnLockedCredential(): void {
  if (warnedLocked) return
  warnedLocked = true
  useS.getState().patch({
    notice: { t: 'A credential was added while the key vault is locked. It is held in memory only and will be sealed when you unlock the vault.' },
  })
}

/** Reseal credential edits made while unlocked. Best-effort: a failed write
 *  keeps the previous record, which still holds the last successful set. */
let timer: ReturnType<typeof setTimeout> | null = null
/** The seal in flight, if any. Edits and security changes are serialized
 *  through it so an older record cannot land after a newer one. */
let sealTask: Promise<void> | null = null
/** True while the record is being re-sealed with new options. */
let changing = false
/** An edit arrived while a seal was running. It has to be sealed once that
 *  seal finishes: the plaintext copy on disk is already blanked, so an edit
 *  that is never sealed is gone at the next reload. */
let editWhileSealing = false
function sealNow(): Promise<void> {
  if (sealTask) return sealTask
  const task = resealVault(vaultSecretsFrom(useS.getState()))
    .then(() => undefined)
    .catch(() => { /* keep the previous record */ })
    .finally(() => {
      // A flush may have chained a newer seal behind this one; do not drop it.
      if (sealTask === task) sealTask = null
      if (editWhileSealing) { editWhileSealing = false; scheduleSeal() }
    })
  sealTask = task
  return task
}
/** Seal an edit that is still inside the debounce window (locking or removing
 *  the vault forgets what the seal needs). The credentials are read before the
 *  caller clears the store. */
function flushPendingSeal(): void {
  const hadTimer = timer !== null
  if (timer) { clearTimeout(timer); timer = null }
  if (!vaultUnlocked()) return
  if (!sealTask) { void sealNow(); return }
  // A seal with older values is running: seal the newer edit after it, with
  // the passphrase captured before the caller forgets it.
  if (!hadTimer && !editWhileSealing) return
  editWhileSealing = false
  const run = captureReseal(vaultSecretsFrom(useS.getState()))
  if (!run) return
  const task: Promise<void> = sealTask
    .then(run)
    .catch(() => { /* keep the previous record */ })
    .finally(() => { if (sealTask === task) sealTask = null })
  sealTask = task
}
function scheduleSeal(): void {
  if (!vaultUnlocked() || changing) return
  if (sealTask) { editWhileSealing = true; return }
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    if (!vaultUnlocked() || changing) return
    if (sealTask) { editWhileSealing = true; return }
    void sealNow()
  }, SEAL_DEBOUNCE_MS)
}

/** Start watching credential fields. Idempotent: `main.tsx` calls it after
 *  hydration (so the value observed is the restored one, not an empty early
 *  state), and enabling a vault mid-session calls it again once the record
 *  exists. */
let watching = false
export function startVaultRuntime(): void {
  if (!vaultEnabled()) return
  notify()
  if (watching) return
  watching = true
  useS.subscribe((s, prev) => {
    if (s.eps === prev.eps && s.search === prev.search && s.gistToken === prev.gistToken &&
      s.mcps === prev.mcps && s.shares === prev.shares && s.codeRun === prev.codeRun) return
    if (vaultLocked()) {
      if (hasCredentials(s) && !hasCredentials(prev)) warnLockedCredential()
      return
    }
    scheduleSeal()
  })
}
