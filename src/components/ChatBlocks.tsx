import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronRight, Trash2, Paperclip, Download, ExternalLink, Search, FileText, FileCode2, Terminal, Image as ImageIcon, Wrench, Sparkles, Brain, ChartLine, MessageCircle, BookOpen, Eye, Loader2 } from 'lucide-react'
import { useS, useLive, modelNameOf, searchCountOf, type Ep, type LogDetail, type Msg, type ReplyModelLabel } from '../store'
import { FADE_MAX_TAIL, FADE_TAIL, delayFor, fadeCutoff, newDelayMemo, resetDelayMemo, splitFadeUnits, splitWordGap } from '../streamFade'
import { fadeMsOf, wordCount } from '../replyFade'
import { fmtDuration } from '../meta'
import { argsOf, liveTrailParts, stepKey, trailSummary, type ToolKind, type TrailCall, type TrailRow } from '../toolSummary'
import { Btn, Chip, cx, ImageLightbox, PdfLightbox, TextLightbox, ZoomableImage, type Ic } from './ui'

import { retryable } from '../chunkLoad'
import { ArtifactList } from './Artifact'
import { roundEmbeds, type ReplyBlock, type ReplyEmbed } from '../replyLayout'
import { Md } from './Md'
import type { CiteMap } from './Rich'
import { activityOf, formatElapsed, type ActivityKind } from '../activity'
import { useSmoothedStream } from '../useSmoothedStream'
import { blockEnds, splitBlocks } from '../streamSplit'
export const WorkspaceCard = retryable(() => import('./Workspace').then((m) => ({ default: m.WorkspaceCard })), { fallback: null })
/* A reply's figure and its research cards exist only when that reply has one.
 * They used to be part of the entry chunk, so every fresh chat downloaded and
 * parsed them before the composer could take a keystroke: 94 kB minified
 * (about 25 kB gzipped) for a surface a new conversation never draws. They now
 * load on first use through the same chunk-recovery path as the markdown
 * renderer; a chunk that cannot be fetched leaves the reply readable without
 * the figure or the cards instead of failing the conversation. */
export const GraphEmbedCard = retryable(() => import('./Graph').then((m) => ({ default: m.GraphEmbedCard })), { fallback: null })
export const ResearchTierPicker = retryable(() => import('./Research').then((m) => ({ default: m.ResearchTierPicker })), { fallback: null })
export const ResearchQuestionsCard = retryable(() => import('./Research').then((m) => ({ default: m.ResearchQuestionsCard })), { fallback: null })
export const ResearchPlanCard = retryable(() => import('./Research').then((m) => ({ default: m.ResearchPlanCard })), { fallback: null })
export const ResearchProgressCard = retryable(() => import('./Research').then((m) => ({ default: m.ResearchProgressCard })), { fallback: null })
export const ResearchTile = retryable(() => import('./Research').then((m) => ({ default: m.ResearchTile })), { fallback: null })
export const ResearchPanel = retryable(() => import('./Research').then((m) => ({ default: m.ResearchPanel })))
export const ExplainPanel = retryable(() => import('./ExplainPanel').then((m) => ({ default: m.ExplainPanel })), { fallback: null })
/* Conditional surfaces (audit F6): the project overview, the no-endpoint
 * tutorial, and the workspace side panel only render in specific states, so
 * they load on first need instead of weighing the entry chunk for every chat. */
export const ProjectOverview = retryable(() => import('./ProjectOverview').then((m) => ({ default: m.ProjectOverview })))
export const Tutorial = retryable(() => import('./Extra').then((m) => ({ default: m.Tutorial })))
export const WorkspacePanel = retryable(() => import('./Workspace').then((m) => ({ default: m.WorkspacePanel })))
import { linkifyCitations, stripCitations, type CiteSource } from '../citations'
import { imageRefsFromRounds, imageSrc, type GeneratedImage } from '../imagegen'
import { fileRefsFromRounds } from '../sandbox'
import { blobGet } from '../storage/durable'

export const TOOL_KIND_ICON: Record<ToolKind, Ic> = { search: Search, page: FileText, write: FileCode2, delete: FileCode2, read: FileText, other: Wrench }

/** The tool activity between two pieces of prose, one row per call. Each row
 *  names the tool and its target, and shows its outcome; a failed or stopped
 *  row stays visible even when the trail is collapsed. Search and page-read
 *  rows also carry source pills when expanded. */
export function ToolTrail({ calls, stateKey }: { calls: TrailCall[]; stateKey?: string }) {
  const [open, setOpen] = useState(() => (stateKey ? openTrails.get(stateKey) === true : false))
  const toggle = () => setOpen((v) => { if (stateKey) openTrails.set(stateKey, !v); return !v })
  const searchPrefs = useS((s) => s.search)
  const summary = trailSummary(calls, { perSearch: (c) => searchCountOf(searchPrefs, argsOf(c.arguments).count) })
  const Icon = TOOL_KIND_ICON[summary.kind]
  const shown = open ? summary.rows : summary.rows.filter((r) => r.outcome !== 'done')
  return (
    <div className="my-2 space-y-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        title={open ? 'Hide the tool calls behind this text' : 'Show the tool calls behind this text'}
        className="trail-row max-w-full text-xs text-mu transition-colors hover:bg-surf hover:text-tx focus-visible:bg-surf focus-visible:text-tx"
      >
        <Icon size={14} className="shrink-0" aria-hidden="true" />
        <span className="truncate">{summary.title}</span>
        <ChevronRight size={13} className={cx('shrink-0 transition-transform', open && 'rotate-90')} />
      </button>
      {shown.length > 0 && (
        <div className="ml-3 space-y-2 border-l border-bor pl-3">
          {shown.map((row) => <StepRow key={row.key} row={row} pills={open} />)}
        </div>
      )}
    </div>
  )
}

/** The tool calls of a reply that is still streaming. Live deltas carry no
 *  results, so a call reads as running until its round is saved; the saved
 *  trail then takes this place with the same rows and title. */
export function LiveTrail({ calls }: { calls: TrailCall[] }) {
  const searchPrefs = useS((s) => s.search)
  const elapsed = useStepClock(calls.map((c, i) => stepKey(c, i)), calls.some((c) => c.result == null && !c.error && !c.denied))
  const summary = trailSummary(calls, { running: true, perSearch: (c) => searchCountOf(searchPrefs, argsOf(c.arguments).count), elapsed })
  const Icon = TOOL_KIND_ICON[summary.kind]
  return (
    <div className="my-2 space-y-2" data-live="">
      <div className="trail-row max-w-full text-xs text-mu">
        <Icon size={14} className="shrink-0" aria-hidden="true" />
        <span className="truncate" role="status">{summary.title}</span>
      </div>
      <div className="ml-3 space-y-2 border-l border-bor pl-3">
        {summary.rows.map((row) => <StepRow key={row.key} row={row} />)}
      </div>
    </div>
  )
}

/** Elapsed ms per step key, ticking once a second while `on`. A key's clock
 *  starts the first render that sees it. */
export function useStepClock(keys: string[], on: boolean): (key: string) => number | undefined {
  const started = useRef(new Map<string, number>())
  const [, tick] = useReducer((n: number) => n + 1, 0)
  const now = Date.now()
  for (const key of keys) if (!started.current.has(key)) started.current.set(key, now)
  useEffect(() => {
    if (!on) return
    const timer = setInterval(() => tick(), 1000)
    return () => clearInterval(timer)
  }, [on])
  return (key) => {
    const at = started.current.get(key)
    return at == null ? undefined : Date.now() - at
  }
}

/** One call: its tool and target, its outcome, and a timer only for a step
 *  that ran past SLOW_STEP_MS. Failures keep their message on a second line. */
function StepRow({ row, pills = false }: { row: TrailRow; pills?: boolean }) {
  const { outcome, call } = row
  const RowIcon = outcome === 'running' ? Loader2 : callIcon(call)
  const failed = outcome === 'failed'
  return (
    <div className="space-y-1.5" data-outcome={outcome}>
      <div className="flex min-w-0 items-start gap-2 text-xs">
        <RowIcon size={13} className={cx('mt-0.5 shrink-0', failed ? 'text-er' : 'text-mu', outcome === 'running' && 'animate-spin')} aria-hidden="true" />
        <span className={cx('shrink-0 font-medium', failed ? 'text-er' : 'text-tx')}>{row.head}</span>
        {row.target && <span className="min-w-0 truncate text-mu" title={row.target}>{row.target}</span>}
        {!failed && row.detail && <span className="shrink-0 text-mu">· {row.detail}</span>}
        {row.timer && row.ms != null && <span className="ml-auto shrink-0 pl-2 tabular-nums text-mu" title="Time on this step">{formatElapsed(row.ms)}</span>}
      </div>
      {failed && <p className="break-words pl-5 text-xs text-er">{row.detail}</p>}
      {pills && row.links.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pl-5">
          {row.links.map((link) => (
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
  )
}

export function callIcon(call: TrailCall): Ic {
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
export function ImageGroup({ id }: { id: string }) {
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

export function GeneratedImages({ rounds }: { rounds?: Msg['toolRounds'] }) {
  const ids = useMemo(() => imageRefsFromRounds(rounds), [rounds])
  if (!ids.length) return null
  return <div className="space-y-3">{ids.map((id) => <ImageGroup key={id} id={id} />)}</div>
}

/* A file a sandboxed run produced (a merged PDF, a filled form). The bytes live
 * in local blob storage like generated images, so the reply holds only a link
 * and the chat text never carries megabytes of base64. */
export function FileChip({ id }: { id: string }) {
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

export function GeneratedFiles({ rounds }: { rounds?: Msg['toolRounds'] }) {
  const ids = useMemo(() => fileRefsFromRounds(rounds), [rounds])
  if (!ids.length) return null
  return <div className="flex flex-wrap gap-2">{ids.map((id) => <FileChip key={id} id={id} />)}</div>
}

export const duration = (ms?: number) => ms == null ? '' : ` ${fmtDuration(ms, useS.getState().widgetPrefs.timeUnit ?? 'auto')}`
export const STEP_CLIP = 180
export const prettyArgs = (raw: string) => {
  try {
    return JSON.stringify(JSON.parse(raw || '{}'), null, 1)
  } catch { return raw || '{}' }
}
/* A clipped payload (args/result) with a read-more toggle revealing the whole thing at once. */
export function Payload({ label, text, open, onToggle }: { label: string; text: string; open: boolean; onToggle: () => void }) {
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
export function ProcessMarker({ error, tool, live }: { error?: boolean; tool?: boolean; live?: boolean }) {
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
export function ProcessStep({ t, detail, timing, models, tokens, open, toggle }: {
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
export const fadeStarted = new Set<string>()

/* Replies whose word-by-word fade really reached the page. A reply can mount
 * the live body and still finish before any word of it is rendered — a fast
 * endpoint, or an answer that arrives inside one frame — and then the words
 * never fade at all. The mark is set from the live body's own DOM (see the
 * effect in `M`), so it covers exactly the replies whose fade spans were
 * rendered, whichever live path drew them. A reply that finished without one
 * gets the whole-body fade instead. */
export const fadePainted = new Set<string>()

/* Which tool trails the reader has opened, keyed by message and part. The live
 * body is replaced by the saved pieces when the reply finishes, so without
 * this a tool summary opened while the answer streamed would silently close at
 * the end — the one action a reader takes on that row is the one the handoff
 * would undo. The map is tiny (one entry per opened trail) and lives for the
 * session, like the fade marks above. */
export const openTrails = new Map<string, boolean>()

type LiveCitations = { cites?: CiteMap; sources: CiteSource[]; citeOff: boolean }

// Split the original text first so expanded URLs never affect pacing or tool offsets.
const LiveMarkdown = memo(function LiveMarkdown({ text, sources, citeOff, ...props }: LiveCitations & {
  text: string; live: boolean; fade: number; fadeFrom: number; fadeTail: number
}) {
  return <Md blocks t={citeOff ? stripCitations(text) : linkifyCitations(text, sources)} {...props} />
})

/* The finished blocks inside a part that is still being written.
 *
 * A live reply is re-rendered once per released word and the markdown parser
 * sees the whole part each time. The blocks before the one still being written
 * never change again, so they are handed to `<Md>` once each; React's memo then
 * leaves them alone and a release only re-parses the block at the end. The
 * block that just finished is kept in the live part for one more block, so its
 * last words can finish fading before it is committed as settled text. */
export function LiveBlocks({ text, fade, cites, sources, citeOff, fadeFrom = 0, fadeTail = FADE_TAIL, sealed = false }: LiveCitations & { text: string; fade: number; fadeFrom?: number; fadeTail?: number; /** A tool round closed this part: nothing more arrives, so no block is live. */ sealed?: boolean }) {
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
    return <LiveMarkdown key={i} text={part} sources={sources} citeOff={citeOff} cites={cites} live={live} fade={fading ? fade : 0} fadeFrom={from} fadeTail={live ? fadeTail : FADE_TAIL} />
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
export function LiveReply({ mid, chunks, rounds, cites, sources, citeOff, busy }: LiveCitations & { mid: string; chunks: string[]; rounds?: { text?: string; calls: TrailCall[] }[]; busy: boolean }) {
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
              ? <LiveBlocks sources={sources} citeOff={citeOff} text={part.text} fade={fading} cites={cites} sealed={!live} fadeFrom={live ? Math.max(0, burstFrom - wordCount(text.slice(0, Math.max(0, offset)))) : Infinity} fadeTail={live ? fadeTail : FADE_TAIL} />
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

export function StreamedText({ text, fadeMs, from = 0, tail = FADE_TAIL }: { text: string; fadeMs: number; from?: number; tail?: number }) {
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
export const ACTIVITY_ICONS: Record<ActivityKind, Ic> = {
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
export function MorphIcon({ kind, size = 15 }: { kind: ActivityKind; size?: number }) {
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
export function useElapsedSince(start: number, on = true): string {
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
export function ActionIndicator({ calls, block, startedAt, hidden = false }: { calls: TrailCall[]; block?: boolean; startedAt: number; /** Text is arriving: keep the row's space, fade it out. */ hidden?: boolean }) {
  const searchPrefs = useS((s) => s.search)
  const activity = activityOf(calls, { perSearch: (c) => searchCountOf(searchPrefs, argsOf(c.arguments).count) })
  // One clock for the whole response, not the current step: it counts from when
  // the reply began and keeps running across tool rounds and streamed prose.
  const elapsed = useElapsedSince(startedAt)
  // The live region announces the step label only when it changes (audit
  // F8). The elapsed clock ticks every second and stays out of any live
  // region: the label span carries role="status", the time is hidden from
  // assistive tech.
  return (
    <span
      className={cx('trail-row activity transition-opacity duration-200', block && 'trail-row-block', hidden && 'opacity-0')}
      aria-hidden={hidden || undefined}
      data-live=""
    >
      <MorphIcon kind={activity.kind} />
      <span className="activity-text">
        <span className="activity-label text-sm" role="status">{activity.present}</span>
        <span className="activity-time" title="Time on this response" aria-hidden="true">{elapsed}</span>
      </span>
    </span>
  )
}

export function applySearchHighlights(el: HTMLElement | null, query?: string, open?: boolean) {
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

export const EFFORT_LABELS: Record<string, string> = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', auto: 'Auto' }

export function effortText(effort?: string) {
  if (!effort) return ''
  return EFFORT_LABELS[effort] ?? effort.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase())
}

/** Header text for a reply: model name (or slug), optional endpoint and the
 *  thinking level. Old replies fall back to their saved byline, but never show
 *  a research/type suffix there. */
export function replyTitle(m: Msg, style: ReplyModelLabel, eps: Ep[]) {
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

export function replyDuration(m: Msg) {
  if (m.took && m.took > 0) return m.took
  const logged = (m.log ?? []).reduce((ms, a) => ms + Math.max(0, a.ms ?? 0), 0)
  if (logged > 0) return logged
  return (m.toolRounds ?? []).reduce((ms, round) => ms + round.calls.reduce((inner, call) => inner + Math.max(0, call.ms ?? 0), 0), 0)
}

/** A file in a sent message. Every kind previews through the same full-screen
 *  viewers the composer uses: text-bearing files (pastes, PDFs, documents) open
 *  their extracted text, images open enlarged, and a file with nothing readable
 *  stays a plain chip that says so instead of looking clickable. */
export function SentAtt({ a }: { a: NonNullable<Msg['att']>[number] }) {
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
export function ReplyEmbedView({ embed, inColumn = false }: { embed: ReplyEmbed; inColumn?: boolean }) {
  if (embed.kind === 'artifact') return <div className="my-3"><ArtifactList specs={[embed.spec]} /></div>
  const side = inColumn ? 'w-full'
    : embed.call.placement === 'left' ? 'float-left mb-3 w-full sm:mr-5 sm:w-[min(52%,23rem)]'
      : embed.call.placement === 'right' ? 'float-right mb-3 w-full sm:ml-5 sm:w-[min(52%,23rem)]'
        : 'clear-both mt-3'
  return <div className={side}><GraphEmbedCard call={embed.call} /></div>
}

export const isSideGraph = (embed: ReplyEmbed) => embed.kind === 'graph' && (embed.call.placement === 'left' || embed.call.placement === 'right')

/* A saved reply, rendered so every side figure sits beside the prose that
 * follows its call and top-aligned with it. Floats put a second figure under
 * the first one's bottom, so a figure drifted away from the text it was called
 * to show; one row per figure keeps each one where it belongs. */
export function ReplyBlockView({ blocks, cites, sources, citeOff }: {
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

