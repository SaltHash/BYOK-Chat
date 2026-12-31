/** A saved tool call as the transcript needs it: no rendering, just enough to
 *  describe what happened. */
import { toolLabel } from './toolLabels'
import { compactSourceRefs, parsePageExcerpt, parseSearchEvidence } from './citations'

export type TrailCall = { sourceRefs?: unknown; recallStub?: { arguments?: string; resultChars?: number }; id?: string; name: string; arguments?: string; result?: string; error?: boolean; denied?: boolean; ms?: number }

export type ToolKind = 'search' | 'page' | 'write' | 'delete' | 'read' | 'other'

export type ToolClause = { kind: ToolKind; text: string; count: number }

/** One collapsed line's worth of a tool run: a title and the clauses it came
 *  from. Titles read like a sentence ("Searched 8 websites, wrote 2 files")
 *  rather than a list of tool names. */
export type ToolSummary = { title: string; clauses: ToolClause[] }

export type TrailSegment = { text: string; calls: TrailCall[] }

export const argsOf = (raw?: string): Record<string, unknown> => {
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
    case 'recall_tool_result': return 'recalled an earlier result'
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
    case 'recall_tool_result': return 'a recall failed'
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

export function toolStep(name: string, rawArgs: string, result?: string) {
  let args: Record<string, unknown> = {}
  try { args = JSON.parse(rawArgs || '{}') } catch { /* Keep the action label if arguments are malformed. */ }
  const query = typeof args.query === 'string' ? args.query : ''
  const expression = typeof args.expression === 'string' ? args.expression : ''
  const text = typeof args.text === 'string' ? args.text : ''
  if (name === 'show_artifact') return `Artifact · ${typeof args.title === 'string' ? args.title : 'Interactive'}`
  if (name === 'prompt_chip') return `Follow-up · ${typeof args.label === 'string' ? args.label : 'Continue'}`
  if (name === 'inline_poll') {
    const questions = Array.isArray(args.questions) ? args.questions : []
    const first = questions[0] && typeof questions[0] === 'object' ? (questions[0] as Record<string, unknown>).label : ''
    const label = typeof args.question === 'string' ? args.question : typeof first === 'string' ? first : ''
    return `Choice · ${label || 'Quick questions'}`
  }
  const clip = (s: string, n = 90) => s.length > n ? `${s.slice(0, n)}…` : s
  if (name.startsWith('mcp_')) {
    const label = name.slice(4).replace(/_/g, ' ')
    const inputs = Object.entries(args).slice(0, 3).map(([k, v]) => `${k}=${typeof v === 'string' ? clip(v, 60) : JSON.stringify(v)}`).join(', ')
    return `MCP · ${label}${inputs ? ` (${inputs})` : ''}`
  }
  if (name === 'workspace_upsert') {
    const action = typeof args.action === 'string' ? args.action : 'file'
    const path = typeof args.path === 'string' ? args.path : ''
    const workspaceId = typeof args.workspaceId === 'string' ? args.workspaceId : ''
    const wsLabel = workspaceId ? ` (ws:${workspaceId.slice(0, 8)})` : ''
    // One file per call: a tool call that still carries a list is shown as
    // such, because the tool refuses it.
    const batch = Array.isArray(args.files) ? args.files.length : 0
    let info: Record<string, unknown> | null = null
    try { info = result ? JSON.parse(result) : null } catch { /* error text has no fields */ }
    const num = (key: string) => (typeof info?.[key] === 'number' ? info[key] as number : null)
    if (batch) return `Workspace file · batch of ${batch} refused: ${action} ${clip(path, 60)}${wsLabel}`
    if (action === 'list') {
      const n = num('matchedFiles') ?? num('fileCount') ?? 0
      return `Workspace · listed ${n} file${n === 1 ? '' : 's'}${wsLabel}`
    }
    if (action === 'search') {
      const q = typeof args.query === 'string' ? args.query : ''
      const n = num('totalMatches')
      return `Workspace search · “${clip(q || 'missing query', 60)}”${n == null ? '' : ` · ${n} match${n === 1 ? '' : 'es'}`}${wsLabel}`
    }
    if (action === 'read') {
      const from = typeof args.startLine === 'number' ? args.startLine : null
      const to = typeof args.endLine === 'number' ? args.endLine : null
      const range = from == null && to == null
        ? ''
        : from != null && to != null && from === to
          ? ` (line ${from})`
          : ` (lines ${from ?? 1}–${to ?? 'end'})`
      return `Workspace read · ${clip(path || 'missing path', 80)}${range}${wsLabel}`
    }
    if (action === 'diff') {
      const added = num('added'), removed = num('removed')
      const stat = added == null && removed == null ? '' : ` (+${added ?? 0} −${removed ?? 0})`
      return `Workspace diff · ${clip(path || 'missing path', 70)}${stat}${wsLabel}`
    }
    if (action === 'move') {
      const to = typeof args.to === 'string' ? args.to : ''
      return `Workspace file · move ${clip(path || 'missing path', 50)} → ${clip(to || 'missing path', 50)}${wsLabel}`
    }
    if (action === 'patch' && args.dryRun === true) return `Workspace preview · ${clip(path || 'missing path', 80)}${wsLabel}`
    return `Workspace file · ${action}: ${clip(path || 'missing path', 80)}${wsLabel}`
  }
  if (name === 'search') {
    const responses = result?.match(/\[Source [^\]]+\]/g)?.length
    let meta = ''
    try {
      if (result) {
        const parsed = parseSearchEvidence(result)
        const bits = [`${parsed.sources.length || responses || 0} sources`]
        if (parsed.provider) bits.push(parsed.provider)
        if (parsed.query) bits.push(`“${clip(parsed.query, 60)}”`)
        else if (query) bits.push(`“${clip(query, 60)}”`)
        meta = ` (${bits.join(' · ')})`
      }
    } catch { /* fall back to the query-only label */ }
    return `Web search · query: “${clip(query || 'missing query')}”${responses == null ? '' : meta || ` (${responses} responses)`}`
  }
  if (name === 'fetch_page') {
    let label = ''
    // A summarized read is labelled apart from a raw excerpt, so the process
    // log shows that a second model was involved.
    const summarized = /^\s*Page summary/i.test(String(result ?? ''))
    try {
      const j = JSON.parse(result ?? '')
      const title = typeof j?.title === 'string' ? j.title : ''
      const url = typeof j?.url === 'string' ? j.url : (typeof args.url === 'string' ? args.url : '')
      let host = ''
      try { host = new URL(url).hostname.replace(/^www\./, '') } catch { /* keep empty */ }
      label = [title ? `“${clip(title, 70)}”` : '', host].filter(Boolean).join(' · ') || clip(String(args.url ?? 'page'), 80)
    } catch { label = clip(String(args.url ?? 'page'), 80) }
    return `${summarized ? 'Page summary' : 'Page reader'} · ${label || 'page'}`
  }
  if (name === 'time') return 'Checked the current date and time'
  if (name === 'date') return 'Checked the current date'
  if (name === 'calc') return `Calculator · expression: ${expression || 'missing expression'}`
  if (name === 'count') return `Text count · input: ${text ? `${text.length} characters` : 'text unavailable'}`
  if (name === 'json') return `JSON formatter · input: ${text ? `${text.length} characters` : 'text unavailable'}`
  if (name === 'base64') return `Base64 encoder · input: ${text ? `${text.length} characters` : 'text unavailable'}`
  if (name === 'location') return 'Checked approximate location'
  if (name === 'clipboard') return 'Clipboard · read current clipboard (contents hidden)'
  if (name === 'uuid') return 'Generated a UUID'
  if (name === 'random') return `Random integer · range: ${String(args.min ?? 1)}–${String(args.max ?? 100)}`
  if (name === 'hash') return `SHA-256 · input: ${text ? `${text.length} characters` : 'text unavailable'}`
  if (name === 'memory') {
    const action = typeof args.action === 'string' ? args.action : 'unknown action'
    if (action === 'list') return 'Memory · listed stored entries (IDs, categories, and summaries returned to model)'
    if (action === 'add') return `Memory · added${typeof args.category === 'string' ? ` to ${clip(args.category, 40)}` : ''}${text ? ` · summary: “${clip(text)}”` : ''}`
    if (action === 'update') return `Memory · updated entry ${String(args.id ?? '(missing id)')}${text ? ` · new summary: “${clip(text)}”` : ''}`
    if (action === 'delete') return `Memory · deleted entry ${String(args.id ?? '(missing id)')}`
    return `Memory · ${action}`
  }
  if (name === 'graph') {
    const title = typeof args.title === 'string' ? args.title : ''
    const equations = Array.isArray(args.equations) ? args.equations.length : 0
    const series = Array.isArray(args.series) ? args.series.length : 0
    const points = Array.isArray(args.points) ? args.points.length : 0
    const shapes = Array.isArray(args.shapes) ? args.shapes.length : 0
    const bits = [equations ? `${equations} equation${equations === 1 ? '' : 's'}` : '', series ? `${series} series` : '', points ? `${points} point${points === 1 ? '' : 's'}` : '', shapes ? `${shapes} shape${shapes === 1 ? '' : 's'}` : ''].filter(Boolean)
    return `Graph · ${title ? `“${clip(title, 60)}”` : 'plot'}${bits.length ? ` (${bits.join(' · ')})` : ''}`
  }
  if (name === 'use_skill') {
    let id = ''
    try { const a = JSON.parse(rawArgs || '{}'); if (a && typeof a.id === 'string') id = a.id } catch { /* Keep the generic label. */ }
    return `Skill · loaded instructions for “${clip(id || 'unknown skill', 60)}”`
  }
  if (name === 'run_code') {
    const language = args.language === 'python' ? 'Python' : 'JavaScript'
    const code = typeof args.code === 'string' ? args.code : ''
    const lines = code ? code.split('\n').length : 0
    return `Code · ${language}${lines ? ` · ${lines} line${lines === 1 ? '' : 's'}` : ''}`
  }
  return `Tool ${name} · inputs: ${Object.keys(args).length ? Object.entries(args).map(([k, v]) => `${k}=${typeof v === 'string' ? clip(v, 60) : String(v)}`).join(', ') : 'none'}`
}

/* A tool step reads as a process node: a short name on the node itself and the
 * details underneath it. `toolStep` already puts the name first and separates
 * it with a middot, so a label without one falls back to the tool's own name. */

/* Name on the node, details below it — the same split for saved calls and for
 * a call that is still running. */
export function toolNode(label: string, id: string): [string, string] {
  const cut = label.indexOf(' · ')
  return cut < 0 ? [toolLabel(id), label] : [label.slice(0, cut), label.slice(cut + 3)]
}
export type TrailLink = { url: string; title: string; host: string }

export const trailUrlKey = (url: string) => {
  try {
    const u = new URL(url)
    u.hash = ''
    return u.toString().replace(/\/$/, '').toLowerCase()
  } catch { return url.toLowerCase() }
}

export const trailLink = (url: string, title?: string): TrailLink | null => {
  if (!/^https?:\/\//i.test(url)) return null
  let host = ''
  try { host = new URL(url).host.replace(/^www\./, '') } catch { host = url }
  return { url, title: (title ?? '').trim() || host || url, host }
}

/* ---- Step rows: one line per call, shared by the live and saved trail ---- */

/** A step longer than this shows its elapsed time; quicker steps stay quiet. */
export const SLOW_STEP_MS = 5000

export type TrailOutcome = 'saved' | 'running' | 'done' | 'failed' | 'denied' | 'stopped'

export type TrailRow = {
  key: string
  call: TrailCall
  outcome: TrailOutcome
  /** The tool's name. */
  head: string
  /** What the call acted on: the query, URL, or path, else the tool's detail. */
  target: string
  /** The outcome in a few words. */
  detail: string
  ms?: number
  /** Only a step over SLOW_STEP_MS shows its time. */
  timer: boolean
  /** Source links this row adds to the trail; a link already shown is not repeated. */
  links: TrailLink[]
}

export type TrailSummary = ToolSummary & { kind: ToolKind; rows: TrailRow[] }

export type TrailOptions = {
  /** Still streaming: a call with no result is running. Otherwise it was stopped. */
  running?: boolean
  /** Sites one search fetches, used when a call carries no stored results. */
  perSearch?: (call: TrailCall) => number
  /** Elapsed ms of a running step, by `stepKey`. */
  elapsed?: (key: string) => number | undefined
}

/** Keyed the same live and saved, so a clock started while a call ran keeps
 *  its place when the call settles. */
export const stepKey = (call: TrailCall, index: number) => call.id || `${call.name}#${index}`

const shorten = (s: string, n = 100) => (s.length > n ? `${s.slice(0, n)}…` : s)

const outcomeOf = (call: TrailCall, running: boolean): TrailOutcome => {
  if (call.denied) return 'denied'
  if (call.error) return 'failed'
  if (call.result != null) return 'done'
  if (running) return 'running'
  // Lean history deliberately omits both payloads. Absence is not an abort.
  return call.arguments == null ? 'saved' : 'stopped'
}

/** Use the same saved label in the inline trail and process log. */
export function callLabel(call: TrailCall): [string, string] {
  const args = call.arguments ?? call.recallStub?.arguments
  if (args == null && call.result == null) return [toolLabel(call.name), '']
  return toolNode(toolStep(call.name, args ?? '', call.result), call.name)
}

/** The real thing a call acted on, when the tool names one. */
const targetOf = (name: string, args: Record<string, unknown>) => {
  if (name === 'search') return str(args.query)
  if (name === 'fetch_page') return str(args.url)
  if (name === 'workspace_upsert') return str(args.path)
  return ''
}

/** Rows, title, and icon for a run of tool calls. Called with the same calls
 *  while live and after a reload, it gives the same rows: the only difference
 *  is the `running` flag, and a live run's timers come from `elapsed`. */
export function trailSummary(calls: TrailCall[], opts: TrailOptions = {}): TrailSummary {
  const running = opts.running === true
  const list = calls.filter((c) => c && c.name)
  const seen = new Set<string>()
  const fresh = (url: string, title?: string) => {
    const key = trailUrlKey(url)
    if (seen.has(key)) return null
    const link = trailLink(url, title)
    if (link) seen.add(key)
    return link
  }
  const rows: TrailRow[] = list.map((call, index) => {
    const key = stepKey(call, index)
    const outcome = outcomeOf(call, running)
    const args = argsOf(call.arguments ?? call.recallStub?.arguments)
    const [head, desc] = callLabel(call)
    const links: TrailLink[] = []
    let detail = ''
    if (outcome === 'running') detail = 'running'
    else if (outcome === 'saved') {
      for (const ref of compactSourceRefs(call.name, call.sourceRefs)) {
        const link = fresh(ref.url, ref.title)
        if (link) links.push(link)
      }
    } else if (outcome === 'denied') detail = 'permission denied'
    else if (outcome === 'stopped') detail = 'stopped before finishing'
    else if (outcome === 'failed') {
      const first = (call.result ?? '').trim().split('\n')[0] ?? ''
      detail = first ? `failed: ${shorten(first)}` : 'failed'
    } else if (call.name === 'search') {
      const parsed = parseSearchEvidence(call.result ?? '')
      const n = parsed.sources.length
      for (const source of parsed.sources) {
        const link = fresh(source.url, source.title)
        if (link) links.push(link)
      }
      detail = [n ? `${n} result${n === 1 ? '' : 's'}` : 'no results', parsed.provider].filter(Boolean).join(' · ')
    } else if (call.name === 'fetch_page') {
      const page = parsePageExcerpt(call.result ?? '')
      if (page) {
        const link = fresh(page.url, page.title)
        if (link) links.push(link)
        detail = 'read'
      }
    }
    const ms = outcome === 'running' ? opts.elapsed?.(key) : call.ms
    return {
      key,
      call,
      outcome,
      head,
      target: targetOf(call.name, args) || desc,
      detail,
      ms,
      timer: ms != null && ms > SLOW_STEP_MS,
      links,
    }
  })
  // A denied or stopped step never ran, so it gets its own clause instead of
  // counting toward what was searched or written.
  const ran = rows.filter((r) => r.outcome !== 'saved' && r.outcome !== 'denied' && r.outcome !== 'stopped')
  const counted = summarizeToolCalls(ran.map((r) => r.call), { perSearch: opts.perSearch })
  const sources = rows.reduce((n, r) => n + r.links.length, 0)
  const pendingSearch = rows.some((r) => r.outcome === 'running' && r.call.name === 'search')
  // The collapsed line counts the sources that actually came back, so the
  // search clause reports that figure instead of the number of search calls.
  const clauses = counted.clauses.map((c) =>
    c.kind === 'search' && sources > 0 && !pendingSearch
      ? { ...c, text: `searched ${sources} website${sources === 1 ? '' : 's'}` }
      : c)
  const saved = rows.filter(r => r.outcome === 'saved')
  if (saved.length) {
    const searches = saved.every(r => r.call.name === 'search')
    const text = searches ? (saved.length === 1 ? '1 web search' : saved.length + ' web searches') : plural(saved.length, 'tool step')
    clauses.push({ kind: searches ? 'search' : 'other', count: saved.length, text })
  }
  const parts = clauses.map((c) => c.text)
  const denied = rows.filter((r) => r.outcome === 'denied').length
  const stopped = rows.filter((r) => r.outcome === 'stopped').length
  if (denied) parts.push(`${plural(denied, 'step')} denied`)
  if (stopped) parts.push(`${plural(stopped, 'step')} stopped before finishing`)
  const title = parts.map((text, i) => (i ? text : text.charAt(0).toUpperCase() + text.slice(1))).join(', ')
  return { title, clauses, kind: clauses[0]?.kind ?? 'other', rows }
}
