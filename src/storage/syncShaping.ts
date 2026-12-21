/* What actually travels to the remote sync slot.
 *
 * Local storage keeps the full conversation; a sync payload keeps the
 * user-facing story and nothing else:
 *
 *   - message text, bylines, model labels, token counts and timings;
 *   - tool-call indicators (which tool ran, whether it failed, how long it
 *     took) without their arguments or results;
 *   - research narration, the plan and the final report, without the evidence
 *     transcripts behind them;
 *   - project names and file names, without the extracted file text;
 *   - settings, without credentials unless the user explicitly opted in.
 *
 * Uploaded file bodies, workspace file bodies, removed preset prompts, raw
 * request/response bodies, retry alternatives and older workspace revisions
 * stay local. Shapes are plain data, so the module is pure and unit-testable.
 */

import { isObj, leanChat, leanMessage, leanProject } from './lean'
import { jsonBytes, utf8Bytes } from './bytes'
import type { SyncData } from './syncMerge'

type Obj = Record<string, unknown>

const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const clip = (v: string, n: number): string => (v.length > n ? `${v.slice(0, n)}…` : v)

/** Caps for the one large user-facing artifact that still travels: the latest
 *  workspace revision. A single file larger than this is a generated binary or
 *  a data dump; storing it on every workspace edit is not worth the transfer,
 *  so it is truncated with an explicit marker rather than silently dropped. */
export const WORKSPACE_FILE_MAX_CHARS = 24_000
export const WORKSPACE_TOTAL_MAX_CHARS = 400_000

const SYNC_MESSAGE_OPTIONS = {
  toolResultChars: 0,
  toolArgChars: 0,
    researchChars: 1200,
  toolTextChars: 2000,
  alternatives: false,
}

/** One uploaded message must fit the request budget the chunker enforces. The
 *  app will happily hold a 600k-character reply plus a 600k tool summary plus a
 *  fork of 32 alternate transcripts, and the shaper keeps all three, so a
 *  single legal message can otherwise seal to a record no request can carry
 *  (or, worse, be refused on read by the decrypt cap). Local copies are
 *  untouched: this only shapes what travels. */
export const SYNC_MESSAGE_MAX_BYTES = 1_400_000

function capMessageForSync(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const json = JSON.stringify(value)
  // Cheap pre-check: UTF-16 length × 3 is an upper bound on UTF-8 bytes, so a
  // small message skips encoding entirely.
  if (json.length * 3 <= SYNC_MESSAGE_MAX_BYTES) return value
  if (utf8Bytes(json) <= SYNC_MESSAGE_MAX_BYTES) return value
  const out: Obj = { ...(value as Obj) }
  // Heaviest first: fork transcripts are 32 × 500 nested messages, tool rounds
  // repeat the visible text. The reader-facing reply text is clipped last.
  for (const key of ['fork', 'toolRounds'] as const) {
    if (!(key in out)) continue
    delete out[key]
    if (jsonBytes(out) <= SYNC_MESSAGE_MAX_BYTES) return { ...out, truncated: true }
  }
  for (const key of ['toolFinal', 't'] as const) {
    if (typeof out[key] !== 'string') continue
    out[key] = clip(out[key] as string, Math.floor(SYNC_MESSAGE_MAX_BYTES / 4))
    if (jsonBytes(out) <= SYNC_MESSAGE_MAX_BYTES) return { ...out, truncated: true }
  }
  return { ...out, truncated: true }
}

/* The store is immutable: an unchanged message keeps its identity across pushes.
 * Cache the shaped copy by identity so a push does not re-walk the whole history,
 * and so syncDelta's hash cache hits on the stable shaped object. */
const shapedMessages = new WeakMap<object, unknown>()
function shapeMessageCached(m: unknown): unknown {
  if (!isObj(m)) return capMessageForSync(leanMessage(m, SYNC_MESSAGE_OPTIONS))
  const hit = shapedMessages.get(m)
  if (hit !== undefined) return hit
  const out = capMessageForSync(leanMessage(m, SYNC_MESSAGE_OPTIONS))
  shapedMessages.set(m, out)
  return out
}

export function shapeChatForSync(c: unknown): unknown {
  if (!isObj(c) || !Array.isArray(c.msgs)) return leanChat(c, SYNC_MESSAGE_OPTIONS)
  const head = leanChat({ ...c, msgs: [] }, SYNC_MESSAGE_OPTIONS) as Obj
  return { ...head, msgs: c.msgs.map(shapeMessageCached) }
}

/** Workspaces are generated project files, so they are user-facing and only
 *  exist when chats are stored. Only the latest revision is synced (older
 *  history stays local) and its bodies are capped; a capped file says so. */
export function shapeWorkspacesForSync(value: unknown): Obj {
  const out: Obj = {}
  let budget = WORKSPACE_TOTAL_MAX_CHARS
  for (const [id, ws] of Object.entries(obj(value))) {
    const w = obj(ws)
    const revisions = arr(w.revisions)
    const latest = revisions.length ? revisions[revisions.length - 1] : undefined
    if (!latest || !obj(latest).files) { out[id] = { ...w, revisions: [] }; continue }
    const rev = obj(latest)
    const files = arr(rev.files).map((file) => {
      const f = obj(file)
      if (typeof f.content !== 'string') return f
      const room = Math.max(0, Math.min(WORKSPACE_FILE_MAX_CHARS, budget))
      budget -= Math.min(f.content.length, room)
      if (f.content.length <= room) return f
      return { ...f, content: clip(f.content, room), truncated: true }
    })
    out[id] = { ...w, revisions: [{ ...rev, files }] }
  }
  return out
}

/** Strip credentials from settings unless the user opted into syncing them.
 *  Endpoint keys, every search-provider key, the reader key and MCP headers
 *  are all covered; a provider added later cannot leak by being missed. */
function shapeSettings(settings: Obj, includeKeys: boolean): Obj {
  const out: Obj = { ...settings }
  // Project context files are extracted file text (see leanProject).
  if (Array.isArray(out.projects)) out.projects = out.projects.map(leanProject)
  if (Array.isArray(out.folders)) out.folders = out.folders.map(leanProject)
  if (includeKeys) return out
  // Endpoint headers usually carry a second credential (`Authorization`,
  // `x-api-key`), so they are blanked with the key itself.
  if (Array.isArray(out.eps)) out.eps = out.eps.map((e) => ({ ...obj(e), key: '', headers: '' }))
  if ('gistToken' in out) out.gistToken = ''
  if (isObj(out.codeRun) && isObj(out.codeRun.sandbox)) {
    const sandbox: Obj = {}
    for (const [provider, config] of Object.entries(out.codeRun.sandbox)) {
      if (!isObj(config)) { sandbox[provider] = config; continue }
      const clean: Obj = { ...config }
      if ('key' in clean) clean.key = ''
      if ('apiKey' in clean) clean.apiKey = ''
      sandbox[provider] = clean
    }
    out.codeRun = { ...out.codeRun, sandbox }
  }
  if (out.search && typeof out.search === 'object') out.search = { ...obj(out.search), keys: {}, readerKey: '' }
  // A local MCP server's `env` block often holds an API key, so its values are
  // blanked exactly like the header block (keys stay so the shape is obvious).
  if (Array.isArray(out.mcps)) out.mcps = out.mcps.map((m) => {
    const rec = obj(m)
    const env = rec.env && typeof rec.env === 'object' && !Array.isArray(rec.env)
      ? Object.fromEntries(Object.keys(obj(rec.env)).map((key) => [key, '']))
      : rec.env
    return { ...rec, headers: '', ...(env ? { env } : {}) }
  })
  // A share record's token is the owner credential for editing or revoking a
  // public link; it is minted server-side and stays on the device that made it.
  if (Array.isArray(out.shares)) out.shares = out.shares.map((s) => ({ ...obj(s), token: '' }))
  return out
}

export type SyncShapeOptions = {
  /** Include conversations. Off by default: the server stores settings only. */
  chats?: boolean
  /** Include endpoint/search/MCP credentials. Off by default. */
  includeKeys?: boolean
}

export function shapeSyncData(data: SyncData, options: SyncShapeOptions = {}): SyncData {
  const chats = options.chats === true
  return {
    settings: shapeSettings(data.settings, options.includeKeys === true),
    chats: chats ? data.chats.map(shapeChatForSync) : [],
    workspaces: chats ? shapeWorkspacesForSync(data.workspaces) : {},
    selectedRevision: chats ? data.selectedRevision : {},
  }
}

/** One message, exactly as uploaded. Exposed for tests and for the server-side
 *  equivalent in server/sync.mjs. */
export const shapeMessageForSync = (m: unknown): unknown => shapeMessageCached(m)
