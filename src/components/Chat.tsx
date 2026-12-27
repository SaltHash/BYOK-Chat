import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { GitBranch, ChevronLeft, ChevronRight, ChevronDown, Server, Cpu, Copy, Check, RefreshCw, Trash2, TriangleAlert, Volume2, Pin, PinOff, Bookmark, Search, ArrowUp, ArrowDown, X, Quote, Lightbulb } from 'lucide-react'
import { useS, useLive, usable, featOn, previewSysFor, activeWorkspaceForChat, pinnedReplyOf, DEFAULT_REPLY_STATS, type Msg } from '../store'
import { clampWorkspaceFrac, roundFrac, CHAT_WIDTH } from '../layout'
import { WINDOW_SIZE, newestWindow, trimWindow } from '../chatWindow'
import { focusComposer, startPointerDrag } from '../hooks'
import { useProcessLogEpoch } from '../uiSignals'
import { FADE_MAX_TAIL, FADE_SPREAD, FADE_TAIL } from '../streamFade'
import { arrivalFadeMs, wordCount } from '../replyFade'
import { CI, fmtDuration } from '../meta'
import { splitToolTrail, toolNode, toolStep, type TrailCall } from '../toolSummary'
import { formatMsgDateTime, formatMsgTime } from '../time'
import { exactCost, formatCost, messageCostOf, outputTokensOf } from '../replyMetrics'
import { Btn, Input, Pill, cx } from './ui'

import { Composer } from './Composer'
import { Header } from './Header'
import { MessageActions } from './ReplyActions'
import { replyBlocks } from '../replyLayout'
import { PathSwitch } from './PathSwitch'
import { Md, UserText } from './Md'
import { flairLine, thinkingLine, TEMPORARY_NOTE } from '../flair'
import { SourcesPanel, scrollToSource } from './Sources'
import { claimForCitation, collectMessageSources, linkifyCitations, messageForCopy, stripCitations } from '../citations'
import { findWritingPath, extractWorkspaceIds, type WorkspaceCallLike } from '../workspace'
import { normVoice, speak, speechAvailable, voiceOn } from '../voice'

import { WorkspaceCard, ResearchTierPicker, ResearchQuestionsCard, ResearchPlanCard, ResearchProgressCard, ResearchTile, ResearchPanel, ExplainPanel, ProjectOverview, Tutorial, WorkspacePanel, FolioEmptyShelf, ToolTrail, LiveTrail, GeneratedImages, GeneratedFiles, duration, prettyArgs, Payload, ProcessMarker, ProcessStep, fadeStarted, fadePainted, LiveReply, useElapsedSince, ActionIndicator, applySearchHighlights, replyTitle, replyDuration, SentAtt, ReplyBlockView } from './ChatBlocks'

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
  const startedRef = useRef(Date.now())
  const startedAt = m.at ?? startedRef.current
  const workingFor = useElapsedSince(startedAt, runningNow)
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
        {(m.att?.length || (prefs.showTimestamps && m.at != null)) ? <div className="flex flex-wrap items-center justify-end gap-1.5" role="group" aria-label="Attachments">
          {prefs.showTimestamps && m.at != null && <time dateTime={new Date(m.at).toISOString()} title={formatMsgDateTime(m.at)} className="text-xs text-mu">{formatMsgTime(m.at)}</time>}
          {m.att?.map((a, i) => <SentAtt key={`${i}-${a.name}`} a={a} />)}
        </div> : null}
        {m.t && <UserText m={m} searchQuery={searchQuery} searchOpen={searchOpen} />}
      </div>
    )
  return (
    <div id={`msg-${m.id}`} data-msg-role="assistant" className={cx('group space-y-2 rounded-xl p-1', !liveChunks?.length && 'msg-row', flash && 'ring-2 ring-ac')}>
      <svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="reply-mark absolute left-0 top-1 hidden size-8 text-ac" style={{ margin: 0 }}>
        <path fill="var(--accent-subtle)" d="M4 15 3 5q0-2 2-1l7 5q4-1 8 0l7-5q2-1 2 1l-1 10c5 16-29 16-24 0Z" />
        <path d="M8 16q2 3 5 0m6 0q2 3 5 0m-9 3h2l-1 1Zm1 1q-1 3-3 1m3-1q1 3 3 1M7 19l-6-1m6 4-5 1m23-4 6-1m-6 4 5 1M16 9v3m-3-3 1 2m5-2-1 2" />
      </svg>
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
              {runningNow && (pendingCalls.length
                ? <LiveTrail calls={pendingCalls as TrailCall[]} />
                : <ActionIndicator calls={runningCalls} block={!!m.t || !!liveChunks?.length} startedAt={startedAt} hidden={!active} />)}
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
              className="-ml-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-mu/70 transition-colors hover:bg-surf hover:text-tx focus-visible:bg-surf focus-visible:text-tx"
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
      {!afterHidden && last && (m.toolRounds ?? []).length > 0 && <MessageActions calls={(m.toolRounds ?? []).flatMap((round) => round.calls)} />}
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
      {!afterHidden && <div className={cx('reply-actions flex flex-wrap items-center gap-0.5 transition-opacity', prefs.alwaysShowActions ? '' : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100')}>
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

// A small bookplate for the empty conversation. Inherit the active palette,
// including custom themes, and leave the reading surface clear after send.
function Bookplate() {
  return <svg aria-hidden="true" viewBox="0 0 224 96" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" className="mx-auto mb-3 h-24 max-w-full text-tx">
    <ellipse cx="115" cy="85" rx="94" ry="5" fill="currentColor" opacity=".08" stroke="none" />
    <path d="M20 84h182M10 84h4m194 0h5" />
    {/* An open book with a ribbon folded over the page. */}
    <path fill="var(--ac)" d="M39 68q0-3 4-3h117l-2 17H43q-5 0-4-5Z" />
    <path fill="var(--surf)" d="M47 68q28-5 54 2 24-8 57-2-3 6 0 11-32-3-57 2-26-5-54-2Z" />
    <path d="M101 71v8m-49-6q11-2 29 0m30 1q24-5 42-2" strokeWidth="1.2" opacity=".55" />
    <path fill="var(--ac2)" d="M123 72l9-1 1 17-5-4-5 5Z" />
    {/* Sleeping tabby, curled tail and paws. */}
    <path fill="var(--accent-subtle)" d="M66 50C72 7 143 4 152 47Q158 66 136 66H71Z" />
    <path stroke="var(--ac)" strokeWidth="5" d="M105 20l2 7m10-7-1 8m12-4-3 7" />
    <path fill="var(--ac)" d="M135 43c19-4 27 25-3 25H93c-10 0-10-11 0-11h37q10 0 5-6" />
    <path fill="var(--surf)" d="M44 47 43 25q0-4 4-2l16 12q8-2 17 0l13-12q4-3 4 1l-1 22c6 11-5 20-25 20-21 0-33-6-27-19Z" />
    <path fill="var(--ac)" stroke="none" d="m48 30 9 7-8 4Zm44 0-8 7 7 4ZM63 36q7-2 15 0l-2 7-4-6-3 8-2-8-3 6Z" />
    <path d="M52 49q4 5 9 0m17 0q5 5 10 0m-21 5h5l-2 2Zm3 2q-3 5-6 2m6-2q3 5 6 2M49 55l-13-2m14 6-12 3m51-7 13-2m-12 6 11 3" strokeWidth="1.6" />
    <path fill="var(--surf)" d="M51 62c-9-1-11 9-3 10h8c8 0 6-10-5-10Zm36 0c10-1 12 9 4 10h-8c-8 0-6-10 4-10Z" />
    <path d="M50 69v2m5-2v2m30-2v2m5-2v2" strokeWidth="1.3" />
    {/* Tea and a few pinpoints of light. */}
    <path d="M192 58c17-3 14 15-1 14" strokeWidth="3" />
    <path fill="var(--surf)" d="M166 54h28q1 25-9 29h-11q-9-5-8-29Z" />
    <path stroke="var(--ac)" d="M175 46c-8-10 8-12 0-23m10 21c-5-6 5-8 2-15" opacity=".75" />
    <path fill="var(--ac)" stroke="none" d="M180 66c-6-8-12 1 0 8 12-7 6-16 0-8Z" />
    <path stroke="var(--ac)" d="M27 25v11m-5-6h10m113-19v10m-5-5h10M68 14v5m-2-3h4" />
  </svg>
}

export function Chat({ side, toggle, cfg, pal, folio = false, openDeck }: { side: boolean; toggle: () => void; cfg: (t: string) => void; pal: () => void; folio?: boolean; openDeck?: () => void }) {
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
  const readyForChat = empty && s.eps.some(usable)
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
  const tiles = readyForChat && featOn(s, 'commands') ? s.cmds.filter((k) => k.on).slice(0, 4) : []
  const box = useRef<HTMLDivElement>(null)
  /* Session-only scroll memory per chat, so switching back and forth keeps the
     place the reader was at. New replies never move the view: it stays where
     the reader left it, and the jump-to-latest button below is there for
     anyone who wants the newest text. */
  const scrollMemo = useRef(new Map<string, { top: number; atEnd: boolean }>())
  // Whether the newest text is in view, so the jump-to-latest button can
  // appear while the reader is back through the transcript.
  const [atEnd, setAtEnd] = useState(true)
  const onScrollBox = (e: React.UIEvent<HTMLDivElement>) => {
    const b = e.currentTarget
    // The box keeps `paddingBottom` of dead space below the last message so it
    // clears the composer. That padding counts toward scrollHeight, so the
    // absolute scroll bottom sits well below the last line. Treat the reader as
    // "at the end" once the content bottom reaches the viewport bottom — i.e.
    // within the padding band — or the jump-to-latest button lingers after a
    // scroll to the bottom.
    const next = b.scrollHeight - b.scrollTop - b.clientHeight <= bottomPad + 8
    setAtEnd((was) => (was === next ? was : next))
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
  const [composerH, setComposerH] = useState(0)
  const bottomPad = empty ? 0 : composerH + 36
  const measureComposer = useCallback(() => {
    const el = composerRef.current
    if (!el || empty) return
    setComposerH((prev) => { const h = el.offsetHeight; return h && h !== prev ? h : prev })
  }, [empty])
  // The composer can grow after its first paint (toolbar, context meter,
  // attachments): measure once more on the next tick so a missed resize never
  // leaves the transcript's bottom clearance too small, which hid the end of a
  // reply behind the composer with no extra scroll available.
  useLayoutEffect(() => {
    if (empty || !composerRef.current) return
    measureComposer()
    // The context meter and toolbar can settle a beat after the chat renders.
    const timers = [0, 120, 500, 1200].map((ms) => window.setTimeout(measureComposer, ms))
    return () => timers.forEach((t) => window.clearTimeout(t))
  }, [s.chat, empty, measureComposer])
  useLayoutEffect(() => {
    const el = composerRef.current
    if (empty || !el) return
    const ro = new ResizeObserver(measureComposer)
    ro.observe(el)
    return () => ro.disconnect()
  }, [measureComposer, empty, folio, project])
  // The composer grows as it is typed into. The scroll box reserves room
  // above it (its paddingBottom tracks composerH) so the last rows sit clear
  // of the composer and its fade instead of ending half-faded with no
  // further scroll available. Growing the composer never moves the view.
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
  const { railDots, folioTurns, sentCount } = useMemo(() => {
    const all = c?.msgs ?? []
    const userMsgs = all.filter((m) => m.r === 'user')
    const sentCount = userMsgs.length
    const msgs = all.filter((m) => m.r === 'assistant')
    const max = 160
    const railDots = msgs.length <= max
      ? msgs
      : (() => { const step = Math.ceil(msgs.length / max); return msgs.filter((_, i) => i % step === 0 || i === msgs.length - 1) })()
    const folioTurns = userMsgs.length <= max
      ? userMsgs
      : (() => { const step = Math.ceil(userMsgs.length / max); return userMsgs.filter((_, i) => i % step === 0 || i === userMsgs.length - 1) })()
    return { railDots, folioTurns, sentCount }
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

  return (
    <main id="conversation" aria-label="Conversation" tabIndex={-1} className="chat-surface flex min-h-0 min-w-0 flex-1 flex-col bg-bg outline-none selection:bg-ac/25">
      {!folio && (
        <Header
          side={side}
          toggle={toggle}
          cfg={cfg}
          pal={pal}
          title={c?.title ?? (project ? project.name : pendingTemp ? 'Temporary chat' : 'New chat')}
        />
      )}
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
      <div ref={rowRef} className="relative flex min-h-0 flex-1 flex-col md:flex-row">
        {project ? (
          <ProjectOverview project={project} cfg={cfg} />
        ) : (
        <>
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {findOpen && (
            <div className="absolute inset-x-3 top-3 z-30 mx-auto flex w-full max-w-xl items-center gap-3 rounded-2xl border border-bor bg-surf p-3 shadow-2xl">
              <Search size={20} className="ml-1 shrink-0 text-mu" aria-hidden="true" />
              <Input id="chat-find" value={findQ} set={setFindQ} placeholder="Find in conversation" aria-label="Find in conversation" size="lg" tone="none" onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1) }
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
            folio ? (
              <nav ref={railRef} aria-label="Turn index" onKeyDown={onRailKey} className="folio-index absolute inset-y-4 left-3 z-20 hidden w-9 flex-col items-start justify-center gap-1 overflow-y-auto py-2 lg:flex">
                {folioTurns.map((m, i) => (
                  <button
                    key={m.id}
                    type="button"
                    tabIndex={i === 0 ? 0 : -1}
                    onFocus={() => setRailIdx(i)}
                    aria-label={`Jump to turn ${i + 1}: ${m.t.replace(/\s+/g, ' ').slice(0, 60)}`}
                    title={`${String(i + 1).padStart(2, '0')} · ${m.t.replace(/\s+/g, ' ').slice(0, 120)}`}
                    onClick={() => reveal(m.id)}
                    className="group flex h-6 w-full items-center gap-1 rounded px-1 font-mono text-[10px] tabular-nums text-mu transition-colors hover:bg-surf hover:text-ac focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/60"
                  >
                    <span className="h-px w-1.5 bg-bor transition-all group-hover:w-2.5 group-hover:bg-ac" aria-hidden="true" />
                    <span>{String(i + 1).padStart(2, '0')}</span>
                  </button>
                ))}
              </nav>
            ) : (
              <nav ref={railRef} aria-label="Message rail" onKeyDown={onRailKey} className="absolute inset-y-6 right-2 z-20 hidden w-6 opacity-0 transition-opacity duration-200 hover:opacity-100 focus-within:opacity-100 md:block">
                <div className="relative h-full w-full flex flex-col items-center justify-center gap-[6px] overflow-y-auto py-1">
                  {railDots.map((m, i) => (
                    <button key={m.id} type="button" tabIndex={i === railActive ? 0 : -1} onFocus={() => setRailIdx(i)} aria-label={`Jump to ${m.r === 'user' ? 'your message' : 'reply'}: ${(m.r === 'assistant' ? (m.toolFinal ?? m.t) : m.t).replace(/\s+/g, ' ').slice(0, 60)}`} title={`${m.r === 'user' ? 'You' : (m.by || 'Assistant')}: ${(m.r === 'assistant' ? (m.toolFinal ?? m.t) : m.t).replace(/\s+/g, ' ').slice(0, 120)}`} onClick={() => reveal(m.id)} className="group grid size-6 shrink-0 -my-[7px] place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/60">
                      <span aria-hidden="true" className={cx('size-[10px] rounded-full transition-[background-color,transform] group-hover:scale-[1.4] group-hover:bg-tx', m.r === 'user' ? 'bg-mu/55' : 'bg-mu/35')} />
                    </button>
                  ))}
                </div>
              </nav>
            )
          )}
          {/* A temporary chat's own floor carries the faint dotted grid; no
              other chat does, so the two canvases never look alike. */}
          <div ref={box} onScroll={(e) => { if (quote) setQuote(null); onScrollBox(e) }} onMouseUp={captureQuote} className="absolute inset-0 overflow-y-auto overflow-x-auto" style={{ paddingBottom: bottomPad }}>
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
                  <div className={cx('mx-auto flex flex-col', folio ? 'folio-transcript' : 'chat-transcript')} style={{ maxWidth: folio ? Math.max(CHAT_WIDTH[s.prefs.chatWidth], 768) : CHAT_WIDTH[s.prefs.chatWidth], padding: 'var(--ui-chat-pad-y) var(--ui-chat-pad-x)', rowGap: folio ? '14px' : 'var(--ui-msg-gap)' }}>
                    <PathSwitch anchor="" className="mx-auto" />
                    {c.msgs.slice(windowFrom).map((m, i) => renderRow(m, windowFrom + i))}
                  </div>
                  {c.msgs[c.msgs.length - 1]?.r === 'user' && !busy && (
                    <div className="flex justify-center pb-4 pt-2">
                      <button onClick={() => useS.getState().regen()} className="inline-flex min-h-9 items-center gap-2 rounded-full border border-bor bg-surf px-4 py-1.5 text-sm text-tx transition-colors hover:bg-hov focus-visible:ring-2 focus-visible:ring-ac">
                        <RefreshCw size={14} className="text-ac" />Get AI reply
                      </button>
                    </div>
                  )}
                </>
              )
            })() : folio ? (
              <div className="absolute inset-0 overflow-y-auto px-4 pb-10 pt-8 sm:pt-14">
                {!readyForChat ? (
                  <div className="mx-auto max-w-2xl"><Tutorial cfg={cfg} /></div>
                ) : (
                  <div className="mx-auto flex max-w-3xl flex-col">
                    <div className="mb-6 border-b border-bor pb-5">
                      <div className="mb-2 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.16em] text-ac">
                        <span>{isTemp ? 'Temporary sheet' : 'Folio · New sheet'}</span>
                      </div>
                      <h1 className="text-balance font-display text-[2.1rem] font-semibold leading-[1.06] tracking-[-0.03em] text-tx sm:text-[2.75rem]">
                        {flairLine(new Date(), { temporary: isTemp, seasonal: s.prefs.seasonal, seed: s.chatCount })}
                      </h1>
                      {isTemp && <p className="mt-2.5 max-w-xl text-xs leading-relaxed text-mu">{TEMPORARY_NOTE}</p>}
                    </div>
                    <div className="w-full">
                      <Composer cfg={cfg} quote={draftQuote} onClearQuote={() => setDraftQuote('')} />
                    </div>
                    {(tiles.length > 0 || !s.eps.length) && (
                      <div className="mt-5 flex flex-wrap gap-2 px-1">
                        {!s.eps.length && (
                          <button type="button" onClick={() => cfg('eps')} className="inline-flex items-center gap-1.5 rounded-full border border-bor bg-surf px-3 py-1.5 text-xs font-medium text-tx hover:border-ac/60">
                            <Server size={12} className="text-ac" /> Add an endpoint
                          </button>
                        )}
                        {tiles.map((k) => {
                          const Icon = CI[k.in]
                          return (
                            <button key={k.id} type="button" onClick={() => s.patch({ draft: '/' + k.name + ' ' })} className="inline-flex items-center gap-1.5 rounded-full border border-bor bg-surf/70 px-3 py-1.5 text-xs text-tx transition-colors hover:border-ac/60 hover:bg-surf" title={k.desc}>
                              <Icon size={12} className="text-ac" aria-hidden="true" />
                              <span className="font-mono">/{k.name}</span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                    {openDeck && <FolioEmptyShelf openDeck={openDeck} />}
                  </div>
                )}
              </div>
            ) : null}
          </div>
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
          {!(folio && empty) && (
            <div ref={composerRef} className={cx('absolute inset-x-0 z-10 flex flex-col', empty ? 'chat-start inset-y-0 overflow-y-auto' : 'bottom-0')}>
              {!atEnd && c && c.msgs.length > 0 && (
                <button type="button" onClick={() => { const b = box.current; if (b) b.scrollTop = b.scrollHeight; setAtEnd(true) }} className="absolute bottom-full left-1/2 z-0 mb-2 inline-flex min-h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border border-bor bg-surf px-3 py-1 text-xs text-tx shadow-md transition-colors hover:bg-hov focus-visible:ring-2 focus-visible:ring-ac">
                  <ChevronDown size={13} className="text-ac" />Jump to latest
                </button>
              )}
              {empty && (
                <div className="mt-auto shrink-0 pt-4">
                  <Bookplate />
                  <div className={cx('px-4 text-center text-balance font-display text-[1.75rem] font-medium leading-[1.15] tracking-[-0.02em] text-tx sm:text-[2rem]', isTemp ? 'mb-2' : 'mb-6')}>
                    {flairLine(new Date(), { temporary: isTemp, seasonal: s.prefs.seasonal, seed: s.chatCount })}
                  </div>
                  {isTemp && <div className="mb-6 px-8 text-center text-xs leading-relaxed text-mu">{TEMPORARY_NOTE}</div>}
                </div>
              )}
              <div className="shrink-0">
                <Composer cfg={cfg} quote={draftQuote} onClearQuote={() => setDraftQuote('')} />
              </div>
              {empty && <div className="mb-auto flex shrink-0 flex-wrap justify-center gap-x-2 px-4 pb-6">
                {!readyForChat && <details className="w-full max-w-xl text-sm">
                  <summary className="cursor-pointer py-2 text-center text-mu hover:text-tx">How to connect a model</summary>
                  <Tutorial cfg={cfg} />
                </details>}
                {readyForChat && tiles.map(k => {
                  const Icon = CI[k.in]
                  return <button key={k.id} type="button" title={k.desc}
                    className="flex min-h-9 min-w-0 items-center gap-1.5 rounded-full px-3 text-sm text-mu transition-colors hover:bg-hov hover:text-tx"
                    onClick={() => { s.patch({ draft: '/' + k.name + ' ' }); focusComposer() }}>
                    <Icon size={14} className="shrink-0 text-ac" /><span className="truncate">/{k.name}</span>
                  </button>
                })}
              </div>}
            </div>
          )}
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
