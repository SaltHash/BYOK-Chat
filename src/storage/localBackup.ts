/* Local scheduled backups.
 *
 * This is the safety net for "my browser storage was cleared": one rolling
 * snapshot of everything that is hard to recreate (settings, endpoints without
 * their keys, prompts, projects and chats) is written to IndexedDB on this
 * device once a day. It never contacts the sync server, never contains API or
 * search keys, and never includes attachment bytes (those already live in the
 * durable blob store and are not part of a config snapshot).
 *
 * The scheduler is intentionally lazy: `maybeRunDailyBackup` is called on boot
 * and on becoming visible, and does nothing until a full day has passed.
 */

import { buildExportPayload } from '../configIO'
import { normSearch } from '../store'
import { normSkills } from '../skills'
import { useS } from '../store'
import { pruneChatForPersist } from '../persistence'
import { durableDeleteBackup, durableGetBackup, durableListBackups, durablePutBackup, type StoredBackup } from './durable'

export const BACKUP_AUTO_KEY = 'byok.backup.auto'
/** Last successful snapshot (shown as "last backup"). */
export const BACKUP_LAST_KEY = 'byok.backup.last'
/** Last automatic attempt, success or failure: gates the daily schedule. */
export const BACKUP_ATTEMPT_KEY = 'byok.backup.attempt'
/** Last failure, as JSON `{ at, error }`, so a failed write is visible and
 *  retried after a short backoff instead of vanishing for a day. */
export const BACKUP_FAIL_KEY = 'byok.backup.fail'
/** One rolling backup per day; five days of history is enough to recover. */
export const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000
/** After a failed automatic attempt, try again this soon rather than waiting
 *  another full day. */
export const BACKUP_RETRY_MS = 15 * 60 * 1000
export const BACKUP_KEEP = 5

export const getAutoBackup = (): boolean => {
  try { return localStorage.getItem(BACKUP_AUTO_KEY) === '1' } catch { return false }
}
export const setAutoBackup = (on: boolean): void => {
  try { localStorage.setItem(BACKUP_AUTO_KEY, on ? '1' : '0') } catch { /* blocked storage */ }
}
const readNumber = (key: string): number => {
  try { return Number(localStorage.getItem(key) ?? 0) || 0 } catch { return 0 }
}
const writeNumber = (key: string, at: number): void => {
  try { localStorage.setItem(key, String(at)) } catch { /* blocked storage */ }
}
export const getLastBackup = (): number => readNumber(BACKUP_LAST_KEY)
const setLastBackup = (at: number): void => writeNumber(BACKUP_LAST_KEY, at)
export const getLastBackupAttempt = (): number => readNumber(BACKUP_ATTEMPT_KEY)
const setLastBackupAttempt = (at: number): void => writeNumber(BACKUP_ATTEMPT_KEY, at)
export type BackupFailure = { at: number; error: string }
export const getLastBackupError = (): BackupFailure | null => {
  try {
    const raw = localStorage.getItem(BACKUP_FAIL_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<BackupFailure>
    const at = Number(v?.at)
    const error = typeof v?.error === 'string' ? v.error : ''
    return Number.isFinite(at) && at > 0 && error ? { at, error } : null
  } catch { return null }
}
const setLastBackupError = (failure: BackupFailure | null): void => {
  try {
    if (failure) localStorage.setItem(BACKUP_FAIL_KEY, JSON.stringify(failure))
    else localStorage.removeItem(BACKUP_FAIL_KEY)
  } catch { /* blocked storage */ }
}

/** Is an automatic snapshot due? A failed attempt retries after the short
 *  backoff; a successful or fresh day waits the full interval. `lastFailureAt`
 *  is compared with `lastAttempt` so an old failure never shortens today's
 *  schedule. */
export const backupIsDue = (
  now = Date.now(),
  lastAttempt = getLastBackupAttempt(),
  enabled = getAutoBackup(),
  lastFailureAt = getLastBackupError()?.at ?? 0,
): boolean => {
  if (!enabled) return false
  if (!lastAttempt) return true
  const failedLastTime = lastFailureAt > 0 && lastFailureAt === lastAttempt
  return now - lastAttempt >= (failedLastTime ? BACKUP_RETRY_MS : BACKUP_INTERVAL_MS)
}

const ALL = {
  eps: true, prompts: true, pls: true, cmds: true, skills: true, memory: true,
  keys: true, appearance: true, features: true, tools: true, tuning: true,
  widgets: true, stats: true, chats: true,
} as const

/** Build the snapshot body. Pure enough to test: reads the store's current
 *  state, strips attachment bytes, and never includes credentials. */
export function buildLocalBackupPayload(): { json: string; bytes: number } {
  const state = useS.getState()
  const data = buildExportPayload(
    {
      ...(state as unknown as Parameters<typeof buildExportPayload>[0]),
      // Persisted backups keep message text but not uploaded file bytes:
      // those are large and already mirrored into durable blob storage.
      chats: (state.chats ?? []).map((c) => pruneChatForPersist(c)),
    },
    ALL as unknown as Record<import('../configIO').ExportCategory, boolean>,
    false,
    normSkills,
    normSearch,
  )
  const json = JSON.stringify({ ...data, v: 4, backupAt: Date.now() })
  return { json, bytes: json.length }
}

export type BackupMeta = Omit<StoredBackup, 'json'>

/** Write a snapshot now. Returns its metadata, or an error message when
 *  IndexedDB is unavailable. */
export async function runLocalBackup(force = false): Promise<{ ok: boolean; meta?: BackupMeta; error?: string }> {
  const now = Date.now()
  if (!force && !backupIsDue(now)) return { ok: false, error: 'A backup is not due yet.' }
  let body: { json: string; bytes: number }
  try { body = buildLocalBackupPayload() } catch (e) { return { ok: false, error: (e as Error).message } }
  const meta: BackupMeta = { id: `backup-${now}`, at: now, bytes: body.bytes }
  try {
    await durablePutBackup({ ...meta, json: body.json }, BACKUP_KEEP)
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
  setLastBackup(now)
  setLastBackupError(null)
  return { ok: true, meta }
}

/** Called on boot and visibility changes. One attempt per interval; a failed
 *  attempt is recorded with its error and retried after BACKUP_RETRY_MS instead
 *  of being marked as a successful day. */
export async function maybeRunDailyBackup(): Promise<void> {
  const now = Date.now()
  if (!backupIsDue(now)) return
  // Record the attempt before writing so a slow or stuck write cannot start a
  // second one on the next focus event.
  setLastBackupAttempt(now)
  const result = await runLocalBackup(true).catch((e): { ok: boolean; error?: string } => ({ ok: false, error: String((e as Error)?.message ?? e) }))
  if (!result.ok) setLastBackupError({ at: now, error: result.error || 'Background backup failed.' })
}

export const listLocalBackups = (): Promise<BackupMeta[]> => durableListBackups()
export const readLocalBackup = (id: string): Promise<string | null> => durableGetBackup(id)
export const deleteLocalBackup = (id: string): Promise<void> => durableDeleteBackup(id)
