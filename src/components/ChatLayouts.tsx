import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Bookmark, Check, ChevronDown, ChevronRight, FolderGit2, GitMerge, Pencil, RefreshCw, Search, Sparkles, X } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useS, modelNameOf, type Msg } from '../store'
import { pairTurns, type ChatTurn } from '../style'
import {
  EMPTY_THOUGHT_TREE,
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
    <aside
      aria-label="Exchange index"
      className="flex shrink-0 flex-col border-b border-bor bg-side/45 md:h-full md:w-72 md:border-b-0 md:border-r lg:w-80"
    >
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
    </aside>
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
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editVal, setEditVal] = useState('')
  const [mergingId, setMergingId] = useState<string | null>(null)

  const liveIds = useMemo(() => turns.map((t) => t.id), [turns])
  const { tree: cleanTree, unorganized } = useMemo(() => reconcileTreeWithTurns(tree, liveIds), [tree, liveIds])

  const childrenOf = useMemo(() => {
    const map = new Map<string | null, ThoughtGroup[]>()
    for (const g of cleanTree.groups) {
      const list = map.get(g.parentId) ?? []
      list.push(g)
      map.set(g.parentId, list)
    }
    return map
  }, [cleanTree.groups])

  const commitRename = (groupId: string) => {
    const trimmed = editVal.trim()
    if (trimmed) updateThoughtTree(chatId, (cur) => renameThoughtGroup(cur, groupId, trimmed))
    setEditingId(null)
  }

  const renderBranch = (group: ThoughtGroup, depth: number): ReactNode => {
    const kids = childrenOf.get(group.id) ?? []
    const isCollapsed = !!collapsed[group.id]
    const totalCount = subtreeTurnIds(cleanTree.groups, group.id).size
    const active = selectedGroupId === group.id
    const isEditing = editingId === group.id
    const isMerging = mergingId === group.id
    const mergeTargets = cleanTree.groups.filter((g) => g.id !== group.id)

    return (
      <div key={group.id} className={cx(depth > 0 && 'ml-3 border-l border-bor/70 pl-2')}>
        <div
          className={cx(
            'group/node flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs transition-colors',
            active ? 'bg-ac/12 text-ac' : 'text-tx/90 hover:bg-hov/60',
          )}
        >
          {kids.length > 0 ? (
            <button
              type="button"
              onClick={() => setCollapsed((c) => ({ ...c, [group.id]: !c[group.id] }))}
              aria-label={isCollapsed ? `Expand ${group.title}` : `Collapse ${group.title}`}
              className="grid size-4 shrink-0 place-items-center rounded text-mu hover:text-tx"
            >
              {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
            </button>
          ) : (
            <span aria-hidden="true" className={cx('mx-1 size-1.5 shrink-0 rounded-full', active ? 'bg-ac' : 'bg-mu/55')} />
          )}

          {isEditing ? (
            <form
              className="flex min-w-0 flex-1 items-center gap-1"
              onSubmit={(e) => { e.preventDefault(); commitRename(group.id) }}
            >
              <input
                autoFocus
                value={editVal}
                onChange={(e) => setEditVal(e.target.value)}
                onBlur={() => commitRename(group.id)}
                onKeyDown={(e) => { if (e.key === 'Escape') setEditingId(null) }}
                aria-label="Rename branch"
                className="min-w-0 flex-1 rounded border border-ac bg-bg px-1.5 py-0.5 text-xs text-tx focus:outline-none"
              />
              <button type="submit" aria-label="Save name" className="text-ac"><Check size={12} /></button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => onSelectGroup(group.id)}
              title={group.summary || group.title}
              className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
            >
              <span className="truncate font-medium">{group.title}</span>
              <span className="shrink-0 font-mono text-[10px] tabular-nums text-mu">{totalCount}</span>
            </button>
          )}

          {!isEditing && (
            <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/node:opacity-100 focus-within:opacity-100">
              <button
                type="button"
                title="Rename branch"
                aria-label={`Rename ${group.title}`}
                onClick={() => { setEditingId(group.id); setEditVal(group.title); setMergingId(null) }}
                className="grid size-5 place-items-center rounded text-mu hover:bg-bg hover:text-tx"
              >
                <Pencil size={11} />
              </button>
              {mergeTargets.length > 0 && (
                <button
                  type="button"
                  title="Merge into another branch"
                  aria-label={`Merge ${group.title}`}
                  onClick={() => setMergingId(isMerging ? null : group.id)}
                  className={cx('grid size-5 place-items-center rounded text-mu hover:bg-bg hover:text-tx', isMerging && 'text-ac')}
                >
                  <GitMerge size={11} />
                </button>
              )}
            </span>
          )}
        </div>

        {isMerging && mergeTargets.length > 0 && (
          <div className="my-1 ml-4 flex items-center gap-1 rounded-lg border border-bor bg-bg p-1.5 text-[11px]">
            <select
              aria-label={`Merge ${group.title} into`}
              defaultValue=""
              onChange={(e) => {
                const targetId = e.target.value
                if (!targetId) return
                updateThoughtTree(chatId, (cur) => mergeThoughtGroups(cur, group.id, targetId))
                if (selectedGroupId === group.id) onSelectGroup(targetId)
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

        {!isCollapsed && kids.length > 0 && (
          <div className="mt-0.5 space-y-0.5">
            {kids.map((child) => renderBranch(child, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  const roots = childrenOf.get(null) ?? []

  return (
    <aside
      aria-label="Thought tree"
      className="flex shrink-0 flex-col border-b border-bor bg-side/45 md:h-full md:w-72 md:border-b-0 md:border-r lg:w-80"
    >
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

      <div className="max-h-44 space-y-0.5 overflow-y-auto p-2 md:max-h-none md:min-h-0 md:flex-1">
        <button
          type="button"
          onClick={() => onSelectGroup(null)}
          className={cx(
            'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium transition-colors',
            selectedGroupId === null ? 'bg-ac/12 text-ac' : 'text-tx/90 hover:bg-hov/60',
          )}
        >
          <span>All thoughts</span>
          <span className="font-mono text-[10px] tabular-nums text-mu">{turns.length}</span>
        </button>

        {roots.length > 0 && <div className="my-1.5 border-t border-bor/55" />}

        {roots.map((g) => renderBranch(g, 0))}

        {unorganized.length > 0 && (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-dashed border-bor px-2.5 py-2 text-xs text-mu">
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

        {turns.length === 0 && (
          <p className="px-2 py-4 text-xs leading-relaxed text-mu">
            As you chat, {helperLabel.toLowerCase()} groups exchanges into branching categories and merges overlapping threads.
          </p>
        )}
      </div>

      {(organizing || cleanTree.lastAction) && (
        <div className="border-t border-bor/65 px-3 py-2 text-[11px] text-mu">
          <span className="block truncate">
            {organizing ? 'Organizing thoughts…' : cleanTree.lastAction}
          </span>
        </div>
      )}
    </aside>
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
