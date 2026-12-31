/* Smart merge for device sync.
 *
 * Pure and side-effect free so the rules stay unit-testable. Two devices that
 * share a sync token hold overlapping-but-not-identical stores: the same chat
 * lives on both, each device also has chats the other never saw, folders and
 * other id-keyed collections drift apart, and settings evolve independently.
 *
 * The merge below never duplicates data:
 *   - chats union by id (the richer copy wins on a collision) and identical
 *     conversations under different ids collapse into one;
 *   - projects with the same name (case-insensitive) become a single project
 *     and every chat that pointed at either id is repointed at the survivor;
 *   - workspaces union by id, their revision lists union by revision id;
 *   - id-keyed collections (endpoints, playlists, commands, skills,
 *     memories, todos) union by id;
 *   - string lists (snips, favorites) and record maps (keys, widgets, prefs, params, …)
 *     merge so neither device loses a value.
 * No DOM, no store imports. */

import { isObj } from './lean'
import { RETIRED_FIELDS, withoutRetiredFields, withoutRetiredPrefs } from '../configIO'

export type SyncMergeMode = 'merge' | 'remote' | 'local'

export type SyncData = {
  settings: Record<string, unknown>
  chats: unknown[]
  workspaces: Record<string, unknown>
  selectedRevision: Record<string, unknown>
}

type Obj = Record<string, unknown>
type AnyChat = { id?: unknown; title?: unknown; folder?: unknown; msgs?: unknown; [k: string]: unknown }

const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const asObj = (v: unknown): Obj => (isObj(v) ? v : {})
const asStrArr = (v: unknown): string[] => asArr(v).filter((x): x is string => typeof x === 'string')

/** Retired settings that older clients may still carry. Drop them from merged
 *  and adopted settings so a synced copy cannot keep dead controls alive. */
export function dropRetiredSettings(settings: Obj): Obj {
  const out: Obj = { ...settings }
  if (isObj(out.prefs)) out.prefs = withoutRetiredPrefs(asObj(out.prefs))
  for (const key of ['search', 'docPrefs', 'codeRun'] as const) {
    if (!isObj(out[key])) continue
    out[key] = withoutRetiredFields(key, asObj(out[key]))
  }
  return out
}

/** The message ids of a chat when every message carries a stable one. `null`
 *  means the chat cannot be compared by sequence and must be treated as a
 *  whole-chat conflict. */
const messageIdSequence = (c: AnyChat): string[] | null => {
  const ids: string[] = []
  for (const m of asArr(c.msgs)) {
    if (!isObj(m) || typeof m.id !== 'string' || !m.id) return null
    ids.push(m.id)
  }
  return ids
}

const sameSequence = (a: string[] | null, b: string[] | null): boolean =>
  !!a && !!b && a.length === b.length && a.every((id, i) => id === b[i])

/* ---- chats ---- */

/** Most recent activity in a chat (max message timestamp); 0 when unknown. */
const chatRecency = (c: AnyChat): number => {
  let t = 0
  for (const m of asArr(c.msgs)) {
    const at = (m as { at?: unknown })?.at
    if (typeof at === 'number' && at > t) t = at
  }
  return t
}

/** A chat is a duplicate of another only when it is non-empty and its message
 *  sequence is identical. Empty chats share the title "New chat" and must never
 *  be collapsed. */
export const chatFingerprint = (c: AnyChat): string | null => {
  const msgs = asArr(c.msgs)
  if (!msgs.length) return null
  const ids = msgs.map((m) => String((m as { id?: unknown })?.id ?? ''))
  if (ids.some((id) => !id)) return null
  return `${String(c.title ?? '')}|${ids.join(',')}`
}

/* Sync shaping drops local-only message fields (process logs, full tool
 * results, research narration). A replaced message therefore looks like a
 * message that never had them. Keep this device's copies when the visible
 * message is unchanged, so a newer chat from another device does not cost the
 * process panel or the sources behind citations. */
const restoreCallResults = (incoming: unknown[], local: unknown[]): unknown[] | null => {
  let changed = false
  const out = incoming.map((round, i) => {
    const mine = local[i]
    if (!isObj(round) || !isObj(mine) || !Array.isArray(round.calls) || !Array.isArray(mine.calls) || round.calls.length !== mine.calls.length) return round
    let callsChanged = false
    const calls = round.calls.map((call, j) => {
      const theirs = (mine.calls as unknown[])[j]
      if (!isObj(call) || !isObj(theirs)) return call
      if (call.name !== theirs.name || call.id !== theirs.id) return call
      const saved: Obj = {}
      for (const field of ['result', 'arguments', 'recallStub', 'refs', 'sourceRefs']) {
        if (call[field] == null && theirs[field] != null) saved[field] = theirs[field]
      }
      if (!Object.keys(saved).length) return call
      callsChanged = true
      return { ...call, ...saved }
    })
    if (!callsChanged) return round
    changed = true
    return { ...round, calls }
  })
  return changed ? out : null
}

export function keepLocalAttemptLog(incoming: unknown, local: unknown): unknown {
  if (!isObj(incoming) || !isObj(local)) return incoming
  if (incoming.t !== local.t || incoming.at !== local.at) return incoming
  const keep: Obj = {}
  if (incoming.log === undefined && Array.isArray(local.log) && local.log.length) keep.log = local.log
  if (incoming.research === undefined && isObj(local.research)) keep.research = local.research
  else if (isObj(incoming.research) && isObj(local.research)) {
    const research: Obj = { ...incoming.research }
    if (research.note === undefined && typeof local.research.note === 'string') research.note = local.research.note
    if (research.note !== undefined) keep.research = research
  }
  if (Array.isArray(incoming.toolRounds) && Array.isArray(local.toolRounds)) {
    const restored = restoreCallResults(incoming.toolRounds, local.toolRounds)
    if (restored) keep.toolRounds = restored
  } else if (incoming.toolRounds === undefined && Array.isArray(local.toolRounds)) keep.toolRounds = local.toolRounds
  return Object.keys(keep).length ? { ...incoming, ...keep } : incoming
}

/** Keep local attempt logs while adopting an incoming chat, matching messages
 *  by id and only where their visible content did not change. */
export function keepLocalChatLogs(incoming: unknown, local: unknown): unknown {
  if (!isObj(incoming) || !isObj(local)) return incoming
  const mine = new Map<string, Obj>()
  for (const m of asArr(local.msgs)) {
    if (isObj(m) && typeof m.id === 'string') mine.set(m.id, m)
  }
  return {
    ...incoming,
    msgs: asArr(incoming.msgs).map((m) => {
      const localMsg = isObj(m) && typeof m.id === 'string' ? mine.get(m.id) : undefined
      return localMsg ? keepLocalAttemptLog(m, localMsg) : m
    }),
  }
}

const keepLocalChatsLogs = (localChats: unknown[], remoteChats: unknown[]): unknown[] => {
  const mine = new Map<string, Obj>()
  for (const c of localChats) if (isObj(c) && typeof c.id === 'string') mine.set(c.id, c)
  return remoteChats.map((c) => {
    const local = isObj(c) && typeof c.id === 'string' ? mine.get(c.id) : undefined
    return local ? keepLocalChatLogs(c, local) : c
  })
}

export function mergeChats(localChats: unknown[], remoteChats: unknown[]): unknown[] {
  const byId = new Map<string, AnyChat>()
  const order: string[] = []
  const add = (c: unknown, allowReplace: boolean) => {
    if (!isObj(c) || typeof c.id !== 'string') return
    const id = c.id
    const chat = c as AnyChat
    const prev = byId.get(id)
    if (!prev) { byId.set(id, chat); order.push(id); return }
    if (!allowReplace) return
    // A rename, archive, pin or bookmark change carries no message timestamp,
    // so the recency test below cannot see it: two copies with the same
    // message ids used to keep the local chat and silently drop the change.
    // Ids identify messages, though, they do not freeze their content: a
    // streamed reply mutates the same message id in place (`src/store.ts`
    // streaming patch), and the manual "Pull and merge" path is not gated on
    // `busy`. So take the slot's chat metadata but keep this device's `msgs`;
    // the next delta carries their content to the slot. Chat-level fields
    // (title, archived, pin, bookmarks, compact) have no in-place mutation and
    // do come from the shared copy.
    if (sameSequence(messageIdSequence(chat), messageIdSequence(prev))) {
      const merged: AnyChat = { ...prev, ...chat, msgs: prev.msgs }
      // A chat-level fork holds continuations before the first message; a local
      // one is live work, so it is kept rather than replaced by an older copy.
      if (prev.fork) merged.fork = prev.fork
      byId.set(id, merged)
      return
    }
    const newer = chatRecency(chat) > chatRecency(prev)
    const richer = chatRecency(chat) === chatRecency(prev) && asArr(chat.msgs).length > asArr(prev.msgs).length
    if (newer || richer) {
      // The sequence differs, so the richer copy supplies the chat and the
      // order, but every id both sides have keeps this device's message: a
      // same-id content change is a live turn or an edit, and edits normally
      // fork to a new id. Local-only ids are not appended: without the sync
      // baseline a remote delete is indistinguishable from a local addition
      // (the open three-way merge in FS-12).
      const localMsgs = new Map<string, Obj>()
      for (const m of asArr(prev.msgs)) if (isObj(m) && typeof m.id === 'string') localMsgs.set(m.id, m)
      const adopted = keepLocalChatLogs(chat, prev) as AnyChat
      byId.set(id, {
        ...adopted,
        msgs: asArr(adopted.msgs).map((m) => {
          if (!isObj(m) || typeof m.id !== 'string') return m
          const local = localMsgs.get(m.id)
          if (!local) return m
          // A completed local turn carries at least one attempt in its usage
          // log; when the remote copy of the same id differs, that is an edit
          // (or a reply finished on the other device) and wins. No log, or an
          // empty one (the shape of a reply that is still streaming), means the
          // local turn is live: keep its text for the next delta.
          return Array.isArray(local.log) && local.log.length ? m : local
        }),
      })
    }
  }
  for (const c of localChats) add(c, false)
  for (const c of remoteChats) add(c, true)
  const seen = new Set<string>()
  const out: unknown[] = []
  for (const id of order) {
    const chat = byId.get(id) as AnyChat
    const fp = chatFingerprint(chat)
    if (fp) {
      if (seen.has(fp)) continue
      seen.add(fp)
    }
    out.push(chat)
  }
  return out
}

/* ---- projects ---- */

/** Union projects by id (local order and value win), then collapse projects
 *  that share a name onto one survivor, returning a remap from every dropped
 *  id to the survivor so chats can be repointed. Unnamed projects are kept
 *  as-is. On a name collision the survivors' context file lists union by id
 *  (local copy wins on a duplicate id). Legacy `folders` payloads are read
 *  through the same path. */
function mergeProjects(localProjects: unknown[], remoteProjects: unknown[]): { projects: Obj[]; remap: Map<string, string> } {
  const norm = (n: unknown) => String(n ?? '').trim().toLowerCase()
  const union: Obj[] = []
  const seenId = new Set<string>()
  for (const f of [...localProjects, ...remoteProjects]) {
    if (!isObj(f) || typeof f.id !== 'string' || seenId.has(f.id)) continue
    seenId.add(f.id)
    union.push({ ...f })
  }
  const byName = new Map<string, Obj>()
  const remap = new Map<string, string>()
  for (const f of union) {
    const name = norm(f.name)
    const key = name === '' ? `#${String(f.id)}` : name
    const existing = byName.get(key)
    if (existing) {
      remap.set(String(f.id), String(existing.id))
      if (typeof existing.open !== 'boolean') existing.open = f.open
      else if (f.open === true) existing.open = true
      // Context files union by id so both devices keep what they added.
      if (Array.isArray(f.context) || Array.isArray(existing.context)) {
        const seen = new Set<string>()
        const merged: Obj[] = []
        for (const file of [...asArr(existing.context), ...asArr(f.context)]) {
          if (!isObj(file) || typeof file.id !== 'string' || seen.has(file.id)) continue
          seen.add(file.id)
          merged.push(file)
        }
        existing.context = merged
      }
    } else {
      byName.set(key, f)
    }
  }
  return { projects: [...byName.values()], remap }
}

const remapChatProjects = (chats: unknown[], remap: Map<string, string>): unknown[] => {
  if (!remap.size) return chats
  return chats.map((c) => {
    if (!isObj(c)) return c
    const key = typeof c.project === 'string' ? c.project : typeof c.folder === 'string' ? c.folder : null
    if (key == null) return c
    const next = remap.get(key)
    // `folder` is kept in lockstep so older clients still sync cleanly.
    return next && next !== key ? { ...c, project: next, folder: next } : c
  })
}

/* ---- workspaces ---- */

export function mergeWorkspace(l: Obj, r: Obj): Obj {
  const revisions: unknown[] = []
  const seen = new Set<string>()
  const push = (rev: unknown) => {
    if (!isObj(rev) || typeof rev.id !== 'string' || seen.has(rev.id)) return
    seen.add(rev.id)
    revisions.push(rev)
  }
  for (const rev of asArr(l.revisions)) push(rev)
  for (const rev of asArr(r.revisions)) push(rev)
  const latest = (ws: Obj): number => {
    let at = 0
    for (const rev of asArr(ws.revisions)) {
      const createdAt = Number((rev as { createdAt?: unknown }).createdAt ?? 0)
      if (createdAt > at) at = createdAt
    }
    return at
  }
  revisions.sort((a, b) => Number((a as { createdAt?: unknown }).createdAt ?? 0) - Number((b as { createdAt?: unknown }).createdAt ?? 0))
  // Revisions union above, but the workspace's own metadata (its name in
  // practice) used to always stay local, which contradicted the delta path:
  // there the incoming copy is the newer truth. Pick the metadata of the side
  // whose latest revision is newer, so a workspace edited and renamed on one
  // device does not revert to the other device's old name on a full merge.
  const base = latest(r) > latest(l) ? { ...l, ...r } : { ...r, ...l }
  return { ...base, revisions }
}

export function mergeWorkspaces(local: unknown, remote: unknown): Record<string, unknown> {
  const l = asObj(local), r = asObj(remote)
  const out: Record<string, unknown> = {}
  const ids = [...Object.keys(l), ...Object.keys(r).filter((k) => !(k in l))]
  for (const id of ids) {
    const a = l[id], b = r[id]
    if (isObj(a) && isObj(b)) out[id] = mergeWorkspace(a, b)
    else out[id] = a ?? b
  }
  return out
}

/* ---- collections ---- */

/** Union arrays of `{ id }` by id; on a collision the first copy (local) wins
 *  unless `pick` chooses otherwise (e.g. the newer memory). */
function unionById(local: unknown[], remote: unknown[], pick?: (a: Obj, b: Obj) => Obj): unknown[] {
  const out: unknown[] = []
  const at = new Map<string, number>()
  const add = (item: unknown) => {
    if (!isObj(item) || typeof item.id !== 'string') return
    const idx = at.get(item.id)
    if (idx === undefined) { at.set(item.id, out.length); out.push(item); return }
    if (pick) out[idx] = pick(out[idx] as Obj, item)
  }
  for (const x of local) add(x)
  for (const x of remote) add(x)
  return out
}

/** Collections that carry a stable id and should union rather than be replaced. */
const ID_COLLECTIONS = ['eps', 'pls', 'cmds', 'skills', 'todos', 'memories', 'mcps', 'shares'] as const
/** Flat record maps whose keys should union so neither device loses an entry. */
const MAP_FIELDS = ['keys', 'widgets', 'features', 'libraryShow', 'effort', 'routeStats'] as const

/** Merge the search settings.
 *
 * Credentials are blanked in everything that travels to the slot, so a copy
 * that arrives without keys means "not sent", never "cleared": this device's
 * keys and reader key stay. For the same reason such a copy says nothing about
 * which provider those keys belong to — letting its default provider win would
 * leave web search pointing at a provider whose key is blank here, which looks
 * exactly like the key having been erased. So the local provider/reader choice
 * is kept whenever the incoming copy carries no credentials of its own. */
export function mergeSearch(local: unknown, remote: unknown): Obj {
  const l = asObj(local)
  const r = asObj(remote)
  const search: Obj = { ...l, ...r }
  for (const k of RETIRED_FIELDS.search) delete search[k]
  let incomingCreds = false
  const keys = { ...asObj(l.keys) }
  for (const [id, value] of Object.entries(asObj(r.keys))) {
    if (typeof value === 'string' && value) { keys[id] = value; incomingCreds = true }
  }
  search.keys = keys
  const readerKey = String(r.readerKey ?? '') || String(l.readerKey ?? '')
  if (readerKey) search.readerKey = readerKey
  else delete search.readerKey
  if (String(r.readerKey ?? '')) incomingCreds = true
  if (!incomingCreds) {
    for (const k of ['provider', 'readerProvider']) if (k in l) search[k] = l[k]
  }
  return search
}

/** Id-keyed collections whose entries carry a credential. Sync blanks these
 *  fields, so a copy that arrives without one means "not sent", never
 *  "cleared". */
const CRED_FIELDS: Record<string, string[]> = { eps: ['key', 'headers'], mcps: ['headers'], shares: ['token'] }

const modelsAtOf = (endpoint: Obj): number => {
  const at = Number(endpoint.modelsAt)
  return Number.isFinite(at) && at > 0 ? at : 0
}

const stampMap = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const [key, at] of Object.entries(asObj(v))) if (typeof at === 'number' && Number.isFinite(at)) out[key] = at
  return out
}

/** Latest stamp wins per model id, so both devices' deletes and re-adds survive. */
const latestStamps = (a: Record<string, number>, b: Record<string, number>): Record<string, number> => {
  const out = { ...a }
  for (const [key, at] of Object.entries(b)) out[key] = Math.max(out[key] ?? 0, at)
  return out
}

/** Resolve two copies of an endpoint's model list.
 *
 * The list is still an ordered array with no ids, so a union cannot express a
 * deletion: pick the newest edit. On top of that, a model whose delete stamp
 * is at least as new as its add stamp is removed even when the winning copy
 * still contains it, so a stale snapshot (or a later unrelated endpoint edit)
 * cannot restore a row the user deleted. A real re-add clears its stamp
 * (see `modelListEdit`), which is what lets the row come back deliberately. */
export function mergeModelList(local: Obj, remote: Obj): Obj {
  const source = modelsAtOf(remote) > modelsAtOf(local) ? remote : local
  const other = source === local ? remote : local
  // A model list is optional (legacy endpoints carry only `model`): never turn
  // a single-model endpoint into an empty list just because this merge ran.
  const list = Array.isArray(source.models) ? source.models : Array.isArray(other.models) ? other.models : null
  if (!list) return {}
  const adds = latestStamps(stampMap(local.modelAdds), stampMap(remote.modelAdds))
  const drops = latestStamps(stampMap(local.modelDrops), stampMap(remote.modelDrops))
  const models = asStrArr(list).filter((m) => {
    const drop = drops[m]
    return !(drop != null && drop >= (adds[m] ?? 0))
  })
  const at = Math.max(modelsAtOf(local), modelsAtOf(remote))
  const out: Obj = {
    models,
    model: typeof source.model === 'string' && models.includes(source.model) ? source.model : (models[0] ?? ''),
    ...(at ? { modelsAt: at } : {}),
  }
  const keptAdds = Object.fromEntries(Object.entries(adds).filter(([m]) => models.includes(m)))
  const keptDrops = Object.fromEntries(Object.entries(drops).filter(([m]) => !models.includes(m)))
  if (Object.keys(keptAdds).length) out.modelAdds = keptAdds
  if (Object.keys(keptDrops).length) out.modelDrops = keptDrops
  return out
}

/** Merge two copies of one endpoint. Model rows are an ordered list with no
 *  ids, so a union cannot represent a deletion: the newest edit wins, with the
 *  per-model delete stamps applied (see `mergeModelList`). Everything else
 *  stays local-wins, as before. */
export function mergeEndpoint(local: Obj, remote: Obj): Obj {
  return { ...remote, ...local, ...mergeModelList(local, remote) }
}

/** When adopting another device's settings, adopt its endpoint fields but
 *  resolve the model list with this device's delete stamps, so a just-deleted
 *  model is not restored by a stale cloud copy. */
export function keepLocalModelEdits(localEps: unknown, incoming: Obj): Obj {
  const out: Obj = { ...incoming }
  if (!Array.isArray(incoming.eps)) return out
  const mine = new Map<string, Obj>()
  for (const item of asArr(localEps)) {
    const endpoint = asObj(item)
    if (typeof endpoint.id === 'string') mine.set(endpoint.id, endpoint)
  }
  out.eps = incoming.eps.map((item) => {
    const endpoint = asObj(item)
    const local = typeof endpoint.id === 'string' ? mine.get(endpoint.id) : undefined
    return local ? { ...endpoint, ...mergeModelList(local, endpoint) } : item
  })
  return out
}

/** Adopt an incoming settings object while keeping this device's credentials on
 *  the entries it shares. Everything else about an adopted copy is the newer
 *  truth; its credential fields are blank by construction (they never travel),
 *  so applying them as-is would erase the endpoint keys and MCP headers that
 *  exist only here. */
export function keepLocalCredentials(local: Obj, incoming: Obj): Obj {
  const out: Obj = { ...incoming }
  for (const [id, fields] of Object.entries(CRED_FIELDS)) {
    if (!Array.isArray(incoming[id])) continue
    const mine = new Map<string, Obj>()
    for (const item of asArr(local[id])) {
      const x = asObj(item)
      if (typeof x.id === 'string') mine.set(x.id, x)
    }
    if (!mine.size) continue
    out[id] = asArr(incoming[id]).map((item) => {
      const x = asObj(item)
      const kept = typeof x.id === 'string' ? mine.get(x.id) : undefined
      if (!kept) return item
      let next: Obj | null = null
      for (const field of fields) {
        const incomingValue = x[field]
        const localValue = kept[field]
        if (!(typeof incomingValue === 'string' && incomingValue) && typeof localValue === 'string' && localValue) {
          next = next ?? { ...x }
          next[field] = localValue
        }
      }
      return next ?? item
    })
  }
  // The Gist token and sandbox provider keys are credentials too (see
  // keyVault's cover list): a blank copy means "not sent", never "cleared".
  if (typeof local.gistToken === 'string' && local.gistToken && !(typeof out.gistToken === 'string' && out.gistToken)) {
    out.gistToken = local.gistToken
  }
  const localSandbox = asObj(asObj(local.codeRun).sandbox)
  const incomingCodeRun = asObj(out.codeRun)
  const incomingSandbox = asObj(incomingCodeRun.sandbox)
  if (Object.keys(localSandbox).length) {
    const sandbox: Record<string, unknown> = { ...incomingSandbox }
    let restored = false
    for (const [provider, localConfig] of Object.entries(localSandbox)) {
      const mine = asObj(localConfig)
      const hasSecret = (typeof mine.key === 'string' && !!mine.key) || (typeof mine.apiKey === 'string' && !!mine.apiKey)
      if (!isObj(sandbox[provider])) {
        if (hasSecret) { sandbox[provider] = localConfig; restored = true }
        continue
      }
      const theirs = asObj(sandbox[provider])
      let next: Obj | null = null
      for (const field of ['key', 'apiKey']) {
        const value = mine[field]
        if (typeof value === 'string' && value && !(typeof theirs[field] === 'string' && theirs[field])) {
          next = next ?? { ...theirs }
          next[field] = value
        }
      }
      if (next) { sandbox[provider] = next; restored = true }
    }
    if (restored) out.codeRun = { ...incomingCodeRun, sandbox }
  }
  // A local MCP server's env values are blanked on the way out too, so adopt
  // the incoming shape but keep this device's values for the same keys. Read
  // from `out.mcps` (already restored above) so headers survive this pass, and
  // create `env` when the remote omitted it instead of dropping local values.
  if (Array.isArray(out.mcps) && Array.isArray(local.mcps)) {
    const envById = new Map<string, Record<string,string>>()
    for (const item of asArr(local.mcps)) {
      const x = asObj(item)
      if (typeof x.id !== 'string' || !x.env || typeof x.env !== 'object') continue
      const values = Object.fromEntries(Object.entries(asObj(x.env)).filter(([, v]) => typeof v === 'string' && !!v)) as Record<string,string>
      if (Object.keys(values).length) envById.set(x.id, values)
    }
    if (envById.size) {
      out.mcps = asArr(out.mcps).map((item) => {
        const x = asObj(item)
        const kept = typeof x.id === 'string' ? envById.get(x.id) : undefined
        if (!kept) return item
        const env = { ...asObj(x.env) }
        for (const [key, value] of Object.entries(kept)) if (!env[key]) env[key] = value
        return { ...x, env }
      })
    }
  }
  return out
}

/** Project context files carry extracted file text that never travels (see
 *  shapeSyncData). When a remote copy replaces the project list, keep the text
 *  for files whose ids still exist locally, so adopting a rename or a merge
 *  does not silently drop this device's project material. */
export function keepLocalProjectFileText(localProjects: unknown, incoming: Obj): Obj {
  const out: Obj = { ...incoming }
  const texts = new Map<string, Map<string, string>>()
  for (const project of asArr(localProjects)) {
    if (!isObj(project) || typeof project.id !== 'string') continue
    const files = new Map<string, string>()
    for (const file of asArr(project.context)) {
      if (isObj(file) && typeof file.id === 'string' && typeof file.text === 'string' && file.text) files.set(file.id, file.text)
    }
    if (files.size) texts.set(project.id, files)
  }
  if (!texts.size) return out
  const restore = (projects: unknown[]): unknown[] => projects.map((project) => {
    if (!isObj(project) || typeof project.id !== 'string' || !Array.isArray(project.context)) return project
    const byId = texts.get(project.id)
    if (!byId) return project
    return {
      ...project,
      context: project.context.map((file) => {
        if (!isObj(file) || typeof file.id !== 'string') return file
        const text = byId.get(file.id)
        return text && !file.text ? { ...file, text } : file
      }),
    }
  })
  if (Array.isArray(out.projects)) out.projects = restore(out.projects)
  if (Array.isArray(out.folders)) out.folders = restore(out.folders)
  return out
}

export function mergeSettings(local: Obj, remote: Obj, projects: Obj[]): Obj {
  const out: Obj = { ...local, ...remote }
  // Recurse one level into plain objects both sides own (prefs, params,
  // widgetPrefs, search, custom colors, …) so a key set on one device is not
  // wiped by the other device's whole-object value.
  for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    if (isObj(local[k]) && isObj(remote[k])) out[k] = { ...local[k], ...remote[k] }
  }
  // Search credentials are blanked in the remote shape, so a remote `{}` must
  // not wipe this device's keys (or switch it onto a provider whose key it
  // does not have). See mergeSearch.
  if (isObj(local.search) || isObj(remote.search)) out.search = mergeSearch(local.search, remote.search)
  const dedupeByText = (list: unknown[]): unknown[] => {
    const seen = new Set<string>()
    const kept: unknown[] = []
    for (const item of list) {
      const text = String((item as { text?: unknown })?.text ?? '').trim().toLowerCase()
      if (text && seen.has(text)) continue
      if (text) seen.add(text)
      kept.push(item)
    }
    return kept
  }
  for (const k of ID_COLLECTIONS) {
    if (!(k in local) && !(k in remote)) continue
    if (k === 'memories') {
      out[k] = dedupeByText(unionById(asArr(local[k]), asArr(remote[k]), (a, b) => (Number(b.updatedAt ?? 0) > Number(a.updatedAt ?? 0) ? b : a)))
    } else if (k === 'todos') {
      out[k] = dedupeByText(unionById(asArr(local[k]), asArr(remote[k])))
    } else if (k === 'eps') {
      out[k] = unionById(asArr(local[k]), asArr(remote[k]), mergeEndpoint)
    } else {
      out[k] = unionById(asArr(local[k]), asArr(remote[k]))
    }
  }
  for (const k of MAP_FIELDS) {
    if (isObj(local[k]) || isObj(remote[k])) out[k] = { ...asObj(local[k]), ...asObj(remote[k]) }
  }
  if ('snips' in local || 'snips' in remote) out.snips = [...new Set([...asStrArr(local.snips), ...asStrArr(remote.snips)])]
  // Favorites are additive, like snippets: a star on either device survives.
  if ('favs' in local || 'favs' in remote) out.favs = [...new Set([...asStrArr(local.favs), ...asStrArr(remote.favs)])]
  out.projects = projects
  // Older clients only know `folders`; keep the key in lockstep so mixed
  // versions still sync the grouping.
  out.folders = projects
  return dropRetiredSettings(keepLocalCredentials(local, out))
}

/* ---- selected revision ---- */

export function mergeSelectedRevision(local: unknown, remote: unknown, workspaces: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...asObj(remote), ...asObj(local) }
  for (const k of Object.keys(out)) {
    const ws = workspaces[k]
    const revs = isObj(ws) ? asArr(ws.revisions) : []
    if (typeof out[k] !== 'string') delete out[k]
    else if (revs.length && !revs.some((r) => isObj(r) && r.id === out[k])) delete out[k]
  }
  return out
}

/* ---- open-chat pointer ---- */

/** Settle the open-chat pointer of a merged save.
 *
 * The pointer is device-local (it is listed in SYNC_LIVE_ONLY), so a remote
 * snapshot must never move the view onto the chat another device had open.
 * `local` is this device's pointer: an empty string is a position (a new chat
 * is being started) and is kept, whilst a pointer whose chat disappeared in the
 * merge is repaired to the first surviving chat. When the caller has no local
 * pointer at all, the key is dropped so applying the snapshot leaves the live
 * pointer untouched. */
export function resolveChatPointer(local: unknown, settings: Obj, chats: unknown[]): Obj {
  const out = { ...settings }
  if (typeof local !== 'string') { delete out.chat; return out }
  let chat: string = local
  if (chat && !chats.some((c) => isObj(c) && c.id === chat)) {
    chat = isObj(chats[0]) && typeof (chats[0] as AnyChat).id === 'string' ? String((chats[0] as AnyChat).id) : ''
  }
  out.chat = chat
  return out
}

/* ---- entry point ---- */

/**
 * Combine a local store snapshot with a remote one.
 *
 * `merge` unions both sides (the default, used for auto-pull), `remote`
 * replaces local data with the remote snapshot, `local` keeps this device's
 * data. Settings are taken from the preferred side on a conflict while
 * id-keyed collections still union.
 */
export function mergeSyncData(local: SyncData, remote: SyncData, mode: SyncMergeMode = 'merge'): SyncData {
  if (mode === 'remote') {
    // Credentials never travel, so adopting a copy must not erase the ones
    // only this device holds (endpoint keys, MCP headers, search keys).
    const adopted: Obj = keepLocalCredentials(local.settings, { ...local.settings, ...remote.settings })
    // Adopting the other device's settings still must not erase credentials
    // that only exist on this device (the remote copy never carries them).
    if (isObj(local.settings.search) || isObj(remote.settings.search)) adopted.search = mergeSearch(local.settings.search, remote.settings.search)
    // A model row removed here is absent from the adopted list too, which is
    // indistinguishable from an old cloud copy that still has it. Keep the
    // newer model-list edit on shared endpoints.
    const settings = keepLocalModelEdits(local.settings.eps, keepLocalProjectFileText(local.settings.projects ?? local.settings.folders, adopted))
    return { settings: dropRetiredSettings(resolveChatPointer(local.settings.chat, settings, remote.chats)), chats: keepLocalChatsLogs(local.chats, remote.chats), workspaces: { ...asObj(remote.workspaces) }, selectedRevision: { ...asObj(remote.selectedRevision) } }
  }
  if (mode === 'local') {
    return { settings: dropRetiredSettings(resolveChatPointer(local.settings.chat, { ...remote.settings, ...local.settings }, local.chats)), chats: local.chats, workspaces: { ...asObj(local.workspaces) }, selectedRevision: { ...asObj(local.selectedRevision) } }
  }
  // Projects were renamed from folders; accept either key from a remote or
  // local snapshot and always emit the new one (plus the legacy alias).
  const { projects, remap } = mergeProjects(
    asArr(local.settings.projects ?? local.settings.folders),
    asArr(remote.settings.projects ?? remote.settings.folders),
  )
  const chats = mergeChats(remapChatProjects(local.chats, remap), remapChatProjects(remote.chats, remap))
  const workspaces = mergeWorkspaces(local.workspaces, remote.workspaces)
  const settings = mergeSettings(local.settings, remote.settings, projects)
  const selectedRevision = mergeSelectedRevision(local.selectedRevision, remote.selectedRevision, workspaces)
  return { settings: dropRetiredSettings(resolveChatPointer(local.settings.chat, settings, chats)), chats, workspaces, selectedRevision }
}
