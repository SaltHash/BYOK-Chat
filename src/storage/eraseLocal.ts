/* Complete local erase for the "Erase everything" action.
 *
 * The persisted store only owns `byok.v1` and its chat shards. Other app rows
 * live under separate keys in the same browser storage: the permanent usage
 * ledger, full copies of unresolved sync conflicts, the sealed vault record,
 * sync flags and the model-discovery cache. A partial clear leaves chat text,
 * titles, usage history and credential material behind, so this sweep removes
 * every key the app owns and leaves other apps' keys alone. */

export type LocalStorageLike = Pick<Storage, 'length' | 'key' | 'removeItem'>

/** Whether a browser-storage key is written by this app. All app keys use
 *  either the `byok.` or `byok:` prefix (`byok.v1` and its `:chat:`,
 *  `:usage`, `:backup` rows all match). */
export const isAppStorageKey = (key: string): boolean =>
  key.startsWith('byok.') || key.startsWith('byok:')

/** Remove every local app key and return the keys removed. Collects keys
 *  before deleting because removing one shifts the remaining indexes. Never
 *  throws when storage is blocked or a single key cannot be removed. */
export function eraseLocalAppStorage(storage: LocalStorageLike | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): string[] {
  if (!storage) return []
  const keys: string[] = []
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)
      if (key && isAppStorageKey(key)) keys.push(key)
    }
  } catch { return [] }
  const removed: string[] = []
  for (const key of keys) {
    try { storage.removeItem(key); removed.push(key) } catch { /* try the remaining keys */ }
  }
  return removed
}
