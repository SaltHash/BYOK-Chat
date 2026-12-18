import { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  LayoutGrid, Plus, Clock, X, Pin, Archive, ArchiveRestore, Trash2,
  Bookmark, Download, Folder, FolderPlus, Pencil, MoreVertical, Settings,
  Command, PanelRight, Palette, Columns2, LockKeyhole, ListChecks,
  Server, ListMusic, ScrollText, Terminal, Wrench, Sparkles, Hourglass,
  ArrowUpRight, MessageSquare, Check,
} from 'lucide-react'
import {
  useS, chatMd, dl, DARK_THEMES, LIGHT_THEMES, THEME_COLORS, themeKeyOf,
  themePatch, DEFAULT_LIBRARY_SHOW, featOn, type Chat, type FeatureId,
} from '../store'
import { searchChats } from '../recall'
import { sortChatsByActivity, sortProjectsByActivity } from '../projects'
import { useApprovals } from '../toolApprovals'
import { useQuestions } from '../questions'
import { bookmarkEntries } from '../bookmarks'
import { focusComposer, useResolvedMode, useShiftHeld } from '../hooks'
import { formatMsgTime } from '../time'
import { Btn, ContextMenu, Input, Item, SearchInput, cx, useMenuNav } from './ui'
import { ContextMeter } from './ContextMeter'
import { ChatActionsMenu, TemporaryFlair } from './Header'
import { ProjectModal } from './ProjectModal'

function formatLeft(expiresAt?: number, now = Date.now()): string {
  if (!expiresAt) return 'until leave'
  const ms = Math.max(0, expiresAt - now)
  if (ms < 60_000) return '<1m'
  if (ms < 3_600_000) return `${Math.ceil(ms / 60_000)}m`
  return `${Math.ceil(ms / 3_600_000)}h`
}

function previewText(c: Chat): string {
  for (let i = c.msgs.length - 1; i >= 0; i--) {
    const m = c.msgs[i]
    const raw = (m.r === 'assistant' ? (m.toolFinal ?? m.t) : m.t)
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[*_`~#]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (raw) return raw.slice(0, 140)
  }
  return 'No messages yet'
}

function lastAt(c: Chat): number {
  let max = 0
  for (const m of c.msgs) if (m.at && m.at > max) max = m.at
  return max
}

type DeckFilter = 'all' | 'needs' | 'pinned' | 'temp' | 'projects' | 'bookmarks' | 'archived'

export function FolioBar({
  deckOpen,
  toggleDeck,
  cfg,
  pal,
  title,
}: {
  deckOpen: boolean
  toggleDeck: () => void
  cfg: (t: string) => void
  pal: () => void
  title: string
}) {
  const s = useS(useShallow((st) => ({
    chats: st.chats,
    chat: st.chat,
    busyChats: st.busyChats,
    doneChats: st.doneChats,
    widgets: st.widgets,
    rail: st.rail,
    features: st.features,
    prefs: st.prefs,
    newChatPending: st.newChatPending,
    patch: st.patch,
    newChat: st.newChat,
  })))
  const approvals = useApprovals((q) => q.queue)
  const questions = useQuestions((q) => q.queue)

  const curTemporary = useS((st) => {
    const c = st.chats.find((x) => x.id === st.chat)
    return c?.temporary === true || (st.chat === '' && st.newChatPending === 'temporary')
  })
  const tempExpiresAt = useS((st) => {
    const c = st.chats.find((x) => x.id === st.chat)
    return c?.temporary ? c.expiresAt : undefined
  })

  const waitingIds = useMemo(
    () => new Set([...approvals.map((a) => a.chatId), ...questions.map((x) => x.chatId)]),
    [approvals, questions],
  )
  const liveCount = useMemo(() => s.chats.filter((c) => !c.archived).length, [s.chats])

  // Top tab strip prioritizes the active chat, waiting/live threads, pinned chats, then recents.
  const tabs = useMemo(() => {
    const eligible = s.chats.filter((c) => !c.archived)
    const rank = (c: Chat) => {
      if (c.id === s.chat) return 0
      if (waitingIds.has(c.id)) return 1
      if (s.busyChats?.[c.id]) return 2
      if (s.doneChats?.[c.id]) return 3
      if (c.pin) return 4
      return 5
    }
    return [...eligible]
      .sort((a, b) => rank(a) - rank(b) || lastAt(b) - lastAt(a))
      .slice(0, 7)
  }, [s.chats, s.chat, s.busyChats, s.doneChats, waitingIds])

  const anyW = featOn({ features: s.features }, 'widgets') && Object.values(s.widgets).some(Boolean)

  return (
    <header
      aria-label="Folio workspace bar"
      className="folio-bar z-20 flex h-14 shrink-0 items-center gap-2 border-b border-bor bg-side/90 px-2.5 backdrop-blur-md sm:px-3.5"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5 md:flex-none">
        <button
          type="button"
          onClick={toggleDeck}
          aria-expanded={deckOpen}
          aria-label="Open conversations deck"
          title="Open conversations deck (all chats, search, projects, library)"
          className={cx(
            'group inline-flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border px-2.5 text-sm font-medium transition-colors md:flex-none md:shrink-0',
            deckOpen
              ? 'border-ac bg-ac text-acx'
              : 'border-bor bg-bg text-tx hover:border-ac/60 hover:bg-hov',
          )}
        >
          <LayoutGrid size={15} className="shrink-0" aria-hidden="true" />
          <span className="truncate font-display tracking-[-0.01em] md:hidden">{title}</span>
          <span className="hidden font-display tracking-[-0.01em] md:inline">Deck</span>
          <span
            className={cx(
              'shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums leading-none',
              deckOpen ? 'bg-acx/20 text-acx' : 'bg-hov text-mu',
            )}
          >
            {liveCount}
          </span>
        </button>

        <Btn
          icon={Plus}
          title="New chat"
          aria-label="New chat"
          onClick={() => { s.newChat(); focusComposer() }}
          className="h-9 w-9 shrink-0 rounded-lg border border-bor bg-bg hover:border-ac/60"
        />
        <span className="hidden sm:inline-flex">
          <Btn
            icon={Clock}
            title="New temporary chat"
            aria-label="New temporary chat"
            onClick={() => { s.newChat(true); focusComposer() }}
            className="h-9 w-9 shrink-0 rounded-lg border border-bor bg-bg hover:border-ac/60"
          />
        </span>
      </div>

      {/* Browser-style horizontal thread rail replacing the left sidebar */}
      <nav
        aria-label="Recent conversations"
        className="folio-tabs hidden min-w-0 flex-1 items-center gap-1 overflow-x-auto px-1 md:flex"
      >
        {tabs.map((c) => {
          const active = c.id === s.chat
          const busy = s.busyChats?.[c.id] === true
          const done = !active && s.doneChats?.[c.id] === true
          const waiting = waitingIds.has(c.id)
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => s.patch({ chat: c.id, activeProject: '' })}
              aria-current={active ? 'page' : undefined}
              title={c.title}
              className={cx(
                'relative inline-flex h-8 max-w-[13rem] shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs transition-colors',
                active
                  ? 'border border-bor bg-bg font-semibold text-tx shadow-sm'
                  : 'border border-transparent text-mu hover:bg-hov/70 hover:text-tx',
              )}
            >
              {active && <span aria-hidden="true" className="absolute inset-x-2 -bottom-[1px] h-[2px] rounded-full bg-ac" />}
              {busy ? (
                <span aria-hidden="true" className="size-1.5 shrink-0 animate-pulse rounded-full bg-ac" />
              ) : waiting ? (
                <LockKeyhole size={11} className="shrink-0 text-ac" aria-hidden="true" />
              ) : done ? (
                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-ac" />
              ) : c.pin ? (
                <Pin size={11} className="shrink-0 text-ac" aria-hidden="true" />
              ) : c.temporary ? (
                <Hourglass size={11} className="shrink-0 text-mu" aria-hidden="true" />
              ) : null}
              <span className="truncate">{c.title}</span>
            </button>
          )
        })}
        {tabs.length === 0 && (
          <span className="truncate px-2 font-display text-sm font-medium text-mu">{title}</span>
        )}
      </nav>

      <div className="ml-auto flex shrink-0 items-center gap-1">
        {curTemporary && <TemporaryFlair cfg={cfg} expiresAt={tempExpiresAt} tempHours={s.prefs.tempHours} />}
        <span className="hidden sm:inline-flex">
          <ContextMeter cfg={cfg} />
        </span>
        <span className="hidden sm:inline-flex">
          <Btn
            icon={Command}
            title="Command palette"
            aria-label="Command palette"
            onClick={pal}
            className="h-9 w-9 rounded-lg"
          />
        </span>
        {featOn({ features: s.features }, 'widgets') && (
          <span className="hidden lg:inline-flex">
            <Btn
              icon={PanelRight}
              title={anyW && s.rail ? 'Hide widgets' : 'Show widgets'}
              aria-label="Toggle widgets panel"
              onClick={() => (anyW ? s.patch({ rail: !s.rail }) : cfg('widgets'))}
              className={cx('h-9 w-9 rounded-lg', anyW && s.rail && 'bg-hov text-tx')}
            />
          </span>
        )}
        <ChatActionsMenu cfg={cfg} pal={pal} compact />
        <span className="hidden sm:inline-flex">
          <Btn
            icon={Columns2}
            title="Switch back to Classic sidebar layout"
            aria-label="Switch to Classic layout"
            onClick={() => s.patch({ prefs: { ...s.prefs, uiLayout: 'classic' } })}
            className="h-9 w-9 rounded-lg"
          />
        </span>
        <Btn
          icon={Settings}
          title="Settings"
          aria-label="Settings"
          onClick={() => cfg('look')}
          className="h-9 w-9 rounded-lg"
        />
      </div>
    </header>
  )
}

function DeckCard({
  c,
  snippet,
  projectName,
  active,
  busy,
  done,
  waiting,
  asking,
  shift,
  clock,
  onOpen,
  onMove,
}: {
  c: Chat
  snippet: string
  projectName?: string
  active: boolean
  busy: boolean
  done: boolean
  waiting: boolean
  asking: boolean
  shift: boolean
  clock: number
  onOpen: () => void
  onMove: (id: string, x: number, y: number) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draftTitle, setDraftTitle] = useState(c.title)
  const cancelRef = useRef(false)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuKeys = useMenuNav(!!menu, menuRef, () => setMenu(null), () => moreRef.current?.focus())

  useEffect(() => {
    if (!menu) return
    const f = () => setMenu(null)
    addEventListener('mousedown', f)
    return () => removeEventListener('mousedown', f)
  }, [menu])

  const exportThis = () => {
    const base = c.title.replace(/[^\w-]+/g, '_')
    dl(`${base}.md`, chatMd(c), 'text/markdown')
    dl(`${base}.json`, JSON.stringify({ v: 4, chats: [c] }, null, 1), 'application/json')
  }

  const ts = lastAt(c)
  const vw = typeof window !== 'undefined' ? window.innerWidth : 0
  const vh = typeof window !== 'undefined' ? window.innerHeight : 0
  const menuLeft = menu ? Math.max(8, Math.min(menu.x - 208, vw - 216)) : 0
  const menuTop = menu ? Math.max(8, Math.min(menu.y, vh - 260)) : 0

  return (
    <article
      className={cx(
        'group relative flex flex-col rounded-xl border p-4 text-left transition-colors',
        active
          ? 'border-ac bg-surf shadow-sm ring-1 ring-ac/30'
          : 'border-bor bg-surf/70 hover:border-ac/50 hover:bg-surf',
      )}
    >
      <div className="mb-2 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-mu">
        {busy && <span className="inline-flex items-center gap-1 text-ac"><span className="size-1.5 animate-pulse rounded-full bg-ac" />Live</span>}
        {!busy && waiting && <span className="inline-flex items-center gap-1 text-ac"><LockKeyhole size={11} />Approval</span>}
        {!busy && !waiting && asking && <span className="inline-flex items-center gap-1 text-ac"><ListChecks size={11} />Question</span>}
        {!busy && !waiting && !asking && done && <span className="inline-flex items-center gap-1 text-ac"><span className="size-1.5 rounded-full bg-ac" />Updated</span>}
        {c.pin && <span className="inline-flex items-center gap-0.5 text-ac"><Pin size={10} />Pinned</span>}
        {c.temporary && <span className="inline-flex items-center gap-0.5"><Hourglass size={10} />{formatLeft(c.expiresAt, clock)}</span>}
        {c.archived && <span>Archived</span>}
        {projectName && <span className="truncate rounded bg-hov px-1.5 py-0.5 text-[10px] normal-case tracking-normal text-tx/80">{projectName}</span>}
        <span className="ml-auto shrink-0 tabular-nums">{c.msgs.length} msg</span>
      </div>

      {editing ? (
        <Input
          autoFocus
          aria-label="Rename conversation"
          value={draftTitle}
          set={setDraftTitle}
          size="sm"
          tone="bg"
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => { if (!cancelRef.current && draftTitle.trim()) useS.getState().rename(c.id, draftTitle.trim()); setEditing(false); cancelRef.current = false }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') { cancelRef.current = true; e.currentTarget.blur() }
          }}
        />
      ) : (
        <button
          type="button"
          onClick={onOpen}
          onDoubleClick={() => { setDraftTitle(c.title); setEditing(true) }}
          className="text-left focus-visible:outline-none"
        >
          <h3 className="line-clamp-1 font-display text-[15px] font-semibold tracking-[-0.01em] text-tx group-hover:text-ac">
            {c.title}
          </h3>
          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-mu">{snippet}</p>
        </button>
      )}

      <div className="mt-auto flex items-center justify-between gap-2 pt-3">
        <span className="font-mono text-[10px] text-mu">
          {ts ? formatMsgTime(ts) : 'Draft'}
        </span>
        <span className="flex items-center gap-0.5 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
          <button
            type="button"
            aria-label={c.pin ? `Unpin ${c.title}` : `Pin ${c.title}`}
            title={c.pin ? 'Unpin' : 'Pin'}
            onClick={() => useS.getState().chatOp(c.id, 'pin')}
            className={cx('grid size-7 place-items-center rounded-md text-mu hover:bg-hov hover:text-tx', c.pin && 'text-ac')}
          >
            <Pin size={13} />
          </button>
          <button
            type="button"
            aria-label={shift ? `Permanently delete ${c.title}` : c.archived ? `Restore ${c.title}` : `Archive ${c.title}`}
            title={shift ? 'Delete permanently' : c.archived ? 'Restore from archive' : 'Archive (hold Shift to delete)'}
            onClick={(e) => useS.getState().chatOp(c.id, e.shiftKey ? 'del' : 'archive')}
            className={cx('grid size-7 place-items-center rounded-md text-mu hover:bg-hov', shift ? 'hover:text-er' : 'hover:text-tx')}
          >
            {shift ? <Trash2 size={13} /> : c.archived ? <ArchiveRestore size={13} /> : <Archive size={13} />}
          </button>
          <button
            ref={moreRef}
            type="button"
            aria-label={`More actions for ${c.title}`}
            aria-haspopup="menu"
            aria-expanded={!!menu}
            onClick={(e) => {
              e.stopPropagation()
              const r = e.currentTarget.getBoundingClientRect()
              setMenu({ x: r.right, y: r.bottom + 4 })
            }}
            className="grid size-7 place-items-center rounded-md text-mu hover:bg-hov hover:text-tx"
          >
            <MoreVertical size={13} />
          </button>
        </span>
      </div>

      {menu && (
        <ContextMenu menuRef={menuRef} label={`Actions for ${c.title}`} left={menuLeft} top={menuTop} onKeyDown={menuKeys}>
          <Item role="menuitem" icon={Pencil} onClick={() => { setDraftTitle(c.title); setEditing(true); setMenu(null) }}>Rename</Item>
          <Item role="menuitem" icon={Download} onClick={() => { exportThis(); setMenu(null) }}>Export (.md + .json)</Item>
          <Item role="menuitem" icon={Folder} onClick={() => { onMove(c.id, menuLeft, menuTop); setMenu(null) }}>Move to project</Item>
          <Item role="menuitem" icon={Pin} onClick={() => { useS.getState().chatOp(c.id, 'pin'); setMenu(null) }}>{c.pin ? 'Unpin' : 'Pin'}</Item>
          <Item role="menuitem" icon={c.archived ? ArchiveRestore : Archive} onClick={() => { useS.getState().chatOp(c.id, 'archive'); setMenu(null) }}>{c.archived ? 'Restore from archive' : 'Archive'}</Item>
          {c.temporary && <Item role="menuitem" icon={Bookmark} onClick={() => { useS.getState().promoteChat(c.id); setMenu(null) }}>Save as permanent chat</Item>}
          <Item role="menuitem" icon={Trash2} className="hover:text-er" onClick={() => { useS.getState().chatOp(c.id, 'del'); setMenu(null) }}>Delete permanently</Item>
        </ContextMenu>
      )}
    </article>
  )
}

export function FolioDeck({ close, cfg }: { close: () => void; cfg: (t: string) => void }) {
  const s = useS(useShallow((st) => ({
    chats: st.chats,
    chat: st.chat,
    busyChats: st.busyChats,
    doneChats: st.doneChats,
    projects: st.projects,
    prefs: st.prefs,
    features: st.features,
    libraryShow: st.libraryShow,
    eps: st.eps,
    pls: st.pls,
    qualities: st.qualities,
    cmds: st.cmds,
    tools: st.tools,
    memories: st.memories,
    widgets: st.widgets,
    themeMode: st.themeMode,
    themeLight: st.themeLight,
    themeDark: st.themeDark,
    organizeBusy: st.organizeBusy,
    patch: st.patch,
    newChat: st.newChat,
    openProject: st.openProject,
    moveChat: st.moveChat,
    organizeChats: st.organizeChats,
  })))
  const approvals = useApprovals((q) => q.queue)
  const questions = useQuestions((q) => q.queue)
  const resolvedMode = useResolvedMode(s.themeMode)
  const shiftHeld = useShiftHeld()

  const [filter, setFilter] = useState<DeckFilter>('all')
  const [projectFilter, setProjectFilter] = useState('')
  const [q, setQ] = useState('')
  const [clock, setClock] = useState(Date.now())
  const [newModal, setNewModal] = useState(false)
  const [moveMenu, setMoveMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const moveRef = useRef<HTMLDivElement>(null)
  const moveKeys = useMenuNav(!!moveMenu, moveRef, () => setMoveMenu(null))

  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !newModal && !moveMenu) { e.preventDefault(); close() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close, newModal, moveMenu])
  useEffect(() => {
    if (!moveMenu) return
    const f = () => setMoveMenu(null)
    addEventListener('mousedown', f)
    return () => removeEventListener('mousedown', f)
  }, [moveMenu])

  const waitingIds = useMemo(() => new Set(approvals.map((a) => a.chatId)), [approvals])
  const askingIds = useMemo(() => new Set(questions.map((x) => x.chatId)), [questions])
  const needsIds = useMemo(() => new Set([...waitingIds, ...askingIds]), [waitingIds, askingIds])
  const projectMap = useMemo(() => new Map(s.projects.map((p) => [p.id, p.name])), [s.projects])
  const activitySort = s.prefs.projectActivitySort !== false
  const orderedProjects = useMemo(() => sortProjectsByActivity(s.projects, s.chats, activitySort), [s.projects, s.chats, activitySort])
  const marks = useMemo(() => bookmarkEntries(s.chats), [s.chats])

  const needle = q.trim()
  const searchHits = useMemo(() => {
    if (!needle) return null
    const pool = s.chats.filter((c) => (filter === 'archived' ? c.archived === true : c.archived !== true))
    return searchChats(pool, needle, 40)
  }, [s.chats, needle, filter])

  const counts = useMemo(() => {
    let all = 0, pinned = 0, temp = 0, archived = 0, needs = 0
    for (const c of s.chats) {
      if (c.archived) { archived++; continue }
      all++
      if (c.pin) pinned++
      if (c.temporary) temp++
      if (needsIds.has(c.id)) needs++
    }
    return { all, pinned, temp, archived, needs }
  }, [s.chats, needsIds])

  const items = useMemo(() => {
    if (searchHits) {
      const byId = new Map(s.chats.map((c) => [c.id, c]))
      return searchHits
        .map((h) => {
          const c = byId.get(h.chatId)
          if (!c) return null
          const hitText = h.title ? previewText(c) : `${h.pre}${h.match}${h.post}`.trim()
          return { c, snippet: hitText || previewText(c), msgId: h.msgId }
        })
        .filter((x): x is { c: Chat; snippet: string; msgId: string | null } => !!x)
    }
    let list = s.chats.filter((c) => {
      if (filter === 'archived') return c.archived === true
      if (c.archived) return false
      if (filter === 'needs') return needsIds.has(c.id)
      if (filter === 'pinned') return c.pin === true
      if (filter === 'temp') return c.temporary === true
      if (projectFilter) return c.project === projectFilter
      return true
    })
    list = sortChatsByActivity(list, activitySort)
    return list.map((c) => ({ c, snippet: previewText(c), msgId: null as string | null }))
  }, [s.chats, searchHits, filter, projectFilter, needsIds, activitySort])

  const openChat = (chatId: string, msgId?: string | null) => {
    s.patch({ chat: chatId, activeProject: '', ...(msgId ? { flashMsg: msgId } : {}) })
    close()
    focusComposer()
  }

  const th = resolvedMode === 'light' ? ([...LIGHT_THEMES, 'custom'] as const) : ([...DARK_THEMES, 'custom'] as const)
  const thCur = resolvedMode === 'light' ? s.themeLight : s.themeDark
  const thNext = th[(th.indexOf(thCur as never) + 1) % th.length]
  const show = s.libraryShow ?? DEFAULT_LIBRARY_SHOW
  const libFeature: Record<string, FeatureId> = { pls: 'playlists', prompts: 'prompts', cmds: 'commands', tools: 'tools', memory: 'memory', widgets: 'widgets' }
  const lib: [string, string, typeof Server, number][] = (
    [
      ['eps', 'Endpoints', Server, s.eps.length],
      ['pls', 'Playlists', ListMusic, s.pls.length],
      ['prompts', 'Qualities', ScrollText, s.qualities.length],
      ['cmds', 'Commands', Terminal, s.cmds.length],
      ['tools', 'Tools', Wrench, Object.values(s.tools).filter(Boolean).length],
      ['memory', 'Memory', Sparkles, s.memories.length],
      ['widgets', 'Widgets', PanelRight, Object.values(s.widgets).filter(Boolean).length],
    ] as [string, string, typeof Server, number][]
  ).filter(([k]) => show[k as keyof typeof show] !== false && (!libFeature[k] || featOn({ features: s.features }, libFeature[k])))

  const filterChips: [DeckFilter, string, number | undefined][] = [
    ['all', 'All', counts.all],
    ...(counts.needs > 0 ? [['needs', 'Needs you', counts.needs] as [DeckFilter, string, number]] : []),
    ['pinned', 'Pinned', counts.pinned],
    ['temp', 'Temporary', counts.temp],
    ['projects', 'Projects', s.projects.length],
    ['bookmarks', 'Bookmarks', marks.length],
    ['archived', 'Archived', counts.archived],
  ]

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Conversations deck"
      className="fixed inset-0 z-40 flex flex-col bg-bg/95 backdrop-blur-md"
    >
      <div className="mx-auto flex w-full max-w-6xl shrink-0 flex-wrap items-center gap-3 border-b border-bor px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-lg bg-ac text-acx">
            <LayoutGrid size={16} aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-display text-lg font-semibold leading-none tracking-[-0.02em]">Folio Deck</h2>
            <p className="mt-1 font-mono text-[10px] uppercase tracking-wider text-mu">
              {counts.all} thread{counts.all === 1 ? '' : 's'} · {s.projects.length} project{s.projects.length === 1 ? '' : 's'}
            </p>
          </div>
        </div>

        <div className="order-3 w-full sm:order-2 sm:mx-auto sm:max-w-md sm:flex-1">
          <SearchInput
            autoFocus
            value={q}
            set={setQ}
            clear
            placeholder="Search titles and messages…"
            label="Search conversations"
          />
        </div>

        <div className="order-2 ml-auto flex items-center gap-1.5 sm:order-3 sm:ml-0">
          <Btn v="solid" icon={Plus} onClick={() => { s.newChat(); close(); focusComposer() }}>New chat</Btn>
          <Btn v="soft" icon={Clock} onClick={() => { s.newChat(true); close(); focusComposer() }} title="Start a temporary chat">
            <span className="hidden sm:inline">Temp</span>
          </Btn>
          <Btn v="ghost" icon={FolderPlus} onClick={() => setNewModal(true)} title="New project" aria-label="New project" />
          {s.chats.length > 1 && (
            <Btn
              v="ghost"
              icon={Sparkles}
              disabled={s.organizeBusy}
              onClick={() => { void s.organizeChats() }}
              title="Suggest project assignments"
              aria-label="Organize chats with AI"
            />
          )}
          <Btn icon={X} onClick={close} title="Close deck (Esc)" aria-label="Close conversations deck" />
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-6xl shrink-0 flex-wrap items-center gap-1.5 border-b border-bor/60 px-4 py-2.5 sm:px-6">
        {filterChips.map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            aria-pressed={filter === id}
            onClick={() => { setFilter(id); if (id !== 'all') setProjectFilter('') }}
            className={cx(
              'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors',
              filter === id
                ? 'border-ac bg-ac text-acx'
                : 'border-bor bg-surf/60 text-mu hover:border-ac/50 hover:text-tx',
            )}
          >
            <span>{label}</span>
            {count != null && count > 0 && (
              <span className={cx('font-mono text-[10px] tabular-nums', filter === id ? 'opacity-80' : 'text-mu/80')}>
                {count}
              </span>
            )}
          </button>
        ))}

        {filter === 'all' && orderedProjects.length > 0 && (
          <>
            <span aria-hidden="true" className="mx-1 h-4 w-px bg-bor" />
            {orderedProjects.slice(0, 6).map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={projectFilter === p.id}
                onClick={() => setProjectFilter((cur) => (cur === p.id ? '' : p.id))}
                className={cx(
                  'inline-flex h-7 max-w-[10rem] items-center gap-1 rounded-md px-2 text-xs transition-colors',
                  projectFilter === p.id ? 'bg-hov font-medium text-tx ring-1 ring-ac/40' : 'text-mu hover:bg-hov/60 hover:text-tx',
                )}
              >
                <Folder size={12} className="shrink-0" aria-hidden="true" />
                <span className="truncate">{p.name}</span>
              </button>
            ))}
          </>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto max-w-6xl">
          {filter === 'bookmarks' ? (
            marks.length ? (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {marks.map((m) => (
                  <button
                    key={`${m.chatId}:${m.msgId}`}
                    type="button"
                    onClick={() => openChat(m.chatId, m.msgId)}
                    className="flex flex-col rounded-xl border border-bor bg-surf/70 p-4 text-left transition-colors hover:border-ac/60 hover:bg-surf"
                  >
                    <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-ac">
                      <Bookmark size={11} aria-hidden="true" />
                      <span className="truncate">{m.chatTitle}</span>
                    </div>
                    <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-tx/90">{m.text}</p>
                  </button>
                ))}
              </div>
            ) : (
              <p className="py-12 text-center text-sm text-mu">No bookmarked replies yet.</p>
            )
          ) : filter === 'projects' ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {orderedProjects.map((p) => {
                const count = s.chats.filter((c) => c.project === p.id && !c.archived).length
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => { s.openProject(p.id); close() }}
                    className="flex flex-col rounded-xl border border-bor bg-surf/70 p-4 text-left transition-colors hover:border-ac/60 hover:bg-surf"
                  >
                    <div className="flex items-center gap-2">
                      <Folder size={16} className="shrink-0 text-ac" aria-hidden="true" />
                      <h3 className="truncate font-display text-base font-semibold">{p.name}</h3>
                    </div>
                    <p className="mt-2 text-xs text-mu">{count} conversation{count === 1 ? '' : 's'}</p>
                    <span className="mt-3 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-ac">
                      Open overview <ArrowUpRight size={12} />
                    </span>
                  </button>
                )
              })}
              <button
                type="button"
                onClick={() => setNewModal(true)}
                className="flex min-h-28 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-bor bg-transparent p-4 text-xs text-mu transition-colors hover:border-ac/60 hover:text-tx"
              >
                <FolderPlus size={18} />
                <span>Create a project</span>
              </button>
            </div>
          ) : items.length ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {items.map(({ c, snippet, msgId }) => (
                <DeckCard
                  key={c.id}
                  c={c}
                  snippet={snippet}
                  projectName={c.project ? projectMap.get(c.project) : undefined}
                  active={c.id === s.chat}
                  busy={s.busyChats?.[c.id] === true}
                  done={s.chat !== c.id && s.doneChats?.[c.id] === true}
                  waiting={waitingIds.has(c.id)}
                  asking={askingIds.has(c.id)}
                  shift={shiftHeld}
                  clock={clock}
                  onOpen={() => openChat(c.id, msgId)}
                  onMove={(id, x, y) => setMoveMenu({ id, x, y })}
                />
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
              <MessageSquare size={24} className="text-mu/60" aria-hidden="true" />
              <p className="text-sm text-mu">
                {needle ? 'No conversations match your search.' : 'Nothing in this view yet.'}
              </p>
              {!needle && filter === 'all' && (
                <Btn v="solid" icon={Plus} onClick={() => { s.newChat(); close(); focusComposer() }}>Start a new chat</Btn>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom library + appearance strip replaces the sidebar footer */}
      <footer className="shrink-0 border-t border-bor bg-side/90 px-4 py-2.5 sm:px-6">
        <div className="mx-auto flex max-w-6xl items-center gap-1.5 overflow-x-auto">
          {lib.map(([k, label, Icon, count]) => (
            <button
              key={k}
              type="button"
              onClick={() => { close(); cfg(k) }}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-transparent px-2.5 text-xs text-mu transition-colors hover:border-bor hover:bg-hov hover:text-tx"
            >
              <Icon size={13} aria-hidden="true" />
              <span>{label}</span>
              <span className="font-mono text-[10px] opacity-70">{count}</span>
            </button>
          ))}
          <div className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
            <button
              type="button"
              onClick={() => s.patch({ ...themePatch(s, thNext, resolvedMode), prefs: { ...s.prefs, fontOverrides: {} } })}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-bor bg-bg px-2.5 text-xs text-tx transition-colors hover:border-ac/60"
              title="Cycle theme"
            >
              <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: THEME_COLORS[themeKeyOf(s, resolvedMode)]?.ac ?? 'var(--ac)' }} />
              <Palette size={13} aria-hidden="true" />
              <span className="hidden sm:inline">Theme</span>
            </button>
            <button
              type="button"
              onClick={() => { s.patch({ prefs: { ...s.prefs, uiLayout: 'classic' } }); close() }}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-bor bg-bg px-2.5 text-xs text-tx transition-colors hover:border-ac/60"
            >
              <Columns2 size={13} aria-hidden="true" />
              <span>Classic UI</span>
            </button>
            <button
              type="button"
              onClick={() => { close(); cfg('look') }}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-bor bg-bg px-2.5 text-xs text-tx transition-colors hover:border-ac/60"
            >
              <Settings size={13} aria-hidden="true" />
              <span className="hidden sm:inline">Settings</span>
            </button>
          </div>
        </div>
      </footer>

      {newModal && <ProjectModal close={() => setNewModal(false)} />}
      {moveMenu && (
        <ContextMenu
          menuRef={moveRef}
          label="Move to project"
          left={Math.max(8, Math.min(moveMenu.x, (typeof window !== 'undefined' ? window.innerWidth : 400) - 216))}
          top={Math.max(8, Math.min(moveMenu.y, (typeof window !== 'undefined' ? window.innerHeight : 400) - 240))}
          onKeyDown={moveKeys}
        >
          <Item role="menuitem" icon={X} onClick={() => { s.moveChat(moveMenu.id, ''); setMoveMenu(null) }}>No project</Item>
          {orderedProjects.map((p) => (
            <Item key={p.id} role="menuitem" icon={s.chats.find((c) => c.id === moveMenu.id)?.project === p.id ? Check : Folder} onClick={() => { s.moveChat(moveMenu.id, p.id); setMoveMenu(null) }}>
              {p.name}
            </Item>
          ))}
        </ContextMenu>
      )}
    </div>
  )
}

export function FolioEmptyShelf({ openDeck }: { openDeck: () => void }) {
  const s = useS(useShallow((st) => ({
    chats: st.chats,
    busyChats: st.busyChats,
    projects: st.projects,
    patch: st.patch,
  })))
  const recent = useMemo(
    () => [...s.chats.filter((c) => !c.archived)].sort((a, b) => lastAt(b) - lastAt(a)).slice(0, 6),
    [s.chats],
  )
  const total = useMemo(() => s.chats.filter((c) => !c.archived).length, [s.chats])
  if (!recent.length) return null
  return (
    <section aria-label="Recent conversations" className="mx-auto mt-8 w-full max-w-3xl px-4 pb-8">
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-mu">Pick up where you left off</span>
        <button
          type="button"
          onClick={openDeck}
          className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-ac hover:underline"
        >
          All {total} <ArrowUpRight size={11} />
        </button>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {recent.map((c) => {
          const busy = s.busyChats?.[c.id] === true
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => { s.patch({ chat: c.id, activeProject: '' }); focusComposer() }}
              className="group flex flex-col rounded-xl border border-bor bg-surf/60 p-3.5 text-left transition-colors hover:border-ac/60 hover:bg-surf"
            >
              <div className="flex items-center gap-1.5">
                {busy && <span aria-hidden="true" className="size-1.5 shrink-0 animate-pulse rounded-full bg-ac" />}
                {c.pin && !busy && <Pin size={11} className="shrink-0 text-ac" aria-hidden="true" />}
                <span className="truncate font-display text-sm font-semibold text-tx group-hover:text-ac">{c.title}</span>
              </div>
              <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-mu">{previewText(c)}</p>
              <span className="mt-2 font-mono text-[10px] text-mu/80">{c.msgs.length} msg</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
