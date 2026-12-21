/* Durable boot: automatic in-place migration + hydration.
 * Strategy (backwards compatible):
 * - zustand persist `byok.v1` in localStorage stays the fast-boot source.
 * - Every change mirrors full chats/workspaces (+ attachment bytes) to
 *   IndexedDB/OPFS (debounced). localStorage keeps the pruned copy.
 * - On boot, if durable holds chats/workspaces, they win when localStorage
 *   was quota-pruned (smaller/fewer messages). Attachment bytes are restored
 *   from blob storage. Settings are never overwritten by durable.
 * - The main localStorage value is only an index/settings row. Chat rows are
 *   validated independently and the index is rebuilt when it is damaged, so a
 *   bad record or interrupted write cannot block the whole app. */
import { durableGetBackups, durableGetChats, durableGetWorkspaces, durablePutChats, durablePutWorkspaces, durableSetMeta, durableGetMeta, durableUsage, blobDel, blobPut, blobGet, splitPersistedForDurable, compactChatsForDurable } from './durable'
import { CHAT_SHARD_PREFIX, MAIN_BACKUP_KEY, pruneChatForPersist, QUOTA_FLAG, reportStorageFailure, reportStorageRecovery, STORE_VERSION, withoutExpiredTemps } from '../persistence'
import { mergeWorkspacesForBoot } from '../workspace'

const CHATS_DEBOUNCE_MS = 1200
let timer: ReturnType<typeof setTimeout> | null = null
let pendingMirror: { chats: unknown; workspaces: unknown } | null = null
let mirrorWrites: Promise<void> = Promise.resolve()

export function blobIdFor(msgId: string, index: number, name: string): string {
  return `${msgId}:${index}:${name}`.slice(0, 180)
}

/** Separate key for extracted text when one attachment carries both bytes
 *  (image/PDF data) and text (PDF text layer, OCR transcript). The prefix keeps
 *  it distinct from the binary key even when the name reaches the key cap. */
export function textBlobIdFor(msgId: string, index: number, name: string): string {
  return `text:${msgId}:${index}:${name}`.slice(0, 180)
}

export async function persistAttachmentBytes(msgId: string, att: Array<{ name: string; data?: string; text?: string }>): Promise<void> {
  await Promise.all(att.flatMap((a, i) => {
    const tasks: Promise<unknown>[] = []
    const payload = a.data ?? a.text ?? ''
    if (payload) tasks.push(blobPut(blobIdFor(msgId, i, a.name), payload))
    if (a.data && a.text) tasks.push(blobPut(textBlobIdFor(msgId, i, a.name), a.text))
    return tasks.map((task) => task.then(() => {}).catch(reportStorageFailure))
  }))
}

/* Remove durable blobs for messages that no longer exist (a deleted message
 * or a deleted chat): otherwise erased attachments linger in IndexedDB/OPFS
 * with no reference left to find them. */
export async function dropAttachmentBytes(msgs: Array<{ id: string; att?: Array<{ name: string; kind: string }> }>): Promise<void> {
  await Promise.all(msgs.flatMap((m) => (m.att ?? []).flatMap((a, i) => [
    blobDel(blobIdFor(m.id, i, a.name)).catch(() => {}),
    blobDel(textBlobIdFor(m.id, i, a.name)).catch(() => {}),
  ])))
}

type TreeMsg = { id: string; att?: Array<{ name: string; kind: string; data?: string; text?: string }>; fork?: { paths?: TreeMsg[][] } }
type TreeChat = { msgs: TreeMsg[]; fork?: { paths?: TreeMsg[][] } }

/** Every message in the given chats, including inactive branch paths at any
 *  depth. Saved copies strip attachment bytes from all of them, so restore and
 *  cleanup must reach the whole tree, not just the live path. */
function treeMessages(chats: TreeChat[]): TreeMsg[] {
  const out: TreeMsg[] = []
  const seen = new Set<unknown>()
  const walk = (m: TreeMsg | null | undefined) => {
    if (!m || typeof m !== 'object' || seen.has(m)) return
    seen.add(m)
    out.push(m)
    for (const path of m.fork?.paths ?? []) for (const x of path) walk(x)
  }
  for (const c of chats) {
    for (const path of c.fork?.paths ?? []) for (const m of path) walk(m)
    for (const m of c.msgs) walk(m)
  }
  return out
}

export async function restoreAttachmentBytes(chats: TreeChat[]): Promise<number> {
  let restored = 0
  for (const m of treeMessages(chats)) {
    if (!m.att?.length) continue
    for (let i = 0; i < m.att.length; i++) {
      const a = m.att[i]
      // Blobs carry both binary (img/pdf) and extracted text (txt, docs,
      // transcripts, OCR): restore whichever side the pruned localStorage
      // copy dropped.
      const binary = a.kind === 'img' || a.kind === 'pdf'
      if (!a.data && !a.text) {
        try {
          const v = await blobGet(blobIdFor(m.id, i, a.name))
          if (v) {
            if (binary) a.data = v
            else a.text = v
            restored++
          }
        } catch { /* ignore */ }
      }
      // A PDF or OCR image saved before this fix has only its bytes; new
      // copies also keep the extracted text in its own blob.
      if (binary && a.data && !a.text) {
        try {
          const v = await blobGet(textBlobIdFor(m.id, i, a.name))
          if (v) {
            a.text = v
            restored++
          }
        } catch { /* ignore */ }
      }
    }
  }
  return restored
}

type LocalSnapshot = {
  state: Record<string, unknown>
  version: number
  /** Indexed chats whose own row is missing; the durable copy may still have them. */
  missing: string[]
  /** The stored records disagreed and the snapshot was reassembled: publish it. */
  repaired: boolean
  /** Settings or chat rows were unreadable beyond what the local records can rebuild. */
  lost: boolean
  /** The primary main record was unreadable, so settings came from its mirror. */
  recoveredMain: boolean
}
type StoredChat = { id: string; msgs: unknown[] }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const isStoredChat = (value: unknown, id: string): value is StoredChat =>
  isRecord(value) && value.id === id && Array.isArray(value.msgs)

const isLiveChat = (value: unknown): boolean =>
  isRecord(value) && Array.isArray(value.msgs) && value.msgs.length > 0

/** Merge record sets by primary key. The index and the rows can disagree after
 *  an interrupted write; keep the first copy of each id instead of replacing a
 *  whole chat with a partial one. Records without an id are appended once. */
function mergeChats(...groups: unknown[]): unknown[] {
  const out: unknown[] = []
  const seen = new Set<string>()
  for (const group of groups) {
    if (!Array.isArray(group)) continue
    for (const chat of group) {
      const id = isRecord(chat) && typeof chat.id === 'string' ? chat.id : ''
      if (id) {
        if (seen.has(id)) continue
        seen.add(id)
      }
      out.push(chat)
    }
  }
  return out
}

/** Every chat is a row under its own localStorage key. Read them by prefix,
 *  validating each row independently, so one bad row cannot hide the rest. */
function scanChatShards(): { chats: StoredChat[]; ids: Set<string> } {
  const keys: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key) keys.push(key)
  }
  const chats: StoredChat[] = []
  const ids = new Set<string>()
  for (const key of keys) {
    if (!key.startsWith(CHAT_SHARD_PREFIX)) continue
    const id = key.slice(CHAT_SHARD_PREFIX.length)
    if (!id || ids.has(id)) continue
    let raw: string | null = null
    try { raw = localStorage.getItem(key) } catch { continue }
    if (raw == null) continue
    try {
      const chat: unknown = JSON.parse(raw)
      if (isStoredChat(chat, id)) {
        chats.push(chat)
        ids.add(id)
      }
    } catch { /* a bad row is reported as missing if the index names it */ }
  }
  return { chats, ids }
}

type ParsedMain = {
  state: Record<string, unknown>
  version: number
  indexIds: string[] | null
  indexCorrupt: boolean
}

function parseMainRecord(raw: string | null): ParsedMain | null {
  if (raw === null) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) return null
    const candidate = 'state' in parsed ? parsed.state : parsed
    if (!isRecord(candidate)) return null
    let version = STORE_VERSION
    const parsedVersion = Number(parsed.version)
    if (Number.isFinite(parsedVersion) && parsedVersion > 0) version = parsedVersion
    let indexIds: string[] | null = null
    let indexCorrupt = false
    if (candidate.__byokSharded === true) {
      const ids = candidate.__byokChatIds
      if (Array.isArray(ids) && ids.every((id) => typeof id === 'string' && !!id)) {
        indexIds = [...new Set(ids as string[])]
      } else {
        indexCorrupt = true
      }
    }
    return { state: candidate, version, indexIds, indexCorrupt }
  } catch { return null }
}

/** Read the small main record plus every chat row. The main record is only an
 *  index/settings row: if it is damaged, its mirror and the valid chat rows
 *  are still recovered. Throws only when localStorage itself is inaccessible,
 *  not when data is bad. */
function readLocal(): LocalSnapshot | null {
  const raw = localStorage.getItem('byok.v1')
  const shards = scanChatShards()
  const primary = parseMainRecord(raw)
  const mirrorRaw = primary ? null : (() => { try { return localStorage.getItem(MAIN_BACKUP_KEY) } catch { return null } })()
  const mirror = parseMainRecord(mirrorRaw)
  const main = primary ?? mirror
  if (raw === null && !shards.chats.length && !main) return null

  const state = main?.state ?? {}
  const version = main?.version ?? STORE_VERSION
  const recoveredMain = !primary && !!mirror
  const indexIds = primary?.indexIds ?? null
  const indexCorrupt = primary?.indexCorrupt ?? false

  // With a healthy index, its rows are authoritative; orphaned keys may be
  // leftovers from a delete and must not resurrect chats. Without one, every
  // valid row is a recovery candidate. A mirror may be one write behind, so
  // its index is not trusted for missing-row detection either.
  const useAllRows = !primary || indexCorrupt || recoveredMain
  const indexed = indexIds ? new Set(indexIds) : null
  const rows = indexed ? shards.chats.filter((chat) => indexed.has(chat.id)) : useAllRows ? shards.chats : []
  const embedded = Array.isArray(state.chats) ? state.chats : []
  const chats = mergeChats(embedded, rows)
  const missing = indexIds ? indexIds.filter((id) => !shards.ids.has(id)) : []
  // A readable main record or its mirror carries the settings. Without either
  // one, settings (and chats embedded in the main record) are gone; so are
  // rows when the main record is gone while rows remain. A malformed id index
  // is bookkeeping that rebuilds from the rows themselves and loses nothing.
  return {
    state: { ...state, chats },
    version,
    missing,
    repaired: !primary || indexCorrupt || missing.length > 0 || (raw === null && shards.chats.length > 0),
    lost: !main && (raw !== null || shards.chats.length > 0),
    recoveredMain,
  }
}

/* Automatic in-place migration: local shards are authoritative for ordinary
 * writes; a richer durable copy is used only after a reported quota failure or
 * when the local snapshot is missing. */
export async function hydrateDurable(patch: (p: Record<string, unknown>) => void, initial?: Record<string, unknown>): Promise<{ migrated: boolean; restoredBlobs: number; backend: string }> {
  let migrated = false
  // Snapshot local state and the quota marker before any asynchronous read.
  // A vanished or momentarily unreadable localStorage must not leave the app
  // on a blank error page without a second look.
  let saved: LocalSnapshot | null = null
  try { saved = readLocal() } catch (first) {
    await new Promise((resolve) => setTimeout(resolve, 150))
    try { saved = readLocal() } catch { throw first }
  }
  const quota = (() => { try { return !!localStorage.getItem(QUOTA_FLAG) } catch { return false } })()
  const local = saved ? (() => {
    // When the primary row was unreadable the live store hydrated defaults;
    // the mirrored record's settings must win over those defaults.
    const state = saved.recoveredMain ? { ...(initial ?? {}), ...saved.state } : { ...saved.state, ...(initial ?? {}) }
    const initialChats = Array.isArray(initial?.chats) ? initial.chats : []
    const recoveredChats = Array.isArray(saved.state.chats) ? saved.state.chats : []
    state.chats = mergeChats(initialChats, recoveredChats)
    if (saved.state.workspaces && (!isRecord(state.workspaces) || !Object.keys(state.workspaces).length)) {
      state.workspaces = saved.state.workspaces
    }
    return { ...saved, state }
  })() : saved
  if (saved?.recoveredMain && local) {
    const { __byokSharded: _sharded, __byokChatIds: _ids, chats: _chats, ...settings } = saved.state
    if (Object.keys(settings).length) patch(settings)
  }
  // Durable storage can be slow or wedged (a killed mobile browser, a blocked
  // IndexedDB connection). The local snapshot is already valid, so never let a
  // durable read hold the app on a blank screen: after this deadline boot
  // proceeds with what localStorage holds and reports storage as limited.
  const READ_DEADLINE_MS = 6000
  const readWithin = <T,>(promise: Promise<T>, ms = READ_DEADLINE_MS): Promise<T> => new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Durable storage read timed out.')), ms)
    ;(timer as { unref?: () => void }).unref?.()
    promise.then((value) => { clearTimeout(timer); resolve(value) }, (error) => { clearTimeout(timer); reject(error) })
  })
  try {
    const meta = await readWithin(durableGetMeta())
    let [dChats, dWs] = await Promise.all([readWithin(durableGetChats<unknown[]>()), readWithin(durableGetWorkspaces<Record<string, unknown>>())])
    if (local && !quota && !local.missing.length && (local.state.chats || local.state.workspaces) && !meta?.migratedAt) {
      const { chats, workspaces } = splitPersistedForDurable(local.state)
      // Do not overwrite an existing durable copy just because migration
      // metadata is absent; it may contain the only full history.
      if (dChats == null) { await durablePutChats(chats); dChats = chats as unknown[] }
      if (dWs == null) { await durablePutWorkspaces(workspaces); dWs = workspaces as Record<string, unknown> }
      await durableSetMeta({ migratedAt: Date.now(), storeVersion: local.version })
      migrated = true
    }
    // An indexed row may be missing or truncated after interruption. Restore
    // those IDs from durable, never unrelated chats deleted locally. A row that
    // cannot be found anywhere is skipped instead of aborting the whole boot.
    let unrecovered = saved?.missing ?? []
    if (local?.missing.length) {
      const recovered = new Map((Array.isArray(dChats) ? dChats : []).filter((c): c is { id: string; msgs: unknown[] } => !!c && typeof c === 'object' && typeof (c as { id?: unknown }).id === 'string' && Array.isArray((c as { msgs?: unknown }).msgs)).map(c => [c.id, c]))
      const found = local.missing.map(id => recovered.get(id)).filter((c): c is { id: string; msgs: unknown[] } => !!c)
      unrecovered = local.missing.filter(id => !recovered.has(id))
      const chats = mergeChats(local.state.chats, found)
      local.state = { ...local.state, chats }
      patch({ chats })
    }
    const localMsgs = Array.isArray(local?.state.chats) ? (local!.state.chats as Array<{ msgs?: unknown[] }>).reduce((a, c) => a + (c.msgs?.length ?? 0), 0) : 0
    const durableMsgs = Array.isArray(dChats) ? (dChats as Array<{ msgs: unknown[] }>).reduce((a, c) => a + (c.msgs?.length ?? 0), 0) : 0
    let restoredBlobs = 0
    // A larger old mirror is not proof of a quota prune: a user may have
    // deliberately deleted messages or chats since it was written. It is only
    // safe to take the whole mirror when local storage has no readable chats.
    const useAllDurable = Array.isArray(dChats) && (!local || (!!saved?.repaired && localMsgs === 0 && durableMsgs > 0))
    // A quota failure can leave the old local shard while the durable mirror
    // holds a newer edit with the same message count (streamed text, a rename).
    // Treat an equal count as recoverable too when the quota marker is set.
    const useDurableChats = Array.isArray(dChats) && (useAllDurable || (quota && durableMsgs >= localMsgs && (durableMsgs > 0 || localMsgs === 0)))
    // A quota fallback may have compacted the local workspace history; merge
    // the full durable copy back in (newer local revisions still win).
    const mergedWorkspaces = quota && local && dWs && Object.keys(dWs).length
      ? mergeWorkspacesForBoot(local.state.workspaces, dWs)
      : null
    if (useDurableChats && dChats) {
      // With a local index, recover richer content only for IDs that still
      // exist locally. A stale mirror must not resurrect deleted chats.
      const durableById = new Map<unknown, { msgs?: unknown[] }>()
      if (!useAllDurable) for (const d of dChats) durableById.set((d as { id?: unknown })?.id, d as { msgs?: unknown[] })
      const selected = useAllDurable ? dChats : (local!.state.chats as Array<{ id?: unknown }>).map(c => {
        const durable = durableById.get(c.id)
        const current = c as { msgs?: unknown[] }
        const durableLen = durable?.msgs?.length ?? 0
        const currentLen = current.msgs?.length ?? 0
        return durable && (durableLen > currentLen || (quota && durableLen === currentLen)) ? durable : c
      })
      restoredBlobs = await readWithin(restoreAttachmentBytes(selected as Parameters<typeof restoreAttachmentBytes>[0]), 5000).catch(() => 0)
      const p: Record<string, unknown> = {}
      // Empty chats are not store entries anymore: strip leftovers from both
      // storage tiers so a durable copy cannot resurrect them.
      p.chats = withoutExpiredTemps(selected.filter((c) => Array.isArray((c as { msgs?: unknown[] })?.msgs) && (c as { msgs: unknown[] }).msgs.length > 0) as Array<{ temporary?: boolean; expiresAt?: number }>)
      // An empty durable map must not wipe the workspaces that localStorage
      // still holds (the durable copy can be empty after a quota prune).
      if (mergedWorkspaces) p.workspaces = mergedWorkspaces
      else if (dWs && Object.keys(dWs).length) p.workspaces = dWs
      if (Object.keys(p).length) patch(p)
    } else if (Array.isArray(local?.state.chats)) {
      const chats = (local.state.chats as Parameters<typeof restoreAttachmentBytes>[0]).map(c => ({ ...c, msgs: c.msgs.map(m => ({ ...m, ...(m.att ? { att: m.att.map(a => ({ ...a })) } : {}) })) }))
      restoredBlobs = await readWithin(restoreAttachmentBytes(chats), 5000).catch(() => 0)
      if (restoredBlobs) {
        local.state = { ...local.state, chats }
        patch({ chats })
      }
    }
    if (mergedWorkspaces && !useDurableChats && local) {
      local.state = { ...local.state, workspaces: mergedWorkspaces }
      patch({ workspaces: mergedWorkspaces })
    }
    // Last resort for data that durable no longer holds: read the rolling
    // local backup snapshots. Restore only the missing chat ids (never old
    // deleted chats), and restore settings when the main record was lost.
    let settingsRecovered = false
    if (unrecovered.length || saved?.lost) {
      try {
        const backups = await readWithin(durableGetBackups(), 5000)
        const needed = new Set(unrecovered)
        const restoredChats: unknown[] = []
        let settings: Record<string, unknown> | null = null
        for (const backup of backups) {
          let parsed: unknown
          try { parsed = JSON.parse(backup.json) } catch { continue }
          if (!isRecord(parsed)) continue
          if (saved?.lost && !settings) {
            const { chats: _chats, chat: _chat, v: _version, backupAt: _at, ...rest } = parsed
            settings = rest
          }
          if (needed.size && Array.isArray(parsed.chats)) {
            for (const chat of parsed.chats) {
              if (!isRecord(chat) || typeof chat.id !== 'string' || !needed.has(chat.id)) continue
              if (!isStoredChat(chat, chat.id)) continue
              restoredChats.push(chat)
              needed.delete(chat.id)
            }
          }
          if ((!saved?.lost || settings) && !needed.size) break
        }
        if (restoredChats.length) {
          await readWithin(restoreAttachmentBytes(restoredChats as Parameters<typeof restoreAttachmentBytes>[0]), 5000).catch(() => 0)
          const baseChats = Array.isArray(local?.state.chats) ? local.state.chats : []
          const chats = mergeChats(baseChats, restoredChats)
          if (local) local.state = { ...local.state, chats }
          patch({ chats })
        }
        if (settings && local) {
          const chats = local.state.chats
          local.state = { ...local.state, ...settings, chats }
          patch({ ...settings, chats })
          settingsRecovered = true
        }
        unrecovered = [...needed]
      } catch { /* keep the warning when backups cannot be read */ }
    }
    // Rebuilding the index is a normal boot, not a fatal error: publish the
    // recovered rows to the live store. Warn only when something could not be
    // restored from any copy — a rebuilt index, a row durable or a local backup
    // still had, or settings recovered from the main mirror, costs the user
    // nothing and does not need a backup prompt on every reload.
    if ((saved?.lost && !settingsRecovered) || unrecovered.length) reportStorageRecovery()
    if (saved?.repaired) {
      if (!useDurableChats) {
        const chats = withoutExpiredTemps((Array.isArray(local?.state.chats) ? local.state.chats : []).filter(isLiveChat) as Array<{ temporary?: boolean; expiresAt?: number }>)
        patch({ chats })
      }
    }
    const u = await readWithin(durableUsage(), 2500).catch(() => null)
    return { migrated, restoredBlobs, backend: u?.backend ?? 'memory' }
  } catch {
    // Durable storage can be blocked or unavailable. The validated local rows
    // are still usable, so boot them instead of replacing the whole app with an
    // error page. localStorage itself being inaccessible is thrown by readLocal
    // before this try and remains a hard failure.
    if (saved?.repaired && local) {
      const chats = withoutExpiredTemps((Array.isArray(local.state.chats) ? local.state.chats : []).filter(isLiveChat) as Array<{ temporary?: boolean; expiresAt?: number }>)
      patch({ chats })
      // Durable is unavailable here, so a row it might have held cannot be
      // restored in this session: treat the index's missing rows as lost.
      if (saved.lost || saved.missing.length) reportStorageRecovery()
      return { migrated, restoredBlobs: 0, backend: 'memory' }
    }
    reportStorageFailure()
    return { migrated, restoredBlobs: 0, backend: 'memory' }
  }
}

/* Debounced mirror of full chats/workspaces to durable (fire-and-forget).
 * Coalesces bursts — a streamed reply updates the store many times per
 * second — into a single write per window, using the newest arguments. */
export function mirrorToDurable(chats: unknown, workspaces: unknown): void {
  if (eraseInProgress) return
  // The durable mirror is the recovery copy for the same visible conversation,
  // not a second copy of every tool payload: attachment bytes already live in
  // the blob store, and tool results/arguments are the bulk of a long chat.
  // Shaping here roughly halves IndexedDB usage and leaves restore unchanged.
  // Shaping happens in flushDurableMirror: once per write, not per update.
  pendingMirror = { chats, workspaces }
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { timer = null; flushDurableMirror() }, CHATS_DEBOUNCE_MS)
}

function flushDurableMirror(): void {
  const p = pendingMirror
  pendingMirror = null
  if (!p) return
  const chats = Array.isArray(p.chats) ? (p.chats as Parameters<typeof pruneChatForPersist>[0][]).map((chat) => pruneChatForPersist(chat)) : p.chats
  mirrorWrites = mirrorWrites.then(async () => {
    if (eraseInProgress) return
    await Promise.all([durablePutChats(chats), durablePutWorkspaces(p.workspaces)])
  }).catch(reportStorageFailure)
}

/* The debounce window can swallow UI edits when the tab closes; flush the
 * newest mirror payload at pagehide so durable is not staler than the
 * session (a stale durable copy resurrects deleted messages on next boot). */
if (typeof window !== 'undefined') {
  const onHide = () => { if (timer) { clearTimeout(timer); timer = null } flushDurableMirror() }
  window.addEventListener('pagehide', onHide)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') onHide() })
}

/** Remove every localStorage key this app owns for "Erase everything".
 *  Other keys on the same origin (Vite caches, other apps/tabs) are left
 *  alone. Returns how many app keys were removed. */
export function clearByokLocalKeys(target: Pick<Storage, 'length' | 'key' | 'removeItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): number {
  if (!target) return 0
  const keys: string[] = []
  try {
    for (let i = 0; i < target.length; i++) {
      const key = target.key(i)
      if (key && (key.startsWith('byok.') || key.startsWith('byok:'))) keys.push(key)
    }
  } catch { return 0 }
  let removed = 0
  for (const key of keys) {
    try { target.removeItem(key); removed++ } catch { /* keep clearing the rest */ }
  }
  return removed
}

/* Set while "Erase everything" runs: a queued mirror write must not recreate
 * the IndexedDB database that is about to be deleted. */
let eraseInProgress = false
export async function beginDurableErase(): Promise<void> {
  eraseInProgress = true
  if (timer) { clearTimeout(timer); timer = null }
  pendingMirror = null
  await mirrorWrites
}

export async function compactDurable(chats: Parameters<typeof compactChatsForDurable>[0]): Promise<{ freedChars: number; droppedChats: number }> {
  const { chats: pruned, droppedChats } = compactChatsForDurable(chats)
  // Same shaping as the debounced mirror: live chats still carry attachment
  // base64, full/system prompts and tool payloads that durable storage exists
  // to exclude. Writing them here replaced a small mirror with megabytes.
  const shaped = (pruned as Parameters<typeof pruneChatForPersist>[0][]).map((chat) => pruneChatForPersist(chat))
  const before = await durableGetChats<unknown[]>().catch(() => null)
  const beforeChars = Array.isArray(before) ? JSON.stringify(before).length : 0
  await durablePutChats(shaped)
  const aliveSet = new Set<unknown>(pruned)
  const dropped = (chats as TreeChat[]).filter((c) => !aliveSet.has(c))
  if (dropped.length) await dropAttachmentBytes(treeMessages(dropped)).catch(() => {})
  return { freedChars: Math.max(0, beforeChars - JSON.stringify(shaped).length), droppedChats }
}
