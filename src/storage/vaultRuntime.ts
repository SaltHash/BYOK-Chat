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
  armVault, canonicalSecrets, forgetPassphrase, hasCredentials, hasSecrets, markVaultSealed, openVault,
  rememberPassphrase, removeVault, resealVault, sealVault, storedHasCredentials, stripStoredSecrets,
  vaultEnabled, vaultSecretsFrom, vaultUnlocked, type VaultSecrets,
} from './keyVault'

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
  const sandboxConfigs = s.codeRun.sandbox as unknown as Record<string, { key?: string }>
  const sandbox = Object.fromEntries(Object.entries(sandboxConfigs).map(([provider, config]) => [
    provider,
    { ...config, key: nonEmpty(config.key) ? config.key : (secrets.sandbox[provider] ?? '') },
  ])) as unknown as typeof s.codeRun.sandbox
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
 *  keeps working until the next reload; that reload starts locked. */
export async function enableVault(passphrase: string): Promise<void> {
  const secrets = vaultSecretsFrom(useS.getState())
  await sealVault(secrets, passphrase)
  rememberPassphrase(passphrase)
  markVaultSealed(secrets)
  stripStoredSecrets()
  notify()
}

/** Decrypt and restore. Throws on a wrong passphrase, and applies nothing in
 *  that case, so a failed unlock cannot half-fill the settings. If a credential
 *  arrived while locked, it is kept and sealed along with the rest. */
export async function unlockVault(passphrase: string): Promise<void> {
  const opened = await openVault(passphrase)
  rememberPassphrase(passphrase)
  markVaultSealed(opened)
  mergeSecrets(opened)
  notify()
  const merged = vaultSecretsFrom(useS.getState())
  if (canonicalSecrets(merged) !== canonicalSecrets(opened)) {
    await resealVault(merged)
    markVaultSealed(merged)
  }
}

/** Drop every credential from memory and from the live store. The sealed
 *  record stays, so the next unlock restores them. */
export function lockVault(): void {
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
      sandbox: Object.fromEntries(Object.entries(s.codeRun.sandbox as unknown as Record<string, object>).map(([provider, config]) => [provider, { ...config, key: '' }])) as unknown as typeof s.codeRun.sandbox,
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
let sealing = false
function scheduleSeal(): void {
  if (!vaultUnlocked() || sealing) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    if (!vaultUnlocked() || sealing) return
    sealing = true
    void resealVault(vaultSecretsFrom(useS.getState()))
      .catch(() => { /* keep the previous record */ })
      .finally(() => { sealing = false })
  }, SEAL_DEBOUNCE_MS)
}

/** Start watching credential fields. Safe to call once, after hydration, so the
 *  value observed is the restored one and not an empty early state. */
export function startVaultRuntime(): void {
  if (!vaultEnabled()) return
  notify()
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
