/* Automatic device-sync runtime.
 *
 * One place owns the token/option bookkeeping and the push/pull orchestration
 * so the settings UI stays thin:
 *   - on boot and whenever the tab becomes visible, and on a slow interval, the
 *     newest remote changes are pulled and smart-merged into local state;
 *   - local changes (chats, workspaces or settings) are debounced and pushed,
 *     so the average user never presses a sync button;
 *   - manual push/pull in the settings UI call the same helpers.
 * All work is best-effort: a failed sync must never break the app.
 *
 * Two data classes travel separately, both incrementally:
 *
 *   settings  one encrypted snapshot plus one encrypted delta per change;
 *   chats     only when the user opts in: one encrypted row per chat and one
 *             encrypted row per message, pulled by sequence so a device never
 *             re-downloads a message it already has.
 *
 * Chats are NOT stored on the server by default. Neither are API keys. Both
 * are explicit opt-ins in Settings → Data → Device sync. Turning the chat store
 * off pushes a settings-only snapshot, which also deletes every stored chat
 * row from the slot.
 *
 * Writes happen one at a time, retry with jittered exponential backoff, and
 * stop on failures that cannot succeed by retrying. A push that has not landed
 * is marked durably, so a tab that closes mid-debounce still reaches the slot
 * on the next start.
 */

import { buildSyncPayload, checkSyncCompat, decryptSyncDelta, decryptSyncPayload, encryptSyncDelta, encryptSyncPayload, parseSyncToken, type SyncPayload } from './sync'
import { chatChangesToDelta, chatPushFitsOneRequest, encryptChatPush, encryptChatPushChunks, type SyncChatPush } from './chatSync'
import { dropRetiredSettings, mergeSyncData, type SyncData } from './syncMerge'
import { applyDeltaToBaseline, applySyncDelta, baselineAfterPush, baselineFromData, baselineMatches, computeSyncDelta, emptyBaseline, settingsOnlyDelta, type SyncBaseline, type SyncDelta } from './syncDelta'
import { detectChatConflicts, recordSyncConflicts } from './syncConflicts'
import { shapeSyncData, type SyncShapeOptions } from './syncShaping'
import { syncPull, syncPush, type SyncPullResult } from './syncClient'
import { durableGetSyncBase, durablePutSyncBase } from './durable'
import { clearSyncKeyCache } from './backupCrypto'
import { useS } from '../store'
import { STORE_VERSION, SYNC_CHATS_FLAG } from '../persistence'

/* Device sync is on. Set this to false to hide the UI and stop every timer. */
export const DEVICE_SYNC_ENABLED = true

/* Device-local link state, deliberately outside the synced store: the token is
 * the credential that opens the slot itself, and auto/last-sync describe this
 * device's link rather than shared configuration. Everything else syncs. */
const TOKEN_KEY = 'byok.sync.token'
const AUTO_KEY = 'byok.sync.auto'
const LAST_KEY = 'byok.sync.last'
/** Opt-in: store conversations in the sync slot. Off by default. */
const CHATS_KEY = SYNC_CHATS_FLAG
/** Opt-in: include endpoint/search/MCP credentials. Off by default. */
const KEYS_KEY = 'byok.sync.keys'

/** How often an open, idle tab checks the sync slot. */
export const SYNC_PULL_INTERVAL_MS = 5 * 60_000
/** Quiet period after a local change before it is pushed. */
export const SYNC_PUSH_DEBOUNCE_MS = 2500
/** First backoff step after a failed push; the next edit retries sooner. */
export const SYNC_PUSH_RETRY_MS = 30_000
/** Ceiling for that backoff: a slot that stays broken is checked rarely
 *  instead of twice a minute for as long as the tab is open. */
export const SYNC_PUSH_RETRY_MAX_MS = 8 * 60_000
/** One sync cycle follows at most this many pages; a page is 5000 rows, so this
 *  is far past any real slot and only stops a server bug from looping forever. */
const SYNC_PULL_PAGE_MAX = 100
const PAGE_LIMIT_MESSAGE = 'This sync slot has more history than one cycle can fetch. Sync continues from where it stopped; try again.'

/** Delay before retrying a failed push. The step doubles per consecutive
 *  failure up to the ceiling, and the jitter covers the top half only, so a
 *  fleet of tabs that lost the same server does not return in lockstep while a
 *  retry is never sooner than half the step. */
export function syncRetryDelay(attempt: number, random: () => number = Math.random): number {
  const step = Math.min(SYNC_PUSH_RETRY_MAX_MS, SYNC_PUSH_RETRY_MS * 2 ** Math.max(0, attempt - 1))
  const roll = Math.max(0, Math.min(1, Number(random()) || 0))
  return Math.round(step / 2 + roll * (step / 2))
}
/** Live-only fields that must never ride a remote snapshot. Every other field
 *  in the store is configuration/content and is included automatically, so a
 *  new setting is synced without touching this list.
 *
 *  The view pointers belong here too: which chat is open (`chat`), whether a
 *  new chat is being started (`newChatPending`) and whether a project overview
 *  is showing (`activeProject`) are this device's position in the UI, not
 *  shared configuration. Syncing them let a peer's last-used chat drag the
 *  view onto another conversation every time it pushed.
 *
 *  The kept usage ledger is deliberately device-local as well: it is this
 *  browser's permanent usage history (its own storage key, capped at 12,000
 *  attempts), so uploading it would bloat every payload and let a peer's
 *  history replace this device's.
 *
 *  `undo` and `revert` are the store's own "session-scoped, never persisted"
 *  fields, and they are dangerous to share: adopting a peer's `revert` arms a
 *  cut of this device's transcript on the next send (every message after the
 *  peer's message id is dropped), and adopting its `undo` buffer would arm an
 *  Undo that resurrects a chat deleted on the other device. The undo buffer
 *  also holds a whole chat with its attachment bytes, which the shaping rules
 *  promise never to upload, so syncing it both costs megabytes and breaks that
 *  promise. Neither is configuration, so neither travels. */
export const SYNC_LIVE_ONLY = ['busy', 'busyChats', 'doneChats', 'queued', 'draft', 'drafts', 'notice', 'flashMsg', 'researchPanel', 'explainPanel', 'chat', 'newChatPending', 'activeProject', 'projectSuggestions', 'organizeBusy', 'usage', 'usageTitles', 'runJournal', 'undo', 'revert']

export const getSyncToken = (): string => { try { return localStorage.getItem(TOKEN_KEY) ?? '' } catch { return '' } }
export const setSyncToken = (t: string): void => {
  const previousId = tokenIdFor(getSyncToken())
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY) } catch { /* blocked storage */ }
  // A different token means a different key: never reuse a derived key (or a
  // baseline) from the previous slot.
  clearSyncKeyCache()
  // A different credential is the one thing that can fix a rejected token, so a
  // background loop that stopped on a permanent failure starts again clean.
  stalled = false
  syncFailure = null
  pushFailures = 0
  // A different slot is a different conversation policy. What the old slot
  // reported, and a turn-off aimed at it, must not follow the user to a new
  // one (that is how an explicit `false` would erase a slot never opted out).
  if (tokenIdFor(t) !== previousId) resetChatPolicy()
}
export const getAutoSync = (): boolean => { try { return localStorage.getItem(AUTO_KEY) === '1' } catch { return false } }
export const setAutoSync = (on: boolean): void => { try { localStorage.setItem(AUTO_KEY, on ? '1' : '0') } catch { /* blocked storage */ } }
export const getLastSync = (): number => { try { return Number(localStorage.getItem(LAST_KEY) ?? 0) || 0 } catch { return 0 } }
const setLastSync = (t: number): void => { try { localStorage.setItem(LAST_KEY, String(t)) } catch { /* blocked storage */ } }

/* The two storage options are read on every push, so keep the last value in
 * memory as well. Storage being blocked (private mode, a test host without a
 * DOM) must not silently flip an opt-in off after the user enabled it. */
/** Set when an option that changes what the snapshot may contain was toggled:
 *  the next push must rewrite the snapshot, not send a delta, or the old
 *  snapshot (with keys or chats) would stay in the slot forever. Persisted as
 *  well, because a toggle followed by a tab close must still replace a
 *  snapshot that holds the data the user just switched off. */
let forceFullPush = false
const REWRITE_KEY = 'byok.sync.rewrite'
const markRewrite = (on: boolean): void => {
  forceFullPush = on
  try { on ? localStorage.setItem(REWRITE_KEY, '1') : localStorage.removeItem(REWRITE_KEY) } catch { /* blocked storage */ }
}
const rewritePending = (): boolean => {
  if (!forceFullPush) { try { forceFullPush = localStorage.getItem(REWRITE_KEY) === '1' } catch { /* blocked storage */ } }
  return forceFullPush
}

const optionCache = new Map<string, boolean>()
const readFlag = (key: string): boolean => {
  const cached = optionCache.get(key)
  if (cached !== undefined) return cached
  try { return localStorage.getItem(key) === '1' } catch { return false }
}
const writeFlag = (key: string, on: boolean): void => {
  optionCache.set(key, on)
  try { localStorage.setItem(key, on ? '1' : '0') } catch { /* blocked storage */ }
}

/** Whether conversations are stored in the slot. Off unless opted in. */
export const getSyncChats = (): boolean => readFlag(CHATS_KEY)
/** Whether credentials are stored in the slot. Off unless opted in. */
export const getSyncKeys = (): boolean => readFlag(KEYS_KEY)

/* The conversation flag is not purely local: the slot either stores chats or
 * it does not, and `chatStore: false` on a push tells the server to erase them.
 * A device that merely has the default (off) must therefore not speak for the
 * slot, or the first link from a fresh device wipes what another device stored.
 * Two pieces of state keep the difference: what the slot last reported, and
 * whether this device's user deliberately turned chats off (the only statement
 * that may erase). */
const SLOT_CHATS_KEY = 'byok.sync.slotChats'
let slotChats: boolean | null = null
const learnSlotChats = (value: unknown): void => {
  if (typeof value !== 'boolean' || slotChats === value) return
  slotChats = value
  try { localStorage.setItem(SLOT_CHATS_KEY, value ? '1' : '0') } catch { /* blocked storage */ }
}
const knownSlotChats = (): boolean | null => {
  if (slotChats !== null) return slotChats
  try {
    const raw = localStorage.getItem(SLOT_CHATS_KEY)
    slotChats = raw === '1' ? true : raw === '0' ? false : null
  } catch { /* blocked storage */ }
  return slotChats
}

const CHATS_OFF_KEY = 'byok.sync.chatsOff'
let chatsOffIntent = false
let chatsOffLoaded = false
const explicitChatsOff = (): boolean => {
  if (!chatsOffLoaded) {
    chatsOffLoaded = true
    try { chatsOffIntent = localStorage.getItem(CHATS_OFF_KEY) === '1' } catch { /* blocked storage */ }
  }
  return chatsOffIntent
}
const setChatsOffIntent = (on: boolean): void => {
  chatsOffIntent = on
  chatsOffLoaded = true
  try { on ? localStorage.setItem(CHATS_OFF_KEY, '1') : localStorage.removeItem(CHATS_OFF_KEY) } catch { /* blocked storage */ }
}
/** A new slot has its own policy; nothing learned or decided for the old one
 *  may be sent to it. */
const resetChatPolicy = (): void => {
  slotChats = null
  chatsOffIntent = false
  chatsOffLoaded = true
  try {
    localStorage.removeItem(SLOT_CHATS_KEY)
    localStorage.removeItem(CHATS_OFF_KEY)
  } catch { /* blocked storage */ }
}

/** What a push should say about conversations: on when the store is on, off
 *  only for a deliberate turn-off, otherwise the slot's last reported policy.
 *  `undefined` says nothing at all, which erases nothing. */
export const chatStoreForPush = (): boolean | undefined =>
  getSyncChats() ? true : explicitChatsOff() ? false : (knownSlotChats() ?? undefined)

/** Remember what the slot says about conversations, without deciding anything
 *  for this device: a link preview is a read, and must not change a setting
 *  before the user confirms the link. */
function learnSlotPolicy(result: SyncPullResult): void {
  if (typeof result.chatStore === 'boolean') learnSlotChats(result.chatStore)
}

/** Adopt the learned policy when this device's user never chose one, so a link
 *  to a slot that stores conversations restores them instead of stripping them. */
function adoptLearnedSlotPolicy(): void {
  if (knownSlotChats() === true && !getSyncChats() && !explicitChatsOff()) writeFlag(CHATS_KEY, true)
}

function adoptSlotPolicy(result: SyncPullResult): void {
  learnSlotPolicy(result)
  adoptLearnedSlotPolicy()
}

/** Change what the slot holds. Resets the delta baseline and drops the derived
 *  key so the next push rewrites the slot from scratch under the new policy. */
export function setSyncChats(on: boolean): void {
  // A no-op must not rewrite the slot: a full snapshot is ~12 KB where a delta
  // is a few hundred bytes, and it clears the change log every peer is reading.
  // Reachable: the settings checkbox can call this with the value already
  // adopted from the slot.
  if (on === getSyncChats()) return
  writeFlag(CHATS_KEY, on)
  // Only an actual turn-off is a policy statement, and a user toggle is the
  // only thing that may be one: it is the only signal that may erase rows.
  setChatsOffIntent(!on)
  // The slot's shape changes completely: rewrite the snapshot and the rows
  // instead of sending a delta shaped under the old policy. The baseline is
  // kept so the rewrite can also emit tombstones for chats being removed.
  markRewrite(true)
}

export function setSyncKeys(on: boolean): void {
  if (on === getSyncKeys()) return
  writeFlag(KEYS_KEY, on)
  // The stored snapshot may hold credentials from before the toggle; only a
  // full rewrite replaces it.
  markRewrite(true)
}

export function getSyncShapeOptions(): SyncShapeOptions {
  return { chats: getSyncChats(), includeKeys: getSyncKeys() }
}

/** A snapshot written before the storage split (or by an older build) can still
 *  carry conversations with file bytes and tool payloads, and an encrypted one
 *  is opaque to the server. Shape every pulled snapshot exactly like an upload
 *  before it is merged, so a linking device never takes on data the slot is not
 *  allowed to store. */
export function shapePulledSnapshot(data: SyncData): SyncData {
  return shapeSyncData(data, getSyncShapeOptions())
}

/** Layer a full snapshot onto data that already holds earlier pages. A snapshot
 *  carries settings, workspaces and selected revisions but never chat rows, so
 *  it must not replace conversations an earlier page already delivered. */
function applySnapshotOnto(current: SyncData, snapshot: SyncData): SyncData {
  const selected: Record<string, string> = {}
  for (const [id, rev] of Object.entries(snapshot.selectedRevision ?? {})) {
    if (typeof rev === 'string') selected[id] = rev
  }
  return applySyncDelta(current, {
    v: 1,
    at: Date.now(),
    settings: { set: snapshot.settings },
    ...(Object.keys(snapshot.workspaces ?? {}).length ? { workspaces: { upsert: snapshot.workspaces } } : {}),
    ...(Object.keys(selected).length ? { selectedRevision: { set: selected } } : {}),
  })
}

/** Whether background automatic push/pull should run. Manual sync works with
 *  or without this, so it only gates the timers. */
export const autoSyncEnabled = (): boolean => DEVICE_SYNC_ENABLED && !!getSyncToken() && getAutoSync()

/** Snapshot this device's synchronisable state. */
export function readLocalData(): SyncData {
  const s = useS.getState() as unknown as Record<string, unknown>
  const { chats, workspaces, selectedRevision, ...settings } = s
  for (const k of SYNC_LIVE_ONLY) delete settings[k]
  return {
    settings,
    chats: Array.isArray(chats) ? chats : [],
    workspaces: (workspaces && typeof workspaces === 'object' ? workspaces : {}) as Record<string, unknown>,
    selectedRevision: (selectedRevision && typeof selectedRevision === 'object' ? selectedRevision : {}) as Record<string, unknown>,
  }
}

/** Apply a merged snapshot without tripping the change watcher that would push
 *  the result straight back (and risk a push/pull loop). */
let applying = false
export function applySyncData(data: SyncData): void {
  // The open-chat pointer is device-local (see SYNC_LIVE_ONLY), so the merged
  // settings never carry it and the view stays where the user left it. The one
  // repair left to do here is a pointer whose chat the merge deleted: the real
  // pointer is only known at this boundary, not in the pure merge.
  const current = useS.getState() as unknown as { chat?: unknown; newChatPending?: unknown; activeProject?: unknown; draft?: unknown; drafts?: unknown; busy?: unknown; notice?: unknown; flashMsg?: unknown; researchPanel?: unknown }
  const settings = dropRetiredSettings({ ...data.settings })
  // Full snapshots from older clients may contain live-only fields. Filter at
  // the final write boundary as well as during normal snapshot creation.
  for (const key of SYNC_LIVE_ONLY) delete settings[key]
  const chats = Array.isArray(data.chats) ? (data.chats as { id?: unknown; archived?: boolean }[]) : []
  const pointer = typeof current.chat === 'string' ? current.chat : ''
  const repair = pointer && !chats.some((c) => !!c && c.id === pointer)
  applying = true
  try {
    useS.setState({
      ...settings,
      chats: data.chats as never,
      workspaces: data.workspaces as never,
      selectedRevision: data.selectedRevision as never,
      ...(repair ? { chat: chats.find(c => !c.archived)?.id ?? '' } : {}),
    } as unknown as Parameters<typeof useS.setState>[0])
  } finally {
    // Never let the applied snapshot look like a fresh local edit, or the
    // watcher would push it straight back and the two devices would chatter.
    refreshWatchers()
    setTimeout(() => {
      applying = false
      // A local edit that landed while this snapshot was being applied still
      // needs to reach the slot (the merged state above already includes it).
      if (pendingDirty) schedulePush()
    }, 0)
  }
}

const toSyncData = (p: SyncPayload): SyncData => ({
  settings: (p.settings && typeof p.settings === 'object' ? p.settings : {}) as Record<string, unknown>,
  chats: Array.isArray(p.chats) ? p.chats : [],
  workspaces: (p.workspaces && typeof p.workspaces === 'object' ? p.workspaces : {}) as Record<string, unknown>,
  selectedRevision: (p.selectedRevision && typeof p.selectedRevision === 'object' ? p.selectedRevision : {}) as Record<string, unknown>,
})

/** Refuse a payload this build cannot read (a newer export format) before we
 *  touch local state. Version warnings are harmless and ignored. */
const assertCompatible = (payload: SyncPayload, exportVersion?: number, storeVersion?: number): void => {
  const compat = checkSyncCompat({ v: exportVersion ?? payload.v, storeVersion: storeVersion ?? payload.storeVersion }, STORE_VERSION)
  if (!compat.ok) throw Error(compat.warning)
}

/* ---- incremental-sync baseline ---- */

const tokenIdFor = (token: string): string => {
  try { return parseSyncToken(token).id } catch { return '' }
}

let baselineCache: SyncBaseline | null = null
let baselineId = ''

async function loadBaseline(token: string): Promise<SyncBaseline> {
  const id = tokenIdFor(token)
  if (baselineCache && baselineId === id && baselineMatches(baselineCache, id)) return baselineCache
  let stored: unknown = null
  try { stored = await durableGetSyncBase<unknown>() } catch { /* no durable storage: start clean */ }
  const typed = stored as SyncBaseline | null
  baselineCache = baselineMatches(typed, id) ? typed : emptyBaseline(id)
  baselineId = id
  return baselineCache
}

function setBaseline(base: SyncBaseline): void {
  baselineCache = base
  baselineId = base.tokenId
  void durablePutSyncBase(base).catch(() => { /* sync keeps working from memory */ })
}

/** Forget the in-memory sequence, e.g. after unlinking this device. */
export function resetSyncBaseline(): void {
  baselineCache = null
  baselineId = ''
}

/* ---- unsynced work, failures and serialization ---- */

/** Set while this device has a write the slot may not have. Persisted because
 *  the retry timer dies with the tab: without it, an edit made just before the
 *  tab closed (or a push that failed and then lost its page) would stay local
 *  until the user happened to edit again. */
const DIRTY_KEY = 'byok.sync.dirty'
const markUnsynced = (): void => {
  try { if (localStorage.getItem(DIRTY_KEY) !== '1') localStorage.setItem(DIRTY_KEY, '1') } catch { /* blocked storage */ }
}
const clearUnsynced = (): void => { try { localStorage.removeItem(DIRTY_KEY) } catch { /* blocked storage */ } }
/** Whether a previous session left a push unfinished, so starting the runtime
 *  should retry it once. */
export const hasUnsyncedWork = (): boolean => { try { return localStorage.getItem(DIRTY_KEY) === '1' } catch { return false } }
/** A finished write (or a confirmed no-op) settles the marker, unless another
 *  change landed while the request was in flight. */
const settleUnsynced = (): void => { if (!pendingDirty) clearUnsynced() }

/** Consecutive failed pushes, for the backoff step; reset by any success. */
let pushFailures = 0
let syncFailure: { message: string; at: number } | null = null
/** Set when a background request failed in a way retrying cannot fix, so the
 *  periodic pull stops instead of asking every five minutes forever. Cleared by
 *  a new token (the only thing that can fix a credential) . */
let stalled = false

const recordSyncFailure = (error: unknown): void => {
  syncFailure = { message: String((error as Error)?.message ?? error), at: Date.now() }
}
/** The last background sync failure that will not fix itself on retry, for the
 *  settings panel. `null` once a request succeeds or the token changes. */
export const getSyncFailure = (): { message: string; at: number } | null => syncFailure

/* One push or pull at a time. A push computes a delta from the baseline, then
 * writes a baseline describing the server's copy; a pull that applied changes
 * in between would leave that baseline describing a state that never existed,
 * and two pushes from this tab would race each other to the same `baseSeq` for
 * no reason. Requests time out (see syncClient), so this queue cannot wedge. */
let syncQueue: Promise<unknown> = Promise.resolve()
function serialize<T>(run: () => Promise<T>): Promise<T> {
  const next = syncQueue.then(run, run)
  syncQueue = next.catch(() => { /* the queue must keep moving */ })
  return next
}

const decryptDelta = async (raw: unknown, token: string): Promise<SyncDelta> => {
  // The server returns change-log entries as `{ seq, delta }` so a pull can be
  // ordered and verified; the envelope itself is inside `delta`.
  const envelope = raw && typeof raw === 'object' && 'delta' in raw ? (raw as { delta: unknown }).delta : raw
  const value = await decryptSyncDelta(envelope, token)
  if (!value || typeof value !== 'object' || (value as SyncDelta).v !== 1) {
    throw Error('That sync change was made by an incompatible app version.')
  }
  return value as SyncDelta
}

/** Decode the per-message rows of a pull into the same delta shape the merge
 *  engine already understands. */
async function rowsDeltaOf(r: SyncPullResult, token: string): Promise<SyncDelta | null> {
  return chatChangesToDelta(r.chats, r.messages, token)
}

/** Fetch and decrypt the remote slot without touching local state. Used by the
 *  linking flow: a new device receives the complete save plus any deltas
 *  layered on it, then chooses how to combine it with this device. */
export function fetchRemote(token = getSyncToken()): Promise<{ data: SyncData; updatedAt: number; backend: string; seq: number }> {
  return serialize(() => fetchRemoteUnlocked(token))
}

async function fetchRemoteUnlocked(token: string): Promise<{ data: SyncData; updatedAt: number; backend: string; seq: number }> {
  if (!token) throw Error('No sync token on this device.')
  let r = await syncPull(token)
  if (!r.payload) throw Error('The sync slot returned no complete snapshot.')
  let seq = Number(r.seq) || 0
  let data: SyncData | null = null
  // The server caps one page; a link is complete only when it says there is no
  // more. Each page is the snapshot (first page) or the rows after `seq`.
  for (let page = 0; ; page++) {
    if (page >= SYNC_PULL_PAGE_MAX) throw Error(PAGE_LIMIT_MESSAGE)
    learnSlotPolicy(r)
    const rows = await rowsDeltaOf(r, token)
    if (r.payload) {
      const payload = await decryptSyncPayload(r.payload, token)
      assertCompatible(payload, r.exportVersion, r.storeVersion)
      // A snapshot after the first page means the slot compacted mid-read. Its
      // settings are the new base; the rows already read are kept.
      data = data ? applySnapshotOnto(data, shapePulledSnapshot(toSyncData(payload))) : toSyncData(payload)
    }
    for (const raw of r.deltas ?? []) data = applySyncDelta(data as SyncData, await decryptDelta(raw, token))
    if (rows) data = applySyncDelta(data as SyncData, rows)
    if (!r.more) break
    r = await syncPull(token, seq)
    const nextSeq = Number(r.seq) || 0
    if (r.upToDate) break
    // `more` with no advance cannot be resumed in a one-shot read. Returning
    // what we have would adopt a partial slot as the device's whole history.
    if (nextSeq <= seq) throw Error('The sync slot changed while it was being read. Try again to link it completely.')
    seq = nextSeq
  }
  // The preview shows what the slot holds: shape it by the slot's policy, not
  // by this device's (still unchanged) setting.
  const shaped = shapeSyncData(data as SyncData, { ...getSyncShapeOptions(), chats: getSyncChats() || knownSlotChats() === true })
  return { data: shaped, updatedAt: r.updatedAt, backend: r.backend, seq }
}

/** Pull the remote changes after this device's last sequence and merge them
 *  into local state. Returns the merge, which the caller can push if it wants
 *  both devices to converge. */
export function pullAndMerge(token = getSyncToken()): Promise<{ data: SyncData; updatedAt: number; backend: string; seq: number }> {
  return serialize(() => pullAndMergeUnlocked(token))
}

async function pullAndMergeUnlocked(token: string): Promise<{ data: SyncData; updatedAt: number; backend: string; seq: number }> {
  if (!token) throw Error('No sync token on this device.')
  let base = await loadBaseline(token)
  let r = await syncPull(token, base.seq)
  let seq = Number(r.seq) || 0
  adoptSlotPolicy(r)
  if (r.upToDate) {
    setLastSync(r.updatedAt)
    return { data: readLocalData(), updatedAt: r.updatedAt, backend: r.backend, seq }
  }
  // A page is not the slot. Apply each page and advance the baseline to the
  // sequence it delivered, so a failure mid-history resumes from there instead
  // of reporting a position the device never received.
  for (let page = 0; ; page++) {
    if (page >= SYNC_PULL_PAGE_MAX) throw Error(PAGE_LIMIT_MESSAGE)
    const rows = await rowsDeltaOf(r, token)
    const payload = r.payload ? await decryptSyncPayload(r.payload, token) : null
    if (payload) assertCompatible(payload, r.exportVersion, r.storeVersion)
    const deltas = await Promise.all((r.deltas ?? []).map(raw => decryptDelta(raw, token)))
    let data: SyncData
    let nextBase: SyncBaseline

    // A full merge is valid only for the *complete* remote state: the snapshot
    // plus every row, which is the first pull against an empty baseline with
    // nothing left to page. Any other payload (a compaction while this device
    // is behind, or page 2+ of a link) carries only the rows after `since`, so
    // merging it whole would keep the richer local chat and drop the page — and
    // the baseline built from the partial page would then tombstone those rows
    // on the next push.
    if (payload && base.seq === 0 && !r.more) {
      // First pull of a slot this device has never read: rebuild the complete
      // remote state and smart-merge it with this device.
      let remote = toSyncData(payload)
      for (const delta of deltas) remote = applySyncDelta(remote, delta)
      if (rows) remote = applySyncDelta(remote, rows)
      // Older builds uploaded whole conversations with their attachments; strip
      // them before this device merges or baselines the remote state.
      remote = shapePulledSnapshot(remote)
      const local = readLocalData()
      recordSyncConflicts(detectChatConflicts(local.chats, remote.chats))
      data = mergeSyncData(local, remote, 'merge')
      nextBase = baselineFromData(remote, base.tokenId, seq)
    } else {
      // A page, not the slot: apply it to what is already here. A snapshot page
      // contributes settings and workspaces; its chat rows are only the ones
      // after `since`, so the chat baseline continues from the last page.
      data = readLocalData()
      nextBase = base
      if (payload) {
        const snapshot = shapePulledSnapshot(toSyncData(payload))
        data = applySnapshotOnto(data, snapshot)
        nextBase = { ...baselineFromData({ ...snapshot, chats: [] }, base.tokenId, seq), chats: base.chats }
      }
      for (const delta of deltas) {
        data = applySyncDelta(data, delta)
        nextBase = applyDeltaToBaseline(nextBase, delta)
      }
      if (rows) {
        data = applySyncDelta(data, rows)
        nextBase = applyDeltaToBaseline(nextBase, rows)
      }
    }
    nextBase = { ...nextBase, seq }
    applySyncData(data)
    setBaseline(nextBase)
    setLastSync(r.updatedAt)
    base = nextBase
    if (!r.more) break
    r = await syncPull(token, seq)
    adoptSlotPolicy(r)
    const nextSeq = Number(r.seq) || 0
    // A page that does not advance cannot be resumed from; the baseline is
    // already at the last sequence delivered, so the next cycle continues.
    if (r.upToDate || nextSeq <= seq) break
    seq = nextSeq
  }
  return { data: readLocalData(), updatedAt: r.updatedAt, backend: r.backend, seq }
}

/** A slot this device must (re)seed rather than merge into. Deliberately
 *  status/code only: matching the message text used to classify a 401 "unknown
 *  or incorrect sync token" as an empty slot, which sent a wrong key down the
 *  seed-a-new-slot path and cost an extra rejected request. */
export const isMissingSlot = (error: unknown): boolean => {
  const e = error as { status?: number; code?: string }
  return e?.status === 404 || e?.status === 410 || e?.code === 'empty' || e?.code === 'expired'
}

/** Errors that the identical request will hit again on every retry: a rejected
 *  credential, a payload over the server's limit, or data this build cannot
 *  read. Retrying them is a request storm with no chance of success, so the
 *  background loop stops and keeps the message instead of polling forever. */
export function isPermanentSyncError(error: unknown): boolean {
  const e = error as { status?: number; code?: string; message?: string }
  const status = Number(e?.status)
  if (status === 401 || status === 403 || status === 413) return true
  const code = String(e?.code ?? '')
  if (code === 'bad_token' || code === 'too_large' || code === 'bad_payload') return true
  return /incompatible app version|uses export v|too large to (?:encrypt|prepare|store|unpack)|corrupt|wrong sync token/i.test(String(e?.message ?? ''))
}
const isConflict = (error: unknown): boolean =>
  (error as { status?: number }).status === 409 || (error as { code?: string }).code === 'sync_conflict'

/** Chat rows for a full push. A first push sends everything; a compacting
 *  push diffs against the current baseline so a chat deleted locally while the
 *  log was full still produces its tombstone. Large saves are split into
 *  requests the transport can carry. */
async function fullChatPushes(data: SyncData, token: string): Promise<SyncChatPush[]> {
  if (!getSyncChats()) return []
  const base = await loadBaseline(token)
  const from = base.seq > 0 ? base : emptyBaseline(tokenIdFor(token), 0)
  const all = computeSyncDelta(from, data)
  return encryptChatPushChunks(all?.chats, token)
}

/** Send the remaining chat chunks after the request that seeded the slot. */
async function pushChatChunks(token: string, chunks: SyncChatPush[], fromSeq: number): Promise<number> {
  let seq = fromSeq
  for (const chunk of chunks) {
    const r = await syncPush(token, { chats: chunk, baseSeq: seq, storeVersion: STORE_VERSION, exportVersion: 4, chatStore: true, at: Date.now() })
    seq = Number(r.seq) || 0
  }
  return seq
}

async function pushFull(token: string, baseSeq: number): Promise<{ updatedAt: number; backend: string; seq: number }> {
  const data = shapeSyncData(readLocalData(), getSyncShapeOptions())
  // Conversations never ride the snapshot: with the chat store on they travel
  // as one row per message, and with it off they do not travel at all.
  const payload = buildSyncPayload({ storeVersion: STORE_VERSION, settings: data.settings, chats: [], workspaces: data.workspaces, selectedRevision: data.selectedRevision })
  const [firstChunk, ...restChunks] = await fullChatPushes(data, token)
  const r = await syncPush(token, {
    payload: await encryptSyncPayload(payload, token),
    baseSeq,
    storeVersion: payload.storeVersion,
    exportVersion: payload.v,
    // Explicit when this device owns the policy; otherwise the slot's own
    // policy, never a bare `false` that would erase another device's rows.
    chatStore: chatStoreForPush(),
    ...(firstChunk ? { chats: firstChunk } : {}),
    at: Date.now(),
  })
  const seq = await pushChatChunks(token, restChunks, Number(r.seq) || 0)
  setBaseline(baselineFromData(data, tokenIdFor(token), seq))
  setLastSync(r.updatedAt)
  settleUnsynced()
  return { updatedAt: r.updatedAt, backend: r.backend, seq }
}

/** A full push can lose a race with another device; pull its changes, merge,
 *  and try again. Used for the first push and for log compaction. */
async function pushFullWithRetry(token: string, baseSeq: number): Promise<{ updatedAt: number; backend: string; seq: number }> {
  let base = baseSeq
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await pushFull(token, base)
    } catch (error) {
      if (!isConflict(error)) throw error
      await pullAndMergeUnlocked(token)
      base = (await loadBaseline(token)).seq
    }
  }
  throw Error('Sync kept conflicting with another device. Try again in a moment.')
}

/** Encrypt and upload the current local state as a delta (or a full snapshot
 *  on a first push / after the server asks for compaction). */
export function pushNow(token = getSyncToken()): Promise<{ updatedAt: number; backend: string; seq: number }> {
  return serialize(() => pushNowUnlocked(token))
}

async function pushNowUnlocked(token: string): Promise<{ updatedAt: number; backend: string; seq: number }> {
  if (!token) throw Error('No sync token on this device.')
  // A push is now owed to the slot, whether this one succeeds or not.
  markUnsynced()
  // Pull-and-merge first: a delta based on an older sequence would be rejected
  // (and a full push could erase newer work). A first push to an empty slot
  // fails here and proceeds to seed it.
  let pullError: unknown = null
  try { await pullAndMergeUnlocked(token) } catch (error) { pullError = error }
  let base = await loadBaseline(token)

  // A storage option changed: the stored snapshot itself must be replaced, not
  // patched, or the previous credentials/chats would remain in the slot. The
  // marker is cleared only after the rewrite has landed: clearing it up front
  // lost the request on the first failure, and later deltas patch a snapshot
  // that still holds the data the user just switched off.
  if (rewritePending()) {
    const done = await pushFullWithRetry(token, base.seq)
    markRewrite(false)
    return done
  }

  // A first push, or the slot disappeared (server restart, expiry). Re-seed
  // with a complete snapshot; if the slot actually exists, the server's 409
  // sends us through pull-and-merge before retrying, so nothing is overwritten.
  if (base.seq === 0 || (pullError && isMissingSlot(pullError))) {
    if (pullError && !isMissingSlot(pullError)) throw pullError
    return pushFullWithRetry(token, 0)
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    const data = shapeSyncData(readLocalData(), getSyncShapeOptions())
    const delta = computeSyncDelta(base, data)
    if (!delta) { settleUnsynced(); return { updatedAt: getLastSync(), backend: 'up-to-date', seq: base.seq } }
    const settingsDelta = settingsOnlyDelta(delta)
    const chatStore = chatStoreForPush()
    const chats = chatStore
      ? await encryptChatPush(delta.chats, token)
      // With the store off, chat deletions only exist to clear an older slot:
      // the flag tells the server to erase its rows, so no rows need to travel.
      // A delta may carry tombstones (`{ id, at }`) rather than bare ids; the
      // erase path only needs the id, and the server ignores anything else.
      : (delta.chats?.del?.length ? { del: delta.chats.del.map((entry) => typeof entry === 'string' ? entry : (entry as unknown as { id: string }).id) } : undefined)
    // A delta is one request. When the sealed chat rows would not fit beside
    // the snapshot budget, the chunked full push is the only path that can
    // carry this change; a 413 here is classified as permanent, so the change
    // would otherwise sit unsynced forever.
    if (chats && !chatPushFitsOneRequest(chats)) return pushFullWithRetry(token, base.seq)
    try {
      const r = await syncPush(token, {
        ...(settingsDelta ? { delta: await encryptSyncDelta(settingsDelta, token) } : {}),
        ...(chats ? { chats } : {}),
        baseSeq: base.seq,
        storeVersion: STORE_VERSION,
        exportVersion: 4,
        chatStore,
        at: delta.at,
      })
      const seq = Number(r.seq) || 0
      // The delta just landed, so the new baseline is the old one advanced by
      // it. Rebuilding it from the whole store rehashed every message for no
      // new information (PERF-03).
      setBaseline(baselineAfterPush(base, delta, tokenIdFor(token), seq))
      setLastSync(r.updatedAt)
      settleUnsynced()
      // The log is full. Replace it with one complete snapshot now, so a new
      // device never has to replay an unbounded chain of deltas.
      if (r.compact) return pushFullWithRetry(token, seq)
      return { updatedAt: r.updatedAt, backend: r.backend, seq }
    } catch (error) {
      if (!isConflict(error)) throw error
      try {
        await pullAndMergeUnlocked(token)
      } catch (pullError) {
        // The slot disappeared between our pull and our write (server restart
        // or expiry). Re-seed it with a full snapshot instead of looping.
        if (isMissingSlot(pullError)) return pushFullWithRetry(token, 0)
        throw pullError
      }
      base = await loadBaseline(token)
    }
  }
  throw Error('Sync kept conflicting with another device. Try again in a moment.')
}

/** Apply a freshly linked remote snapshot using the chosen merge mode, then
 *  upload the result so the two devices agree. A first link sends the complete
 *  save; later writes are deltas. */
export function linkAndMerge(token: string, mode: 'merge' | 'remote' | 'local', remote: SyncData, remoteSeq = 0): Promise<{ updatedAt: number; backend: string; seq: number }> {
  return serialize(() => linkAndMergeUnlocked(token, mode, remote, remoteSeq))
}

async function linkAndMergeUnlocked(token: string, mode: 'merge' | 'remote' | 'local', remote: SyncData, remoteSeq: number): Promise<{ updatedAt: number; backend: string; seq: number }> {
  // The user confirmed the link: now this device adopts the slot's policy if
  // its own user never chose one. Before this point it is only a preview.
  adoptLearnedSlotPolicy()
  const local = readLocalData()
  if (mode === 'merge') recordSyncConflicts(detectChatConflicts(local.chats, remote.chats))
  const data = mergeSyncData(local, remote, mode)
  // Chats are not stored unless the user opted in. A slot whose own policy
  // says chats are off cannot mean "delete every conversation here", even
  // when this device enabled chat storage for a previous slot and that flag
  // survived the unlink. Keep local chats in that case too.
  if (mode === 'remote' && (!getSyncChats() || knownSlotChats() === false)) data.chats = local.chats
  applySyncData(data)
  // "Use the other device" is exactly what the slot already holds: adopting it
  // needs no upload at all. The baseline is the remote state, so any local-only
  // settings still ride the next delta.
  if (mode === 'remote') {
    setBaseline(baselineFromData(remote, tokenIdFor(token), remoteSeq))
    setLastSync(Date.now())
    return { updatedAt: Date.now(), backend: 'remote', seq: remoteSeq }
  }
  const shaped = shapeSyncData(data, getSyncShapeOptions())
  const payload = buildSyncPayload({ storeVersion: STORE_VERSION, settings: shaped.settings, chats: [], workspaces: shaped.workspaces, selectedRevision: shaped.selectedRevision })
  const [firstChunk, ...restChunks] = await fullChatPushes(shaped, token)
  const r = await syncPush(token, {
    payload: await encryptSyncPayload(payload, token),
    baseSeq: remoteSeq,
    storeVersion: payload.storeVersion,
    exportVersion: payload.v,
    chatStore: chatStoreForPush(),
    ...(firstChunk ? { chats: firstChunk } : {}),
    at: Date.now(),
  })
  const seq = await pushChatChunks(token, restChunks, Number(r.seq) || 0)
  setBaseline(baselineFromData(shaped, tokenIdFor(token), seq))
  setLastSync(r.updatedAt)
  settleUnsynced()
  return { updatedAt: r.updatedAt, backend: r.backend, seq }
}

/* ---- background loops ---- */

let started = false
let pushing = false
let pendingDirty = false
let pushTimer: ReturnType<typeof setTimeout> | null = null
/** Whether `pushTimer` is a backoff timer rather than the edit debounce. */
let retryTimer = false
let watcherSettings: Record<string, unknown> = {}
let watcherChats: unknown = null
let watcherWorkspaces: unknown = null
let watcherSelected: unknown = null

/** The synchronisable slice of local state (everything but live-only fields). */
const snapshot = () => {
  const s = useS.getState() as unknown as Record<string, unknown>
  const { chats, workspaces, selectedRevision, ...settings } = s
  for (const k of SYNC_LIVE_ONLY) delete settings[k]
  return { settings, chats, workspaces, selectedRevision }
}
const refreshWatchers = () => {
  const { settings, chats, workspaces, selectedRevision } = snapshot()
  watcherSettings = settings
  watcherChats = chats
  watcherWorkspaces = workspaces
  watcherSelected = selectedRevision
}

/** Arm a push. `retry` marks a backoff timer, which a fresh edit may re-arm to
 *  the short debounce: a user action must not queue behind an eight-minute
 *  wait, while a retry must never shorten a debounce already in flight. */
const schedulePush = (delay = SYNC_PUSH_DEBOUNCE_MS, retry = false) => {
  if (pushTimer) {
    if (retry || !retryTimer) return
    clearTimeout(pushTimer)
    pushTimer = null
  }
  retryTimer = retry
  // Marked while the write is only scheduled, so closing the tab inside the
  // debounce still leaves a retry for the next start.
  markUnsynced()
  pushTimer = setTimeout(() => {
    pushTimer = null
    retryTimer = false
    if (!autoSyncEnabled()) return
    // A reply, an in-flight push or an incoming merge pauses the write, but
    // the change stays dirty and is retried when that state clears.
    if (pushing || applying || useS.getState().busy) { pendingDirty = true; return }
    if (!pendingDirty) return
    pendingDirty = false
    pushing = true
    void pushNow()
      .then(() => { pushFailures = 0; syncFailure = null })
      .catch((error: unknown) => {
        // A rejected token, an oversized payload or data this build cannot read
        // fails identically on every retry. Stop the timer, keep the change
        // marked for a later edit or reload, and keep the message for the UI.
        if (isPermanentSyncError(error)) { pendingDirty = false; recordSyncFailure(error); return }
        pendingDirty = true
        pushFailures += 1
        schedulePush(syncRetryDelay(pushFailures), true)
      })
      .finally(() => {
        pushing = false
        // A change that landed during the push still needs its own write.
        if (pendingDirty && !pushTimer) schedulePush()
      })
  }, delay)
}

/** Shallow compare of the synchronisable slice: immutable updates replace the
 *  object or array they touch, so reference equality is enough and cheap. */
const changed = () => {
  const { settings, chats, workspaces, selectedRevision } = snapshot()
  // Settings-only devices need no pre-push pull for local chat edits.
  const chatChanged = chats !== watcherChats || workspaces !== watcherWorkspaces || selectedRevision !== watcherSelected
  let dirty = chatChanged && getSyncChats()
  if (!dirty) {
    const keys = new Set([...Object.keys(watcherSettings), ...Object.keys(settings)])
    for (const k of keys) if (watcherSettings[k] !== settings[k]) { dirty = true; break }
  }
  watcherSettings = settings
  watcherChats = chats
  watcherWorkspaces = workspaces
  watcherSelected = selectedRevision
  return dirty
}

/** Start the background pull/push loops. Safe to call once; idempotent. */
export function startSyncRuntime(): void {
  if (!DEVICE_SYNC_ENABLED || started || typeof window === 'undefined') return
  started = true
  refreshWatchers()
  // A push armed (or attempted) before this tab closed never ran its timer, and
  // refreshWatchers above has just adopted the current state as the synced
  // baseline, so nothing else would schedule it. Retry it now.
  if (hasUnsyncedWork() && autoSyncEnabled()) { pendingDirty = true; schedulePush() }
  let lastPull = 0
  const pull = () => {
    // A scheduled push already pulls first. Hidden tabs catch up on visibility.
    if (document.hidden || pushing || pushTimer || !autoSyncEnabled() || applying || useS.getState().busy) return
    // A rejected credential does not fix itself by being asked every five
    // minutes; the token has to change first (see setSyncToken).
    if (stalled) return
    // Focus/visibility events can flap; never pull more than once a minute.
    if (Date.now() - lastPull < 60_000) return
    lastPull = Date.now()
    void pullAndMerge().catch((error: unknown) => {
      // Offline and empty slots stay quiet and are retried on the next tick;
      // anything permanent is recorded and stops the poll.
      if (isPermanentSyncError(error)) { stalled = true; recordSyncFailure(error) }
    })
  }
  // A short delay lets durable storage hydrate before the first merge.
  setTimeout(pull, 1500)
  setInterval(pull, SYNC_PULL_INTERVAL_MS)
  window.addEventListener('focus', pull)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull() })
  useS.subscribe(() => {
    if (!autoSyncEnabled() || applying) return
    if (changed()) pendingDirty = true
    if (pendingDirty && !useS.getState().busy) schedulePush()
  })
}
