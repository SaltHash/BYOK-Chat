/** A saved tool call as the transcript needs it: no rendering, just enough to
 *  describe what happened. */
import { toolLabel } from './toolLabels'

export type TrailCall = { name: string; arguments?: string; result?: string; error?: boolean }

export type ToolKind = 'search' | 'page' | 'write' | 'delete' | 'read' | 'other'

export type ToolClause = { kind: ToolKind; text: string; count: number }

/** One collapsed line's worth of a tool run: a title and the clauses it came
 *  from. Titles read like a sentence ("Searched 8 websites, wrote 2 files")
 *  rather than a list of tool names. */
export type ToolSummary = { title: string; clauses: ToolClause[] }

export type TrailSegment = { text: string; calls: TrailCall[]; reasoning?: string }

const argsOf = (raw?: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(raw || '{}')
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

const baseName = (path: string) => path.replace(/\\/g, '/').split('/').filter(Boolean).pop() || path

/** Distinct paths named by workspace calls of the given actions, so a run of
 *  pages through one file counts once. A refused or failed call changed
 *  nothing, and a dry-run patch only previewed a change, so neither may read
 *  as a write in the collapsed line. */
const pathsOf = (calls: TrailCall[], actions: string[]) => {
  const seen = new Set<string>()
  for (const call of calls) {
    if (call.error) continue
    const a = argsOf(call.arguments)
    const action = str(a.action) || 'create'
    if (!actions.includes(action)) continue
    if (action === 'patch' && a.dryRun === true) continue
    const path = str(a.path)
    if (path) seen.add(path)
  }
  return [...seen]
}

const fileList = (paths: string[], verb: string) => {
  if (paths.length === 1) return `${verb} ${baseName(paths[0])}`
  if (paths.length === 2) return `${verb} ${baseName(paths[0])} and ${baseName(paths[1])}`
  return `${verb} ${paths.length} files`
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Turn one round's calls into a short, human title plus the clauses that
 *  compose it. The caller renders the title and can expand the calls. */
export function summarizeToolCalls(calls: TrailCall[], opts: { /** Sites one search fetches, used when a call carries no stored results. */ perSearch?: number | ((call: TrailCall) => number) } = {}): ToolSummary {
  const list = calls.filter((c) => c && c.name)
  if (!list.length) return { title: 'Tool calls', clauses: [] }
  const clauses: ToolClause[] = []
  const sitesOf = (c: TrailCall) => {
    const raw = typeof opts.perSearch === 'function' ? opts.perSearch(c) : opts.perSearch
    return Math.max(1, Math.round(Number(raw) || 1))
  }

  // A failed search fetched nothing, so it is not a website searched.
  const searches = list.filter((c) => c.name === 'search' && !c.error)
  if (searches.length) {
    let sources = 0
    for (const c of searches) {
      const found = (c.result ?? '').match(/\[Source [^\]]+\]/g)?.length ?? 0
      sources += found || (c.result ? 0 : sitesOf(c))
    }
    const n = sources || searches.length
    clauses.push({ kind: 'search', count: n, text: `searched ${plural(n, 'website')}` })
  }
  // A search that failed fetched nothing, but it still gets its own line: the
  // collapsed trail must never fall back to the generic "used a tool".
  const failedSearches = list.filter((c) => c.name === 'search' && c.error)
  if (failedSearches.length) {
    clauses.push({ kind: 'other', count: failedSearches.length, text: failedSearches.length === 1 ? 'a web search failed' : `${failedSearches.length} web searches failed` })
  }

  const pages = list.filter((c) => c.name === 'fetch_page' && !c.error)
  if (pages.length) clauses.push({ kind: 'page', count: pages.length, text: `read ${plural(pages.length, 'page')}` })
  const failedPages = list.filter((c) => c.name === 'fetch_page' && c.error)
  if (failedPages.length) {
    clauses.push({ kind: 'other', count: failedPages.length, text: failedPages.length === 1 ? 'a page read failed' : `${failedPages.length} page reads failed` })
  }

  const writes = pathsOf(list.filter((c) => c.name === 'workspace_upsert'), ['create', 'update', 'patch', 'continue', 'move', 'rename'])
  if (writes.length) clauses.push({ kind: 'write', count: writes.length, text: fileList(writes, 'wrote') })

  const deletes = pathsOf(list.filter((c) => c.name === 'workspace_upsert'), ['delete'])
  if (deletes.length) clauses.push({ kind: 'delete', count: deletes.length, text: fileList(deletes, 'deleted') })

  // Reads are pages of one file, not one file each: five windows of
  // index.html read as "read 1 workspace file", the way writes already name
  // distinct paths instead of counting calls.
  const reads = pathsOf(list.filter((c) => c.name === 'workspace_upsert' && (str(argsOf(c.arguments).action) || 'create') === 'read'), ['read'])
  if (reads.length) clauses.push({ kind: 'read', count: reads.length, text: `read ${plural(reads.length, 'workspace file')}` })

  // File calls that changed nothing still happened: a refused edit, a dry-run
  // preview or a listing gets its own specific line instead of disappearing
  // into a generic count.
  const ws = list.filter((c) => c.name === 'workspace_upsert')
  const wsOk = ws.filter((c) => !c.error)
  const dry = wsOk.filter((c) => { const a = argsOf(c.arguments); return (str(a.action) || 'create') === 'patch' && a.dryRun === true })
  if (dry.length) {
    clauses.push({ kind: 'other', count: dry.length, text: dry.length === 1 ? `previewed a patch to ${baseName(str(argsOf(dry[0].arguments).path)) || 'a file'}` : `previewed ${dry.length} patches` })
  }
  const listed = wsOk.filter((c) => str(argsOf(c.arguments).action) === 'list')
  if (listed.length) clauses.push({ kind: 'read', count: listed.length, text: listed.length === 1 ? 'listed the workspace' : `listed the workspace ${listed.length} times` })
  const grepped = wsOk.filter((c) => str(argsOf(c.arguments).action) === 'search')
  if (grepped.length) clauses.push({ kind: 'read', count: grepped.length, text: grepped.length === 1 ? 'searched the workspace' : `searched the workspace ${grepped.length} times` })
  const diffed = wsOk.filter((c) => str(argsOf(c.arguments).action) === 'diff')
  if (diffed.length) clauses.push({ kind: 'read', count: diffed.length, text: diffed.length === 1 ? 'checked a diff' : `checked ${diffed.length} diffs` })

  // Every other tool, one clause each, so two different tools never collapse
  // into "used 2 tools" and a failure is named rather than swallowed.
  const pushPhrases = (items: TrailCall[]) => {
    const seen = new Set<string>()
    for (const call of items) {
      const text = phraseOf(call)
      if (seen.has(text)) continue
      seen.add(text)
      clauses.push({ kind: 'other', count: 1, text })
    }
  }
  pushPhrases(ws.filter((c) => c.error))
  pushPhrases(list.filter((c) => !['search', 'fetch_page', 'workspace_upsert'].includes(c.name)))

  // Nothing should reach this line, but if it ever does the fallback still
  // names the tool instead of printing a count.
  if (!clauses.length) clauses.push({ kind: 'other', count: list.length, text: phraseOf(list[0]) })
  const title = clauses.map((c, i) => (i ? c.text : c.text.charAt(0).toUpperCase() + c.text.slice(1))).join(', ')
  return { title, clauses }
}

/** A distinct phrase for one call, whether it worked or not. */
function phraseOf(call: TrailCall): string {
  if (call.error) return failedPhrase(call)
  const a = argsOf(call.arguments)
  const path = str(a.path)
  switch (call.name) {
    case 'run_code': return 'ran code'
    case 'generate_image': return 'generated an image'
    case 'graph': return 'drew a chart'
    case 'show_artifact': return 'opened an artifact'
    case 'memory': return 'updated memory'
    case 'calc': return 'did a calculation'
    case 'time': return 'checked the time'
    case 'date': return 'checked the date'
    case 'ask': return 'asked a question'
    case 'inline_poll': return 'added a question card'
    case 'prompt_chip': return 'added follow-up options'
    case 'use_skill': return 'loaded a skill'
    case 'create_skill': return 'saved a skill'
    case 'count': return 'counted text'
    case 'json': return 'formatted JSON'
    case 'base64': return 'encoded Base64'
    case 'hash': return 'hashed text'
    case 'uuid': return 'generated a UUID'
    case 'random': return 'generated a number'
    case 'location': return 'checked the location'
    case 'clipboard': return 'read the clipboard'
    case 'navigate': return 'found an app link'
    default: {
      const label = call.name.startsWith('mcp_') ? call.name.slice(4).replace(/_/g, ' ') : call.name.replace(/_/g, ' ')
      return path ? `used ${label} on ${baseName(path)}` : `used ${label}`
    }
  }
}

/** What a failed call was doing, in its own words. The tool's own name is
 *  unique, so two different failures can never read the same. */
function failedPhrase(call: TrailCall): string {
  const a = argsOf(call.arguments)
  const path = str(a.path)
  switch (call.name) {
    case 'search': return 'a web search failed'
    case 'fetch_page': return 'a page read failed'
    case 'workspace_upsert': {
      const action = str(a.action) || 'create'
      const verb: Record<string, string> = { create: 'create', update: 'update', patch: 'change', continue: 'finish', move: 'move', rename: 'rename', delete: 'delete', read: 'read', list: 'list', search: 'search', diff: 'diff' }
      const name = verb[action] ?? 'change'
      return path ? `could not ${name} ${baseName(path)}` : `a workspace ${name} failed`
    }
    case 'run_code': return 'a code run failed'
    case 'generate_image': return 'image generation failed'
    case 'graph': return 'drawing a chart failed'
    case 'show_artifact': return 'opening an artifact failed'
    case 'memory': return 'a memory update failed'
    case 'calc': return 'a calculation failed'
    case 'time': return 'checking the time failed'
    case 'date': return 'checking the date failed'
    case 'ask': return 'a question could not be asked'
    case 'inline_poll': return 'adding a question card failed'
    case 'prompt_chip': return 'adding follow-up options failed'
    case 'use_skill': return 'loading a skill failed'
    case 'create_skill': return 'saving a skill failed'
    default: return `${toolLabel(call.name).toLowerCase()} failed`
  }
}

/** Split a reply's text at the places where it called tools, so a marker can
 *  sit between the writing before the call and the writing after it.
 *
 *  `text` is the accumulated reply: each round's own text followed by the final
 *  answer, with blank lines inserted between them. Rounds with no writing merge
 *  into the previous run. Returns null when the saved rounds do not line up
 *  with the text (older replies, resumed text), so callers keep the plain
 *  rendering instead of guessing at a boundary. */
export function splitToolTrail(text: string, rounds?: { text?: string; calls: TrailCall[]; reasoning?: string }[]): TrailSegment[] | null {
  if (!rounds?.length) return null
  const out: TrailSegment[] = []
  let rest = text
  for (const round of rounds) {
    const own = round.text ?? ''
    let at = 0
    if (own.trim()) {
      at = rest.indexOf(own)
      if (at < 0) return null
      if (rest.slice(0, at).trim()) return null
    }
    rest = rest.slice(at + own.length)
    const reason = round.reasoning ?? ''
    if (own.trim()) out.push({ text: own.trim(), calls: [...round.calls], ...(reason ? { reasoning: reason } : {}) })
    else if (out.length) {
      out[out.length - 1].calls.push(...round.calls)
      if (reason) out[out.length - 1].reasoning = `${out[out.length - 1].reasoning ?? ''}${reason}`
    }
    else out.push({ text: '', calls: [...round.calls], ...(reason ? { reasoning: reason } : {}) })
  }
  if (rest.trim()) out.push({ text: rest.trim(), calls: [] })
  return out.some((s) => s.calls.length) ? out : null
}

/** One place a committed tool round ends the prose before it. `end` is an
 *  offset into the reply text, so the caller can cut the text it is allowed to
 *  show (the paced prefix) at exactly the same place. */
export type TrailCut = { end: number; calls: TrailCall[]; reasoning?: string }

/** Where each saved round's prose ends, with the calls made at that point.
 *
 *  `splitToolTrail` answers the same question for a finished reply, where the
 *  whole text is on screen and segment strings are enough. A streaming reply
 *  needs offsets instead: its text is released a frame at a time, and the
 *  trail may only appear once the prose before it has actually been shown.
 *  Returns null when the saved rounds do not line up with the text (older
 *  replies, resumed text), exactly like `splitToolTrail`. */
export function trailCuts(text: string, rounds?: { text?: string; calls: TrailCall[]; reasoning?: string }[]): TrailCut[] | null {
  if (!rounds?.length) return null
  const cuts: TrailCut[] = []
  let at = 0
  for (const round of rounds) {
    const own = round.text ?? ''
    if (own.trim()) {
      const found = text.indexOf(own, at)
      if (found < 0) return null
      // Anything between the previous cut and this round must be whitespace:
      // the newline the loop inserted between two rounds, never real prose.
      if (text.slice(at, found).trim()) return null
      at = found + own.length
      cuts.push({ end: at, calls: [...round.calls], ...(round.reasoning ? { reasoning: round.reasoning } : {}) })
    } else if (cuts.length) {
      // A round that wrote nothing belongs to the run before it.
      cuts[cuts.length - 1].calls.push(...round.calls)
      if (round.reasoning) cuts[cuts.length - 1].reasoning = `${cuts[cuts.length - 1].reasoning ?? ''}${round.reasoning}`
    } else {
      cuts.push({ end: at, calls: [...round.calls], ...(round.reasoning ? { reasoning: round.reasoning } : {}) })
    }
  }
  return cuts.some((cut) => cut.calls.length) ? cuts : null
}

/** The prose and trail pieces of a reply that is still arriving.
 *
 *  `raw` is everything received; `paced` is the prefix the paced body has
 *  released to the screen. A cut only takes effect once `paced` has reached
 *  it, so a trail can never appear in the middle of prose the reader has not
 *  seen yet — which is what made the old renderer swap its whole body for an
 *  unpaced copy of itself at the first tool round. Every piece but the last is
 *  finished writing; the last one is still growing and is the only one that
 *  fades. */
export function liveTrailParts(raw: string, paced: string, rounds?: { text?: string; calls: TrailCall[]; reasoning?: string }[]): TrailSegment[] {
  const parts: TrailSegment[] = []
  let from = 0
  for (const cut of trailCuts(raw, rounds) ?? []) {
    if (cut.end > paced.length) break
    parts.push({ text: paced.slice(from, cut.end).trim(), calls: cut.calls, ...(cut.reasoning ? { reasoning: cut.reasoning } : {}) })
    from = cut.end
  }
  // The newline between two rounds is the loop's separator, not prose.
  parts.push({ text: paced.slice(from).replace(/^\n+/, ''), calls: [] })
  return parts
}
