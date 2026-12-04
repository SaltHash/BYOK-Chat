/** A saved tool call as the transcript needs it: no rendering, just enough to
 *  describe what happened. */
export type TrailCall = { name: string; arguments?: string; result?: string; error?: boolean }

export type ToolKind = 'search' | 'page' | 'write' | 'delete' | 'read' | 'other'

export type ToolClause = { kind: ToolKind; text: string; count: number }

/** One collapsed line's worth of a tool run: a title and the clauses it came
 *  from. Titles read like a sentence ("Searched 8 websites, wrote 2 files")
 *  rather than a list of tool names. */
export type ToolSummary = { title: string; clauses: ToolClause[] }

export type TrailSegment = { text: string; calls: TrailCall[] }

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

  const pages = list.filter((c) => c.name === 'fetch_page' && !c.error)
  if (pages.length) clauses.push({ kind: 'page', count: pages.length, text: `read ${plural(pages.length, 'page')}` })

  const writes = pathsOf(list.filter((c) => c.name === 'workspace_upsert'), ['create', 'update', 'patch', 'continue', 'move', 'rename'])
  if (writes.length) clauses.push({ kind: 'write', count: writes.length, text: fileList(writes, 'wrote') })

  const deletes = pathsOf(list.filter((c) => c.name === 'workspace_upsert'), ['delete'])
  if (deletes.length) clauses.push({ kind: 'delete', count: deletes.length, text: fileList(deletes, 'deleted') })

  // Reads are pages of one file, not one file each: five windows of
  // index.html read as "read 1 workspace file", the way writes already name
  // distinct paths instead of counting calls.
  const reads = pathsOf(list.filter((c) => c.name === 'workspace_upsert' && (str(argsOf(c.arguments).action) || 'create') === 'read'), ['read'])
  if (reads.length) clauses.push({ kind: 'read', count: reads.length, text: `read ${plural(reads.length, 'workspace file')}` })

  const other = list.filter((c) => !['search', 'fetch_page', 'workspace_upsert'].includes(c.name))
  if (other.length) {
    const phrase = other.length === 1 ? singleOther(other[0]) : `used ${plural(other.length, 'tool')}`
    clauses.push({ kind: 'other', count: other.length, text: phrase })
  }

  if (!clauses.length) clauses.push({ kind: 'other', count: list.length, text: `used ${plural(list.length, 'tool')}` })
  const title = clauses.map((c, i) => (i ? c.text : c.text.charAt(0).toUpperCase() + c.text.slice(1))).join(', ')
  return { title, clauses }
}

function singleOther(call: TrailCall) {
  const a = argsOf(call.arguments)
  const path = str(a.path)
  switch (call.name) {
    case 'run_code': return 'ran code'
    case 'generate_image': return 'generated an image'
    case 'graph': return 'drew a chart'
    case 'show_artifact': return 'opened an artifact'
    case 'memory': return 'updated memory'
    case 'calc': return 'did a calculation'
    case 'time':
    case 'date': return 'checked the date'
    case 'ask': return 'asked a question'
    case 'inline_poll': return 'added a question card'
    case 'prompt_chip': return 'added follow-up options'
    case 'use_skill': return 'loaded a skill'
    case 'create_skill': return 'saved a skill'
    case 'workspace_list': return 'listed the workspace'
    default: {
      const label = call.name.startsWith('mcp_') ? call.name.slice(4).replace(/_/g, ' ') : call.name.replace(/_/g, ' ')
      return path ? `used ${label} on ${baseName(path)}` : `used ${label}`
    }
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
export function splitToolTrail(text: string, rounds?: { text?: string; calls: TrailCall[] }[]): TrailSegment[] | null {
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
    if (own.trim()) out.push({ text: own.trim(), calls: [...round.calls] })
    else if (out.length) out[out.length - 1].calls.push(...round.calls)
    else out.push({ text: '', calls: [...round.calls] })
  }
  if (rest.trim()) out.push({ text: rest.trim(), calls: [] })
  return out.some((s) => s.calls.length) ? out : null
}

/** One place a committed tool round ends the prose before it. `end` is an
 *  offset into the reply text, so the caller can cut the text it is allowed to
 *  show (the paced prefix) at exactly the same place. */
export type TrailCut = { end: number; calls: TrailCall[] }

/** Where each saved round's prose ends, with the calls made at that point.
 *
 *  `splitToolTrail` answers the same question for a finished reply, where the
 *  whole text is on screen and segment strings are enough. A streaming reply
 *  needs offsets instead: its text is released a frame at a time, and the
 *  trail may only appear once the prose before it has actually been shown.
 *  Returns null when the saved rounds do not line up with the text (older
 *  replies, resumed text), exactly like `splitToolTrail`. */
export function trailCuts(text: string, rounds?: { text?: string; calls: TrailCall[] }[]): TrailCut[] | null {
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
      cuts.push({ end: at, calls: [...round.calls] })
    } else if (cuts.length) {
      // A round that wrote nothing belongs to the run before it.
      cuts[cuts.length - 1].calls.push(...round.calls)
    } else {
      cuts.push({ end: at, calls: [...round.calls] })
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
export function liveTrailParts(raw: string, paced: string, rounds?: { text?: string; calls: TrailCall[] }[]): TrailSegment[] {
  const parts: TrailSegment[] = []
  let from = 0
  for (const cut of trailCuts(raw, rounds) ?? []) {
    if (cut.end > paced.length) break
    parts.push({ text: paced.slice(from, cut.end).trim(), calls: cut.calls })
    from = cut.end
  }
  // The newline between two rounds is the loop's separator, not prose.
  parts.push({ text: paced.slice(from).replace(/^\n+/, ''), calls: [] })
  return parts
}
