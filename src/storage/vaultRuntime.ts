/* Store glue for the optional key vault (see keyVault.ts).
 *
 * The vault itself is storage-only and knows nothing about the app state; this
 * module is the one place that moves credentials between the sealed record and
 * the live store, and it reseals when a credential field changes.
 *
 * Kept out of store.ts so the store has no dependency on the vault, and out of
 * keyVault.ts so that module stays importable from persistence.ts without a
 * cycle.
 */

import { useS } from '../store'
import {
  forgetPassphrase, markVaultSealed, openVault, rememberPassphrase, removeVault,
  resealVault, sealVault, stripStoredSecrets, vaultEnabled, vaultSecretsFrom, vaultUnlocked,
} from './keyVault'

const SEAL_DEBOUNCE_MS = 600

export type VaultStatus = { enabled: boolean; unlocked: boolean }
export const vaultStatus = (): VaultStatus => ({ enabled: vaultEnabled(), unlocked: vaultUnlocked() })

/** Put decrypted credentials back into the live store. Endpoints are matched
 *  by id: an endpoint created while locked simply keeps its empty key. */
function applySecrets(secrets: ReturnType<typeof vaultSecretsFrom>): void {
  const s = useS.getState()
  s.patch({
    eps: s.eps.map((ep) => (secrets.eps[ep.id] ? { ...ep, key: secrets.eps[ep.id] } : ep)),
    search: {
      ...s.search,
      keys: { ...s.search.keys, ...secrets.search } as typeof s.search.keys,
      ...(secrets.reader ? { readerKey: secrets.reader } : {}),
    },
    ...(secrets.gist ? { gistToken: secrets.gist } : {}),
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
}

/** Decrypt and restore. Throws on a wrong passphrase, and applies nothing in
 *  that case, so a failed unlock cannot half-fill the settings. */
export async function unlockVault(passphrase: string): Promise<void> {
  const secrets = await openVault(passphrase)
  rememberPassphrase(passphrase)
  markVaultSealed(secrets)
  applySecrets(secrets)
}

/** Drop the credentials from memory and from the live store. The sealed
 *  record stays, so the next unlock restores them. */
export function lockVault(): void {
  forgetPassphrase()
  const s = useS.getState()
  const keys = { ...s.search.keys }
  for (const provider of Object.keys(keys) as (keyof typeof keys)[]) keys[provider] = ''
  s.patch({
    eps: s.eps.map((ep) => (ep.key ? { ...ep, key: '' } : ep)),
    search: { ...s.search, keys, readerKey: '' },
    ...(s.gistToken ? { gistToken: '' } : {}),
  })
}

/** Remove the vault permanently. Only while unlocked, because the plaintext
 *  has to be written back to storage first; a locked vault has no keys in
 *  memory to restore. */
export function disableVault(): void {
  if (!vaultUnlocked()) throw Error('Unlock the vault before removing it, so the keys can be kept.')
  removeVault()
  // Unarmed now: re-serialize the live state so the credentials return to the
  // persisted copy they came from.
  useS.setState({})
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

/** Start watching credential fields. Safe to call once, after hydration, so
 *  the value observed is the restored one and not an empty early state. */
export function startVaultRuntime(): void {
  if (!vaultEnabled()) return
  useS.subscribe((s, prev) => {
    if (s.eps === prev.eps && s.search === prev.search && s.gistToken === prev.gistToken) return
    scheduleSeal()
  })
}
