import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { GitBranch, ChevronLeft, ChevronRight, ChevronDown, Server, Cpu, Copy, Check, RefreshCw, Trash2, TriangleAlert, Paperclip, Download, ExternalLink, Volume2, Pin, PinOff, Bookmark, Search, ArrowUp, ArrowDown, X, Quote, FileText, FileCode2, Terminal, Image as ImageIcon, Wrench, Sparkles, Brain, ChartLine, MessageCircle, BookOpen, Eye, Lightbulb } from 'lucide-react'
import { useS, useLive, usable, modelNameOf, featOn, previewSysFor, activeWorkspaceForChat, pinnedReplyOf, searchCountOf, DEFAULT_REPLY_STATS, type Ep, type LogDetail, type Msg, type ReplyModelLabel } from '../store'
import { clampWorkspaceFrac, roundFrac, CHAT_WIDTH } from '../layout'
import { normChatLayout, pairTurns } from '../style'
import { EditorialTranscript, StageRail, StageTranscript, ThoughtTreeRail, ThoughtTreeTranscript } from './ChatLayouts'
import { WINDOW_SIZE, newestWindow, trimWindow } from '../chatWindow'
import { focusComposer, startPointerDrag } from '../hooks'
import { useProcessLogEpoch } from '../uiSignals'
import { FADE_MAX_TAIL, FADE_SPREAD, FADE_TAIL, delayFor, fadeCutoff, newDelayMemo, resetDelayMemo, splitFadeUnits, splitWordGap } from '../streamFade'
import { arrivalFadeMs, fadeMsOf, wordCount } from '../replyFade'
import { CI, fmtDuration } from '../meta'
import { toolLabel } from '../toolLabels'
import { liveTrailParts, summarizeToolCalls, splitToolTrail, type ToolKind, type TrailCall } from '../toolSummary'
import { formatMsgDateTime, formatMsgTime } from '../time'
import { exactCost, formatCost, messageCostOf, outputTokensOf } from '../replyMetrics'
import { Btn, Chip, Input, Pill, cx, ImageLightbox, PdfLightbox, TextLightbox, ZoomableImage, type Ic } from './ui'

import { Composer } from './Composer'
import { Header } from './Header'
import { MessageActions } from './ReplyActions'
import { retryable } from '../chunkLoad'
import { ArtifactList } from './Artifact'
import { replyBlocks, roundEmbeds, type ReplyBlock, type ReplyEmbed } from '../replyLayout'
import { PathSwitch } from './PathSwitch'
import { Md, UserText } from './Md'
import type { CiteMap } from './Rich'
import { flairLine, thinkingLine, TEMPORARY_NOTE } from '../flair'
import { activityOf, formatElapsed, type ActivityKind } from '../activity'
import { useSmoothedStream } from '../useSmoothedStream'
import { blockEnds, splitBlocks } from '../streamSplit'
const WorkspaceCard = retryable(() => import('./Workspace').then((m) => ({ default: m.WorkspaceCard })), { fallback: null })
/* A reply's figure and its research cards exist only when that reply has one.
 * They used to be part of the entry chunk, so every fresh chat downloaded and
 * parsed them before the composer could take a keystroke: 94 kB minified
 * (about 25 kB gzipped) for a surface a new conversation never draws. They now
 * load on first use through the same chunk-recovery path as the markdown
 * renderer; a chunk that cannot be fetched leaves the reply readable without
 * the figure or the cards instead of failing the conversation. */
const GraphEmbedCard = retryable(() => import('./Graph').then((m) => ({ default: m.GraphEmbedCard })), { fallback: null })
const ResearchTierPicker = retryable(() => import('./Research').then((m) => ({ default: m.ResearchTierPicker })), { fallback: null })
const ResearchQuestionsCard = retryable(() => import('./Research').then((m) => ({ default: m.ResearchQuestionsCard })), { fallback: null })
const ResearchPlanCard = retryable(() => import('./Research').then((m) => ({ default: m.ResearchPlanCard })), { fallback: null })
const ResearchProgressCard = retryable(() => import('./Research').then((m) => ({ default: m.ResearchProgressCard })), { fallback: null })
const ResearchTile = retryable(() => import('./Research').then((m) => ({ default: m.ResearchTile })), { fallback: null })
const ResearchPanel = retryable(() => import('./Research').then((m) => ({ default: m.ResearchPanel })))
const ExplainPanel = retryable(() => import('./ExplainPanel').then((m) => ({ default: m.ExplainPanel })), { fallback: null })
/* Conditional surfaces (audit F6): the project overview, the no-endpoint
 * tutorial, and the workspace side panel only render in specific states, so
 * they load on first need instead of weighing the entry chunk for every chat. */
const ProjectOverview = retryable(() => import('./ProjectOverview').then((m) => ({ default: m.ProjectOverview })))
const Tutorial = retryable(() => import('./Extra').then((m) => ({ default: m.Tutorial })))
const WorkspacePanel = retryable(() => import('./Workspace').then((m) => ({ default: m.WorkspacePanel })))
import { SourcesPanel, scrollToSource } from './Sources'
import { claimForCitation, collectMessageSources, linkifyCitations, messageForCopy, parsePageExcerpt, parseSearchEvidence, stripCitations, type CiteSource } from '../citations'
import { findWritingPath, extractWorkspaceIds, type WorkspaceCallLike } from '../workspace'
import { imageRefsFromRounds, imageSrc, type GeneratedImage } from '../imagegen'
import { fileRefsFromRounds } from '../sandbox'
import { blobGet } from '../storage/durable'
import { normVoice, speak, speechAvailable, voiceOn } from '../voice'

function toolStep(name: string, rawArgs: string, result?: string) {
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
const toolName = toolLabel
/* Name on the node, details below it — the same split for saved calls and for
 * a call that is still running. */
function toolNode(label: string, id: string): [string, string] {
  const cut = label.indexOf(' · ')
  return cut < 0 ? [toolName(id), label] : [label.slice(0, cut), label.slice(cut + 3)]
}

const TOOL_KIND_ICON: Record<ToolKind, Ic> = { search: Search, page: FileText, write: FileCode2, delete: FileCode2, read: FileText, other: Wrench }

type TrailLink = { url: string; title: string; host: string }

const trailArgs = (raw?: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(raw || '{}')
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  } catch { return {} }
}

const trailUrlKey = (url: string) => {
  try {
    const u = new URL(url)
    u.hash = ''
    return u.toString().replace(/\/$/, '').toLowerCase()
  } catch { return url.toLowerCase() }
}

const trailLink = (url: string, title?: string): TrailLink | null => {
  if (!/^https?:\/\//i.test(url)) return null
  let host = ''
  try { host = new URL(url).host.replace(/^www\./, '') } catch { host = url }
  return { url, title: (title ?? '').trim() || host || url, host }
}

/** The tool activity between two pieces of prose. Search and page-read calls
 *  become source pills that open in a new tab; any other calls stay collapsed
 *  in a compact summary. A page read that is already covered by a search
 *  result in the same section is shown only once. */
function ToolTrail({ calls, stateKey }: { calls: TrailCall[]; stateKey?: string }) {
  const [open, setOpen] = useState(() => (stateKey ? openTrails.get(stateKey) === true : false))
  const toggle = () => setOpen((v) => { if (stateKey) openTrails.set(stateKey, !v); return !v })
  const searchPrefs = useS((s) => s.search)
  const seen = new Set<string>()
  const searches: { query: string; provider: string; links: TrailLink[] }[] = []
  const reads: TrailLink[] = []
  const other: TrailCall[] = []
  for (const call of calls) {
    if (call.name === 'search' && !call.error && call.result) {
      const parsed = parseSearchEvidence(call.result)
      const fallback = String(trailArgs(call.arguments).query ?? '')
      if (!parsed.sources.length && !parsed.query && !fallback) { other.push(call); continue }
      const links: TrailLink[] = []
      for (const source of parsed.sources) {
        const key = trailUrlKey(source.url)
        if (seen.has(key)) continue
        seen.add(key)
        const link = trailLink(source.url, source.title)
        if (link) links.push(link)
      }
      searches.push({ query: parsed.query || fallback, provider: parsed.provider, links })
    } else if (call.name === 'fetch_page' && !call.error && call.result) {
      const page = parsePageExcerpt(call.result)
      if (!page) { other.push(call); continue }
      const key = trailUrlKey(page.url)
      if (!seen.has(key)) {
        seen.add(key)
        const link = trailLink(page.url, page.title)
        if (link) reads.push(link)
      }
    } else {
      other.push(call)
    }
  }
  const sourceCount = searches.reduce((n, search) => n + search.links.length, 0) + reads.length
  // A search still waiting on results counts the sites it will fetch, so the
  // line reads "searched 16 websites" for two eight-result calls, not two.
  const summary = summarizeToolCalls(other.length ? other : calls, { perSearch: (c) => searchCountOf(searchPrefs, trailArgs(c.arguments).count) })
  const pendingSearch = calls.some((c) => c.name === 'search' && !c.error && !c.result)
  // The collapsed line counts the sources that actually came back, so the
  // search clause reports that figure instead of the number of search calls.
  const title = summary.clauses
    .map((c, i) => {
      const text = c.kind === 'search' && sourceCount > 0 && !pendingSearch ? `searched ${sourceCount} website${sourceCount === 1 ? '' : 's'}` : c.text
      return i ? text : text.charAt(0).toUpperCase() + text.slice(1)
    })
    .join(', ')
  const Icon = TOOL_KIND_ICON[summary.clauses[0]?.kind ?? 'other'] ?? Wrench
  return (
    <div className="my-3 space-y-2">
      {/* A collapsed trail is its summary line only: source pills and the
          calls behind them belong to the expanded view. */}
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        title={open ? 'Hide the tool calls behind this text' : 'Show the tool calls behind this text'}
        className="inline-flex max-w-full items-center gap-2 rounded-lg px-3 py-2 text-xs text-mu transition-colors hover:bg-surf hover:text-tx focus-visible:bg-surf focus-visible:text-tx"
      >
        <Icon size={14} className="shrink-0" aria-hidden="true" />
        <span className="truncate">{title}</span>
        <ChevronRight size={13} className={cx('ml-1 shrink-0 transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="ml-3 space-y-2 border-l border-bor pl-3">
          {searches.map((search, i) => (
            <div key={`search-${i}`} className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-tx">
                <Search size={13} className="shrink-0 text-mu" aria-hidden="true" />
                <span className="min-w-0 truncate">Searched “{search.query || 'the web'}”</span>
                {search.provider && <span className="shrink-0 font-normal text-mu">· {search.provider}</span>}
                {search.links.length > 0 && <span className="shrink-0 font-normal text-mu">· {search.links.length} result{search.links.length === 1 ? '' : 's'}</span>}
              </div>
              {search.links.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {search.links.map((link) => (
                    <a
                      key={link.url}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      title={`${link.title}\n${link.url}`}
                      className="inline-flex max-w-[min(100%,20rem)] items-center gap-1.5 rounded-full border border-bor bg-surf px-2.5 py-1 text-xs text-tx transition-colors hover:border-ac/40 hover:bg-hov"
                    >
                      <span className="truncate">{link.title}</span>
                      <span className="shrink-0 text-[10px] text-mu">{link.host}</span>
                    </a>
                  ))}
                </div>
              )}
            </div>
          ))}
          {reads.map((link) => (
            <div key={`read-${link.url}`} className="space-y-1.5">
              <a
                href={link.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                title={`Open ${link.url} in a new tab`}
                className="flex min-w-0 items-center gap-1.5 text-xs text-mu transition-colors hover:text-tx"
              >
                <FileText size={13} className="shrink-0" aria-hidden="true" />
                <span className="min-w-0 truncate">Read <span className="underline decoration-bor underline-offset-2">{link.url}</span></span>
                <ExternalLink size={11} className="shrink-0" aria-hidden="true" />
              </a>
              <div>
                <a
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  title={`${link.title}\n${link.url}`}
                  className="inline-flex max-w-[min(100%,20rem)] items-center gap-1.5 rounded-full border border-bor bg-surf px-2.5 py-1 text-xs text-tx transition-colors hover:border-ac/40 hover:bg-hov"
                >
                  <span className="truncate">{link.title}</span>
                  <span className="shrink-0 text-[10px] text-mu">{link.host}</span>
                </a>
              </div>
            </div>
          ))}
          {other.length > 0 && other.map((call, i) => {
            const [head, desc] = toolNode(toolStep(call.name, call.arguments ?? '', call.result), call.name)
            const RowIcon = callIcon(call)
            return (
              <div key={`${call.name}-${i}`} className="flex items-start gap-2 py-1 text-xs">
                <RowIcon size={13} className={cx('mt-0.5 shrink-0', call.error ? 'text-er' : 'text-mu')} aria-hidden="true" />
                <span className={cx('min-w-0 break-words text-tx', call.error && 'text-er')}>{head}</span>
                {desc && <span className={cx('min-w-0 break-words text-mu', call.error && 'text-er')}>{desc}</span>}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function callIcon(call: TrailCall): Ic {
  if (call.name === 'search') return Search
  if (call.name === 'fetch_page') return FileText
  if (call.name === 'run_code') return Terminal
  if (call.name === 'generate_image') return ImageIcon
  if (call.name === 'workspace_upsert') {
    try {
      const a = JSON.parse(call.arguments || '{}') as { action?: string }
      if (a.action === 'read') return FileText
      if (a.action === 'delete') return FileCode2
    } catch { /* a malformed call still gets the generic row icon */ }
    return FileCode2
  }
  return Wrench
}
/* Generated images live in durable local storage and are referenced by id in
 * the tool result, so the chat never carries base64. Each strip loads lazily. */
function ImageGroup({ id }: { id: string }) {
  const [images, setImages] = useState<GeneratedImage[] | null>(null)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    let live = true
    void blobGet(id).then((raw) => {
      if (!live) return
      if (!raw) { setMissing(true); return }
      try {
        const v = JSON.parse(raw)
        if (Array.isArray(v) && v.length) setImages(v)
        else setMissing(true)
      } catch { setMissing(true) }
    }).catch(() => { if (live) setMissing(true) })
    return () => { live = false }
  }, [id])
  if (missing) return <p className="text-xs text-mu">This generated image is no longer in local storage.</p>
  if (!images) return <div aria-label="Loading generated image" className="h-48 w-48 animate-pulse rounded-xl bg-surf" />
  return (
    <div className="flex flex-wrap gap-3">
      {images.map((img, i) => {
        const src = imageSrc(img)
        if (!src) return null
        return (
          <figure key={i} className="max-w-[min(100%,20rem)] space-y-1.5">
            <ZoomableImage src={src} alt={img.revised || `Generated image ${i + 1}`} loading="lazy" className="max-h-80 rounded-xl border border-bor object-contain" />
            <figcaption className="flex items-center gap-3 text-xs text-mu">
              <a href={src} download={`generated-${i + 1}.png`} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-surf hover:text-tx"><Download size={13} />Download</a>
              <a href={src} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-surf hover:text-tx"><ExternalLink size={13} />Open</a>
            </figcaption>
          </figure>
        )
      })}
    </div>
  )
}

function GeneratedImages({ rounds }: { rounds?: Msg['toolRounds'] }) {
  const ids = useMemo(() => imageRefsFromRounds(rounds), [rounds])
  if (!ids.length) return null
  return <div className="space-y-3">{ids.map((id) => <ImageGroup key={id} id={id} />)}</div>
}

/* A file a sandboxed run produced (a merged PDF, a filled form). The bytes live
 * in local blob storage like generated images, so the reply holds only a link
 * and the chat text never carries megabytes of base64. */
function FileChip({ id }: { id: string }) {
  const [file, setFile] = useState<{ name?: string; mime?: string; b64?: string } | null>(null)
  const [missing, setMissing] = useState(false)
  const [preview, setPreview] = useState(false)
  useEffect(() => {
    let live = true
    void blobGet(id).then((raw) => {
      if (!live) return
      if (!raw) { setMissing(true); return }
      try {
        const v = JSON.parse(raw)
        if (v && typeof v.b64 === 'string') setFile(v)
        else setMissing(true)
      } catch { setMissing(true) }
    }).catch(() => { if (live) setMissing(true) })
    return () => { live = false }
  }, [id])
  if (missing) return <p className="text-xs text-mu">This generated file is no longer in local storage.</p>
  if (!file) return null
  const name = file.name || 'file'
  const isPdf = file.mime === 'application/pdf' || /\.pdf$/i.test(name)
  return (
    <span className="inline-flex items-center gap-1">
      <a
        href={`data:${file.mime || 'application/octet-stream'};base64,${file.b64}`}
        download={name}
        className="inline-flex items-center gap-1.5 rounded-xl border border-bor bg-surf px-3 py-2 text-xs text-tx transition-colors hover:bg-bg"
      >
        <Download size={14} />{name}
      </a>
      {isPdf && <Btn v="soft" compact icon={Eye} title={`Preview ${name}`} onClick={() => setPreview(true)}>Preview</Btn>}
      {preview && isPdf && <PdfLightbox data={file.b64!} title={name} close={() => setPreview(false)} />}
    </span>
  )
}

function GeneratedFiles({ rounds }: { rounds?: Msg['toolRounds'] }) {
  const ids = useMemo(() => fileRefsFromRounds(rounds), [rounds])
  if (!ids.length) return null
  return <div className="flex flex-wrap gap-2">{ids.map((id) => <FileChip key={id} id={id} />)}</div>
}

const duration = (ms?: number) => ms == null ? '' : ` ${fmtDuration(ms, useS.getState().widgetPrefs.timeUnit ?? 'auto')}`
const STEP_CLIP = 180
const prettyArgs = (raw: string) => {
  try {
    return JSON.stringify(JSON.parse(raw || '{}'), null, 1)
  } catch { return raw || '{}' }
}
/* A clipped payload (args/result) with a read-more toggle revealing the whole thing at once. */
function Payload({ label, text, open, onToggle }: { label: string; text: string; open: boolean; onToggle: () => void }) {
  const LIMIT = 2000
  const clipped = text.length > LIMIT
  return (
    <span className="block space-y-1">
      <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-bg p-2 font-mono text-xs text-mu">{label}: {open || !clipped ? text : `${text.slice(0, LIMIT)}…`}</pre>
      {clipped && (
        <Btn v="ghost" compact onClick={onToggle}>
          {open ? 'Show less' : `Read more (${text.length.toLocaleString()} characters)`}
        </Btn>
      )}
    </span>
  )
}

/** Process-tree marker: a finished step is a filled dot, a running one an
 * open ring, and a failure an open ring with an error-colored cross so it is
 * distinct from both without relying on the row's red text. */
function ProcessMarker({ error, tool, live }: { error?: boolean; tool?: boolean; live?: boolean }) {
  if (error) {
    /* One SVG for ring and cross, both in currentColor: the 1px arms end at
     * radius 5 inside the ring's 4.0–5.5 band, so each arm passes under the
     * ring and the two strokes join with complete continuity instead of the
     * arm stopping at the ring's inner edge. */
    return (
      <span className="process-x" aria-hidden="true">
        <svg viewBox="0 0 11 11" focusable="false">
          <circle cx="5.5" cy="5.5" r="4.75" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M1.9645 1.9645 9.0355 9.0355M9.0355 1.9645 1.9645 9.0355" fill="none" stroke="currentColor" strokeWidth="1" />
        </svg>
      </span>
    )
  }
  return <span className={live ? 'process-ring' : 'process-dot'} data-tool={tool ? '' : undefined} data-live={live ? '' : undefined} aria-hidden="true" />
}

/* One saved attempt in the Process-to-answer panel. Where the old panel
 * printed a whole sentence per step, the detail level now decides how much is
 * shown: Compact keeps a row to its name, Standard clips long explanations
 * behind a read-more, Detailed prints everything that was saved. Errors and
 * the step's own timing/model are always kept — those are the parts a reader
 * actually goes looking for. */
function ProcessStep({ t, detail, timing, models, tokens, open, toggle }: {
  t: NonNullable<Msg['log']>[number]
  detail: LogDetail
  timing: boolean
  models: boolean
  tokens: boolean
  open: boolean
  toggle: () => void
}) {
  const text = t.detail ?? ''
  const clipped = detail !== 'verbose' && text.length > STEP_CLIP
  const shown = detail === 'compact' ? '' : clipped && !open ? `${text.slice(0, STEP_CLIP).trimEnd()}…` : text
  const meta = [
    timing && t.ms != null ? duration(t.ms).trim() : '',
    tokens && (t.tin != null || t.tout != null) ? `${t.tin ?? 0} in / ${t.tout ?? 0} out` : '',
  ].filter(Boolean)
  return (
    <li className="process-node">
      <ProcessMarker error={!!t.err} />
      <div className="min-w-0">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="min-w-0 break-words">{t.n}</span>
          {models && t.m && t.m !== t.n && <span className="max-w-full truncate text-xs text-mu">{t.m}</span>}
          {meta.length > 0 && <span className="ml-auto shrink-0 pl-2 text-xs tabular-nums text-mu">{meta.join(' · ')}</span>}
        </span>
        {t.err && <span className="mt-0.5 block break-words text-xs text-er">{t.err}</span>}
        {shown && (
          <span className="mt-0.5 block break-words text-xs text-mu">
            {shown}
            {clipped && <Btn v="link" className="ml-1 text-ac decoration-ac/40 hover:decoration-ac" onClick={toggle}>{open ? 'Show less' : 'More'}</Btn>}
          </span>
        )}
      </div>
    </li>
  )
}

/* Replies whose fade-in has already begun in this session. Leaving a chat and
 * coming back remounts the streaming body with the same text it had already
 * shown; without this it would fade in from the start again, so a remount
 * continues without the effect. The mark is dropped when the stream actually
 * ends, which is what lets a retry of the same message fade in normally. */
const fadeStarted = new Set<string>()

/* Replies whose word-by-word fade really reached the page. A reply can mount
 * the live body and still finish before any word of it is rendered — a fast
 * endpoint, or an answer that arrives inside one frame — and then the words
 * never fade at all. The mark is set from the live body's own DOM (see the
 * effect in `M`), so it covers exactly the replies whose fade spans were
 * rendered, whichever live path drew them. A reply that finished without one
 * gets the whole-body fade instead. */
const fadePainted = new Set<string>()

/* Which tool trails the reader has opened, keyed by message and part. The live
 * body is replaced by the saved pieces when the reply finishes, so without
 * this a tool summary opened while the answer streamed would silently close at
 * the end — the one action a reader takes on that row is the one the handoff
 * would undo. The map is tiny (one entry per opened trail) and lives for the
 * session, like the fade marks above. */
const openTrails = new Map<string, boolean>()

/* The finished blocks inside a part that is still being written.
 *
 * A live reply is re-rendered once per released word and the markdown parser
 * sees the whole part each time. The blocks before the one still being written
 * never change again, so they are handed to `<Md>` once each; React's memo then
 * leaves them alone and a release only re-parses the block at the end. The
 * block that just finished is kept in the live part for one more block, so its
 * last words can finish fading before it is committed as settled text. */
function LiveBlocks({ text, fade, cites, fadeFrom = 0, fadeTail = FADE_TAIL, sealed = false }: { text: string; fade: number; cites?: CiteMap; fadeFrom?: number; fadeTail?: number; /** A tool round closed this part: nothing more arrives, so no block is live. */ sealed?: boolean }) {
  const [settled, setSettled] = useState<string[]>([])
  const settledLen = settled.reduce((n, part) => n + part.length, 0)
  /* A retry can hand us a shorter buffer than the blocks already committed;
   * those blocks belong to the attempt that was abandoned. */
  const valid = settledLen <= text.length ? settled : []
  const base = valid === settled ? settledLen : 0
  const tail = text.slice(base)
  const ends = useMemo(() => blockEnds(tail), [tail])
  useEffect(() => {
    if (ends.length < 2) return
    setSettled((prev) => [...prev, tail.slice(0, ends[ends.length - 2])])
  }, [ends, tail])
  useEffect(() => {
    if (settledLen > text.length) setSettled([])
  }, [settledLen, text.length])
  const liveParts = useMemo(() => splitBlocks(tail), [tail])
  const parts = valid.concat(liveParts)
  /* The delay is relative to the words released in this frame. `fadeFrom`
   * counts from the start of the paced text, so the part offsets are removed
   * here: a paragraph that landed in one frame waves in, while a word added
   * to an existing line still fades on its own. */
  const fromInTail = Math.max(0, fadeFrom - wordCount(text.slice(0, base)))
  let before = 0
  /* `live` runs remend (the incomplete-markdown pass) over the blocks still
   * being written, so a half-typed **bold**, link or fence renders as the thing
   * it will become instead of flashing its raw syntax. Settled blocks are
   * complete already, and carry no fade: their words were faded while they were
   * the live part. */
  const newest = parts.length - 1
  return <>{parts.map((part, i) => {
    const live = !sealed && i >= valid.length
    const from = live ? Math.max(0, fromInTail - before) : Infinity
    if (live) before += wordCount(part)
    /* The newest two blocks keep their fade spans after settling, so words
     * still animating at the moment of commit do not snap. Their props are
     * constant (fadeFrom Infinity, fixed tail), so the memoised Md skips them. */
    const fading = live || i >= newest - 1
    return <Md key={i} t={part} blocks cites={cites} live={live} fade={fading ? fade : 0} fadeFrom={from} fadeTail={live ? fadeTail : FADE_TAIL} />
  })}</>
}

/* The reply body while it is arriving.
 *
 * `useSmoothedStream` hands out the text one frame at a time, always ending on
 * a word boundary, so a word that has just faded in is never rewritten while
 * it animates. The settings it depends on are latched here, on the first render
 * that has a chunk: this component only exists while a reply is streaming in
 * this session, so toggling a setting mid-reply cannot restyle the text already
 * on screen, and a reply read back from history never mounts it at all. Pacing
 * and fading are latched separately: a reply mounted again while it streams
 * keeps the pacing (its remaining words still arrive one by one) but drops the
 * fade, because its words are already on screen.
 *
 * Tool rounds are part of this one body rather than a second renderer. The
 * body used to be swapped for a separate list of pieces the moment the first
 * round committed: that rebuilt every paragraph around the call, dropped the
 * fade spans it had just drawn, and left everything written after the round
 * unpaced — so the prose flashed and the answer arrived in clumps. Here the
 * same paced text is only cut where a committed round ends it, and a cut takes
 * effect once the paced text has reached it. A finished piece keeps its place
 * (it is plain, settled text), and only the piece still being written fades. */
function LiveReply({ mid, chunks, rounds, cites, busy }: { mid: string; chunks: string[]; rounds?: { text?: string; calls: TrailCall[] }[]; cites?: CiteMap; busy: boolean }) {
  const prefs = useS((s) => s.prefs)
  const full = useMemo(() => chunks.join(''), [chunks])
  const latch = useRef<{ md: boolean; pace: boolean; fadeMs: number; resume: boolean } | null>(null)
  if (!latch.current) {
    const replay = !fadeStarted.has(mid)
    fadeStarted.add(mid)
    // A retried reply fades from its first word again, so it must not keep the
    // mark of the attempt that already faded it.
    if (replay) fadePainted.delete(mid)
    const setting = fadeMsOf(prefs.streamFade)
    /* A reply that is mounted again while it is still arriving — the reader
     * left the chat and came back — already has its words on screen. The
     * pacing carries on for the words still to come, but nothing fades a
     * second time, and the reply counts as painted so it does not fade as a
     * unit once it finishes either. */
    const shown = !replay && full !== ''
    if (shown) fadePainted.add(mid)
    latch.current = {
      md: prefs.streamMd !== false,
      pace: setting > 0,
      fadeMs: shown ? 0 : setting,
      // A reply that was already on screen when this chat was left keeps its
      // text and continues from there.
      resume: !replay,
    }
  }
  // A live reply that is unmounted still streaming will come back here; one
  // whose stream has ended must fade again if it is ever retried.
  useEffect(() => () => {
    if (!useLive.getState().chunks[mid]) fadeStarted.delete(mid)
  }, [mid])
  const { md, pace, fadeMs, resume } = latch.current
  const paced = useSmoothedStream(full, { pace, done: !busy, resume })
  const text = paced.text
  /* The burst: everything released since the previous frame. Its size decides
   * how many trailing words keep a span, so a whole paragraph can wave in
   * without turning every settled word of a long reply into a span. */
  const burstFrom = wordCount(text.slice(0, Math.max(0, Math.min(paced.from, text.length))))
  const burstWords = wordCount(text, Math.max(0, Math.min(paced.from, text.length)))
  /* The window never shrinks while words may still be animating: a smaller one
   * would drop the spans of words from the last burst mid-fade. */
  const tailMemo = useRef({ tail: FADE_TAIL, at: 0 })
  const wantTail = Math.max(FADE_TAIL, Math.min(FADE_MAX_TAIL, burstWords))
  const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
  if (wantTail >= tailMemo.current.tail || nowMs - tailMemo.current.at > 900) tailMemo.current = { tail: wantTail, at: nowMs }
  const fadeTail = tailMemo.current.tail
  /* The pieces around the rounds that have already committed, cut from the
   * paced text at the offsets the saved rounds mark. Rounds that the paced
   * text has not reached yet are still shown by the activity indicator.
   *
   * A cut takes effect as soon as the paced text reaches it. The word that is
   * released in that same frame goes into the sealed part and appears with the
   * trail instead of fading on its own; waiting for it would mean either
   * showing that word twice or flashing it once at partial opacity and then at
   * full, and a missing fade on the last word before a tool call is the calmer
   * of the three. Everything before it was released in earlier frames and
   * faded normally. */
  const parts = useMemo(() => liveTrailParts(full, text, rounds), [full, text, rounds])
  const style = fadeMs > 0 ? ({ '--sd-fade-ms': `${fadeMs}ms` } as CSSProperties) : undefined
  return (
    <div className={cx('sd-stream md leading-7', !md && 'whitespace-pre-wrap')} style={style}>
      {parts.map((part, i) => {
        const live = i === parts.length - 1
        // Only the newest two pieces can still have words fading in.
        const fading = i >= parts.length - 2 ? fadeMs : 0
        const offset = text.length - part.text.length
        return (
          <Fragment key={i}>
            {/* A piece sealed by a tool round keeps the component it was
                streamed with. Swapping it for a plain <Md>/<span> destroyed the
                fade spans and re-created every text node at the handoff. */}
            {part.text && (md
              ? <LiveBlocks text={part.text} fade={fading} cites={cites} sealed={!live} fadeFrom={live ? Math.max(0, burstFrom - wordCount(text.slice(0, Math.max(0, offset)))) : Infinity} fadeTail={live ? fadeTail : FADE_TAIL} />
              : <StreamedText text={part.text} fadeMs={fading} from={live ? paced.from - offset : Infinity} tail={live ? fadeTail : FADE_TAIL} />)}
            {part.calls.length > 0 && <ToolTrail calls={part.calls} stateKey={`${mid}:${i}`} />}
            {/* A figure the round already produced is drawn as soon as the round
                commits, not when the last word lands: the prose written beside
                it usually talks about it, and the reader used to wait for the
                whole reply (often seconds) to see the plot the trail had
                already reported. The figure moves into its column when the
                stream ends and the saved-blocks layout takes over. */}
            {part.calls.length > 0 && roundEmbeds(part.calls.map((c) => ({ ...c, arguments: c.arguments ?? '' }))).map((e) => (
              <ReplyEmbedView key={e.key} embed={e} />
            ))}
          </Fragment>
        )
      })}
    </div>
  )
}

function StreamedText({ text, fadeMs, from = 0, tail = FADE_TAIL }: { text: string; fadeMs: number; from?: number; tail?: number }) {
  const memo = useRef(newDelayMemo())
  resetDelayMemo(memo.current, text.length)
  // Fade off: one text node, no per-word spans to build or lay out.
  if (!fadeMs) return <>{text}</>
  /* Only the newest words keep a span, as in the markdown plugin: a word needs
   * one only while it is new, and the rest of a long reply would otherwise be
   * rebuilt as hundreds of spans on every released word. */
  const units = splitFadeUnits(text)
  const cutoff = fadeCutoff(units.length, tail)
  const at = Math.max(0, from)
  let base = units.length
  for (let i = 0, pos = 0; i < units.length; i++) {
    if (pos >= at) { base = i; break }
    pos += units[i].t.length
  }
  const burst = Math.max(cutoff, base)
  return (
    <>
      {units.map((unit, i) => {
        if (!unit.fade || i < cutoff) return unit.t
        /* The gap stays outside the span. A fade span is inline-block (it needs
         * a transform box) and an inline-block trims its own trailing
         * whitespace, which is what ran the words of a streaming reply
         * together until they settled into plain text. `splitWordGap` is the
         * same split the markdown plugin uses, so both live paths space words
         * identically. */
        const { word, gap } = splitWordGap(unit)
        return (
          <Fragment key={i}>
            <span className="sd-fade" style={{ '--sd-fade-delay': `${delayFor(memo.current, i, burst, units.length - burst)}ms` } as CSSProperties}>{word}</span>
            {gap}
          </Fragment>
        )
      })}
    </>
  )
}

/* One icon per kind of activity. The indicator morphs between these rather
 * than swapping the glyph, so a change of step reads as a change of state. */
const ACTIVITY_ICONS: Record<ActivityKind, Ic> = {
  thinking: Sparkles,
  search: Search,
  read: FileText,
  write: FileCode2,
  delete: Trash2,
  code: Terminal,
  image: ImageIcon,
  memory: Brain,
  chart: ChartLine,
  question: MessageCircle,
  skill: BookOpen,
  mcp: Wrench,
  tool: Wrench,
}

/** The outgoing icon turns and shrinks away while the incoming one turns in:
 *  a morph, not a cut or a plain fade. */
function MorphIcon({ kind, size = 15 }: { kind: ActivityKind; size?: number }) {
  const Icon = ACTIVITY_ICONS[kind] ?? Wrench
  const shown = useRef<ActivityKind>(kind)
  const seq = useRef(0)
  const [out, setOut] = useState<{ kind: ActivityKind; key: number } | null>(null)
  // Layout effect, not effect: both glyphs must be in the same paint, or the
  // old icon would disappear for a frame before the transition starts.
  useLayoutEffect(() => {
    if (shown.current === kind) return
    const previous = shown.current
    shown.current = kind
    seq.current += 1
    setOut({ kind: previous, key: seq.current })
    const timer = setTimeout(() => setOut(null), 460)
    return () => clearTimeout(timer)
  }, [kind])
  const Out = out ? ACTIVITY_ICONS[out.kind] ?? Wrench : null
  return (
    <span className="activity-icon" aria-hidden="true">
      {Out && out && <Out key={`out-${out.key}`} size={size} data-phase="out" />}
      <Icon key={`in-${kind}`} size={size} data-phase={out ? 'in' : undefined} />
    </span>
  )
}

/** Whole-second timer for the whole response. Anchored to the moment the reply
 *  began (`m.at`), so the number keeps climbing across tool rounds and prose
 *  instead of restarting on every step. */
function useElapsedSince(start: number, on = true): string {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    // A finished reply does not need a clock; only the one running message
    // ticks, so history costs no timers.
    if (!on) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [start, on])
  return formatElapsed(now - start)
}

/* The reply's action indicator, in place of the old orbiting dots: the calls
 * (or the model thinking) that are happening right now, in the present tense,
 * the time spent on that step in a fainter tone, and a shine while it is the
 * newest thing happening. It is only mounted while the reply is waiting on
 * something (see `active`), so it has no finished form: a settled step keeps
 * its place in the trail, where it stays readable afterwards. */
function ActionIndicator({ calls, block, startedAt, hidden = false }: { calls: TrailCall[]; block?: boolean; startedAt: number; /** Text is arriving: keep the row's space, fade it out. */ hidden?: boolean }) {
  const searchPrefs = useS((s) => s.search)
  const activity = activityOf(calls, { perSearch: (c) => searchCountOf(searchPrefs, trailArgs(c.arguments).count) })
  // One clock for the whole response, not the current step: it counts from when
  // the reply began and keeps running across tool rounds and streamed prose.
  const elapsed = useElapsedSince(startedAt)
  // The live region announces the step label only when it changes (audit
  // F8). The elapsed clock ticks every second and stays out of any live
  // region: the label span carries role="status", the time is hidden from
  // assistive tech.
  return (
    <span
      className={cx('activity transition-opacity duration-200', block && 'mt-2 block', hidden && 'opacity-0')}
      aria-hidden={hidden || undefined}
      data-live=""
    >
      <MorphIcon kind={activity.kind} />
      <span className="activity-label text-sm" role="status">{activity.present}</span>
      <span className="activity-time" title="Time on this response" aria-hidden="true">{elapsed}</span>
    </span>
  )
}

function applySearchHighlights(el: HTMLElement | null, query?: string, open?: boolean) {
  if (!el) return
  const marks = Array.from(el.querySelectorAll('.search-highlight'))
  for (const mark of marks) {
    const parent = mark.parentNode
    if (!parent) continue
    parent.insertBefore(document.createTextNode(mark.textContent ?? ''), mark)
    parent.removeChild(mark)
    parent.normalize()
  }
  const q = query?.trim()
  if (!open || !q) return
  const regex = new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi')
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? ''
      if (regex.test(text)) {
        regex.lastIndex = 0
        const parts = text.split(regex)
        const frag = document.createDocumentFragment()
        for (let i = 0; i < parts.length; i++) {
          if (i % 2 === 1) {
            const mark = document.createElement('mark')
            mark.className = 'search-highlight'
            mark.textContent = parts[i]
            frag.appendChild(mark)
          } else {
            frag.appendChild(document.createTextNode(parts[i]))
          }
        }
        node.parentNode?.replaceChild(frag, node)
      }
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const tag = (node as Element).tagName.toLowerCase()
      if (tag === 'script' || tag === 'style' || tag === 'svg') return
      const children = Array.from(node.childNodes)
      for (const child of children) walk(child)
    }
  }
  walk(el)
}

const EFFORT_LABELS: Record<string, string> = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', auto: 'Auto' }

function effortText(effort?: string) {
  if (!effort) return ''
  return EFFORT_LABELS[effort] ?? effort.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase())
}

/** Header text for a reply: model name (or slug), optional endpoint and the
 *  thinking level. Old replies fall back to their saved byline, but never show
 *  a research/type suffix there. */
function replyTitle(m: Msg, style: ReplyModelLabel, eps: Ep[]) {
  const parts = String(m.by ?? '').split(' · ').map((part) => part.trim()).filter(Boolean)
  const epName = m.epName || parts[0] || ''
  const modelId = m.model || parts[1] || ''
  if (!modelId) return m.by || epName
  const ep = eps.find((e) => e.name === epName && (e.model === modelId || e.models?.includes(modelId)))
  const name = m.modelLabel || (ep ? modelNameOf(ep, modelId) : '') || modelId
  const base = style.startsWith('slug') ? modelId : name
  const withEndpoint = style.endsWith('endpoint') && epName && epName !== base ? ` · ${epName}` : ''
  const effort = effortText(m.effort)
  return `${base}${effort ? ` (${effort})` : ''}${withEndpoint}`
}

function replyDuration(m: Msg) {
  if (m.took && m.took > 0) return m.took
  const logged = (m.log ?? []).reduce((ms, a) => ms + Math.max(0, a.ms ?? 0), 0)
  if (logged > 0) return logged
  return (m.toolRounds ?? []).reduce((ms, round) => ms + round.calls.reduce((inner, call) => inner + Math.max(0, call.ms ?? 0), 0), 0)
}

/** A file in a sent message. Every kind previews through the same full-screen
 *  viewers the composer uses: text-bearing files (pastes, PDFs, documents) open
 *  their extracted text, images open enlarged, and a file with nothing readable
 *  stays a plain chip that says so instead of looking clickable. */
function SentAtt({ a }: { a: NonNullable<Msg['att']>[number] }) {
  const [open, setOpen] = useState(false)
  const [zoom, setZoom] = useState(false)
  const [pdfOpen, setPdfOpen] = useState(false)
  const hasPdf = a.kind === 'pdf' && !!a.data
  const src = a.kind === 'img' && a.data ? `data:${a.mime || 'image/*'};base64,${a.data}` : ''
  const focus = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/40'
  if (a.text) return (
    <>
      <span className="inline-flex max-w-full items-center gap-1">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`Preview the text of ${a.name} full screen`}
          title={`Open ${a.name} full screen${a.pages ? ` · ${a.pages} pages` : ''}`}
          className={cx('flex max-w-[min(100%,22rem)] items-center gap-2 rounded-lg bg-surf px-2.5 py-1.5 text-left text-xs text-mu transition-colors hover:bg-hov hover:text-tx', focus)}
        >
          <FileText size={13} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            <span className="block truncate font-medium text-tx">{a.name}</span>
            <span className="mt-0.5 line-clamp-2 break-words">{a.text}</span>
          </span>
        </button>
        {/* The text is what the model read; this shows the pages themselves. */}
        {hasPdf && <Btn sm icon={Eye} title={`Preview ${a.name} as pages`} aria-label={`Preview ${a.name} as pages`} onClick={() => setPdfOpen(true)} />}
      </span>
      {open && <TextLightbox text={a.text} title={a.name} close={() => setOpen(false)} />}
      {pdfOpen && hasPdf && <PdfLightbox data={a.data!} title={a.name} close={() => setPdfOpen(false)} />}
    </>
  )
  // A scanned PDF has no text layer but is still a real file: open the pages
  // rather than showing an inert chip.
  if (hasPdf) return (
    <>
      <button
        type="button"
        onClick={() => setPdfOpen(true)}
        aria-label={`Preview ${a.name} as pages`}
        title={`Preview ${a.name}${a.pages ? ` · ${a.pages} pages` : ''}`}
        className={cx('flex max-w-[min(100%,22rem)] items-center gap-2 rounded-lg bg-surf px-2.5 py-1.5 text-left text-xs text-mu transition-colors hover:bg-hov hover:text-tx', focus)}
      >
        <Eye size={13} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate font-medium text-tx">{a.name}</span>
        <span className="shrink-0 text-xs text-mu">PDF</span>
      </button>
      {pdfOpen && <PdfLightbox data={a.data!} title={a.name} close={() => setPdfOpen(false)} />}
    </>
  )
  if (src) return (
    <>
      <button
        type="button"
        onClick={() => setZoom(true)}
        aria-label={`View ${a.name} full screen`}
        title={`Open ${a.name} full screen`}
        className={cx('flex max-w-[min(100%,18rem)] items-center gap-2 rounded-lg bg-surf py-1 pl-1 pr-2.5 text-xs text-tx transition-colors hover:bg-hov', focus)}
      >
        <img src={src} alt="" className="size-8 shrink-0 rounded object-cover" />
        <span className="min-w-0 truncate font-medium">{a.name}</span>
      </button>
      {zoom && <ImageLightbox src={src} alt={a.name} close={() => setZoom(false)} />}
    </>
  )
  return <span title={`${a.name} has no readable text to preview`}><Chip icon={Paperclip}>{a.name}</Chip></span>
}

/* An artifact or figure the reply placed inline. A floating figure wraps the
 * prose after its call, so the text it explains sits beside it; `below` keeps
 * it directly under the writing that came before. `inColumn` drops the float:
 * a figure already in its own column of a row does not need to float in it. */
function ReplyEmbedView({ embed, inColumn = false }: { embed: ReplyEmbed; inColumn?: boolean }) {
  if (embed.kind === 'artifact') return <div className="my-3"><ArtifactList specs={[embed.spec]} /></div>
  const side = inColumn ? 'w-full'
    : embed.call.placement === 'left' ? 'float-left mb-3 w-full sm:mr-5 sm:w-[min(52%,23rem)]'
      : embed.call.placement === 'right' ? 'float-right mb-3 w-full sm:ml-5 sm:w-[min(52%,23rem)]'
        : 'clear-both mt-3'
  return <div className={side}><GraphEmbedCard call={embed.call} /></div>
}

const isSideGraph = (embed: ReplyEmbed) => embed.kind === 'graph' && (embed.call.placement === 'left' || embed.call.placement === 'right')

/* A saved reply, rendered so every side figure sits beside the prose that
 * follows its call and top-aligned with it. Floats put a second figure under
 * the first one's bottom, so a figure drifted away from the text it was called
 * to show; one row per figure keeps each one where it belongs. */
function ReplyBlockView({ blocks, cites, sources, citeOff }: {
  blocks: ReplyBlock[]
  cites?: CiteMap
  sources: CiteSource[]
  citeOff: boolean
}) {
  const md = (t: string) => <Md t={citeOff ? stripCitations(t) : linkifyCitations(t, sources)} cites={cites} />
  const render = (i: number): { node: ReactNode; next: number } => {
    const b = blocks[i]
    const side = b.embeds.filter(isSideGraph)
    const rest = b.embeds.filter((e) => !isSideGraph(e))
    const head = (
      <>
        {b.text && md(b.text)}
        {rest.map((e) => <ReplyEmbedView key={e.key} embed={e} />)}
      </>
    )
    if (!side.length) return { node: <div key={`block-${i}`}>{head}</div>, next: i + 1 }
    // A figure at the very end of the reply has no prose left to sit beside;
    // it keeps its float and the body's clear-both settles it.
    if (i + 1 >= blocks.length) {
      return { node: <div key={`block-${i}`}>{head}{side.map((e) => <ReplyEmbedView key={e.key} embed={e} />)}</div>, next: i + 1 }
    }
    const after = render(i + 1)
    const left = side.filter((e) => e.kind === 'graph' && e.call.placement === 'left')
    const right = side.filter((e) => e.kind === 'graph' && e.call.placement === 'right')
    const column = (list: ReplyEmbed[]) => (
      <div className="space-y-3 sm:w-[min(46%,23rem)] sm:shrink-0">
        {list.map((e) => <ReplyEmbedView key={e.key} embed={e} inColumn />)}
      </div>
    )
    return {
      node: (
        <div key={`block-${i}`}>
          {head}
          <div className="my-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-5">
            {left.length > 0 && column(left)}
            <div className="min-w-0 flex-1">{after.node}</div>
            {right.length > 0 && column(right)}
          </div>
        </div>
      ),
      next: after.next,
    }
  }
  const nodes: ReactNode[] = []
  let i = 0
  while (i < blocks.length) {
    const r = render(i)
    nodes.push(r.node)
    i = r.next
  }
  return <>{nodes}</>
}

const M = memo(function M({ m, last, bookmarked, onOpenWorkspace, onOpenResearch, cfg, searchQuery, searchOpen }: { m: Msg; last: boolean; bookmarked: boolean; onOpenWorkspace: (mid: string, workspaceId: string, filePath?: string, view?: 'code' | 'diff') => void; onOpenResearch: (mid: string) => void; cfg: (t: string) => void; searchQuery?: string; searchOpen?: boolean }) {
  // Granular subscriptions: a streamed chunk only changes `chats`, so these
  // slices stay referentially stable and this message does not re-render
  // unless its own `m` prop (or one of these) actually changed.
  const prefs = useS((s) => s.prefs)
  const eps = useS((s) => s.eps)
  const logDetail = prefs.logDetail ?? 'standard'
  const logTiming = prefs.logTiming !== false
  const logModels = prefs.logModels !== false
  const busy = useS((s) => s.busyChats?.[s.chat] === true)
  const advanced = useS((s) => s.advanced)
  const features = useS((s) => s.features)
  const adv = featOn({ features }, 'advanced') ? advanced : undefined
  const [sysOpen, setSysOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [sysPreview, setSysPreview] = useState<string | null>(null)
  // Saved prompt for new replies; reconstructed from current settings for older ones.
  const sysText = m.sys ?? sysPreview
  const togglePayload = (k: string) => setExpanded((v) => ({ ...v, [k]: !v[k] }))
  const live = useLive((s) => s.tools[m.id])
  const liveChunks = useLive((s) => s.chunks[m.id])
  /* The action indicator used to disappear for the rest of a reply as soon as
   * any text had streamed. A model that paused to think between tool rounds
   * therefore looked finished while it was still working, and the only thing
   * left said "Worked for …" in the past tense. A short quiet window keeps the
   * indicator out of the way of text that is actively arriving, but brings it
   * back whenever the reply goes quiet with the run still busy. */
  const liveChunkCount = liveChunks?.length ?? 0
  const [quiet, setQuiet] = useState(true)
  useEffect(() => {
    // Before the first token the reply is genuinely waiting, so the indicator
    // stays up. Once text is arriving it steps aside, and comes back only if
    // the stream goes quiet with the run still busy.
    if (!last || !busy || liveChunkCount === 0) { setQuiet(true); return }
    setQuiet(false)
    const timer = window.setTimeout(() => setQuiet(true), 900)
    return () => window.clearTimeout(timer)
  }, [last, busy, liveChunkCount])
  const runningNow = last && busy
  /* What belongs after a reply — its model line, sources, timings and
   * actions — stays out of the way until the reply has finished. Mounting it
   * mid-stream pushed the prose up by a row whenever the first tool round
   * landed, and read as a finished answer while the model was still writing. */
  const streaming = last && (busy || !!liveChunks?.length)
  // Present-tense while the reply runs, so the attribution line never claims
  // the work is over before the model has answered.
  const workingFor = useElapsedSince(m.at ?? Date.now(), runningNow)
  /* A reply can finish before it is ever painted — a fast endpoint, or one
   * whose whole answer arrived within a frame — so the live body above never
   * mounts and its word-by-word fade never runs; the text simply appears. The
   * finished reply then fades in once as a unit, which is what the setting
   * promises. Only a reply that completed while it was on screen, and whose
   * word-by-word fade never painted, does this; history and already-faded
   * replies keep their text still. */
  const [arrivalFade, setArrivalFade] = useState(0)
  /* The one-shot reset belongs to the row, not to the effect that starts it:
   * that effect re-runs on every streamed chunk, so a cleanup there cancelled
   * the reset a frame later and left the body wearing the class for the rest
   * of the session. */
  const arrivalTimer = useRef(0)
  useEffect(() => () => { if (arrivalTimer.current) window.clearTimeout(arrivalTimer.current) }, [])
  const wasBusy = useRef(busy)
  // Completion announcement for screen readers (audit F8): set once when a
  // busy last reply finishes, cleared on the next run. Rendered in a polite
  // live region below; the ticking clock is never announced.
  const [announceDone, setAnnounceDone] = useState(false)
  useEffect(() => { if (busy) setAnnounceDone(false) }, [busy])
  useLayoutEffect(() => {
    const finished = wasBusy.current && !busy
    wasBusy.current = busy
    if (!finished || !last) return
    setAnnounceDone(true)
    const ms = arrivalFadeMs({
      finished,
      live: !!liveChunks?.length,
      painted: fadePainted.has(m.id),
      setting: useS.getState().prefs.streamFade,
    })
    if (!ms) return
    fadeStarted.add(m.id)
    setArrivalFade(ms)
    if (arrivalTimer.current) window.clearTimeout(arrivalTimer.current)
    /* Keep the fade props for the whole wave (the last word starts FADE_SPREAD
     * in), so clearing them cannot snap a still-transparent word to full. */
    arrivalTimer.current = window.setTimeout(() => {
      arrivalTimer.current = 0
      setArrivalFade(0)
    }, ms + FADE_SPREAD + 140)
  }, [busy, last, m.id, liveChunks])
  const [showRawErr, setShowRawErr] = useState(false)
  const [confirmDel, setConfirmDel] = useState(false)
  // Jump-to-message from ranked sidebar search: scroll + temporary highlight.
  const flash = useS((st) => st.flashMsg === m.id)
  useEffect(() => {
    if (!flash) return
    document.getElementById(`msg-${m.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    const t = setTimeout(() => { if (useS.getState().flashMsg === m.id) useS.getState().patch({ flashMsg: null }) }, 2500)
    return () => clearTimeout(t)
  }, [flash, m.id])
  const [log, setLog] = useState(false)
  // Header → Actions → Collapse process logs closes every open panel in the
  // transcript, including this one, without touching the saved steps.
  const logEpoch = useProcessLogEpoch()
  useEffect(() => { if (logEpoch > 0) setLog(false) }, [logEpoch])
  const [ok, setOk] = useState(false)
  const [srcOpen, setSrcOpen] = useState<boolean | null>(null)
  const [srcFlash, setSrcFlash] = useState<string | null>(null)
  const [srcClaim, setSrcClaim] = useState<string | null>(null)
  const searchPrefs = useS((s) => s.search)
  const sources = useMemo(() => collectMessageSources(m.toolRounds), [m.toolRounds])
  const replyStats = prefs.replyStats ?? DEFAULT_REPLY_STATS
  const replyTokens = outputTokensOf(m)
  const replyTime = replyDuration(m)
  const showSpeed = replyStats.includes('tps') && m.tps != null
  const showTokens = replyStats.includes('tokens') && replyTokens > 0
  const showTime = replyStats.includes('time') && replyTime > 0
  const replyCost = replyStats.includes('cost') ? messageCostOf(eps, m.log) : null
  const title = replyTitle(m, prefs.replyModelLabel ?? 'name', eps)
  /* The line under a reply reads as a record of the work — "Worked for 1.2 s"
   * — rather than the name of a control. Replies saved before timings were
   * kept fall back to the number of steps, so the trail is still discoverable. */
  const replySteps = (m.log?.length ?? 0) + (m.toolRounds ?? []).reduce((n, r) => n + r.calls.length, 0)
  const workedLabel = runningNow
    ? `Working for ${workingFor}`
    : replyTime > 0
      ? `Worked for ${duration(replyTime).trim()}`
      : replySteps > 0 ? `${replySteps} step${replySteps === 1 ? '' : 's'}` : 'Process'
  const displayText = m.toolFinal ?? m.t
  // While the live streamed text is on screen this output is not rendered, so
  // skip the whole-text linkify pass that would otherwise rerun per chunk.
  const citedText = useMemo(() => {
    if (liveChunks?.length) return displayText
    return searchPrefs?.citeStyle === 'off' ? stripCitations(displayText) : linkifyCitations(displayText, sources)
  }, [displayText, sources, searchPrefs?.citeStyle, liveChunks])
  // Keep the find-in-conversation marks in step with the rendered body. Runs
  // after render so it can wrap text inside the already-rendered markdown.
  const contentRef = useRef<HTMLDivElement>(null)
  /* The mark `arrivalFade` consults. The live body is the only thing that knows
   * whether this reply's words faded on screen, and every word it fades —
   * before or after a tool round — lives inside this container. Reading the
   * spans back after the render is exact: a frame callback cancelled by the
   * next chunk (the earlier approach) marked only some replies, and the rest
   * flashed transparent once the answer was already readable. The query runs
   * until the first span appears, then this is a Set lookup. */
  useLayoutEffect(() => {
    if (!liveChunks?.length || fadePainted.has(m.id)) return
    if (contentRef.current?.querySelector('.sd-fade')) fadePainted.add(m.id)
  }, [liveChunks, m.id])
  useLayoutEffect(() => {
    applySearchHighlights(contentRef.current, searchQuery, searchOpen)
  }, [searchQuery, searchOpen, citedText, m.id])
  const openCite = useCallback((citeId: string) => {
    setSrcOpen(true)
    setSrcFlash(citeId.toUpperCase())
    setSrcClaim(claimForCitation(displayText, citeId))
    window.setTimeout(() => scrollToSource(m.id, citeId), 60)
    window.setTimeout(() => setSrcFlash((v) => (v === citeId.toUpperCase() ? null : v)), 1800)
  }, [m.id, displayText])
  // Stable identity: `cites` feeds the memoized markdown renderer, so a fresh
  // object here would re-parse this message's whole body on every render.
  const cites = useMemo(() => searchPrefs?.citeStyle === 'links' || searchPrefs?.citeStyle === 'off' || !sources.length ? undefined : {
    sources,
    onCite: openCite,
  }, [searchPrefs?.citeStyle, sources, openCite])
  const writingPath = useMemo(
    () => findWritingPath(live as { id: string; name?: string; arguments: string }[] | undefined, m.toolRounds),
    [m.toolRounds, live],
  )
  // Research reports live in the side panel (opened from the report card),
  // never inline. Error text still renders so failures stay visible.
  const hideBody = !!m.research && m.research.status !== 'error'
  // The saved body is split once per change instead of once per render, so the
  // arrival fade below can know which shape it will render before the JSX does.
  const bodyBlocks = useMemo(() => (liveChunks?.length ? null : replyBlocks(displayText, m.toolRounds)), [liveChunks, displayText, m.toolRounds])
  const bodySegments = useMemo(() => (bodyBlocks ? null : splitToolTrail(displayText, m.toolRounds)), [bodyBlocks, displayText, m.toolRounds])
  const bodyHasTrail = !!bodySegments?.some((s) => s.calls.length)
  /* A reply that finished before a single fading word reached the page — a
   * fast endpoint, or one whose whole answer landed in one frame — fades in as
   * staggered text rather than as one opaque block. Long replies keep the
   * single container fade: thousands of spans would cost more than the effect
   * is worth. */
  const arrivalSpans = arrivalFade > 0 && !bodyBlocks && !bodyHasTrail && wordCount(citedText) <= FADE_MAX_TAIL
  /* The post-message row waits for the reveal too: a reply that arrived in one
   * frame is finished, but its words are still settling, and "Worked for …"
   * popping in over fading text reads as a second, competing event. */
  const afterHidden = streaming || arrivalFade > 0
  /* Copying defaults to rich text: the reply is already rendered in the page,
   * so its HTML is what a word processor needs to keep headings, lists,
   * tables and code blocks. Modifier clicks stay available for the other two
   * forms without adding a menu: Shift copies Markdown, Ctrl/Cmd copies plain
   * text. Clipboard API quirks fall back to a plain-text write. */
  const richCopyHtml = () => {
    const el = contentRef.current
    if (!el) return ''
    const clone = el.cloneNode(true) as HTMLElement
    clone.querySelectorAll('button').forEach((b) => {
      // Citation pills are content: keep the number, and link it when the
      // source is known, so a pasted answer still points at its evidence.
      const cite = /^Jump to source (S\d+)/i.exec(b.getAttribute('aria-label') ?? '')
      if (cite) {
        const source = sources.find((s) => s.citeId.toUpperCase() === cite[1].toUpperCase())
        const mark = document.createElement(source ? 'a' : 'sup')
        if (source && mark instanceof HTMLAnchorElement) { mark.href = source.url; mark.title = source.title }
        mark.textContent = cite[1].replace(/^S/i, '')
        b.replaceWith(mark)
      } else b.remove()
    })
    clone.querySelectorAll('mark.search-highlight').forEach((m) => m.classList.remove('search-highlight'))
    return clone.innerHTML
  }
  const markCopied = () => { setOk(true); setTimeout(() => setOk(false), 1200) }
  const copyReply = (mode: 'rich' | 'markdown' | 'plain' = 'rich') => {
    const markdown = messageForCopy(displayText, sources, true)
    const plain = messageForCopy(displayText, sources, false)
    if (mode === 'markdown' || mode === 'plain') {
      const p = navigator.clipboard?.writeText(mode === 'markdown' ? markdown : plain)
      if (p) void p.then(markCopied).catch(() => {})
      return
    }
    const html = richCopyHtml()
    if (html && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      const item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plain], { type: 'text/plain' }),
      })
      void navigator.clipboard.write([item]).then(markCopied).catch(() => {
        // Some browsers only allow one representation, or refuse HTML.
        const p = navigator.clipboard?.writeText(markdown)
        if (p) void p.then(markCopied).catch(() => {})
      })
      return
    }
    const p = navigator.clipboard?.writeText(markdown)
    if (p) void p.then(markCopied).catch(() => {})
  }
  if (m.r === 'user')
    return (
      <div id={`msg-${m.id}`} data-msg-role="user" className={cx('msg-row ml-auto max-w-[85%] space-y-2 rounded-xl p-1', flash && 'ring-2 ring-ac')}>
        <div className="flex flex-wrap items-center justify-end gap-1.5" role="group" aria-label="Attachments">
          {prefs.showTimestamps && m.at != null && <time dateTime={new Date(m.at).toISOString()} title={formatMsgDateTime(m.at)} className="text-xs text-mu">{formatMsgTime(m.at)}</time>}
          {m.att?.map((a, i) => <SentAtt key={`${i}-${a.name}`} a={a} />)}
        </div>
        {m.t && <UserText m={m} searchQuery={searchQuery} searchOpen={searchOpen} />}
      </div>
    )
  return (
    <div id={`msg-${m.id}`} data-msg-role="assistant" className={cx('group space-y-2 rounded-xl p-1', !liveChunks?.length && 'msg-row', flash && 'ring-2 ring-ac')}>
      <div className="flow-root leading-[1.8]">
        {m.err ? (
          <div className="space-y-3 rounded-xl border border-er/30 bg-er/10 p-4">
            <div className="flex items-center gap-2 font-semibold text-er">
              <TriangleAlert size={18} /> Model Error{m.by ? ` · ${m.by}` : ''}
            </div>
            <div className="text-sm text-er/90">{m.t || 'HTTP 500 — Internal error encountered.'}</div>
            {(m.log ?? []).some((t) => t.errCode === 'tool_limit' || /Tool execution limit/i.test(t.err ?? '')) && (
              <div>
                <Btn v="solid" onClick={() => cfg('tools')}>Raise tool limit</Btn>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Btn icon={RefreshCw} onClick={() => useS.getState().retryMsg(m.id)} title="Send the same request again" className="border border-er/25 bg-er/15 text-er hover:bg-er/25">Try again</Btn>
              <Btn onClick={() => setShowRawErr(!showRawErr)} title="Show the provider's original error payload" className="text-er/75 hover:bg-er/10 hover:text-er">
                {showRawErr ? 'Hide raw error' : 'Show raw error'}
              </Btn>
            </div>
            {showRawErr && (
              <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-bg p-3 font-mono text-xs text-mu border border-bor">{(() => { try { return JSON.stringify(JSON.parse(m.t || '{}'), null, 2) } catch { return m.t || '' } })()}</pre>
            )}
          </div>
        ) : hideBody ? null : (() => {
          // A reply that made artifacts or figures is rendered in pieces so
          // each one sits where the model used it, not in a block after the
          // whole answer.
          const blocks = bodyBlocks
          // A reply that wrote, called tools, then wrote again is split so the
          // tool run sits between the two pieces, the way it happened. Replies
          // with artifacts keep the whole-text path, which places them inline.
          const segments = bodySegments
          const hasTrail = bodyHasTrail
          // A tool run is visible while it happens, not only once the reply is
          // saved: calls already streamed but not yet committed to toolRounds
          // render as a pending run, and committed rounds are split out of the
          // live text so the trail keeps its place between the writing before
          // and after it.
          const knownCallIds = new Set((m.toolRounds ?? []).flatMap((r) => r.calls.map((c) => c.id)))
          const pendingCalls = ((live ?? []) as { id?: string; name?: string; arguments?: string; result?: string; error?: boolean }[])
            .filter((c) => !!c.name && (!c.id || !knownCallIds.has(c.id)))
          // The indicator describes only what is happening now: a call that is
          // still running, the file being written, or the model thinking before
          // its next token. A finished round already has its trail in the text,
          // so repeating it here left a second "Ran code" under a reply that had
          // already stopped — the trail is the permanent record, this line is
          // not.
          const runningCalls = pendingCalls.length
            ? pendingCalls as TrailCall[]
            : writingPath
              ? [{ name: 'workspace_upsert', arguments: JSON.stringify({ action: 'patch', path: writingPath }) }]
              : []
          // It shows while a tool runs (even if text already streamed), while
          // the model is quiet with the run still busy (thinking before the
          // next round), and before the first token. Only text actively
          // arriving keeps it hidden, so it never sits beside prose the model
          // is typing. `live` alone is not enough: it can hold a call whose
          // round already committed, and that made a bare "Thinking" sit under
          // a finished reply.
          const active = runningNow && (runningCalls.length > 0 || quiet)
          return (
            <>
              {(m.t || hasTrail || !!(liveChunks && liveChunks.length) || !!(blocks && blocks.length)) && (
                <div ref={contentRef} className={cx('inline', arrivalFade > 0 && !arrivalSpans && 'sd-fade-body')} style={arrivalFade > 0 ? ({ '--sd-fade-ms': `${arrivalFade}ms` } as CSSProperties) : undefined}>
                  {liveChunks && liveChunks.length ? (
                    <LiveReply mid={m.id} chunks={liveChunks} rounds={m.toolRounds} cites={cites} busy={busy} />
                  ) : blocks ? (
                    <ReplyBlockView blocks={blocks} cites={cites} sources={sources} citeOff={searchPrefs?.citeStyle === 'off'} />
                  ) : hasTrail ? (
                    segments!.map((seg, i) => (
                      <div key={`seg-${i}`} className={i ? 'mt-3' : undefined}>
                        {seg.text && <Md t={searchPrefs?.citeStyle === 'off' ? stripCitations(seg.text) : linkifyCitations(seg.text, sources)} cites={cites} />}
                        {seg.calls.length > 0 && <ToolTrail calls={seg.calls} stateKey={`${m.id}:${i}`} />}
                      </div>
                    ))
                  ) : (
                    <Md
                      t={citedText}
                      cites={cites}
                      fade={arrivalSpans ? arrivalFade : 0}
                      fadeFrom={0}
                      fadeTail={arrivalSpans ? Math.min(FADE_MAX_TAIL, Math.max(FADE_TAIL, wordCount(citedText))) : FADE_TAIL}
                    />
                  )}
                </div>
              )}
              <span className="sr-only" role="status">{announceDone ? 'Reply finished' : ''}</span>
              {runningNow && <ActionIndicator calls={runningCalls} block={!!m.t || !!liveChunks?.length} startedAt={m.at ?? Date.now()} hidden={!active} />}
            </>
          )
        })()}
        {!m.err && <div className="clear-both" aria-hidden="true" />}
      </div>
      {!m.err && !afterHidden && <GeneratedImages rounds={m.toolRounds} />}
      {!m.err && !afterHidden && <GeneratedFiles rounds={m.toolRounds} />}
      {m.capped && !m.err && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-er/30 bg-er/10 px-3 py-2 text-xs text-mu">
          <TriangleAlert size={13} className="shrink-0 text-er" />
          Tool budget reached — the answer above was written from the evidence gathered so far and may be incomplete.
          <Btn v="solid" compact onClick={() => cfg('tools')}>Raise tool limit</Btn>
        </div>
      )}
      {m.trunc && !m.err && !busy && m.t.trim() && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-ac/30 bg-ac/10 px-3 py-2 text-xs text-mu">
          <TriangleAlert size={13} className="shrink-0 text-ac" />
          The reply hit the model's output limit and was cut off.
          <Btn v="solid" compact onClick={() => { void useS.getState().send('Continue from where you left off.', []) }}>Continue</Btn>
        </div>
      )}
      {m.interrupted && !busy && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-er/30 bg-er/10 px-3 py-2 text-xs text-mu">
          <TriangleAlert size={13} className="shrink-0 text-er" />
          This reply stopped when the tab closed and could not be resumed automatically. Send a message or regenerate to continue.
        </div>
      )}
      {m.research && <>
        <ResearchTierPicker msg={m} />
        <ResearchQuestionsCard msg={m} />
        <ResearchPlanCard msg={m} />
        <ResearchProgressCard msg={m} />
        <ResearchTile msg={m} onOpen={() => onOpenResearch(m.id)} />
      </>}
      {/* The reply explains itself first. Model, effort and process sit under
          the answer as one quiet attribution line instead of a header that
          pushes the prose down. */}
      {!afterHidden && (prefs.showBy || (m.log && prefs.showLog) || (prefs.showTimestamps && m.at != null)) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-mu">
          {prefs.showBy && <span className={cx('inline-flex items-center gap-1.5', m.err && 'text-er')}>{m.err ? <TriangleAlert size={13} /> : <Cpu size={13} />}{title}</span>}
          {m.log && prefs.showLog && (
            <button
              type="button"
              aria-expanded={log}
              onClick={() => setLog(!log)}
              title={log ? 'Hide the steps behind this answer' : 'Show the steps behind this answer'}
              className="inline-flex items-center gap-1 rounded-md py-0.5 pr-1.5 text-mu/70 transition-colors hover:bg-surf hover:text-tx focus-visible:bg-surf focus-visible:text-tx"
            >
              {workedLabel}
              <ChevronRight size={12} className={cx('shrink-0 transition-transform', log && 'rotate-90')} aria-hidden="true" />
            </button>
          )}
          {prefs.showTimestamps && m.at != null && <time dateTime={new Date(m.at).toISOString()} title={formatMsgDateTime(m.at)} className="ml-auto text-xs text-mu">{formatMsgTime(m.at)}</time>}
        </div>
      )}

      {log && !afterHidden && (
        <div className="space-y-1.5 rounded-xl bg-surf p-3 text-sm">
          {adv?.showSystemPrompt && (
            <div className="rounded-lg bg-bg p-2">
              {sysText != null ? (
                <>
                  <span className="flex items-center gap-2">
                    <button onClick={() => setSysOpen(!sysOpen)} className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs text-mu hover:bg-surf hover:text-tx">
                      <ChevronRight size={14} className={cx('transition-transform', sysOpen && 'rotate-90')} />Full system prompt ({sysText.length.toLocaleString()} characters)
                    </button>
                    <button
                      onClick={() => { void navigator.clipboard?.writeText(sysText).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {}) }}
                      className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-mu hover:bg-surf hover:text-tx"
                      title="Copy the full system prompt"
                    >
                      {copied ? <Check size={13} /> : <Copy size={13} />}{copied ? 'Copied' : 'Copy'}
                    </button>
                  </span>
                  {m.sys == null && <p className="mt-1 px-1.5 text-xs text-mu">Reconstructed from current settings — the exact prompt was not saved for this reply.</p>}
                  {sysOpen && <div className="mt-2 max-h-96 overflow-y-auto rounded-lg bg-surf p-3 leading-7"><Md t={sysText} /></div>}
                </>
              ) : (
                <button onClick={() => setSysPreview(previewSysFor(m.id) ?? '(Could not reconstruct a system prompt for this reply.)')} className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs text-mu hover:bg-surf hover:text-tx">
                  <ChevronRight size={14} />Preview the system prompt for this reply
                </button>
              )}
            </div>
          )}
          {/* One pass, in the order the steps happened. The old panel split the
              log into helper calls and model calls, which put a later retry or
              memory decision above the request that caused it. */}
          {(() => {
            const seenCalls = new Set<string>()
            const calls = (m.toolRounds ?? []).flatMap((round) => round.calls).filter((c) => {
              if (!c.id) return true
              if (seenCalls.has(c.id)) return false
              seenCalls.add(c.id)
              return true
            })
            // A summarized page otherwise appears twice: once as the helper
            // model step and once as the fetch_page row that shows its URL.
            // Pair each summarized read with one successful summary step and
            // hide that step; failures stay visible because they explain why
            // the raw excerpt was used instead.
            let summaryReads = calls.filter((c) => c.name === 'fetch_page' && /^\s*Page summary/i.test(c.result ?? '')).length
            const steps = (m.log ?? []).flatMap((t, i) => {
              if (!t.err && /^Page summary$/i.test(t.n) && summaryReads > 0) { summaryReads--; return [] }
              return [{ t, i }]
            })
            // A call that is still running has no saved round yet, so it is
            // drawn from the live list; ids keep a landed call from showing
            // twice while the round is being written back.
            const saved = new Set(calls.map((c) => c.id))
            const pending = ((live ?? []) as { id?: string; name?: string; arguments?: string }[])
              .filter((t) => t.name && (!t.id || !saved.has(t.id)))
            const running = busy && last
            const count = steps.length + calls.length + pending.length
            const total = [...steps.map(({ t }) => t.ms ?? 0), ...calls.map((c) => c.ms ?? 0)].reduce((a, b) => a + b, 0)
            return (
              <>
                {count > 0 && !m.err && (
                  <div className="flex items-baseline gap-2 px-1 text-xs uppercase tracking-wide text-mu">
                    <span>{count} step{count === 1 ? '' : 's'}</span>
                    {logTiming && total > 0 && <span className="ml-auto normal-case tracking-normal tabular-nums">{duration(total).trim()} total</span>}
                  </div>
                )}
                {/* A tree, not a list: one rail runs from dot to dot, model
                    rounds are filled dots, and tool calls are open circles in
                    the muted tone — work that happened on the way to the
                    answer. Only a call that is still running animates. */}
                <ol className="process-tree">
                  {count === 0 && (
                    <li className="process-node text-mu">
                      <ProcessMarker live={busy && last} />
                      {thinkingLine(m.id)}
                    </li>
                  )}
                  {steps.map(({ t, i }) => (
                    <ProcessStep key={`step-${i}`} t={t} detail={logDetail} timing={logTiming} models={logModels} tokens={!!adv?.showTokenCounts} open={!!expanded[`step-${i}`]} toggle={() => togglePayload(`step-${i}`)} />
                  ))}
                  {calls.map((call, i) => {
                    const [head, desc] = toolNode(toolStep(call.name, call.arguments, call.result), call.name)
                    return (
                      <li key={`tool-${i}`} className="process-node">
                        <ProcessMarker error={!!call.error} tool />
                        <div className="min-w-0">
                          <span className="flex flex-wrap items-baseline gap-x-2">
                            <span className={cx('min-w-0 break-words text-tx', call.error && 'text-er')}>{head}</span>
                            {logTiming && call.ms != null && <span className={cx('ml-auto shrink-0 pl-2 text-xs tabular-nums text-mu', call.error && 'text-er')}>{duration(call.ms).trim()}</span>}
                          </span>
                          {desc && <div className={cx('mt-0.5 break-words text-xs text-mu', call.error && 'text-er')}>{desc}</div>}
                          {call.denied && <div className="mt-0.5 text-xs text-er">Denied by you — the tool did not run.</div>}
                          {call.truncated && <div className="mt-0.5 text-xs text-ac">Result capped at 100,000 characters — ask for a narrower query, line range or page excerpt to read the rest.</div>}
                          {adv?.showToolPayloads && (
                            <div className="mt-1 space-y-1">
                              <Payload label="args" text={prettyArgs(call.arguments)} open={!!expanded[`args-${i}`]} onToggle={() => togglePayload(`args-${i}`)} />
                              {call.result != null && <Payload label="result" text={call.result} open={!!expanded[`result-${i}`]} onToggle={() => togglePayload(`result-${i}`)} />}
                            </div>
                          )}
                        </div>
                      </li>
                    )
                  })}
                  {pending.map((tool, i) => {
                    const name = tool.name!
                    const [head, desc] = toolNode(toolStep(name, tool.arguments ?? ''), name)
                    return (
                      <li key={`pending-${i}`} className="process-node">
                        <ProcessMarker live={running} />
                        <div className="min-w-0">
                          <div className="break-words text-tx">{head}</div>
                          {desc && <div className="mt-0.5 break-words text-xs text-mu">{desc}</div>}
                        </div>
                      </li>
                    )
                  })}
                </ol>
              </>
            )
          })()}
        </div>
      )}

      {/* Sources drawer: below workspaces, above the message options.
        Hidden for research runs — sources live in the report side panel. */}
      {!m.err && !hideBody && !afterHidden && (
        <SourcesPanel
          msgId={m.id}
          text={displayText}
          sources={sources}
          defaultOpen={!!searchPrefs?.sourcesOpen}
          strict={!!searchPrefs?.strictCitations}
          open={srcOpen ?? undefined}
          onToggle={setSrcOpen}
          flash={srcFlash}
          claim={srcClaim}
        />
      )}
      {!afterHidden && (m.toolRounds ?? []).length > 0 && <MessageActions calls={(m.toolRounds ?? []).flatMap((round) => round.calls)} />}
      {!afterHidden && !m.err && (showSpeed || showTokens || showTime || !!replyCost) && (
        <div aria-label="Reply details" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-mu opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          {showSpeed && <span title="Generation speed">{m.tps!.toLocaleString(undefined, { maximumFractionDigits: 1 })} tok/s</span>}
          {showTokens && <span title="Output tokens">{replyTokens.toLocaleString()} tokens</span>}
          {/* The meta line under the reply already states the duration when the
              process log is on, so the hover row does not repeat it. */}
          {showTime && !(m.log && prefs.showLog && replyTime > 0) && <span title="Total response time">{fmtDuration(replyTime)}</span>}
          {replyCost && <span title={`Message cost: ${exactCost(replyCost.total)} · ${replyCost.estimated ? 'estimated from endpoint pricing' : 'reported by the provider'}`}>{replyCost.estimated ? '≈ ' : ''}{formatCost(replyCost.total)}</span>}
        </div>
      )}
      {/* The variant picker and path arrows are useful information, but they
        used to pin the whole row open for any reply with alternates or a path,
        so its buttons stayed on screen after the pointer left — unlike every
        other reply, and unlike the reply details above. Only the explicit
        "always show message actions" setting keeps the row visible now. */}
      {!afterHidden && <div className={cx('flex flex-wrap items-center gap-0.5 transition-opacity', prefs.alwaysShowActions ? '' : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100')}>
        {prefs.showReplyPicker !== false && m.alts && m.alts.length > 1 && !busy && (
          <>
            <Btn sm icon={ChevronLeft} title="Previous reply" disabled={(m.ai ?? 0) < 1} onClick={() => useS.getState().variant(m.id, (m.ai ?? 0) - 1)} />
            <span className="px-1 text-xs text-mu">{(m.ai ?? 0) + 1}/{m.alts.length}</span>
            <Btn sm icon={ChevronRight} title="Next reply" disabled={(m.ai ?? 0) >= m.alts.length - 1} onClick={() => useS.getState().variant(m.id, (m.ai ?? 0) + 1)} />
          </>
        )}
        {prefs.showCopyAction !== false && <Btn icon={ok ? Check : Copy} title="Copy with formatting — Shift-click for Markdown, Ctrl/Cmd-click for plain text" onClick={(e) => copyReply(e.shiftKey ? 'markdown' : e.ctrlKey || e.metaKey ? 'plain' : 'rich')} />}
        {/* An already pinned reply keeps its unpin control even when the pin
            button is turned off, so pinning is always reversible. */}
        {(prefs.showPinAction === true || m.pin === true) && !m.err && !hideBody && (
          <Btn icon={m.pin ? PinOff : Pin} title={m.pin ? 'Unpin this reply (it stays in the model context until unpinned)' : 'Pin this reply (shown under the header and kept in the model context)'} className={m.pin ? 'text-ac' : undefined} onClick={() => useS.getState().pinMsg(m.id)} />
        )}
        {prefs.showBookmarkAction === true && !hideBody && !m.err && (
          <Btn
            icon={Bookmark}
            title={bookmarked ? 'Remove this reply from bookmarks' : 'Bookmark this reply (listed in the sidebar)'}
            aria-pressed={bookmarked}
            className={bookmarked ? 'text-ac' : undefined}
            onClick={() => useS.getState().bookmarkMsg(m.id)}
          />
        )}
        {voiceOn({ features }) && speechAvailable() && !hideBody && !m.err && !!displayText.trim() && (
          <Btn icon={Volume2} title="Read aloud" onClick={() => speak(displayText, normVoice(useS.getState().voicePrefs))} />
        )}
        <PathSwitch anchor={m.id} />
        {prefs.showRetryAction !== false && !m.err && (last
          ? <Btn icon={RefreshCw} title="Regenerate" onClick={() => useS.getState().regen()} />
          : <Btn icon={RefreshCw} title="Regenerate this reply — the current one stays reachable from the path arrows" onClick={() => useS.getState().regenAt(m.id)} />)}
        {prefs.showBranchAction === true && <Btn icon={GitBranch} title="Start a new path from here — this thread stays reachable from the path arrows" onClick={() => useS.getState().branch(m.id)} />}
        {prefs.showDeleteAction !== false && (confirmDel ? (
          <>
            <span className="px-1 text-xs text-er">Delete?</span>
            <Btn sm icon={Check} title="Confirm delete message" className="text-er" onClick={() => { useS.getState().delMsg(m.id); setConfirmDel(false) }} />
            <Btn sm icon={X} title="Cancel delete" onClick={() => setConfirmDel(false)} />
          </>
        ) : (
          <Btn icon={Trash2} title="Delete" onClick={() => setConfirmDel(true)} />
        ))}
      </div>}
    </div>
  )
})

const Tile = ({ icon: I, t, d, on }: { icon: Ic; t: string; d: string; on: () => void }) => (
  <button onClick={on} className="flex items-center gap-3 rounded-xl border border-bor/70 bg-surf p-3 text-left transition-[transform,background-color,border-color] duration-200 hover:-translate-y-0.5 hover:border-ac/40 hover:bg-hov focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/40">
    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-bg text-ac"><I size={18} /></span>
    <span className="min-w-0"><span className="block text-sm font-medium">{t}</span><span className="block truncate text-xs text-mu">{d}</span></span>
  </button>
)

export function Chat({ side, toggle, cfg, pal }: { side: boolean; toggle: () => void; cfg: (t: string) => void; pal: () => void }) {
  /* Narrow slice: subscribe to the active chat reference instead of the full
     `chats` array so background streams and sidebar edits never re-render the
     open transcript. */
  const s = useS(useShallow((st) => ({
    c: st.chats.find((x) => x.id === st.chat), chatCount: st.chats.length, chat: st.chat, cmds: st.cmds, prefs: st.prefs, workspaces: st.workspaces,
    selectedRevision: st.selectedRevision, eps: st.eps, features: st.features, patch: st.patch, newChatPending: st.newChatPending,
    projects: st.projects, activeProject: st.activeProject, revert: st.revert,
  })))
  const c = s.c
  // One bookmark set for every row: each memoised row used to run its own
  // chats.find selector on every store change (every streamed chunk), so the
  // cost grew with the chat count. The set only changes when the bookmarks
  // array itself changes, and rows receive a stable boolean prop.
  const bookmarkedIds = useMemo(() => new Set(c?.bookmarks ?? []), [c?.bookmarks])
  // Messages a send from an armed revert would drop stay visible but fade.
  const revertIdx = s.revert && s.revert.chat === s.chat && c ? c.msgs.findIndex((m) => m.id === s.revert!.mid) : -1
  // Project overview mode: a project opened from the sidebar fills the main
  // area until a chat is opened. A chat always wins over the overview, so
  // opening one clears the stale pointer.
  const project = s.activeProject && !c ? s.projects.find((p) => p.id === s.activeProject) : undefined
  useEffect(() => {
    if (s.chat && useS.getState().activeProject) useS.getState().patch({ activeProject: '' })
  }, [s.chat])
  // A pending new chat (no store entry yet) resolves its mode until send.
  const pendingTemp = !c && s.chat === '' && s.newChatPending === 'temporary'
  const isTemp = c?.temporary === true || pendingTemp
  // Before any message is sent the chat is a blank slate: the composer floats
  // centered, and the welcome content sits just above it.
  const empty = !(c && c.msgs.length)
  // Starting a fresh chat moves focus straight into the composer so typing
  // needs no click. Runs for the pending descriptor and again whenever the
  // pending mode changes (e.g. switching "new" ↔ "new temporary"). The click
  // that asked for it can leave its own button focused, so the composer is
  // focused from the shared helper instead of only from an unfocused page.
  useEffect(() => {
    if (s.chat !== '') return
    focusComposer()
  }, [s.chat, s.newChatPending])

  // Also focus when switching to an existing chat (clicking a chat in the
  // sidebar or project overview). This runs on every chat change except the
  // initial empty string. We allow focus if the active element is the body
  // (initial load) or a button (sidebar/chat list click), but not if the user
  // is typing in an input/textarea or a modal is open.
  const prevChat = useRef<string>(s.chat)
  useEffect(() => {
    if (s.chat === '' || s.chat === prevChat.current) return
    const id = requestAnimationFrame(() => {
      const ae = document.activeElement
      const isModalOpen = document.querySelector('[role="dialog"]')
      const isInputFocused = ae instanceof HTMLInputElement || ae instanceof HTMLTextAreaElement || (ae instanceof HTMLElement && ae.isContentEditable)
      const isButtonFocused = ae instanceof HTMLButtonElement
      if (isModalOpen || (isInputFocused && !isButtonFocused)) return
      ;(document.getElementById('composer') as HTMLElement | null)?.focus({ preventScroll: true })
    })
    prevChat.current = s.chat
    return () => cancelAnimationFrame(id)
  }, [s.chat])
  const tiles = featOn(s, 'commands') ? s.cmds.filter((k) => k.on).slice(0, 4) : []
  const box = useRef<HTMLDivElement>(null)
  /* Session-only scroll memory per chat, so switching back and forth keeps the
     place the reader was at. New replies never move the view: it stays where
     the reader left it, and the jump-to-latest button below is there for
     anyone who wants the newest text. */
  const scrollMemo = useRef(new Map<string, { top: number; atEnd: boolean }>())
  // Whether the newest text is in view, so the jump-to-latest button can
  // appear while the reader is back through the transcript.
  const [atEnd, setAtEnd] = useState(true)
  const [scrollProgress, setScrollProgress] = useState(1)
  const onScrollBox = (e: React.UIEvent<HTMLDivElement>) => {
    const b = e.currentTarget
    // The box keeps `paddingBottom` of dead space below the last message so it
    // clears the composer. That padding counts toward scrollHeight, so the
    // absolute scroll bottom sits well below the last line. Treat the reader as
    // "at the end" once the content bottom reaches the viewport bottom — i.e.
    // within the padding band — or the jump-to-latest button lingers after a
    // scroll to the bottom.
    const bottomPad = composerH + (empty ? 32 : 56)
    const next = b.scrollHeight - b.scrollTop - b.clientHeight <= bottomPad + 8
    setAtEnd((was) => (was === next ? was : next))
    const maxScroll = Math.max(1, b.scrollHeight - b.clientHeight)
    setScrollProgress(Math.max(0, Math.min(1, b.scrollTop / maxScroll)))
    if (s.chat) scrollMemo.current.set(s.chat, { top: b.scrollTop, atEnd: next })
  }
  const liveTools = useLive((l) => l.tools)
  const busy = useS((st) => st.busyChats?.[st.chat] === true)
  const voicePrefs = useS((st) => st.voicePrefs)
  // Auto read-aloud: speak each reply once, after it finishes streaming —
  // and only a reply this mounted chat actually saw stream. Without the
  // streamingId guard, opening a chat (or switching to one) spoke its last
  // finished reply aloud even though it streamed long ago.
  const spoken = useRef('')
  const streamingId = useRef('')
  useEffect(() => {
    const last = c?.msgs[c.msgs.length - 1]
    if (busy) { streamingId.current = last?.id ?? ''; return }
    if (!last || last.r !== 'assistant' || last.err || !last.t.trim()) return
    if (spoken.current === last.id) return
    spoken.current = last.id
    if (streamingId.current !== last.id) return
    streamingId.current = ''
    if (featOn(s, 'voice') && normVoice(voicePrefs).autoRead) speak(last.toolFinal ?? last.t, normVoice(voicePrefs))
  }, [busy, c?.msgs, s.features, voicePrefs])
  const workspacePrefs = useS((st) => st.workspacePrefs ?? { defaultView: 'latest', autoOpen: true, autoFollow: true })
  /* `focus` counts explicit file requests so the panel can re-apply the same
     path when the user asks for it twice. */
  const [workspacePanel, setWorkspacePanel] = useState<{ mid: string; workspaceId: string; initialFilePath?: string; initialView?: 'code' | 'diff' | 'preview'; focus?: number } | null>(null)
  const prevBusy = useRef(busy)
  /* The user closed the panel: it must stay closed while the current reply
     runs, and open again with the next one. */
  const panelClosed = useRef(false)

  /* Restore the reader's position when the open chat changes. A jump from the
     sidebar search owns the scroll for its highlight window, so it is left
     alone; a chat never visited this session starts at the end as before. */
  useEffect(() => {
    if (useS.getState().flashMsg) return
    const b = box.current
    const saved = scrollMemo.current.get(s.chat)
    if (!b) return
    /* A chat never visited this session opens on its newest text. That is a
       one-time placement when the chat opens, not a follow: text that arrives
       later never moves the view. */
    if (!saved) { b.scrollTop = b.scrollHeight; setAtEnd(true); return }
    // One entry per chat seen this session; keep the map bounded.
    if (scrollMemo.current.size > 60) {
      for (const key of scrollMemo.current.keys()) { if (key !== s.chat) { scrollMemo.current.delete(key); break } }
    }
    if (saved.atEnd) { b.scrollTop = b.scrollHeight; setAtEnd(true); return }
    b.scrollTop = Math.max(0, Math.min(saved.top, b.scrollHeight - b.clientHeight))
    setAtEnd(false)
  }, [s.chat])

  // Auto-open the workspace panel while the AI writes files, and keep it
  // pointed at the workspace the files land in. The panel itself follows the
  // file being written, so the panel state only carries the workspace.
  useEffect(() => {
    if (!c || !workspacePrefs.autoOpen) return
    // A new reply may open the panel again; until then a panel the user
    // closed stays closed.
    if (busy && !prevBusy.current) panelClosed.current = false
    if (panelClosed.current) { prevBusy.current = busy; return }
    if (busy) {
      for (let i = c.msgs.length - 1; i >= 0; i--) {
        const m = c.msgs[i]
        if (m.r !== 'assistant') continue
        const live = (liveTools[m.id] ?? []) as WorkspaceCallLike[]
        const writingPath = findWritingPath(live, m.toolRounds)
        const ids = m.workspaceIds ?? []
        // The message records the workspace as soon as the first file lands,
        // so the id is known while the reply is still streaming.
        const wsId = ids[ids.length - 1] ?? extractWorkspaceIds(live)[0]
        if (!wsId && !writingPath) continue
        setWorkspacePanel((prev) => {
          // Keep the previous workspace when the new id is not known yet: an
          // unknown id made the panel unmount, and the workspace the user
          // was working in appeared to vanish.
          const nextId = wsId || prev?.workspaceId || ''
          if (!nextId) return prev
          if (prev && prev.mid === m.id && prev.workspaceId === nextId) return prev
          return { mid: m.id, workspaceId: nextId, initialFilePath: undefined, focus: prev?.focus ?? 0 }
        })
        break
      }
    }
    prevBusy.current = busy
  }, [busy, liveTools, c, workspacePrefs.autoOpen])

  // The panel belongs to a chat: switching chats closes it instead of
  // leaving it pointing at a message that is no longer on screen.
  useEffect(() => { panelClosed.current = false; setWorkspacePanel(null) }, [s.chat])

  const rowRef = useRef<HTMLDivElement>(null)
  // The composer floats over the message list; track its height so the list can
  // keep its last message clear of it and fade out just above it.
  const composerRef = useRef<HTMLDivElement>(null)
  // The input box on its own, without the greeting stacked above it. An empty
  // chat centers the box itself, so the headline must not count as part of it.
  const composerBoxRef = useRef<HTMLDivElement>(null)
  const [composerH, setComposerH] = useState(0)
  const [composerBoxH, setComposerBoxH] = useState(0)
  const measureComposer = useCallback(() => {
    const el = composerRef.current
    if (!el) return
    setComposerH((prev) => { const h = el.offsetHeight; return h && h !== prev ? h : prev })
    const bx = composerBoxRef.current
    if (!bx) return
    setComposerBoxH((prev) => { const h = bx.offsetHeight; return h && h !== prev ? h : prev })
  }, [])
  // The composer can grow after its first paint (toolbar, context meter,
  // attachments): measure once more on the next tick so a missed resize never
  // leaves the transcript's bottom clearance too small, which hid the end of a
  // reply behind the composer with no extra scroll available.
  useLayoutEffect(() => {
    if (!composerRef.current) return
    measureComposer()
    // The context meter and toolbar can settle a beat after the chat renders.
    const timers = [0, 120, 500, 1200].map((ms) => window.setTimeout(measureComposer, ms))
    return () => timers.forEach((t) => window.clearTimeout(t))
  }, [s.chat, empty, measureComposer])
  useLayoutEffect(() => {
    const el = composerRef.current
    if (!el) return
    const ro = new ResizeObserver(measureComposer)
    ro.observe(el)
    return () => ro.disconnect()
  }, [measureComposer])
  // The composer grows as it is typed into. The scroll box reserves room
  // above it (its paddingBottom tracks composerH) so the last rows sit clear
  // of the composer and its fade instead of ending half-faded with no
  // further scroll available. Growing the composer never moves the view.
  const glass = s.prefs.glassComposer !== false
  const [wide, setWide] = useState(() => typeof matchMedia === 'function' && matchMedia('(min-width: 640px)').matches)
  useEffect(() => {
    const q = matchMedia('(min-width: 640px)')
    const f = () => setWide(q.matches)
    f()
    q.addEventListener('change', f)
    return () => q.removeEventListener('change', f)
  }, [])

  // Stable callback identities so memoized message rows do not re-render when
  // the list re-renders for an unrelated (streamed) chunk.
  const openWorkspace = useCallback((mid: string, wsId: string, filePath?: string, view?: 'code' | 'diff' | 'preview') => { useS.setState({ explainPanel: null }); setWorkspacePanel((prev) => ({ mid, workspaceId: wsId, initialFilePath: filePath, initialView: view, focus: (prev?.focus ?? 0) + 1 })) }, [])
  const openResearch = useCallback((mid: string) => { useS.getState().patch({ researchPanel: { mid } }) }, [])

  const workspaceMsg = workspacePanel ? c?.msgs.find((m) => m.id === workspacePanel.mid) : undefined  /* The panel id can be a workspace that does not exist yet (a brand new
     project, or one whose id the model never sent). Fall back to the
     workspace the message itself points at, so the panel keeps showing the
     project instead of disappearing mid-write. */
  const msgWsIds = workspaceMsg?.workspaceIds ?? []
  const panelWsId = workspacePanel?.workspaceId ?? ''
  const workspaceId = panelWsId && s.workspaces[panelWsId] ? panelWsId : (msgWsIds[msgWsIds.length - 1] ?? '')
  const workspace = workspaceMsg && workspacePanel ? s.workspaces[workspaceId] : undefined
  const selectedRevId = workspacePanel ? s.selectedRevision[workspaceId] : null
  // Indicator: the panel is showing a workspace lent by the project's other
  // chats because this chat has not used one yet and the project shares.
  const sharedWorkspaceOf = useMemo(() => {
    const proj = s.projects.find((p) => p.id === c?.project)
    if (!workspacePanel || !c || !proj || proj.shareWorkspaces === false) return undefined
    if (c.msgs.some((m) => m.workspaceIds?.includes(workspaceId))) return undefined
    return activeWorkspaceForChat(useS.getState(), s.chat).shared ? proj.name : undefined
  }, [workspacePanel, c, s.projects, workspaceId, s.chat])
  const workspaceFrac = clampWorkspaceFrac(s.prefs.workspaceWidth)
  const explainState = useS((st) => st.explainPanel)
  const researchMid = useS((st) => st.researchPanel?.mid ?? null)
  const researchMsg = researchMid ? c?.msgs.find((m) => m.id === researchMid && m.research) : undefined

  /* ---- the workspace card ----
   * A chat's workspace lives in one card at the top right of the transcript
   * rather than under every reply that touched it: the newest workspace the
   * chat used, or whichever one the reader switched to in the card's header. */
  const chatWorkspaces = useMemo(() => {
    const newest = new Map<string, string>()   // workspace id -> newest message using it
    for (const m of c?.msgs ?? []) for (const id of m.workspaceIds ?? []) if (s.workspaces[id]) newest.set(id, m.id)
    return [...newest].map(([id, mid]) => ({ id, mid }))
  }, [c?.msgs, s.workspaces])
  // Per chat: switching chats shows that chat's own workspace again.
  const [wsCardPick, setWsCardPick] = useState<string | null>(null)
  useEffect(() => { setWsCardPick(null) }, [s.chat])
  const cardWsId = (() => {
    if (wsCardPick && chatWorkspaces.some((w) => w.id === wsCardPick)) return wsCardPick
    const active = activeWorkspaceForChat(useS.getState(), s.chat).id
    if (active && s.workspaces[active]) return active
    return chatWorkspaces[chatWorkspaces.length - 1]?.id ?? null
  })()
  const cardWs = cardWsId ? s.workspaces[cardWsId] : undefined
  const cardMid = chatWorkspaces.find((w) => w.id === cardWsId)?.mid
  const cardMsg = cardMid ? c?.msgs.find((m) => m.id === cardMid) : undefined

  const startResize = (e: React.PointerEvent) => {
    const row = rowRef.current
    if (!row) return
    const startX = e.clientX, start = workspaceFrac, total = row.getBoundingClientRect().width || 1
    startPointerDrag(e, (clientX) => {
      const next = roundFrac(clampWorkspaceFrac(start - (clientX - startX) / total))
      const st = useS.getState()
      if (st.prefs.workspaceWidth === next) return
      st.patch({ prefs: { ...st.prefs, workspaceWidth: next } })
    })
  }

  /* ---- long transcripts, find, rail ----
   * Past a couple hundred messages, mounting every row makes typing and
   * scrolling feel old. A moving window keeps the DOM bounded; the button at
   * the top (and a jump from find, the rail, or the sidebar) widens it.
   *
   * The window is tagged with the chat it belongs to, so switching chats
   * renders at the newest messages immediately. Starting at message 0 and
   * correcting in an effect mounted a whole history for one frame first, and
   * that one frame is the slowest thing a long chat ever does. */
  const [win, setWin] = useState(() => ({ chat: s.chat, from: newestWindow(c?.msgs.length ?? 0) }))
  const windowFrom = win.chat === s.chat ? win.from : newestWindow(c?.msgs.length ?? 0)
  const setWindowFrom = (next: number | ((v: number) => number)) => setWin((prev) => {
    const base = prev.chat === s.chat ? prev.from : newestWindow(c?.msgs.length ?? 0)
    const from = typeof next === 'function' ? next(base) : next
    return prev.chat === s.chat && prev.from === from ? prev : { chat: s.chat, from }
  })
  // The same chat only trims as it grows, so revealing older messages is never
  // undone by a new reply.
  useEffect(() => {
    setWindowFrom((v) => trimWindow(v, c?.msgs.length ?? 0))
  }, [c?.msgs.length])
  const flashMsg = useS((st) => st.flashMsg)
  useEffect(() => {
    if (!flashMsg || !c) return
    const i = c.msgs.findIndex((m) => m.id === flashMsg)
    if (i >= 0) setWindowFrom((v) => (i < v ? Math.max(0, i - 20) : v))
  }, [flashMsg, c])
  const scrollToMsgTop = (mid: string) => {
    const b = box.current
    const el = document.getElementById(`msg-${mid}`)
    if (!b || !el) return
    b.scrollTop = el.getBoundingClientRect().top - b.getBoundingClientRect().top + b.scrollTop - 10
  }
  const reveal = (mid: string) => {
    const i = c?.msgs.findIndex((m) => m.id === mid) ?? -1
    if (i >= 0 && i < windowFrom) setWindowFrom(Math.max(0, i - 10))
    requestAnimationFrame(() => requestAnimationFrame(() => scrollToMsgTop(mid)))
  }
  const flashTo = (mid: string) => {
    reveal(mid)
    useS.getState().patch({ flashMsg: mid })
  }
  const showEarlier = () => {
    if (!c || windowFrom <= 0) return
    const target = c.msgs[Math.max(0, windowFrom - WINDOW_SIZE)]
    setWindowFrom(Math.max(0, windowFrom - WINDOW_SIZE))
    if (target) requestAnimationFrame(() => requestAnimationFrame(() => scrollToMsgTop(target.id)))
  }

  const [findOpen, setFindOpen] = useState(false)
  const [findQ, setFindQ] = useState('')
  const [findIdx, setFindIdx] = useState(0)
  const findHits = useMemo(() => {
    const q = findQ.trim().toLowerCase()
    if (!q) return []
    return (c?.msgs ?? []).filter((m) => {
      const text = m.r === 'assistant' ? (m.toolFinal ?? m.t) : m.t
      return (text ?? '').toLowerCase().includes(q)
    }).map((m) => m.id)
  }, [findQ, c?.msgs])
  useEffect(() => { setFindIdx(0) }, [findQ])
  useEffect(() => {
    if (!findOpen || !findHits.length) return
    const id = findHits[Math.min(findIdx, findHits.length - 1)]
    if (id) flashTo(id)
    // After message is revealed, scroll the first highlight inside it into view
    requestAnimationFrame(() => {
      setTimeout(() => {
        const msgEl = document.getElementById(`msg-${id}`)
        if (!msgEl) return
        const hl = msgEl.querySelector('.search-highlight')
        if (hl) hl.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
      }, 60)
    })
    // Deliberately keyed on the number of hits, not the array: a streaming
    // reply rewrites message text on every chunk and must not yank the
    // transcript back to the active match while the reader is elsewhere.
  }, [findOpen, findHits.length, findIdx, findQ])
  const stepFind = (dir: number) => {
    if (!findHits.length) return
    const next = (findIdx + dir + findHits.length) % findHits.length
    setFindIdx(next)
    requestAnimationFrame(() => {
      const id = findHits[next]
      const msgEl = document.getElementById(`msg-${id}`)
      if (!msgEl) return
      const hl = msgEl.querySelector('.search-highlight')
      if (hl) hl.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
    })
  }
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'f') return
      if (!c?.msgs.length) return
      if (document.querySelector('[role="dialog"]')) return
      e.preventDefault()
      setFindOpen(true)
      requestAnimationFrame(() => (document.getElementById('chat-find') as HTMLInputElement | null)?.focus())
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [c?.msgs.length])

  /* Selected assistant text offers a reply-with-quote action right where the
   * reader selected it: the conversational gesture that used to require
   * copying into the composer by hand. */
  const [quote, setQuote] = useState<{ text: string; x: number; y: number; mid?: string; fullText?: string } | null>(null)
  const [draftQuote, setDraftQuote] = useState('')
  const captureQuote = () => {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) { setQuote(null); return }
    const text = sel.toString().trim()
    if (!text || text.length > 4000) { setQuote(null); return }
    const node = sel.anchorNode
    const el = node?.nodeType === 1 ? (node as Element) : node?.parentElement
    const host = el?.closest('[data-msg-role="assistant"]')
    if (!host) { setQuote(null); return }
    const rect = sel.getRangeAt(0).getBoundingClientRect()
    const mid = (host as HTMLElement).id?.startsWith('msg-') ? (host as HTMLElement).id.slice(4) : undefined
    const fullText = mid ? (useS.getState().chats.find((ch) => ch.msgs.some((m) => m.id === mid))?.msgs.find((m) => m.id === mid)?.t ?? (host as HTMLElement).textContent ?? '') : ((host as HTMLElement).textContent ?? '')
    setQuote({ text, x: Math.max(90, Math.min(window.innerWidth - 90, rect.left + rect.width / 2)), y: rect.top, mid, fullText })
  }
  useEffect(() => {
    setDraftQuote('')
    setQuote(null)
  }, [s.chat])
  useEffect(() => {
    if (!quote && !findOpen) return
    // Closing find returns focus to the composer it covered (Escape in the
    // input and the close button do the same); closing only the quote popup
    // must not steal focus, so the restore is gated on findOpen.
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape') { setQuote(null); if (findOpen) { setFindOpen(false); focusComposer() } } }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [quote, findOpen])
  const quoteReply = () => {
    if (!quote) return
    setDraftQuote(quote.text)
    setQuote(null)
    window.getSelection()?.removeAllRanges()
    requestAnimationFrame(() => document.getElementById('composer')?.focus())
  }
  const pinned = pinnedReplyOf(c)
  // Dense transcripts get sampled down to a readable rail instead of 400
  // overlapping dots; every dot still jumps to a real message. The rail only
  // earns its place once the reader has sent a couple of messages, so a single
  // prompt and its reply do not sit behind a lone dot.
  const { railDots, sentCount } = useMemo(() => {
    const all = c?.msgs ?? []
    const sentCount = all.reduce((n, m) => n + (m.r === 'user' ? 1 : 0), 0)
    const msgs = all.filter((m) => m.r === 'assistant')
    const max = 160
    const railDots = msgs.length <= max
      ? msgs
      : (() => { const step = Math.ceil(msgs.length / max); return msgs.filter((_, i) => i % step === 0 || i === msgs.length - 1) })()
    return { railDots, sentCount }
  }, [c?.msgs])
  // The rail is one Tab stop, not one per reply: arrow keys (and Home/End)
  // move between dots once it has focus, following the roving pattern Seg
  // uses. Without this a long chat put up to 160 stops between the header
  // and the composer.
  const railRef = useRef<HTMLElement>(null)
  const [railIdx, setRailIdx] = useState(0)
  const railActive = railDots.length ? Math.min(railIdx, railDots.length - 1) : 0
  const onRailKey = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    const items = Array.from(railRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])
    if (!items.length) return
    e.preventDefault()
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'Home' ? 0
      : e.key === 'End' ? items.length - 1
        : at < 0 ? (e.key === 'ArrowDown' ? 0 : items.length - 1)
          : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    setRailIdx(next)
    items[next]?.focus()
  }

  const treeBusy = useS((st) => st.treeBusyChats?.[st.chat] === true)
  const chatLayout = normChatLayout(s.prefs.chatLayout)
  const visibleTurns = useMemo(() => pairTurns((c?.msgs ?? []).slice(windowFrom)), [c?.msgs, windowFrom])
  const allTurns = useMemo(() => pairTurns(c?.msgs ?? []), [c?.msgs])
  const [editorialFocus, setEditorialFocus] = useState(true)
  const [stageSpotlight, setStageSpotlight] = useState(true)
  const [stageActiveId, setStageActiveId] = useState('')
  const [treeGroupId, setTreeGroupId] = useState<string | null>(null)

  const latestTurnId = visibleTurns[visibleTurns.length - 1]?.id ?? ''
  useEffect(() => {
    if (latestTurnId) setStageActiveId(latestTurnId)
  }, [latestTurnId, s.chat])
  useEffect(() => {
    setTreeGroupId(null)
  }, [s.chat])

  // Auto-organize an existing chat once when opened in Thought Tree layout.
  const treeAutoAttempted = useRef('')
  useEffect(() => {
    if (chatLayout !== 'tree' || !c || !allTurns.length || busy || treeBusy) return
    const sig = `${c.id}:${allTurns.length}`
    if (treeAutoAttempted.current === sig) return
    const organized = new Set(c.thoughtTree?.organizedTurnIds ?? [])
    if (allTurns.some((t) => !organized.has(t.id))) {
      treeAutoAttempted.current = sig
      void useS.getState().organizeThoughtTree(c.id)
    }
  }, [chatLayout, c, allTurns, busy, treeBusy])

  const selectStageTurn = (id: string) => {
    setStageActiveId(id)
    if (!stageSpotlight) {
      requestAnimationFrame(() => {
        document.getElementById(`stage-turn-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      })
    }
  }
  const stageIdx = Math.max(0, visibleTurns.findIndex((t) => t.id === stageActiveId))

  const headerLayoutControls = !project && chatLayout === 'editorial' && !empty ? (
    <button
      type="button"
      onClick={() => setEditorialFocus((v) => !v)}
      aria-pressed={editorialFocus}
      title="Dim earlier exchanges until you click or hover them"
      className={cx(
        'inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors',
        editorialFocus ? 'border-ac/45 bg-ac/10 text-ac' : 'border-bor bg-bg text-mu hover:text-tx',
      )}
    >
      <Eye size={12} />
      <span className="hidden sm:inline">{editorialFocus ? 'Focus on' : 'Focus off'}</span>
    </button>
  ) : !project && chatLayout === 'split' && visibleTurns.length > 0 ? (
    <div className="flex items-center gap-1.5">
      <div className="flex items-center rounded-lg border border-bor/80 bg-bg/80 p-0.5 text-xs">
        <button type="button" onClick={() => setStageSpotlight(true)} aria-pressed={stageSpotlight} className={cx('rounded-md px-2 py-0.5 transition-colors', stageSpotlight ? 'bg-ac text-acx' : 'text-mu hover:text-tx')}>Spotlight</button>
        <button type="button" onClick={() => setStageSpotlight(false)} aria-pressed={!stageSpotlight} className={cx('rounded-md px-2 py-0.5 transition-colors', !stageSpotlight ? 'bg-ac text-acx' : 'text-mu hover:text-tx')}>Stream</button>
      </div>
      <div className="hidden items-center gap-0.5 font-mono text-[11px] text-mu sm:flex">
        <button type="button" disabled={stageIdx <= 0} onClick={() => { const p = visibleTurns[stageIdx - 1]; if (p) selectStageTurn(p.id) }} aria-label="Previous exchange" className="grid size-7 place-items-center rounded-md text-tx hover:bg-hov disabled:opacity-35"><ChevronLeft size={14} /></button>
        <span className="px-1 tabular-nums">{stageIdx + 1}/{visibleTurns.length}</span>
        <button type="button" disabled={stageIdx >= visibleTurns.length - 1} onClick={() => { const n = visibleTurns[stageIdx + 1]; if (n) selectStageTurn(n.id) }} aria-label="Next exchange" className="grid size-7 place-items-center rounded-md text-tx hover:bg-hov disabled:opacity-35"><ChevronRight size={14} /></button>
      </div>
    </div>
  ) : undefined

  return (
    <main id="conversation" aria-label="Conversation" tabIndex={-1} className="chat-surface flex min-h-0 min-w-0 flex-1 flex-col bg-bg outline-none selection:bg-ac/25">
      <Header
        side={side}
        toggle={toggle}
        cfg={cfg}
        pal={pal}
        title={c?.title ?? (project ? project.name : pendingTemp ? 'Temporary chat' : 'New chat')}
        layoutControls={headerLayoutControls}
        progress={chatLayout === 'editorial' && !empty ? scrollProgress : undefined}
      />
      {pinned && !project && (
        <div className="mx-3 mt-2 flex items-center gap-2 rounded-xl bg-surf/60 px-3 py-1.5">
          <Pin size={13} className="shrink-0 text-ac" aria-hidden="true" />
          <span className="shrink-0 text-xs font-medium text-mu">Pinned</span>
          <button onClick={() => flashTo(pinned.id)} className="min-w-0 flex-1 truncate text-left text-xs text-mu hover:text-tx" title="Jump to the pinned reply">
            {(pinned.by ? `${pinned.by} · ` : '') + (pinned.toolFinal ?? pinned.t).replace(/\s+/g, ' ').slice(0, 200)}
          </button>
          <button onClick={() => useS.getState().pinMsg(pinned.id)} title="Unpin this reply" aria-label="Unpin this reply" className="grid size-6 shrink-0 place-items-center rounded-md text-mu hover:bg-surf hover:text-tx"><X size={13} /></button>
        </div>
      )}
      <div ref={rowRef} className="flex min-h-0 flex-1 flex-col md:flex-row">
        {project ? (
          <ProjectOverview project={project} cfg={cfg} />
        ) : (
        <>
        {chatLayout === 'split' && (
          <StageRail
            turns={visibleTurns}
            activeId={stageActiveId}
            onSelect={selectStageTurn}
            busy={busy}
            bookmarkedIds={bookmarkedIds}
          />
        )}
        {chatLayout === 'tree' && (
          <ThoughtTreeRail
            chatId={c?.id ?? ''}
            turns={allTurns}
            tree={c?.thoughtTree}
            organizing={treeBusy}
            selectedGroupId={treeGroupId}
            onSelectGroup={setTreeGroupId}
            onOrganize={(reorganizeAll) => { if (c) void useS.getState().organizeThoughtTree(c.id, { reorganizeAll }) }}
            onOpenSettings={() => cfg('look#chat-layout')}
          />
        )}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {findOpen && (
            <div className="absolute inset-x-3 top-3 z-30 mx-auto flex w-full max-w-xl items-center gap-3 rounded-2xl border border-bor bg-surf p-3 shadow-2xl">
              <Search size={20} className="ml-1 shrink-0 text-mu" aria-hidden="true" />
              <Input id="chat-find" value={findQ} set={setFindQ} placeholder="Find in conversation" aria-label="Find in conversation" size="lg" tone="none" onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1) }
                if (e.key === 'Escape') { e.preventDefault(); setFindOpen(false); focusComposer() }
              }} className="flex-1 placeholder:text-base" />
              <span aria-live="polite" className="shrink-0 text-sm text-mu">{findQ.trim() ? (findHits.length ? `${Math.min(findIdx + 1, findHits.length)}/${findHits.length}` : 'No matches') : ''}</span>
              <Btn icon={ArrowUp} title="Previous match" disabled={!findHits.length} onClick={() => stepFind(-1)} />
              <Btn icon={ArrowDown} title="Next match" disabled={!findHits.length} onClick={() => stepFind(1)} />
              <Btn icon={X} title="Close find" onClick={() => { setFindOpen(false); setFindQ(''); focusComposer() }} />
            </div>
          )}
          {quote && (
            <div className="fixed z-50 -translate-x-1/2 -translate-y-full pb-2" style={{ left: quote.x, top: quote.y }}>
              <div className="inline-flex items-center gap-1.5">
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={quoteReply} className="inline-flex items-center gap-1.5 rounded-lg border border-bor bg-surf px-2.5 py-1.5 text-xs font-medium text-tx shadow-xl hover:bg-hov">
                  <Quote size={13} className="text-ac" />Reply with quote
                </button>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { if (!quote) return; const q = quote; setQuote(null); useS.getState().explainSelection(q.text, q.fullText ?? '') }} title="Explain the selected text, with the rest of the reply as context" className="inline-flex items-center gap-1.5 rounded-lg border border-bor bg-surf px-2.5 py-1.5 text-xs font-medium text-tx shadow-xl hover:bg-hov">
                  <Lightbulb size={13} className="text-ac" />Explain
                </button>
              </div>
            </div>
          )}
          {c && sentCount >= 2 && (
            <nav ref={railRef} aria-label="Message rail" onKeyDown={onRailKey} className="absolute inset-y-6 right-2 z-20 hidden w-6 opacity-0 transition-opacity duration-200 hover:opacity-100 focus-within:opacity-100 md:block">
              <div className="relative h-full w-full flex flex-col items-center justify-center gap-[6px] overflow-y-auto py-1">
                {railDots.map((m, i) => (
                  <button key={m.id} type="button" tabIndex={i === railActive ? 0 : -1} onFocus={() => setRailIdx(i)} aria-label={`Jump to ${m.r === 'user' ? 'your message' : 'reply'}: ${(m.r === 'assistant' ? (m.toolFinal ?? m.t) : m.t).replace(/\s+/g, ' ').slice(0, 60)}`} title={`${m.r === 'user' ? 'You' : (m.by || 'Assistant')}: ${(m.r === 'assistant' ? (m.toolFinal ?? m.t) : m.t).replace(/\s+/g, ' ').slice(0, 120)}`} onClick={() => reveal(m.id)} className="group grid size-6 shrink-0 -my-[7px] place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/60">
                    <span aria-hidden="true" className={cx('size-[10px] rounded-full transition-[background-color,transform] group-hover:scale-[1.4] group-hover:bg-tx', m.r === 'user' ? 'bg-mu/55' : 'bg-mu/35')} />
                  </button>
                ))}
              </div>
            </nav>
          )}
          {/* A temporary chat's own floor carries the faint dotted grid; no
              other chat does, so the two canvases never look alike. */}
          <div ref={box} onScroll={(e) => { if (quote) setQuote(null); onScrollBox(e) }} onMouseUp={captureQuote} className="absolute inset-0 overflow-y-auto overflow-x-auto" style={{ paddingBottom: composerH + (empty ? 32 : 56) }}>
            {c && c.msgs.length ? (() => {
              const renderRow = (m: Msg, at: number) => {
                if (revertIdx < 0 || at <= revertIdx) {
                  return <M key={m.id} m={m} cfg={cfg} bookmarked={bookmarkedIds.has(m.id)} last={at === c.msgs.length - 1} onOpenWorkspace={openWorkspace} onOpenResearch={openResearch} searchQuery={findQ} searchOpen={findOpen} />
                }
                // A tint and reduced opacity, not an error colour: these
                // messages are still there until the reverted prompt is sent.
                return (
                  <div key={m.id} className="rounded-xl bg-er/5 p-1">
                    {at === revertIdx + 1 && <p className="px-1 pb-1 text-xs text-mu">Sending the reverted prompt removes this message and everything after it.</p>}
                    <div className="opacity-50">
                      <M m={m} cfg={cfg} bookmarked={bookmarkedIds.has(m.id)} last={at === c.msgs.length - 1} onOpenWorkspace={openWorkspace} onOpenResearch={openResearch} searchQuery={findQ} searchOpen={findOpen} />
                    </div>
                  </div>
                )
              }
              return (
                <>
                  {windowFrom > 0 && (
                    <div className="flex justify-center pt-4">
                      <Pill onClick={showEarlier}>
                        Show {Math.min(WINDOW_SIZE, windowFrom)} earlier message{Math.min(WINDOW_SIZE, windowFrom) === 1 ? '' : 's'} ({windowFrom} hidden for speed)
                      </Pill>
                    </div>
                  )}
                  {chatLayout === 'classic' ? (
                    <div className="mx-auto flex flex-col" style={{ maxWidth: CHAT_WIDTH[s.prefs.chatWidth], padding: 'var(--ui-chat-pad-y) var(--ui-chat-pad-x)', rowGap: 'var(--ui-msg-gap)' }}>
                      <PathSwitch anchor="" className="mx-auto" />
                      {c.msgs.slice(windowFrom).map((m, i) => renderRow(m, windowFrom + i))}
                    </div>
                  ) : chatLayout === 'editorial' ? (
                    <>
                      <div className="flex justify-center pt-2"><PathSwitch anchor="" /></div>
                      <EditorialTranscript
                        msgs={c.msgs}
                        windowFrom={windowFrom}
                        maxWidth={CHAT_WIDTH[s.prefs.chatWidth]}
                        focusMode={editorialFocus}
                        renderMsg={renderRow}
                      />
                    </>
                  ) : chatLayout === 'split' ? (
                    <>
                      <div className="flex justify-center pt-2"><PathSwitch anchor="" /></div>
                      <StageTranscript
                        msgs={c.msgs}
                        turns={visibleTurns}
                        activeId={stageActiveId}
                        spotlight={stageSpotlight}
                        maxWidth={CHAT_WIDTH[s.prefs.chatWidth]}
                        renderMsg={renderRow}
                      />
                    </>
                  ) : (
                    <>
                      <div className="flex justify-center pt-2"><PathSwitch anchor="" /></div>
                      <ThoughtTreeTranscript
                        chatId={c.id}
                        msgs={c.msgs}
                        turns={allTurns}
                        tree={c.thoughtTree}
                        selectedGroupId={treeGroupId}
                        onClearGroup={() => setTreeGroupId(null)}
                        maxWidth={CHAT_WIDTH[s.prefs.chatWidth]}
                        renderMsg={renderRow}
                      />
                    </>
                  )}
                  {c.msgs[c.msgs.length - 1]?.r === 'user' && !busy && (
                    <div className="flex justify-center pb-4 pt-2">
                      <button onClick={() => useS.getState().regen()} className="inline-flex min-h-9 items-center gap-2 rounded-full border border-bor bg-surf px-4 py-1.5 text-sm text-tx transition-colors hover:bg-hov focus-visible:ring-2 focus-visible:ring-ac">
                        <RefreshCw size={14} className="text-ac" />Get AI reply
                      </button>
                    </div>
                  )}
                </>
              )
            })() : (
              <div className="absolute inset-x-0 top-0 flex overflow-y-auto" style={{ bottom: `calc(50% + ${composerH / 2 + 24}px)` }}>
                {!s.eps.some(usable) ? (
                  <div className="m-auto w-full"><Tutorial cfg={cfg} /></div>
                ) : (
                  <div className="m-auto mx-auto flex w-full max-w-xl flex-col items-center gap-6 px-4 py-4 text-center">
                    <div className="grid w-full gap-2 sm:grid-cols-2">
                      {!s.eps.length && <Tile icon={Server} t="Add an endpoint" d="Connect a model with your own key" on={() => cfg('eps')} />}
                      {tiles.map((k) => <Tile key={k.id} icon={CI[k.in]} t={'/' + k.name} d={k.desc} on={() => s.patch({ draft: '/' + k.name + ' ' })} />)}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          {/* Without the glass composer, the transcript used to be masked at the
              bottom. A mask puts the whole scroller behind a mask layer, and
              every scroll frame re-composites it, so a long chat paid for the
              fade on each pixel it moved. The same fade is a gradient strip on
              its own layer: content still dissolves into the canvas just above
              the composer, and the list stays a plain scroller. */}
          {!glass && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 z-[5]"
              style={{ bottom: composerH, height: 32, background: 'linear-gradient(to bottom, transparent, var(--bg))' }}
            />
          )}
                    {/* The workspace card sits in the corner of the transcript: it
              overlays nothing the reader needs first, and collapses to a
              single line when it would. While the files panel is open the
              card would only repeat its header, so it steps aside. */}
          {cardWs && cardMsg && !workspacePanel && (
            <div className="absolute right-6 top-3 z-20 w-[min(26rem,calc(100%_-_3rem))]">
              <WorkspaceCard
                msg={cardMsg}
                live={liveTools[cardMsg.id]}
                workspace={cardWs}
                selectedRevisionId={s.selectedRevision[cardWs.id] ?? cardWs.revisions[cardWs.revisions.length - 1]?.id ?? null}
                onOpen={(filePath, view) => openWorkspace(cardMsg.id, cardWs.id, filePath, view)}
                onSelectRevision={(revId) => s.patch({ selectedRevision: { ...s.selectedRevision, [cardWs.id]: revId } })}
                workspaces={chatWorkspaces.length > 1 ? chatWorkspaces.map((w) => s.workspaces[w.id]) : undefined}
                onPickWorkspace={setWsCardPick}
              />
            </div>
          )}
          {/* An empty chat centers the input box, not this whole column:
              the heading above it is measured as headroom and subtracted again. */}
          <div ref={composerRef} style={empty ? { top: `calc(50% - ${composerBoxH / 2 + Math.max(0, composerH - composerBoxH)}px)` } : undefined} className={cx('absolute inset-x-0 z-10 flex flex-col', empty ? undefined : 'bottom-0')}>
            {!atEnd && c && c.msgs.length > 0 && (
              <button type="button" onClick={() => { const b = box.current; if (b) b.scrollTop = b.scrollHeight; setAtEnd(true) }} className="absolute bottom-full left-1/2 z-0 mb-2 inline-flex min-h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border border-bor bg-surf px-3 py-1 text-xs text-tx shadow-md transition-colors hover:bg-hov focus-visible:ring-2 focus-visible:ring-ac">
                <ChevronDown size={13} className="text-ac" />Jump to latest
              </button>
            )}
            {/* The greeting (or the temporary-chat line) belongs to the
                composer it introduces, not to the welcome tiles: it sits
                directly above the box with a clear gap, at a size that reads
                as the headline of the empty chat. A temporary chat also gets
                one short line under it, because the headline alone never says
                what actually happens to the conversation. */}
            {empty && (
              <>
                <div className={cx('px-4 text-center text-balance font-display text-[1.75rem] font-medium leading-[1.15] tracking-[-0.02em] text-tx sm:text-[2rem]', isTemp ? 'mb-2' : 'mb-6')}>
                  {flairLine(new Date(), { temporary: isTemp, seasonal: s.prefs.seasonal, seed: s.chatCount })}
                </div>
                {isTemp && <div className="mb-6 px-8 text-center text-xs leading-relaxed text-mu">{TEMPORARY_NOTE}</div>}
              </>
            )}
            <div ref={composerBoxRef}>
              <Composer cfg={cfg} quote={draftQuote} onClearQuote={() => setDraftQuote('')} />
            </div>
          </div>
        </div>
        {workspaceMsg && workspace && workspacePanel && (
          <>
            <div role="separator" aria-orientation="vertical" aria-label="Resize workspace panel" onPointerDown={startResize} className="hidden w-4 shrink-0 cursor-col-resize sm:block" />
            <aside aria-label="Workspace side panel" style={wide ? { flex: `0 0 ${workspaceFrac * 100}%`, maxWidth: '70%', minWidth: '15%' } : { height: '45dvh', width: '100%' }} className="panel-shell flex min-h-0 shrink-0 flex-col border-t border-bor bg-surf/40 sm:border-l sm:border-t-0">
              <WorkspacePanel key={`${workspaceMsg.id}:${workspaceMsg.ai ?? 0}:${workspaceId}`} msg={workspaceMsg} live={liveTools[workspaceMsg.id]} workspace={workspace} selectedRevisionId={selectedRevId ?? workspace.revisions[workspace.revisions.length - 1]?.id ?? null} setSelectedRevisionId={(id) => s.patch({ selectedRevision: { ...s.selectedRevision, [workspaceId]: id } })} onClose={() => { panelClosed.current = true; setWorkspacePanel(null) }} initialFilePath={workspacePanel.initialFilePath} initialView={workspacePanel.initialView} focus={workspacePanel.focus ?? 0} sharedOf={sharedWorkspaceOf} />
            </aside>
          </>
        )}
        {researchMsg && !explainState && (
          <>
            <div role="separator" aria-orientation="vertical" aria-label="Resize research panel" onPointerDown={startResize} className="hidden w-4 shrink-0 cursor-col-resize sm:block" />
            <aside aria-label="Research side panel" style={wide ? { flex: `0 0 ${workspaceFrac * 100}%`, maxWidth: '70%', minWidth: '15%' } : { height: '45dvh', width: '100%' }} className="panel-shell flex min-h-0 shrink-0 flex-col border-t border-bor bg-surf/40 sm:border-l sm:border-t-0">
              <ResearchPanel key={`${researchMsg.id}:${researchMsg.research?.finishedAt ?? 0}`} msg={researchMsg} onClose={() => s.patch({ researchPanel: null })} />
            </aside>
          </>
        )}
        {explainState && (
          <>
            <div role="separator" aria-orientation="vertical" aria-label="Resize explain panel" onPointerDown={startResize} className="hidden w-4 shrink-0 cursor-col-resize sm:block" />
            <aside aria-label="Explain side panel" style={wide ? { flex: `0 0 ${workspaceFrac * 100}%`, maxWidth: '70%', minWidth: '15%' } : { height: '45dvh', width: '100%' }} className="panel-shell flex min-h-0 shrink-0 flex-col border-t border-bor bg-surf/40 sm:border-l sm:border-t-0">
              <ExplainPanel state={explainState} onClose={() => { useS.getState().stopExplain(); useS.setState({ explainPanel: null }) }} />
            </aside>
          </>
        )}
        </>
        )}
      </div>
      {project && <div className="px-4 pb-2 text-center text-xs text-mu">Temporary chats are unavailable in projects.</div>}
    </main>
  )
}
