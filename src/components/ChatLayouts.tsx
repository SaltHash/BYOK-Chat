import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Bookmark, Check, ChevronDown, FolderGit2, GitMerge, ListTree, MessageSquare, Pencil, Pin, RefreshCw, Search, Sparkles, X } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useS, modelNameOf, type Msg } from '../store'
import { pairTurns, type ChatTurn } from '../style'
import {
  EMPTY_THOUGHT_TREE,
  layoutTreeMap,
  mergeThoughtGroups,
  moveTurnToGroup,
  reconcileTreeWithTurns,
  renameThoughtGroup,
  subtreeTurnIds,
  type ThoughtGroup,
  type ThoughtTree,
} from '../thoughtTree'
import { cx } from './ui'

const snippet = (text: string, max = 90) => {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max)}…` : clean
}

const turnReplyText = (turn: ChatTurn<Msg>) => turn.replies.map((r) => r.toolFinal ?? r.t).join(' ')
const turnBookmarked = (turn: ChatTurn<Msg>, ids: Set<string>) =>
  (!!turn.user && ids.has(turn.user.id)) || turn.replies.some((r) => ids.has(r.id))

/** A layout-owned structure rail. On desktop a generous 40px hover lane along
 *  the left edge expands it smoothly into view; keyboard focus does the same.
 *  On narrow screens it sits above the transcript as a short strip. */
function HoverRail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="group/lrail relative z-30 flex shrink-0 flex-col md:absolute md:inset-y-0 md:left-0 md:z-30 md:w-10 md:flex-row">
      <div aria-hidden="true" className="hidden w-10 shrink-0 md:relative md:block">
        <span className="absolute left-0 top-1/2 h-10 w-1 -translate-y-1/2 rounded-r-full bg-ac/50 transition-all duration-300 group-hover/lrail:h-16 group-hover/lrail:bg-ac" />
      </div>
      <aside
        aria-label={label}
        className="flex max-h-64 shrink-0 flex-col border-b border-bor bg-side/40 md:absolute md:inset-y-0 md:left-0 md:max-h-none md:min-h-0 md:w-72 md:origin-left md:border-b-0 md:border-r md:bg-side/95 md:opacity-0 md:shadow-2xl md:backdrop-blur-md md:pointer-events-none md:transition-[transform,opacity] md:duration-300 md:ease-out md:-translate-x-full md:scale-[0.97] md:group-hover/lrail:pointer-events-auto md:group-hover/lrail:translate-x-0 md:group-hover/lrail:scale-100 md:group-hover/lrail:opacity-100 md:focus-within:pointer-events-auto md:focus-within:translate-x-0 md:focus-within:scale-100 md:focus-within:opacity-100"
      >
        <RailChatSwitcher />
        {children}
      </aside>
    </div>
  )
}

/** Compact chat picker shared by the non-classic layout rails. */
function RailChatSwitcher() {
  const { chats, chat } = useS(useShallow((st) => ({ chats: st.chats, chat: st.chat })))
  const [open, setOpen] = useState(false)
  const current = chats.find((c) => c.id === chat)
  const list = useMemo(() => {
    const active = chats.filter((c) => !c.archived)
    return [...active.filter((c) => c.pin), ...active.filter((c) => !c.pin)]
  }, [chats])
  return (
    <div className="shrink-0 border-b border-bor/70">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title="Switch chat"
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-hov/50"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <MessageSquare size={13} className="shrink-0 text-ac" aria-hidden="true" />
          <span className="truncate font-medium text-tx">{current?.title || 'New chat'}</span>
        </span>
        <ChevronDown size={13} className={cx('shrink-0 text-mu transition-transform duration-200', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && (
        <div className="max-h-48 space-y-0.5 overflow-y-auto border-t border-bor/60 bg-bg/50 p-1.5">
          {list.length === 0 ? (
            <p className="px-2 py-2 text-[11px] text-mu">No chats yet.</p>
          ) : list.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => { useS.getState().patch({ chat: c.id, activeProject: '' }); setOpen(false) }}
              aria-current={c.id === chat ? 'page' : undefined}
              className={cx(
                'flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[11px] transition-colors',
                c.id === chat ? 'bg-ac/12 font-medium text-ac' : 'text-tx/85 hover:bg-hov/60 hover:text-tx',
              )}
            >
              {c.pin && <Pin size={10} className="shrink-0 text-ac" aria-hidden="true" />}
              <span className="truncate">{c.title || 'New chat'}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/* --------------------------------------------------------------------------
 * 1. EDITORIAL — Quiet document canvas with click-to-focus reading
 * -------------------------------------------------------------------------- */
export function EditorialTranscript({
  msgs,
  windowFrom,
  maxWidth,
  focusMode,
  renderMsg,
}: {
  msgs: Msg[]
  windowFrom: number
  maxWidth: number
  focusMode: boolean
  renderMsg: (m: Msg, indexInMsgs: number) => ReactNode
}) {
  const indexMap = useMemo(() => new Map(msgs.map((m, idx) => [m.id, idx])), [msgs])
  const turns = useMemo(() => pairTurns(msgs.slice(windowFrom)), [msgs, windowFrom])
  const latestId = turns[turns.length - 1]?.id ?? ''
  const [focusedId, setFocusedId] = useState(latestId)

  useEffect(() => {
    if (latestId) setFocusedId(latestId)
  }, [latestId])

  return (
    <div
      className="mx-auto flex w-full flex-col space-y-10"
      style={{ maxWidth: Math.min(maxWidth, 700), padding: 'var(--ui-chat-pad-y) var(--ui-chat-pad-x)' }}
    >
      {turns.map((turn, idx) => {
        const isFocused = turn.id === focusedId || (!focusedId && idx === turns.length - 1)
        const dimmed = focusMode && !isFocused
        return (
          <article
            key={turn.id}
            onClick={() => { if (dimmed) setFocusedId(turn.id) }}
            className={cx(
              'space-y-5 transition-opacity duration-300',
              idx > 0 && 'border-t border-bor/55 pt-10',
              dimmed && 'cursor-pointer opacity-35 hover:opacity-100 focus-within:opacity-100',
            )}
          >
            {turn.user && (
              <div className="editorial-prompt border-l-2 border-ac/50 pl-4">
                {renderMsg(turn.user, indexMap.get(turn.user.id) ?? 0)}
              </div>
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
  )
}

/* --------------------------------------------------------------------------
 * 2. STAGE — Full-height docked exchange index + reading stage
 * -------------------------------------------------------------------------- */
export function StageRail({
  turns,
  activeId,
  onSelect,
  busy,
  bookmarkedIds,
}: {
  turns: ChatTurn<Msg>[]
  activeId: string
  onSelect: (id: string) => void
  busy: boolean
  bookmarkedIds: Set<string>
}) {
  const [query, setQuery] = useState('')
  const [savedOnly, setSavedOnly] = useState(false)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return turns.filter((turn) => {
      if (savedOnly && !turnBookmarked(turn, bookmarkedIds)) return false
      if (!q) return true
      const text = `${turn.user?.t ?? ''} ${turnReplyText(turn)}`.toLowerCase()
      return text.includes(q)
    })
  }, [turns, query, savedOnly, bookmarkedIds])

  return (
    <HoverRail label="Exchange index">
      <div className="flex items-center gap-1.5 border-b border-bor/70 p-2.5">
        <label className="relative flex min-w-0 flex-1 items-center">
          <Search size={13} className="pointer-events-none absolute left-2.5 text-mu" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter exchanges…"
            aria-label="Filter exchanges"
            className="h-8 w-full rounded-lg border border-bor/80 bg-bg/80 pl-8 pr-2 text-xs text-tx placeholder:text-mu focus:border-ac focus:outline-none"
          />
        </label>
        <button
          type="button"
          onClick={() => setSavedOnly((v) => !v)}
          aria-pressed={savedOnly}
          title="Show bookmarked exchanges only"
          className={cx(
            'grid size-8 shrink-0 place-items-center rounded-lg border transition-colors',
            savedOnly ? 'border-ac bg-ac/15 text-ac' : 'border-bor/80 bg-bg/70 text-mu hover:text-tx',
          )}
        >
          <Bookmark size={13} />
        </button>
      </div>

      <div className="flex gap-1.5 overflow-x-auto p-2 md:min-h-0 md:flex-1 md:flex-col md:overflow-y-auto">
        {filtered.length === 0 ? (
          <p className="px-2 py-4 text-center text-xs text-mu">
            {turns.length === 0 ? 'Exchanges appear here as you chat.' : 'No matching exchanges.'}
          </p>
        ) : (
          filtered.map((turn, idx) => {
            const active = turn.id === activeId
            const isLive = busy && idx === filtered.length - 1 && !query && !savedOnly
            const saved = turnBookmarked(turn, bookmarkedIds)
            const prompt = snippet(turn.user?.t ?? '', 84) || 'Untitled'
            const reply = snippet(turnReplyText(turn), 72)
            return (
              <button
                key={turn.id}
                type="button"
                onClick={() => onSelect(turn.id)}
                aria-current={active ? 'true' : undefined}
                className={cx(
                  'group flex w-56 shrink-0 flex-col gap-1 rounded-xl border px-3 py-2.5 text-left transition-colors md:w-full',
                  active
                    ? 'border-ac/70 bg-ac/10 text-tx'
                    : 'border-transparent bg-transparent text-tx/90 hover:border-bor/80 hover:bg-hov/60',
                )}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className={cx('line-clamp-2 text-xs font-medium leading-snug', active && 'text-ac')}>
                    {prompt}
                  </span>
                  <span className="mt-0.5 flex shrink-0 items-center gap-1">
                    {isLive && <span className="size-1.5 animate-pulse rounded-full bg-ac" />}
                    {saved && <Bookmark size={11} className="text-ac" />}
                  </span>
                </span>
                {reply && <span className="line-clamp-1 text-[11px] text-mu">{reply}</span>}
              </button>
            )
          })
        )}
      </div>
    </HoverRail>
  )
}

/** Editorial's compact exchange outline, shown on edge hover. */
export function EditorialRail({ turns, onSelect }: {
  turns: ChatTurn<Msg>[]
  onSelect: (messageId: string) => void
}) {
  return (
    <HoverRail label="Conversation outline">
      <div className="flex items-center justify-between border-b border-bor/70 px-3 py-2 text-xs font-semibold text-tx">
        <span className="inline-flex items-center gap-1.5"><ListTree size={13} className="shrink-0 text-ac" aria-hidden="true" /><span>Outline</span></span>
        <span className="font-mono text-[10px] font-normal tabular-nums text-mu">{turns.length}</span>
      </div>
      <ol className="flex gap-1 overflow-x-auto p-2 md:min-h-0 md:flex-1 md:flex-col md:gap-0.5 md:overflow-y-auto">
        {turns.length === 0 ? (
          <li className="px-2 py-3 text-xs text-mu">Exchanges appear here as you chat.</li>
        ) : turns.map((turn) => {
          const prompt = snippet(turn.user?.t ?? '', 64) || 'Untitled'
          return (
            <li key={turn.id} className="shrink-0">
              <button
                type="button"
                onClick={() => onSelect(turn.user?.id ?? turn.id)}
                title={prompt}
                className="flex w-48 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-tx/90 transition-colors hover:bg-hov/60 md:w-full"
              >
                <span className="shrink-0 font-mono text-[10px] tabular-nums text-mu">{turn.index}</span>
                <span className="min-w-0 flex-1 truncate">{prompt}</span>
                {turn.replies.length > 1 && (
                  <span className="shrink-0 font-mono text-[10px] tabular-nums text-mu">{turn.replies.length}</span>
                )}
              </button>
            </li>
          )
        })}
      </ol>
    </HoverRail>
  )
}

export function StageTranscript({
  msgs,
  turns,
  activeId,
  spotlight,
  maxWidth,
  renderMsg,
}: {
  msgs: Msg[]
  turns: ChatTurn<Msg>[]
  activeId: string
  spotlight: boolean
  maxWidth: number
  renderMsg: (m: Msg, indexInMsgs: number) => ReactNode
}) {
  const indexMap = useMemo(() => new Map(msgs.map((m, idx) => [m.id, idx])), [msgs])
  const activeTurn = turns.find((t) => t.id === activeId) ?? turns[turns.length - 1]
  const visible = spotlight && activeTurn ? [activeTurn] : turns

  return (
    <div
      className="mx-auto flex w-full flex-col gap-8"
      style={{ maxWidth, padding: 'var(--ui-chat-pad-y) var(--ui-chat-pad-x)' }}
    >
      {visible.map((turn) => (
        <section
          key={turn.id}
          id={`stage-turn-${turn.id}`}
          className={cx(
            'space-y-5',
            !spotlight && turn.id === activeTurn?.id && 'rounded-2xl border border-ac/35 bg-surf/35 p-4 sm:p-5',
            !spotlight && turn.id !== activeTurn?.id && 'border-b border-bor/55 pb-8',
          )}
        >
          {turn.user && (
            <div className="border-b border-bor/60 pb-4">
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
  )
}

/* --------------------------------------------------------------------------
 * 3. THOUGHT TREE — AI-organized branching categories + focused branch reader
 * -------------------------------------------------------------------------- */
export function useTreeHelperLabel(): string {
  const { eps, pls, treeEp, treeModel } = useS(useShallow((s) => ({
    eps: s.eps, pls: s.pls, treeEp: s.prefs.treeEp ?? '', treeModel: s.prefs.treeModel ?? '',
  })))
  if (!treeEp) return 'Auto model'
  if (treeEp === '__pl__') {
    const pl = pls.find((p) => p.id === treeModel)
    return pl ? pl.name : 'Auto model'
  }
  const ep = eps.find((e) => e.id === treeEp)
  if (!ep) return 'Auto model'
  return modelNameOf(ep, treeModel || ep.model)
}

export function ThoughtTreeRail({
  chatId,
  turns,
  tree,
  organizing,
  selectedGroupId,
  onSelectGroup,
  onOrganize,
  onOpenSettings,
}: {
  chatId: string
  turns: ChatTurn<Msg>[]
  tree: ThoughtTree | undefined
  organizing: boolean
  selectedGroupId: string | null
  onSelectGroup: (groupId: string | null) => void
  onOrganize: (reorganizeAll?: boolean) => void
  onOpenSettings: () => void
}) {
  const updateThoughtTree = useS((s) => s.updateThoughtTree)
  const helperLabel = useTreeHelperLabel()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editVal, setEditVal] = useState('')
  const [mergingId, setMergingId] = useState<string | null>(null)

  const liveIds = useMemo(() => turns.map((t) => t.id), [turns])
  const { tree: cleanTree, unorganized } = useMemo(() => reconcileTreeWithTurns(tree, liveIds), [tree, liveIds])
  const map = useMemo(() => layoutTreeMap(cleanTree.groups), [cleanTree.groups])
  const nodeById = useMemo(() => new Map(map.nodes.map((n) => [n.id, n])), [map.nodes])
  const groupsById = useMemo(() => new Map(cleanTree.groups.map((g) => [g.id, g])), [cleanTree.groups])
  const countByGroup = useMemo(() => {
    const out = new Map<string, number>()
    for (const g of cleanTree.groups) out.set(g.id, subtreeTurnIds(cleanTree.groups, g.id).size)
    return out
  }, [cleanTree.groups])
  const selected = selectedGroupId ? groupsById.get(selectedGroupId) : undefined
  const selectedPath = useMemo(() => {
    const out = new Set<string>()
    let cur = selected
    while (cur && !out.has(cur.id)) {
      out.add(cur.id)
      cur = cur.parentId ? groupsById.get(cur.parentId) : undefined
    }
    return out
  }, [selected, groupsById])
  const mergeTargets = selected ? cleanTree.groups.filter((g) => g.id !== selected.id) : []

  const commitRename = (groupId: string) => {
    const trimmed = editVal.trim()
    if (trimmed) updateThoughtTree(chatId, (cur) => renameThoughtGroup(cur, groupId, trimmed))
    setEditingId(null)
  }

  return (
    <HoverRail label="Thought tree">
      <div className="flex items-center justify-between gap-2 border-b border-bor/70 px-3 py-2.5">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-tx">
          <FolderGit2 size={14} className="shrink-0 text-ac" aria-hidden="true" />
          <span className="truncate">Thoughts</span>
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenSettings}
            title="Choose Thought Tree helper model"
            className="max-w-[120px] truncate rounded-md border border-bor/80 bg-bg/70 px-2 py-0.5 text-[10px] text-mu transition-colors hover:border-ac/50 hover:text-tx"
          >
            {helperLabel}
          </button>
          <button
            type="button"
            disabled={organizing || turns.length === 0}
            onClick={() => onOrganize(true)}
            title="Re-organize and merge branches with helper model"
            aria-label="Re-organize thought tree"
            className="grid size-6 place-items-center rounded-md border border-bor/80 bg-bg/70 text-mu transition-colors hover:border-ac/50 hover:text-ac disabled:opacity-40"
          >
            <RefreshCw size={11} className={cx(organizing && 'animate-spin text-ac')} />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 border-b border-bor/55 px-2 py-1.5">
        <button
          type="button"
          onClick={() => onSelectGroup(null)}
          className={cx(
            'flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[11px] font-medium transition-colors',
            selectedGroupId === null ? 'bg-ac/12 text-ac' : 'text-mu hover:bg-hov/60 hover:text-tx',
          )}
        >
          <span>All thoughts</span>
          <span className="font-mono text-[10px] tabular-nums">{turns.length}</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-2">
        {map.nodes.length === 0 ? (
          <p className="px-2 py-3 text-xs leading-relaxed text-mu">
            As you chat, {helperLabel.toLowerCase()} groups exchanges into a branching map with short one or two word titles.
          </p>
        ) : (
          <div className="relative mx-auto" style={{ width: map.width, height: map.height }}>
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0" width={map.width} height={map.height} viewBox={`0 0 ${map.width} ${map.height}`}>
              <g fill="none" stroke="currentColor" strokeWidth={0.8} className="text-bor/45">
                {map.rings.map((radius) => (
                  <circle key={radius} cx={map.center.x} cy={map.center.y} r={radius} strokeDasharray="2 4" />
                ))}
                <circle cx={map.center.x} cy={map.center.y} r={24} className="text-ac/25" />
              </g>
              <g fill="none" stroke="currentColor" strokeWidth={1}>
                {map.nodes.filter((node) => !node.parentId).map((node) => (
                  <line
                    key={`hub-${node.id}`}
                    x1={map.center.x}
                    y1={map.center.y}
                    x2={node.x}
                    y2={node.y}
                    className={cx(selectedPath.has(node.id) ? 'text-ac' : 'text-bor')}
                  />
                ))}
                {map.edges.map((edge) => {
                  const from = nodeById.get(edge.from)
                  const to = nodeById.get(edge.to)
                  if (!from || !to) return null
                  const active = selectedPath.has(from.id) && selectedPath.has(to.id)
                  return (
                    <line
                      key={`${edge.from}->${edge.to}`}
                      x1={from.x}
                      y1={from.y}
                      x2={to.x}
                      y2={to.y}
                      className={cx(active ? 'text-ac' : 'text-bor')}
                    />
                  )
                })}
              </g>
              {map.nodes.map((node) => {
                const group = groupsById.get(node.id)
                if (!group) return null
                const active = selectedGroupId === group.id
                const label = group.title.length > 20 ? `${group.title.slice(0, 19)}…` : group.title
                const labelY = node.y + (Math.sin(node.angle) > 0.55 ? -12 : 15)
                return (
                  <text
                    key={`label-${node.id}`}
                    x={node.x}
                    y={labelY}
                    textAnchor="middle"
                    fontSize={9.5}
                    fontWeight={active ? 600 : 500}
                    className="pointer-events-none select-none"
                    style={{ fill: active ? 'var(--ac)' : 'var(--mu)' }}
                  >
                    {label}
                  </text>
                )
              })}
            </svg>
            <button
              type="button"
              onClick={() => onSelectGroup(null)}
              aria-pressed={selectedGroupId === null}
              aria-label="All thoughts"
              title="All thoughts"
              style={{ left: map.center.x - 20, top: map.center.y - 20, width: 40, height: 40, ...(selectedGroupId === null ? { boxShadow: '0 0 0 4px color-mix(in srgb, var(--ac) 20%, transparent)' } : undefined) }}
              className={cx(
                'absolute grid place-items-center rounded-full border bg-surf shadow-md transition-[transform,border-color,color,box-shadow] duration-200 hover:scale-105',
                selectedGroupId === null ? 'border-ac text-ac' : 'border-bor text-mu hover:border-ac/60 hover:text-tx',
              )}
            >
              <FolderGit2 size={16} aria-hidden="true" />
            </button>
            {map.nodes.map((node) => {
              const group = groupsById.get(node.id)
              if (!group) return null
              const active = selectedGroupId === group.id
              const count = countByGroup.get(group.id) ?? 0
              const dot = (active ? 6.5 : Math.min(5.5, 3.5 + Math.log2(count + 1))) * 2
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => { onSelectGroup(active ? null : group.id); setMergingId(null); setEditingId(null) }}
                  aria-pressed={active}
                  aria-label={`${group.title}, ${count} exchange${count === 1 ? '' : 's'}`}
                  title={`${group.title}${group.summary ? ` · ${group.summary}` : ''} · ${count} exchange${count === 1 ? '' : 's'}`}
                  style={{ left: node.x - 18, top: node.y - 18, width: 36, height: 36 }}
                  className="group/node absolute grid place-items-center rounded-full focus-visible:outline-none"
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: dot,
                      height: dot,
                      ...(active ? { boxShadow: '0 0 0 2px var(--bg), 0 0 0 4px var(--ac), 0 0 16px color-mix(in srgb, var(--ac) 45%, transparent)' } : undefined),
                    }}
                    className={cx(
                      'rounded-full transition-[transform,background-color,box-shadow] duration-200 ease-out group-hover/node:scale-150 group-focus-visible/node:scale-150',
                      active ? 'bg-ac' : 'bg-mu/65 group-hover/node:bg-tx',
                    )}
                  />
                </button>
              )
            })}
          </div>
        )}
      </div>

      {selected && (
        <div className="border-t border-bor/65 px-2.5 py-2 text-[11px]">
          {editingId === selected.id ? (
            <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); commitRename(selected.id) }}>
              <input
                autoFocus
                value={editVal}
                onChange={(e) => setEditVal(e.target.value)}
                onBlur={() => commitRename(selected.id)}
                onKeyDown={(e) => { if (e.key === 'Escape') setEditingId(null) }}
                aria-label="Rename branch"
                className="min-w-0 flex-1 rounded border border-ac bg-bg px-1.5 py-0.5 text-xs text-tx focus:outline-none"
              />
              <button type="submit" aria-label="Save name" className="text-ac"><Check size={12} /></button>
            </form>
          ) : (
            <div className="flex items-center gap-1">
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-tx">{selected.title}</span>
              <button
                type="button"
                title="Rename branch"
                aria-label={`Rename ${selected.title}`}
                onClick={() => { setEditingId(selected.id); setEditVal(selected.title); setMergingId(null) }}
                className="grid size-5 shrink-0 place-items-center rounded text-mu hover:bg-hov hover:text-tx"
              >
                <Pencil size={11} />
              </button>
              {mergeTargets.length > 0 && (
                <button
                  type="button"
                  title="Merge into another branch"
                  aria-label={`Merge ${selected.title}`}
                  onClick={() => setMergingId(mergingId === selected.id ? null : selected.id)}
                  className={cx('grid size-5 shrink-0 place-items-center rounded text-mu hover:bg-hov hover:text-tx', mergingId === selected.id && 'text-ac')}
                >
                  <GitMerge size={11} />
                </button>
              )}
            </div>
          )}
          {mergingId === selected.id && mergeTargets.length > 0 && (
            <div className="mt-1.5 flex items-center gap-1 rounded-lg border border-bor bg-bg p-1.5 text-[11px]">
              <select
                aria-label={`Merge ${selected.title} into`}
                defaultValue=""
                onChange={(e) => {
                  const targetId = e.target.value
                  if (!targetId) return
                  updateThoughtTree(chatId, (cur) => mergeThoughtGroups(cur, selected.id, targetId))
                  onSelectGroup(targetId)
                  setMergingId(null)
                }}
                className="min-w-0 flex-1 bg-transparent text-xs text-tx focus:outline-none"
              >
                <option value="" disabled>Merge into…</option>
                {mergeTargets.map((t) => (
                  <option key={t.id} value={t.id}>{t.title}</option>
                ))}
              </select>
              <button type="button" onClick={() => setMergingId(null)} aria-label="Cancel merge" className="text-mu hover:text-tx"><X size={12} /></button>
            </div>
          )}
        </div>
      )}

      {unorganized.length > 0 && (
        <div className="flex items-center justify-between gap-2 border-t border-bor/65 px-3 py-2 text-[11px] text-mu">
          <span>{unorganized.length} unfiled</span>
          <button
            type="button"
            disabled={organizing}
            onClick={() => onOrganize(false)}
            className="inline-flex items-center gap-1 font-medium text-ac hover:underline disabled:opacity-40"
          >
            <Sparkles size={11} />
            <span>{organizing ? 'Filing…' : 'Organize'}</span>
          </button>
        </div>
      )}

      {(organizing || cleanTree.lastAction) && (
        <div className="border-t border-bor/65 px-3 py-2 text-[11px] text-mu">
          <span className="block truncate">
            {organizing ? 'Organizing thoughts…' : cleanTree.lastAction}
          </span>
        </div>
      )}
    </HoverRail>
  )
}

export function ThoughtTreeTranscript({
  chatId,
  msgs,
  turns,
  tree,
  selectedGroupId,
  onClearGroup,
  maxWidth,
  renderMsg,
}: {
  chatId: string
  msgs: Msg[]
  turns: ChatTurn<Msg>[]
  tree: ThoughtTree | undefined
  selectedGroupId: string | null
  onClearGroup: () => void
  maxWidth: number
  renderMsg: (m: Msg, indexInMsgs: number) => ReactNode
}) {
  const updateThoughtTree = useS((s) => s.updateThoughtTree)
  const indexMap = useMemo(() => new Map(msgs.map((m, idx) => [m.id, idx])), [msgs])
  const groups = tree?.groups ?? EMPTY_THOUGHT_TREE.groups
  const activeGroup = selectedGroupId ? groups.find((g) => g.id === selectedGroupId) : undefined

  const visibleTurns = useMemo(() => {
    if (!activeGroup) return turns
    const allowed = subtreeTurnIds(groups, activeGroup.id)
    return turns.filter((t) => allowed.has(t.id))
  }, [turns, groups, activeGroup])

  const groupByTurn = useMemo(() => {
    const map = new Map<string, ThoughtGroup>()
    for (const g of groups) {
      for (const tid of g.turnIds) map.set(tid, g)
    }
    return map
  }, [groups])

  return (
    <div
      className="mx-auto flex w-full flex-col gap-6"
      style={{ maxWidth, padding: 'var(--ui-chat-pad-y) var(--ui-chat-pad-x)' }}
    >
      {activeGroup && (
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-bor/70 pb-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-tx">{activeGroup.title}</h2>
            {activeGroup.summary && <p className="mt-0.5 text-xs text-mu">{activeGroup.summary}</p>}
          </div>
          <button
            type="button"
            onClick={onClearGroup}
            className="rounded-md border border-bor px-2.5 py-1 text-xs text-mu transition-colors hover:border-ac/50 hover:text-tx"
          >
            All thoughts
          </button>
        </div>
      )}

      {visibleTurns.length === 0 ? (
        <p className="py-8 text-center text-sm text-mu">No exchanges in this branch yet.</p>
      ) : (
        visibleTurns.map((turn, idx) => {
          const curGroup = groupByTurn.get(turn.id)
          return (
            <section
              key={turn.id}
              className={cx('group/turn space-y-4', idx > 0 && 'border-t border-bor/55 pt-6')}
            >
              {groups.length > 1 && (
                <div className="flex justify-end opacity-0 transition-opacity group-hover/turn:opacity-100 focus-within:opacity-100">
                  <select
                    aria-label="Move exchange to branch"
                    value={curGroup?.id ?? ''}
                    onChange={(e) => {
                      const nextId = e.target.value
                      if (nextId) updateThoughtTree(chatId, (cur) => moveTurnToGroup(cur, turn.id, nextId))
                    }}
                    className="rounded-md border border-bor/80 bg-surf/80 px-2 py-0.5 text-[11px] text-mu hover:border-ac/50 hover:text-tx focus:outline-none"
                  >
                    {!curGroup && <option value="" disabled>File in branch…</option>}
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>{g.title}</option>
                    ))}
                  </select>
                </div>
              )}
              {turn.user && <div>{renderMsg(turn.user, indexMap.get(turn.user.id) ?? 0)}</div>}
              <div className="space-y-4">
                {turn.replies.map((reply) => (
                  <div key={reply.id}>{renderMsg(reply, indexMap.get(reply.id) ?? 0)}</div>
                ))}
              </div>
            </section>
          )
        })
      )}
    </div>
  )
}
