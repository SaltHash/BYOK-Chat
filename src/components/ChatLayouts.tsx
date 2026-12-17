import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Bookmark, Check, ChevronDown, ChevronLeft, ChevronRight, Code2, Copy, Eye, EyeOff, Layers, ListFilter, Sparkles, Terminal, Wrench } from 'lucide-react'
import type { Msg } from '../store'
import { extractCodeFences, pairTurns, type ChatLayout, type ChatTurn } from '../style'
import { formatMsgTime } from '../time'
import { outputTokensOf } from '../replyMetrics'
import { fmtDuration } from '../meta'
import { cx } from './ui'

export type LayoutViewProps = {
  layout: Exclude<ChatLayout, 'classic'>
  msgs: Msg[]
  windowFrom: number
  busy: boolean
  bookmarkedIds: Set<string>
  maxWidth: number
  scrollProgress: number
  renderMsg: (m: Msg, indexInMsgs: number) => ReactNode
}

type LedgerFilter = 'all' | 'code' | 'tools' | 'bookmarked'

const pad2 = (n: number) => String(n).padStart(2, '0')
const snippet = (text: string, max = 96) => {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max)}…` : clean || 'Untitled prompt'
}

function turnText(turn: ChatTurn<Msg>): string {
  return turn.replies.map((r) => r.toolFinal ?? r.t).join('\n')
}

function turnHasTools(turn: ChatTurn<Msg>): boolean {
  return turn.replies.some((r) => (r.toolRounds ?? []).some((round) => round.calls.length > 0))
}

function turnBookmarked(turn: ChatTurn<Msg>, bookmarkedIds: Set<string>): boolean {
  return (!!turn.user && bookmarkedIds.has(turn.user.id)) || turn.replies.some((r) => bookmarkedIds.has(r.id))
}

function turnTokens(turn: ChatTurn<Msg>): number {
  return turn.replies.reduce((sum, r) => sum + outputTokensOf(r), 0)
}

function turnTps(turn: ChatTurn<Msg>): number | null {
  const last = [...turn.replies].reverse().find((r) => r.tps != null)
  return last?.tps ?? null
}

function turnDuration(turn: ChatTurn<Msg>): number {
  return turn.replies.reduce((sum, r) => sum + (r.took ?? 0), 0)
}

function CopyCodePill({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    const p = navigator.clipboard?.writeText(code)
    if (!p) return
    void p.then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    }).catch(() => {})
  }
  return (
    <button
      type="button"
      onClick={copy}
      title={`Copy ${lang} block`}
      className="inline-flex items-center gap-1 rounded-md border border-bor/80 bg-bg/80 px-1.5 py-0.5 font-mono text-[10px] text-mu transition-colors hover:border-ac/50 hover:text-tx"
    >
      {copied ? <Check size={10} className="text-ok" /> : <Copy size={10} className="text-ac" />}
      <span>{copied ? 'copied' : lang}</span>
    </button>
  )
}

/* --------------------------------------------------------------------------
 * 1. LEDGER (Utilitarian / Mission Control)
 * Structured full-width turn table with telemetry strip, live filters, and
 * collapsible rows.
 * -------------------------------------------------------------------------- */
function LedgerView({ msgs, windowFrom, busy, bookmarkedIds, renderMsg }: Omit<LayoutViewProps, 'layout' | 'maxWidth' | 'scrollProgress'>) {
  const [filter, setFilter] = useState<LedgerFilter>('all')
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  const indexMap = useMemo(() => new Map(msgs.map((m, idx) => [m.id, idx])), [msgs])
  const visibleMsgs = useMemo(() => msgs.slice(windowFrom), [msgs, windowFrom])
  const turns = useMemo(() => pairTurns(visibleMsgs), [visibleMsgs])

  const meta = useMemo(() => turns.map((turn) => {
    const text = turnText(turn)
    const hasCode = extractCodeFences(text).length > 0
    const hasTools = turnHasTools(turn)
    const isBookmarked = turnBookmarked(turn, bookmarkedIds)
    return { turn, hasCode, hasTools, isBookmarked, tokens: turnTokens(turn), tps: turnTps(turn), took: turnDuration(turn) }
  }), [turns, bookmarkedIds])

  const counts = useMemo(() => ({
    all: meta.length,
    code: meta.filter((x) => x.hasCode).length,
    tools: meta.filter((x) => x.hasTools).length,
    bookmarked: meta.filter((x) => x.isBookmarked).length,
  }), [meta])

  const filtered = useMemo(() => meta.filter((x) =>
    filter === 'all' ? true
      : filter === 'code' ? x.hasCode
        : filter === 'tools' ? x.hasTools
          : x.isBookmarked,
  ), [meta, filter])

  const totalTokens = useMemo(() => meta.reduce((sum, x) => sum + x.tokens, 0), [meta])
  const speeds = useMemo(() => meta.map((x) => x.tps).filter((n): n is number => n != null), [meta])
  const avgTps = speeds.length ? speeds.reduce((a, b) => a + b, 0) / speeds.length : null
  const allFolded = filtered.length > 0 && filtered.every((x) => folded[x.turn.id])

  const toggleAll = () => {
    if (allFolded) { setFolded({}); return }
    const next: Record<string, boolean> = {}
    for (const x of filtered) next[x.turn.id] = true
    setFolded(next)
  }

  const filterBtn = (id: LedgerFilter, label: string, count: number) => (
    <button
      key={id}
      type="button"
      onClick={() => setFilter(id)}
      aria-pressed={filter === id}
      className={cx(
        'inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[11px] transition-colors',
        filter === id ? 'bg-ac/15 text-ac ring-1 ring-ac/40' : 'text-mu hover:bg-hov hover:text-tx',
      )}
    >
      <span>{label}</span>
      <span className="opacity-70">{count}</span>
    </button>
  )

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-3" style={{ padding: 'var(--ui-chat-pad-y) var(--ui-chat-pad-x)' }}>
      <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-bor bg-side/95 px-3 py-2 backdrop-blur-sm">
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-tx">
          <span className={cx('size-2 rounded-full', busy ? 'animate-pulse bg-ac' : 'bg-ok')} />
          {busy ? 'LIVE' : 'LEDGER'}
        </span>
        <span className="text-bor">|</span>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter turns">
          <ListFilter size={12} className="mr-0.5 text-mu" aria-hidden="true" />
          {filterBtn('all', 'All', counts.all)}
          {filterBtn('code', 'Code', counts.code)}
          {filterBtn('tools', 'Tools', counts.tools)}
          {filterBtn('bookmarked', 'Saved', counts.bookmarked)}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums text-mu">
          {totalTokens > 0 && <span>{totalTokens.toLocaleString()} tok</span>}
          {avgTps != null && <span>{avgTps.toFixed(1)} tok/s</span>}
          <button
            type="button"
            onClick={toggleAll}
            className="rounded-md border border-bor px-2 py-0.5 text-[11px] text-mu transition-colors hover:border-ac/50 hover:text-tx"
          >
            {allFolded ? 'Expand all' : 'Fold all'}
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-bor bg-surf/30 px-4 py-8 text-center text-sm text-mu">
          No turns match this filter.
          <button type="button" onClick={() => setFilter('all')} className="ml-2 text-ac underline-offset-2 hover:underline">Show all</button>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-bor bg-bg divide-y divide-bor/80">
          {filtered.map(({ turn, hasCode, hasTools, isBookmarked, tokens, tps, took }, idx) => {
            const isLast = idx === filtered.length - 1
            const isLive = busy && isLast && filter === 'all'
            const isFolded = !!folded[turn.id]
            const ts = turn.user?.at ?? turn.replies[0]?.at
            const model = turn.replies[turn.replies.length - 1]?.by
            return (
              <section key={turn.id} className={cx('grid grid-cols-1 transition-colors md:grid-cols-[120px_minmax(0,1fr)]', isLive && 'bg-ac/[0.03]')}>
                <button
                  type="button"
                  onClick={() => setFolded((f) => ({ ...f, [turn.id]: !f[turn.id] }))}
                  aria-expanded={!isFolded}
                  className="flex items-center justify-between gap-2 border-b border-bor/60 bg-side/45 px-3 py-2.5 text-left transition-colors hover:bg-hov/60 md:flex-col md:items-start md:justify-start md:border-b-0 md:border-r"
                >
                  <span className="flex items-center gap-1.5 font-mono text-xs font-semibold tabular-nums text-tx">
                    {isFolded ? <ChevronRight size={13} className="text-mu" /> : <ChevronDown size={13} className="text-ac" />}
                    <span>#{pad2(turn.index)}</span>
                    {isLive && <span className="size-1.5 animate-pulse rounded-full bg-ac" />}
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums text-mu md:mt-1 md:flex-col md:items-start">
                    {ts != null && <span>{formatMsgTime(ts)}</span>}
                    {tokens > 0 && <span>{tokens.toLocaleString()} tok</span>}
                    {tps != null && <span>{tps.toFixed(0)} t/s</span>}
                    {took > 0 && <span>{fmtDuration(took)}</span>}
                  </span>
                  <span className="hidden items-center gap-1 pt-1 text-mu md:flex">
                    {hasCode && <Code2 size={11} className="text-ac" />}
                    {hasTools && <Wrench size={11} className="text-ac2" />}
                    {isBookmarked && <Bookmark size={11} className="text-ac" />}
                  </span>
                </button>

                <div className="min-w-0">
                  {isFolded ? (
                    <button
                      type="button"
                      onClick={() => setFolded((f) => ({ ...f, [turn.id]: false }))}
                      className="flex w-full items-center gap-2 px-4 py-3 text-left text-xs text-mu hover:bg-hov/40 hover:text-tx"
                    >
                      <span className="shrink-0 font-mono uppercase text-ac">Prompt</span>
                      <span className="min-w-0 flex-1 truncate text-tx">{snippet(turn.user?.t ?? turnText(turn), 110)}</span>
                      {model && <span className="hidden shrink-0 font-mono text-[10px] text-mu sm:inline">{model}</span>}
                    </button>
                  ) : (
                    <div className="divide-y divide-bor/45">
                      {turn.user && (
                        <div className="bg-surf/35 px-4 py-3">
                          <div className="mb-1 flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-mu">
                            <span className="rounded bg-hov px-1.5 py-0.5 text-tx">YOU</span>
                          </div>
                          {renderMsg(turn.user, indexMap.get(turn.user.id) ?? 0)}
                        </div>
                      )}
                      {turn.replies.map((reply) => (
                        <div key={reply.id} className="px-4 py-3">
                          <div className="mb-1 flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-mu">
                            <span className="rounded bg-ac/15 px-1.5 py-0.5 text-ac">AI</span>
                            {reply.by && <span className="truncate normal-case tracking-normal">{reply.by}</span>}
                          </div>
                          {renderMsg(reply, indexMap.get(reply.id) ?? 0)}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* --------------------------------------------------------------------------
 * 2. NOTEBOOK / REPL (Coding-Centric)
 * Executable In[n] / Out[n] cells with live execution rail & code quick-copy.
 * -------------------------------------------------------------------------- */
function ReplView({ msgs, windowFrom, busy, maxWidth, renderMsg }: Omit<LayoutViewProps, 'layout' | 'bookmarkedIds' | 'scrollProgress'>) {
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  const indexMap = useMemo(() => new Map(msgs.map((m, idx) => [m.id, idx])), [msgs])
  const turns = useMemo(() => pairTurns(msgs.slice(windowFrom)), [msgs, windowFrom])

  return (
    <div className="mx-auto flex w-full flex-col gap-5" style={{ maxWidth: Math.max(maxWidth, 840), padding: 'var(--ui-chat-pad-y) var(--ui-chat-pad-x)' }}>
      {turns.map((turn, idx) => {
        const isLive = busy && idx === turns.length - 1
        const isFolded = !!folded[turn.id]
        const codeBlocks = extractCodeFences(turnText(turn))
        const promptLines = (turn.user?.t ?? '').split('\n').length
        const took = turnDuration(turn)
        return (
          <article key={turn.id} className="space-y-2">
            {turn.user && (
              <div className="overflow-hidden rounded-xl border border-bor/85 bg-code/90 shadow-sm transition-colors focus-within:border-ac/60">
                <div className="flex items-center gap-2 border-b border-bor/60 bg-codeh/80 px-3 py-1.5 font-mono text-[11px] text-mu">
                  <Terminal size={12} className="text-ac" aria-hidden="true" />
                  <span className="font-semibold text-ac">In [{turn.index}]</span>
                  <span className="text-[10px] opacity-75">{promptLines} {promptLines === 1 ? 'line' : 'lines'}</span>
                  {turn.user.at != null && <span className="ml-auto text-[10px] tabular-nums">{formatMsgTime(turn.user.at)}</span>}
                </div>
                <div className="flex items-start gap-2.5 px-3 py-2.5">
                  <span aria-hidden="true" className="select-none pt-1 font-mono text-sm font-bold text-ac">❯</span>
                  <div className="min-w-0 flex-1">{renderMsg(turn.user, indexMap.get(turn.user.id) ?? 0)}</div>
                </div>
              </div>
            )}

            {turn.replies.length > 0 && (
              <div className={cx('relative pl-4 transition-colors before:absolute before:bottom-1 before:left-1.5 before:top-1 before:w-0.5 before:rounded-full', isLive ? 'before:animate-pulse before:bg-ac' : 'before:bg-bor hover:before:bg-ac/65')}>
                <div className="mb-1.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-mu">
                  <button
                    type="button"
                    onClick={() => setFolded((f) => ({ ...f, [turn.id]: !f[turn.id] }))}
                    aria-expanded={!isFolded}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-hov hover:text-tx"
                  >
                    {isFolded ? <ChevronRight size={12} /> : <ChevronDown size={12} className="text-ac" />}
                    <span className={cx('font-semibold', isLive ? 'text-ac' : 'text-tx')}>Out [{turn.index}]</span>
                  </button>
                  {isLive && <span className="rounded bg-ac/15 px-1.5 py-0.5 text-[10px] text-ac">running…</span>}
                  {!isLive && took > 0 && <span className="text-[10px] tabular-nums">{fmtDuration(took)}</span>}
                  {turn.replies[turn.replies.length - 1]?.by && (
                    <span className="truncate text-[10px] opacity-80">{turn.replies[turn.replies.length - 1].by}</span>
                  )}
                  {codeBlocks.length > 0 && (
                    <span className="ml-auto flex flex-wrap items-center gap-1">
                      {codeBlocks.slice(0, 4).map((b, bi) => (
                        <CopyCodePill key={`${turn.id}-code-${bi}`} lang={b.lang} code={b.code} />
                      ))}
                      {codeBlocks.length > 4 && <span className="text-[10px] text-mu">+{codeBlocks.length - 4}</span>}
                    </span>
                  )}
                </div>
                {!isFolded && (
                  <div className="space-y-3">
                    {turn.replies.map((reply) => (
                      <div key={reply.id}>{renderMsg(reply, indexMap.get(reply.id) ?? 0)}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </article>
        )
      })}
    </div>
  )
}

/* --------------------------------------------------------------------------
 * 3. EDITORIAL (Minimalist / Calm / Humanist)
 * Reading progress hairline, Focus dimming for older turns, epigraph prompts.
 * -------------------------------------------------------------------------- */
function EditorialView({ msgs, windowFrom, maxWidth, scrollProgress, renderMsg }: Omit<LayoutViewProps, 'layout' | 'busy' | 'bookmarkedIds'>) {
  const [focusMode, setFocusMode] = useState(true)
  const indexMap = useMemo(() => new Map(msgs.map((m, idx) => [m.id, idx])), [msgs])
  const turns = useMemo(() => pairTurns(msgs.slice(windowFrom)), [msgs, windowFrom])

  return (
    <>
      <div aria-hidden="true" className="sticky top-0 z-20 h-0.5 w-full bg-bor/30">
        <div className="h-full bg-ac/75 transition-[width] duration-150" style={{ width: `${Math.round(Math.max(0, Math.min(1, scrollProgress)) * 100)}%` }} />
      </div>
      <div className="mx-auto flex w-full flex-col" style={{ maxWidth: Math.min(maxWidth, 720), padding: 'var(--ui-chat-pad-y) var(--ui-chat-pad-x)' }}>
        <div className="mb-6 flex items-center justify-end">
          <button
            type="button"
            onClick={() => setFocusMode((v) => !v)}
            aria-pressed={focusMode}
            title="Softly dim earlier exchanges until you hover them"
            className={cx(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors',
              focusMode ? 'border-ac/40 bg-ac/10 text-ac' : 'border-bor bg-surf/60 text-mu hover:text-tx',
            )}
          >
            {focusMode ? <Eye size={12} /> : <EyeOff size={12} />}
            <span>{focusMode ? 'Focus reading' : 'All bright'}</span>
          </button>
        </div>

        <div className="space-y-12">
          {turns.map((turn, idx) => {
            const isLatest = idx === turns.length - 1
            const dimmed = focusMode && !isLatest
            return (
              <article
                key={turn.id}
                className={cx(
                  'space-y-6 transition-opacity duration-300',
                  dimmed && 'opacity-40 hover:opacity-100 focus-within:opacity-100',
                )}
              >
                {idx > 0 && (
                  <div aria-hidden="true" className="flex items-center justify-center gap-3 pb-2 text-xs tracking-[0.4em] text-mu/60">
                    <span className="h-px w-12 bg-bor/70" />
                    <span>· · ·</span>
                    <span className="h-px w-12 bg-bor/70" />
                  </div>
                )}
                {turn.user && (
                  <header className="editorial-epigraph border-l-2 border-ac/45 pl-4">
                    <div className="mb-1.5 flex items-center gap-2 text-[11px] uppercase tracking-[0.18em] text-mu">
                      <span>{pad2(turn.index)}</span>
                      {turn.user.at != null && <span>· {formatMsgTime(turn.user.at)}</span>}
                    </div>
                    {renderMsg(turn.user, indexMap.get(turn.user.id) ?? 0)}
                  </header>
                )}
                <div className="space-y-4">
                  {turn.replies.map((reply) => (
                    <div key={reply.id}>{renderMsg(reply, indexMap.get(reply.id) ?? 0)}</div>
                  ))}
                </div>
              </article>
            )
          })}
        </div>
      </div>
    </>
  )
}

/* --------------------------------------------------------------------------
 * 4. STAGE / SPLIT (Spatial Master-Detail)
 * Left interactive Prompt Map + Right Spotlight / Synced Reading Stage.
 * -------------------------------------------------------------------------- */
function SplitStageView({ msgs, windowFrom, busy, maxWidth, renderMsg }: Omit<LayoutViewProps, 'layout' | 'bookmarkedIds' | 'scrollProgress'>) {
  const indexMap = useMemo(() => new Map(msgs.map((m, idx) => [m.id, idx])), [msgs])
  const turns = useMemo(() => pairTurns(msgs.slice(windowFrom)), [msgs, windowFrom])
  const [selectedId, setSelectedId] = useState<string>(() => turns[turns.length - 1]?.id ?? '')
  const [spotlight, setSpotlight] = useState(true)

  // Auto-follow newly added turns so sending a prompt immediately spotlights it.
  const latestId = turns[turns.length - 1]?.id ?? ''
  useEffect(() => {
    if (latestId) setSelectedId(latestId)
  }, [latestId])

  const activeIdx = Math.max(0, turns.findIndex((t) => t.id === selectedId))
  const activeTurn = turns[activeIdx] ?? turns[turns.length - 1]

  const selectTurn = (id: string) => {
    setSelectedId(id)
    if (!spotlight) {
      window.requestAnimationFrame(() => {
        document.getElementById(`stage-turn-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      })
    }
  }

  const visibleTurns = spotlight && activeTurn ? [activeTurn] : turns

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 md:flex-row" style={{ padding: 'var(--ui-chat-pad-y) var(--ui-chat-pad-x)' }}>
      {/* Prompt Map: horizontal pill strip on mobile, sticky rail on desktop */}
      <aside aria-label="Prompt map" className="shrink-0 md:sticky md:top-3 md:w-64 md:self-start lg:w-72">
        <div className="mb-2 hidden items-center justify-between px-1 md:flex">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-mu">
            <Layers size={13} className="text-ac" />
            Prompt map
          </span>
          <span className="font-mono text-[11px] text-mu">{turns.length}</span>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1 md:max-h-[65dvh] md:flex-col md:overflow-y-auto md:pr-1">
          {turns.map((turn, idx) => {
            const active = activeTurn?.id === turn.id
            const isLive = busy && idx === turns.length - 1
            const hasCode = extractCodeFences(turnText(turn)).length > 0
            return (
              <button
                key={turn.id}
                type="button"
                onClick={() => selectTurn(turn.id)}
                aria-current={active ? 'true' : undefined}
                className={cx(
                  'group flex shrink-0 flex-col gap-1 rounded-xl border px-3 py-2 text-left transition-all md:w-full',
                  active
                    ? 'border-ac bg-ac/10 ring-1 ring-ac/35'
                    : 'border-bor/80 bg-surf/50 hover:border-mu/50 hover:bg-hov/60',
                )}
              >
                <span className="flex items-center justify-between gap-2 font-mono text-[10px] text-mu">
                  <span className={cx('font-semibold', active && 'text-ac')}>Turn {pad2(turn.index)}</span>
                  <span className="flex items-center gap-1">
                    {hasCode && <Code2 size={10} className="text-ac" />}
                    {isLive && <span className="size-1.5 animate-pulse rounded-full bg-ac" />}
                    {turn.user?.at != null && <span>{formatMsgTime(turn.user.at)}</span>}
                  </span>
                </span>
                <span className="max-w-[180px] truncate text-xs font-medium text-tx md:max-w-none md:line-clamp-2 md:whitespace-normal">
                  {snippet(turn.user?.t ?? turnText(turn), 88)}
                </span>
              </button>
            )
          })}
        </div>
      </aside>

      {/* Main Reading Stage */}
      <div className="min-w-0 flex-1 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-bor bg-surf/60 px-3 py-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setSpotlight(true)}
              aria-pressed={spotlight}
              className={cx('rounded-md px-2.5 py-1 text-xs font-medium transition-colors', spotlight ? 'bg-ac text-acx' : 'text-mu hover:bg-hov hover:text-tx')}
            >
              Spotlight
            </button>
            <button
              type="button"
              onClick={() => setSpotlight(false)}
              aria-pressed={!spotlight}
              className={cx('rounded-md px-2.5 py-1 text-xs font-medium transition-colors', !spotlight ? 'bg-ac text-acx' : 'text-mu hover:bg-hov hover:text-tx')}
            >
              Full stream
            </button>
          </div>
          <div className="flex items-center gap-1.5 font-mono text-xs text-mu">
            <span>{activeIdx + 1} / {turns.length}</span>
            <button
              type="button"
              disabled={activeIdx <= 0}
              onClick={() => { const prev = turns[activeIdx - 1]; if (prev) selectTurn(prev.id) }}
              aria-label="Previous turn"
              className="grid size-7 place-items-center rounded-md border border-bor bg-bg text-tx transition-colors hover:bg-hov disabled:opacity-35"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              disabled={activeIdx >= turns.length - 1}
              onClick={() => { const next = turns[activeIdx + 1]; if (next) selectTurn(next.id) }}
              aria-label="Next turn"
              className="grid size-7 place-items-center rounded-md border border-bor bg-bg text-tx transition-colors hover:bg-hov disabled:opacity-35"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>

        <div className="mx-auto flex w-full flex-col gap-6" style={{ maxWidth }}>
          {visibleTurns.map((turn) => (
            <section
              key={turn.id}
              id={`stage-turn-${turn.id}`}
              className={cx(
                'space-y-4 rounded-2xl border p-4 transition-colors sm:p-5',
                activeTurn?.id === turn.id ? 'border-bor bg-surf/35 shadow-sm' : 'border-bor/55 bg-bg',
              )}
            >
              {turn.user && (
                <div className="border-b border-bor/60 pb-3">
                  <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-ac">Prompt #{pad2(turn.index)}</div>
                  {renderMsg(turn.user, indexMap.get(turn.user.id) ?? 0)}
                </div>
              )}
              <div className="space-y-4">
                {turn.replies.map((reply) => (
                  <div key={reply.id}>{renderMsg(reply, indexMap.get(reply.id) ?? 0)}</div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}

/* --------------------------------------------------------------------------
 * 5. CHRONICLE / TIMELINE (Humanist / Expressive)
 * Vertical glowing spine with interactive milestone nodes & jump chips.
 * -------------------------------------------------------------------------- */
function TimelineView({ msgs, windowFrom, busy, maxWidth, renderMsg }: Omit<LayoutViewProps, 'layout' | 'bookmarkedIds' | 'scrollProgress'>) {
  const indexMap = useMemo(() => new Map(msgs.map((m, idx) => [m.id, idx])), [msgs])
  const turns = useMemo(() => pairTurns(msgs.slice(windowFrom)), [msgs, windowFrom])

  const jump = (id: string) => {
    document.getElementById(`chronicle-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  return (
    <div className="mx-auto flex w-full flex-col gap-5" style={{ maxWidth: Math.max(maxWidth, 780), padding: 'var(--ui-chat-pad-y) var(--ui-chat-pad-x)' }}>
      {turns.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 pr-1 text-xs font-medium text-mu">
            <Sparkles size={12} className="text-ac" />
            Milestones
          </span>
          {turns.map((turn) => (
            <button
              key={turn.id}
              type="button"
              onClick={() => jump(turn.id)}
              title={snippet(turn.user?.t ?? turnText(turn), 80)}
              className="rounded-full border border-bor bg-surf/60 px-2.5 py-0.5 font-mono text-[11px] text-mu transition-colors hover:border-ac/50 hover:bg-ac/10 hover:text-ac"
            >
              #{pad2(turn.index)}
            </button>
          ))}
        </div>
      )}

      <div className="relative space-y-8 pl-7 sm:pl-9">
        {/* Continuous vertical spine */}
        <div aria-hidden="true" className="chronicle-spine pointer-events-none absolute bottom-3 left-2.5 top-3 w-0.5 rounded-full sm:left-3.5" />

        {turns.map((turn, idx) => {
          const isLive = busy && idx === turns.length - 1
          return (
            <section key={turn.id} id={`chronicle-${turn.id}`} className="space-y-3">
              {turn.user && (
                <div className="relative">
                  <span aria-hidden="true" className="absolute -left-[23px] top-3 size-3 rounded-full bg-ac ring-4 ring-bg sm:-left-[27px]" />
                  <div className="rounded-2xl border border-bor/80 bg-hov/55 px-4 py-3 transition-colors hover:border-ac/45">
                    <div className="mb-1 flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider text-mu">
                      <span className="text-ac">Moment {pad2(turn.index)}</span>
                      {turn.user.at != null && <span>{formatMsgTime(turn.user.at)}</span>}
                    </div>
                    {renderMsg(turn.user, indexMap.get(turn.user.id) ?? 0)}
                  </div>
                </div>
              )}

              {turn.replies.map((reply) => (
                <div key={reply.id} className="relative">
                  <span
                    aria-hidden="true"
                    className={cx(
                      'absolute -left-[23px] top-4 size-3 rounded-full border-2 border-ac bg-bg ring-4 ring-bg sm:-left-[27px]',
                      isLive && 'animate-pulse bg-ac/40',
                    )}
                  />
                  <div className={cx('rounded-2xl border bg-surf/55 px-4 py-3.5 shadow-sm transition-all hover:border-ac/35', isLive ? 'border-ac/50' : 'border-bor/80')}>
                    {renderMsg(reply, indexMap.get(reply.id) ?? 0)}
                  </div>
                </div>
              ))}
            </section>
          )
        })}
      </div>
    </div>
  )
}

export function ChatLayoutView(props: LayoutViewProps) {
  switch (props.layout) {
    case 'ledger':
      return <LedgerView {...props} />
    case 'repl':
      return <ReplView {...props} />
    case 'editorial':
      return <EditorialView {...props} />
    case 'split':
      return <SplitStageView {...props} />
    case 'timeline':
      return <TimelineView {...props} />
  }
}
