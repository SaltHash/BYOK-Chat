import { createPortal } from 'react-dom'
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Plus, Clock, PanelLeftClose, Pin, Pencil, Trash2, Server, ListMusic, ScrollText, Terminal, Wrench, Settings, Palette, PanelRight, Folder, FolderPlus, FolderMinus, ChevronDown, ChevronRight, Bookmark, Download, Archive, ArchiveRestore, Ellipsis, Check, X, ListChecks, LockKeyhole, Sparkles } from 'lucide-react'
import { useS, chatMd, dl, THEMES, DARK_THEMES, LIGHT_THEMES, THEME_COLORS, themeKeyOf, themePatch, DEFAULT_LIBRARY_SHOW, featOn, type Chat, type FeatureId } from '../store'
import { searchChats, type SearchScope } from '../recall'
import { chatsByProject, sortChatsByActivity, sortProjectsByActivity } from '../projects'
import { useApprovals } from '../toolApprovals'
import { useQuestions } from '../questions'
import { bookmarkEntries } from '../bookmarks'
import { clampSidebarWidth } from '../layout'
import { focusComposer, useResolvedMode, useShiftHeld } from '../hooks'
import { Btn, Confirm, ContextMenu, Input, Item, SearchInput, cx, useMenuNav } from './ui'
import { ProjectModal } from './ProjectModal'
import { NeedsYouTray } from './NeedsYou'
import { DndPlaceholder, DndLiveRegion, showDragOverlay, moveDragOverlay, hideDragOverlay, measureBox, DND_ACTIVATION_PX, useFlipAnimate, restDocTop, pointerDocY, edgeScroll } from './dnd'
import { stepInsertion } from '../dndShared'

const act = 'grid size-7 place-items-center rounded-md text-mu hover:text-tx'

function SectionToggle({ label, expanded, toggle, count }: { label: string; expanded: boolean; toggle: () => void; count?: number }) {
  return (
    <button type="button" aria-expanded={expanded} onClick={toggle}
      className="flex min-h-7 flex-1 items-center gap-1.5 rounded-md px-2.5 text-left text-xs font-semibold text-mu hover:text-tx">
      {label}
      <ChevronRight size={13} className={cx('motion-safe:transition-transform', expanded && 'rotate-90')} />
      {!expanded && count !== undefined && <span className="ml-auto tabular-nums">{count}</span>}
    </button>
  )
}

function NewChatButton({ temporary, start }: { temporary: boolean; start: (temporary: boolean) => void }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const keys = useMenuNav(open, menu, () => setOpen(false), () => trigger.current?.focus())
  useEffect(() => {
    if (!open) return
    const dismiss = (e: PointerEvent) => {
      if (e.target instanceof Node && !trigger.current?.contains(e.target) && !menu.current?.contains(e.target)) setOpen(false)
    }
    window.addEventListener('pointerdown', dismiss)
    return () => window.removeEventListener('pointerdown', dismiss)
  }, [open])
  const choose = (temp: boolean) => { setOpen(false); start(temp) }
  const Icon = temporary ? Clock : Plus
  return (
    <div className="relative flex min-w-0 flex-1 items-center rounded-lg bg-ac text-acx">
      <button onClick={() => choose(temporary)} title={temporary ? 'New temporary chat' : 'New chat'}
        className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-l-lg px-2.5 text-sm font-semibold hover:bg-acx/10">
        <Icon size={17} /><span className="truncate">New chat</span>
      </button>
      <span className="h-4 w-px bg-acx/30" />
      <button ref={trigger} aria-label="Choose chat type" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}
        className="grid size-10 place-items-center rounded-r-lg hover:bg-acx/10"><ChevronDown size={16} /></button>
      {open && (
        <div ref={menu} role="menu" aria-label="Chat type" onKeyDown={keys} className="menu-surface absolute left-0 top-full z-30 mt-1 w-full min-w-44 rounded-xl bg-surf p-1.5 text-tx">
          <Item role="menuitem" icon={Plus} onClick={() => choose(false)}>Regular chat</Item>
          <Item role="menuitem" icon={Clock} onClick={() => choose(true)}>Temporary chat</Item>
        </div>
      )}
    </div>
  )
}

function ArchiveItem({ chat, close }: { chat: Chat; close: () => void }) {
  const shift = useShiftHeld()
  return (
    <Item role="menuitem" icon={shift ? Trash2 : chat.archived ? ArchiveRestore : Archive}
      title="Hold Shift to delete permanently" className={shift ? 'text-er' : undefined}
      onClick={(e) => { useS.getState().chatOp(chat.id, shift && e.shiftKey ? 'del' : 'archive'); close() }}>
      {shift ? 'Delete permanently' : chat.archived ? 'Restore from archive' : 'Archive'}
    </Item>
  )
}

function Name({ v, save, done }: { v: string; save: (t: string) => void; done: () => void }) {
  const [t, setT] = useState(v)
  const cancel = useRef(false)
  return (
    <Input autoFocus aria-label="Rename" value={t} set={setT} size="sm" tone="bg" onFocus={(e) => e.currentTarget.select()}
      onBlur={() => { if (!cancel.current && t.trim()) save(t.trim()); done() }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { cancel.current = true; e.currentTarget.blur() } }}
      className="mx-1 flex-1" />
  )
}

type RowDnd = { register: (id: string) => (el: HTMLDivElement | null) => void; handle: (chat: Chat, container: string, index: number) => { className: string; tabIndex: number; role: string; 'aria-label': string; 'aria-pressed': boolean; onPointerDown: (e: React.PointerEvent) => void; onKeyDown: (e: React.KeyboardEvent) => void }; activeId: string | null }
type RowProps = { c: Chat; mv: (id: string, x: number, y: number) => void; dnd: RowDnd | null; container: string; index: number; /** Close the drawer after navigation on narrow screens. */ onNavigate: () => void; /** Extra trailing label (temporary chats show the time they have left). */ time?: string }

function RowBody({ c, mv, dnd, container, index, onNavigate, time }: RowProps) {
  // The only store fields a row renders are whether it is the open chat and
  // whether it is still replying; the actions are stable and read on demand, so
  // a streamed chunk or a keystroke in the composer does not re-render the list.
  const selected = useS((s) => s.chat === c.id)
  const busy = useS((s) => s.busyChats?.[c.id] === true)
  // A reply that finished in another chat keeps a quiet mark until this row is
  // opened. The store clears doneChats on chat switch, so the mark disappears
  // without any extra bookkeeping here.
  const finished = useS((s) => s.chat !== c.id && s.doneChats?.[c.id] === true)
  // A reply paused on a permission decision is the one state a background chat
  // cannot signal by itself: without this, the prompt is invisible until the
  // chat is opened. The badge is the smallest honest marker.
  const waiting = useApprovals((q) => q.queue.some((a) => a.chatId === c.id))
  const asking = useQuestions((q) => q.queue.some((x) => x.chatId === c.id))
  const [ed, setEd] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuKeys = useMenuNav(!!menu, menuRef, () => setMenu(null), () => moreRef.current?.focus())
  const dragging = dnd?.activeId === c.id
  const h = dnd ? dnd.handle(c, container, index) : null
  // Drag/keyboard-lift props belong on the title button, not the row wrapper:
  // a wrapper with role="button" that contains the delete and actions buttons
  // is nested interactive content, which screen readers flatten or misread.
  const { className: dragClass, ...dragProps } = h ?? {}
  void dragClass
  useEffect(() => {
    if (!menu) return
    const f = () => setMenu(null)
    addEventListener('mousedown', f)
    return () => removeEventListener('mousedown', f)
  }, [menu])
  const exportThis = () => {
    const chat = useS.getState().chats.find((x) => x.id === c.id)
    if (!chat) return
    const base = chat.title.replace(/[^\w-]+/g, '_')
    dl(`${base}.md`, chatMd(chat), 'text/markdown')
    dl(`${base}.json`, JSON.stringify({ v: 4, chats: [chat] }, null, 1), 'application/json')
  }
  const vw = typeof window !== 'undefined' ? window.innerWidth : 0
  const vh = typeof window !== 'undefined' ? window.innerHeight : 0
  // Six standard actions, plus "save as permanent" for a temporary chat.
  const menuH = 40 * (c.temporary ? 7 : 6) + 16
  const menuLeft = menu ? Math.max(8, Math.min(menu.x - 208, vw - 216)) : 0
  const menuTop = menu ? Math.max(8, Math.min(menu.y, vh - menuH)) : 0
  return (
    <div ref={dnd ? dnd.register(c.id) : undefined} data-chat-row={c.id}
      title={dnd ? 'Drag to move to a project' : finished ? 'Finished while you were away' : busy ? 'Replying in the background' : undefined}
      className={cx('side-row group relative flex items-center rounded-lg pr-1 text-sm transition-colors', dnd && 'dnd-handle cursor-grab', selected ? 'bg-ac/15 font-medium text-tx' : 'text-tx/90 hover:bg-surf hover:text-tx', dragging && 'opacity-25')}>
      {ed ? <Name v={c.title} save={(t) => useS.getState().rename(c.id, t)} done={() => setEd(false)} /> : (
        <button {...dragProps} onDoubleClick={() => setEd(true)} onClick={() => { useS.getState().patch({ chat: c.id, activeProject: '' }); onNavigate() }} aria-current={selected ? 'page' : undefined} className="side-item flex min-w-0 flex-1 items-center gap-2.5 px-2.5 text-left">
          {c.pin && <Pin size={15} className="shrink-0 text-ac" />}
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="fade-name">{c.title}{c.temporary && container !== 'temporary' ? ' · temporary' : ''}</span>
            {/* The visual marks live on the row's left edge, below; these stay
                here so the row's accessible name carries the same state. A
                waiting chat is a static, distinct icon instead: it is not
                making progress, it is blocked on the reader. */}
            {busy && <span className="sr-only">Replying in the background</span>}
            {!busy && finished && <span className="sr-only">Finished while you were away</span>}
            {waiting && <><LockKeyhole aria-hidden="true" size={14} className="shrink-0" style={{ color: 'var(--ac2)' }} /><span className="sr-only">Waiting for your approval</span></>}
            {asking && <><ListChecks aria-hidden="true" size={14} className="shrink-0" style={{ color: 'var(--ac2)' }} /><span className="sr-only">Waiting for your answer</span></>}
          </span>
        </button>
      )}
      {time && <span title={c.expiresAt ? `Deletes in ${time}` : 'Deletes when you leave'} className="shrink-0 text-xs text-mu">{time}</span>}
      <button ref={moreRef} aria-label={`More actions for ${c.title}`} title="More actions" aria-haspopup="menu" aria-expanded={!!menu}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setMenu({ x: r.right, y: r.bottom + 4 })
        }}
        className={cx(act, 'dnd-actions shrink-0 motion-safe:transition-opacity', !selected && !menu && 'md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 pointer-coarse:opacity-100')}>
        <Ellipsis size={16} />
      </button>
      {/* One left-edge pill per row: still for a reply that finished while the
          row was closed, shining for one that is still running. */}
      {!busy && finished && <span aria-hidden="true" className="row-edge pointer-events-none" />}
      {busy && <span aria-hidden="true" data-live="" className="row-edge pointer-events-none" />}
      {menu && createPortal(
        <ContextMenu menuRef={menuRef} label={`Actions for ${c.title}`} left={menuLeft} top={menuTop} onKeyDown={menuKeys} className="dnd-actions">
          <Item role="menuitem" icon={Pencil} onClick={() => { setEd(true); setMenu(null) }}>Rename</Item>
          <Item role="menuitem" icon={Download} title="Export this chat (.md + .json)" onClick={() => { exportThis(); setMenu(null) }}>Export (.md + .json)</Item>
          <Item role="menuitem" icon={Folder} onClick={() => { mv(c.id, menuLeft, menuTop); setMenu(null) }}>Move to project</Item>
          <Item role="menuitem" icon={Pin} onClick={() => { useS.getState().chatOp(c.id, 'pin'); setMenu(null) }}>{c.pin ? 'Unpin' : 'Pin'}</Item>
          <ArchiveItem chat={c} close={() => setMenu(null)} />
          {c.temporary && <Item role="menuitem" icon={Bookmark} onClick={() => { useS.getState().promoteChat(c.id); setMenu(null) }}>Save as permanent chat</Item>}
          <Item role="menuitem" icon={Trash2} className="hover:text-er" onClick={() => { useS.getState().chatOp(c.id, 'del'); setMenu(null) }}>Delete permanently</Item>
        </ContextMenu>, document.body
      )}
    </div>
  )
}

const Row = memo(RowBody, (a, b) =>
  a.container === b.container && a.index === b.index && a.dnd === b.dnd && a.mv === b.mv && a.onNavigate === b.onNavigate && a.time === b.time
  && a.c.id === b.c.id && a.c.title === b.c.title && a.c.pin === b.c.pin && a.c.temporary === b.c.temporary && a.c.archived === b.c.archived)

export function Sidebar({ open, toggle, cfg, width = 288 }: { open: boolean; toggle: () => void; cfg: (t: string) => void; width?: number }) {
  /* Narrow slice: the sidebar shows chat metadata, project names and library
     counts. Composer keystrokes, streaming text and widget state no longer
     re-render the whole list. Actions are stable, so subscribing to them is
     free and keeps the call sites unchanged. */
  const s = useS(useShallow((st) => ({
    chats: st.chats, chat: st.chat, busyChats: st.busyChats, doneChats: st.doneChats, projects: st.projects, activeProject: st.activeProject, prefs: st.prefs, projectSuggestions: st.projectSuggestions, organizeBusy: st.organizeBusy,
    savedThemes: st.savedThemes, applySavedTheme: st.applySavedTheme,
    themeMode: st.themeMode, themeLight: st.themeLight, themeDark: st.themeDark, customLightColors: st.customLightColors, customDarkColors: st.customDarkColors, libraryShow: st.libraryShow,
    eps: st.eps, pls: st.pls, qualities: st.qualities, cmds: st.cmds, tools: st.tools, memories: st.memories, widgets: st.widgets, features: st.features,
    patch: st.patch, newChat: st.newChat, renameProject: st.renameProject, delProject: st.delProject, openProject: st.openProject, moveChat: st.moveChat, promoteChat: st.promoteChat, organizeChats: st.organizeChats, acceptProjectSuggestion: st.acceptProjectSuggestion, dismissProjectSuggestion: st.dismissProjectSuggestion,
  })))
  const questions = useQuestions((q) => q.queue)
  const approvals = useApprovals((q) => q.queue)
  const [clock, setClock] = useState(Date.now())
  const [q, setQ] = useState('')
  const [scope, setScope] = useState<SearchScope>('all')
  const k = useDeferredValue(q.trim())
  const searching = k !== q.trim()
  const changeQuery = (value: string) => {
    setQ(value)
    if (!value.trim()) setScope('all')
  }
  // Archived chats are kept out of every normal section and only rendered in
  // their own view, so the sidebar stays a to-do list of live conversations.
  const [showArchived, setShowArchived] = useState(false)
  const [fe, setFe] = useState('')
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [themeMenu, setThemeMenu] = useState<{ x: number; y: number } | null>(null)
  const themeMenuRef = useRef<HTMLDivElement>(null)
  const themeTriggerRef = useRef<HTMLSpanElement>(null)
  const themeMenuKeys = useMenuNav(!!themeMenu, themeMenuRef, () => setThemeMenu(null), () => themeTriggerRef.current?.querySelector('button')?.focus())
  const [projectId, setProjectId] = useState('')
  const projectMenuRef = useRef<HTMLDivElement>(null)
  const projectMenuKeys = useMenuNav(!!menu, projectMenuRef, () => setMenu(null), () => {
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-chat-row]')).find((el) => el.dataset.chatRow === menu?.id)
    row?.querySelector<HTMLButtonElement>('button[aria-label^="More actions"]')?.focus()
  })
  const [newModal, setNewModal] = useState(false)
  const [collapsed, setCollapsed] = useState({ pinned: false, projects: false, recent: false, temporary: false, library: true })
  const section = (key: keyof typeof collapsed, label: string, count?: number) => (
    <SectionToggle label={label} count={count} expanded={!collapsed[key]}
      toggle={() => setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }))} />
  )
  const [tempOpen, setTempOpen] = useState(false)
  const [marksAll, setMarksAll] = useState(false)
  const [sideH, setSideH] = useState(0)
  const asideRef = useRef<HTMLElement>(null)
  // Pointer-based cross-container drag state (replaces HTML5 DnD): the dragged
  // chat follows the pointer in an overlay while a wireframe placeholder marks
  // the live insertion point inside the hovered project (or Recent).
  const [dragId, setDragId] = useState<string | null>(null)
  const [target, setTarget] = useState<{ project: string; at: number } | null>(null)
  const [box, setBox] = useState<{ w: number; h: number; radius: string } | null>(null)
  const [dndMsg, setDndMsg] = useState('')
  const rowEls = useRef(new Map<string, HTMLDivElement>())
  const zoneEls = useRef(new Map<string, HTMLDivElement>())
  const navRef = useRef<HTMLElement>(null)
  const pending = useRef<{ id: string; startX: number; startY: number; dx: number; dy: number } | null>(null)
  const dragRef = useRef<{ id: string; dx: number; dy: number; lastY: number; raf: number } | null>(null)
  const dragState = useRef({ dragId: null as string | null, target: null as { project: string; at: number } | null })
  dragState.current = { dragId, target }
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 30000); return () => clearInterval(timer) }, [])
  // Track the sidebar's height so the temporary section can be capped relative
  // to it regardless of viewport size or the user's resized width.
  useEffect(() => {
    const el = asideRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const measure = () => setSideH(el.getBoundingClientRect().height)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [open])
  useEffect(() => {
    if (!menu) return
    const f = () => setMenu(null)
    addEventListener('mousedown', f)
    return () => removeEventListener('mousedown', f)
  }, [menu])
  useEffect(() => {
    if (!themeMenu) return
    const f = () => setThemeMenu(null)
    addEventListener('mousedown', f)
    return () => removeEventListener('mousedown', f)
  }, [themeMenu])
  // Normal history and ranked search share the same archive boundary.
  const L = useMemo(
    () => s.chats.filter(c => !!c.archived === showArchived),
    [s.chats, showArchived],
  )
  // Chats blocked on a permission or a mid-turn question are a to-do list, not
  // history: they sit above Pinned in every normal view. Search keeps its own
  // ranked results, and the archive view stays archive-only.
  const needs = useMemo(() => {
    if (showArchived || k) return []
    const ids = new Set([...approvals.map((a) => a.chatId), ...questions.map((x) => x.chatId)])
    return s.chats.filter((c) => c.archived !== true && ids.has(c.id))
  }, [s.chats, showArchived, k, approvals, questions])
  const { temporary, pinned, free } = useMemo(() => {
    const out = { temporary: [] as Chat[], pinned: [] as Chat[], free: [] as Chat[] }
    for (const c of L) {
      if (c.temporary) out.temporary.push(c)
      else if (c.pin) out.pinned.push(c)
      else if (!c.project) out.free.push(c)
    }
    // Order temporary chats by how much time they have left, not by when they
    // were created: the ones expiring soonest sink to the bottom. Chats with no
    // expiry ("until you leave") have no defined window, so they sort last.
    // The relative order of fixed timestamps is stable, so this need not track
    // the clock; equal keys keep their previous order.
    out.temporary.sort((a, b) => (b.expiresAt ?? 0) - (a.expiresAt ?? 0))
    return out
  }, [L])
  const marks = useMemo(() => bookmarkEntries(s.chats), [s.chats])
  const activitySort = s.prefs.projectActivitySort !== false
  const orderedProjects = useMemo(() => sortProjectsByActivity(s.projects, s.chats, activitySort), [s.projects, s.chats, activitySort])
  const projectRows = useMemo(
    () => chatsByProject(L.filter(c => !c.pin && !c.temporary)),
    [L],
  )
  const hits = useMemo(() => k ? searchChats(L, k, 30, scope) : [], [L, k, scope])
  const jump = (chatId: string, msgId: string | null) => {
    s.patch({ chat: chatId, flashMsg: msgId, activeProject: '' }); onNavigate()
  }
  const resolvedMode = useResolvedMode(s.themeMode)
  const th = resolvedMode === 'light' ? [...LIGHT_THEMES, 'custom'] : [...DARK_THEMES, 'custom']
  const thCur = resolvedMode === 'light' ? s.themeLight : s.themeDark
  const menuThemes = themeMenu ? s.savedThemes.filter(t => t.mode === resolvedMode) : []
  const thNext = th[(th.indexOf(thCur) + 1) % th.length]
  const libFeature: Record<string, FeatureId> = { pls: 'playlists', prompts: 'prompts', cmds: 'commands', tools: 'tools', memory: 'memory', widgets: 'widgets' }
  const show = s.libraryShow ?? DEFAULT_LIBRARY_SHOW
  const lib: [string, string, typeof Server, number][] = [
    ['eps', 'Endpoints', Server, s.eps.length],
    ['pls', 'Playlists', ListMusic, s.pls.length],
    ['prompts', 'Qualities', ScrollText, s.qualities.length],
    ['cmds', 'Commands', Terminal, s.cmds.filter((c) => c.on).length],
    ['tools', 'Tools', Wrench, Object.values(s.tools).filter(Boolean).length],
    ['memory', 'Memory', Bookmark, s.memories.length],
    ['widgets', 'Widgets', PanelRight, Object.values(s.widgets).filter(Boolean).length],
  ]
  const library = lib.filter(([key]) => (show[key] ?? true) && (!libFeature[key] || featOn(s, libFeature[key])))
  const mv = useCallback((id: string, x: number, y: number) => setMenu({ id, x, y }), [])
  const registerRow = useCallback((id: string) => (el: HTMLDivElement | null) => {
    if (el) rowEls.current.set(id, el)
    else rowEls.current.delete(id)
  }, [])
  const registerZone = useCallback((key: string) => (el: HTMLDivElement | null) => {
    if (el) zoneEls.current.set(key, el)
    else zoneEls.current.delete(key)
  }, [])
  const zoneKeys = useMemo(() => ['', ...orderedProjects.map((f) => f.id)], [orderedProjects])
  // Live snapshot for window-level listeners (attached once; always current).
  const live = useRef({ L, zoneKeys, projects: s.projects })
  live.current = { L, zoneKeys, projects: s.projects }
  // Stable, ref-reading: the drag listeners and the memoized rows call these,
  // so they must not be rebuilt when the list re-renders.
  const liveMembers = useCallback((project: string, exclude?: string | null) =>
    live.current.L.filter((c) => !c.temporary && !c.pin && (project ? c.project === project : !c.project) && c.id !== exclude), [])

  const computeTarget = (clientY: number): { project: string; at: number } | null => {
    const d = dragRef.current
    const exclude = d?.id ?? dragState.current.dragId
    for (const [key, el] of zoneEls.current) {
      const r = el.getBoundingClientRect()
      if (clientY < r.top - 8 || clientY > r.bottom + 8) continue
      const rows = liveMembers(key, exclude)
      // Transform-free midpoints: live rects include in-flight FLIP offsets and
      // would feed back into the placement decision.
      const mids: number[] = []
      for (const c of rows) {
        const row = rowEls.current.get(c.id)
        if (!row) continue
        mids.push(restDocTop(row) + row.getBoundingClientRect().height / 2)
      }
      const prev = dragState.current.target
      const current = prev && prev.project === key ? prev.at : rows.length
      return { project: key, at: stepInsertion(mids, pointerDocY(clientY, el), current) }
    }
    return null
  }

  // Stable: reads the drag state through refs, so it can be a dependency of the
  // once-attached window listeners and of the memoized row handlers.
  const endDrag = useCallback((commit: boolean, override?: { project: string; at: number } | null) => {
    const d = dragRef.current
    const st = dragState.current
    const id = d?.id ?? st.dragId
    // Pointer releases pass a target computed from the latest pointer position.
    const t = override !== undefined ? override : st.target
    if (d) cancelAnimationFrame(d.raf)
    dragRef.current = null
    pending.current = null
    hideDragOverlay()
    setDragId(null)
    setTarget(null)
    setBox(null)
    if (commit && id && t) {
      const store = useS.getState()
      const all = [...store.chats]
      const cur = all.findIndex((c) => c.id === id)
      if (cur >= 0) {
        const [chat] = all.splice(cur, 1)
        const updated: Chat = { ...chat, project: t.project || undefined, projectLock: true, ...(chat.pin ? { pin: false } : null) }
        // Exclude the dragged chat so `t.at` (computed without it) indexes the same list.
        const list = liveMembers(t.project, id)
        const before = list[Math.min(t.at, list.length)]
        let idx = all.length
        if (before) {
          const bi = all.findIndex((c) => c.id === before.id)
          if (bi >= 0) idx = bi
        } else {
          for (let i = all.length - 1; i >= 0; i--) {
            const c = all[i]
            if (!c.temporary && !c.pin && (t.project ? c.project === t.project : !c.project)) { idx = i + 1; break }
          }
        }
        all.splice(idx, 0, updated)
        store.patch({ chats: all })
        const label = t.project ? (live.current.projects.find((f) => f.id === t.project)?.name ?? 'project') : 'Recent'
        setDndMsg(`${chat.title} moved to ${label} at position ${Math.min(t.at, list.length) + 1}.`)
      }
    } else {
      setDndMsg('Chat drag cancelled. Order unchanged.')
    }
  }, [liveMembers])

  useEffect(() => {
    const mvWindow = (e: PointerEvent) => {
      const d = dragRef.current
      const p = pending.current
      if (d) {
        e.preventDefault()
        const { clientX, clientY } = e
        d.lastY = clientY
        cancelAnimationFrame(d.raf)
        d.raf = requestAnimationFrame(() => {
          moveDragOverlay(clientX, clientY, d.dx, d.dy)
          const t = computeTarget(clientY)
          const cur = dragState.current.target
          if ((t?.project !== cur?.project || t?.at !== cur?.at) && !(t == null && cur == null)) setTarget(t)
          edgeScroll(clientY, [navRef.current])
        })
        return
      }
      if (p) {
        if (Math.hypot(e.clientX - p.startX, e.clientY - p.startY) < DND_ACTIVATION_PX) return
        const el = rowEls.current.get(p.id)
        pending.current = null
        if (!el) return
        const b = measureBox(el)
        dragRef.current = { id: p.id, dx: p.dx, dy: p.dy, lastY: e.clientY, raf: 0 }
        showDragOverlay(el, e.clientX, e.clientY)
        setBox(b)
        setDragId(p.id)
        const src = live.current.L.find((c) => c.id === p.id)
        if (!src) return
        const srcKey = !src.temporary && !src.pin ? (src.project ?? '') : ''
        const list = liveMembers(srcKey, p.id)
        const srcIdx = live.current.L.filter((c) => !c.temporary && (src.pin ? c.pin : !c.pin && (srcKey ? c.project === srcKey : !c.project))).findIndex((c) => c.id === p.id)
        setTarget({ project: live.current.zoneKeys.includes(srcKey) ? srcKey : '', at: src.pin ? list.length : Math.max(0, srcIdx) })
        setDndMsg(`${src.title} lifted. Move to choose a project and position, release to drop, Escape to cancel.`)
      }
    }
    // A release over a row button makes the browser dispatch a click on it. That
    // click would open the chat and re-render the list right after the drop, so
    // swallow the first click that follows a drag.
    let swallowClick = false
    const swallow = (e: MouseEvent) => {
      if (!swallowClick) return
      swallowClick = false
      e.stopPropagation()
      e.preventDefault()
    }
    const up = () => {
      const d = dragRef.current
      if (d) {
        const t = computeTarget(d.lastY)
        swallowClick = true
        setTimeout(() => { swallowClick = false }, 50)
        endDrag(!!t, t)
      } else pending.current = null
    }
    const cancel = () => { if (dragRef.current) endDrag(false); else pending.current = null }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (dragRef.current || dragState.current.dragId)) {
        e.preventDefault()
        e.stopPropagation()
        endDrag(false)
      }
    }
    window.addEventListener('pointermove', mvWindow, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key, true)
    window.addEventListener('click', swallow, true)
    return () => {
      window.removeEventListener('click', swallow, true)
      window.removeEventListener('pointermove', mvWindow)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key, true)
    }
    // Attached once; render-fresh data flows through refs above and `endDrag`
    // is stable (it reads refs + `useS.getState()`).
  }, [endDrag])

  // Animate rows around the live placeholder; keyed on the visible row order so
  // unrelated re-renders (e.g. the clock tick) never disturb in-flight motion.
  const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const flipKey = `${L.map((c) => c.id).join(',')}|${dragId ?? ''}|${target ? `${target.project}:${target.at}` : ''}`
  useFlipAnimate(rowEls, !!reducedMotion, flipKey)

  // Stable row handlers: depend only on refs and setState, so memoized rows
  // keep their props between renders (including during a drag, apart from the
  // `activeId` flip that legitimately changes every row's dnd object).
  const rowHandle = useCallback((chat: Chat, container: string, index: number) => ({
    className: 'dnd-handle',
    tabIndex: 0,
    role: 'button' as const,
    'aria-label': `${chat.title}. Press Space to lift and move between projects.`,
    'aria-pressed': dragState.current.dragId === chat.id,
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return
      // Action buttons share the row surface: a press on one must not arm the
      // row drag (the title area is still a valid drag handle).
      if (e.target instanceof Element && e.target.closest('.dnd-actions')) return
      const el = rowEls.current.get(chat.id)
      if (!el) return
      const r = el.getBoundingClientRect()
      pending.current = { id: chat.id, startX: e.clientX, startY: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top }
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      const active = dragState.current.dragId
      if (active !== chat.id) {
        if (e.key === ' ' && !active) {
          e.preventDefault()
          const el = rowEls.current.get(chat.id)
          const b = el ? measureBox(el) : { w: 0, h: 40, radius: '8px' }
          dragRef.current = null
          setBox(b)
          setDragId(chat.id)
          if (container === 'pinned' || container === 'temporary') {
            setTarget({ project: '', at: liveMembers('', chat.id).length })
          } else {
            setTarget({ project: container, at: index })
          }
          setDndMsg(`${chat.title} lifted. Arrow keys choose position, Left and Right switch projects, Space drops, Escape cancels.`)
        }
        return
      }
      const t = dragState.current.target ?? { project: '', at: 0 }
      const list = liveMembers(t.project, chat.id)
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const d = e.key === 'ArrowDown' ? 1 : -1
        setTarget({ project: t.project, at: Math.max(0, Math.min(list.length, t.at + d)) })
        setDndMsg(`Destination position ${Math.max(0, Math.min(list.length, t.at + d)) + 1} of ${list.length + 1}.`)
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault()
        const keys = live.current.zoneKeys
        const i = keys.indexOf(t.project)
        const next = keys[(i + (e.key === 'ArrowRight' ? 1 : keys.length - 1)) % keys.length]
        const nl = liveMembers(next, chat.id)
        setTarget({ project: next, at: nl.length })
        setDndMsg(`Destination project ${next ? (live.current.projects.find((f) => f.id === next)?.name ?? 'project') : 'Recent'}. Position ${nl.length + 1}.`)
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        endDrag(true)
      } else if (e.key === 'Home') {
        e.preventDefault()
        setTarget({ project: t.project, at: 0 })
      } else if (e.key === 'End') {
        e.preventDefault()
        setTarget({ project: t.project, at: list.length })
      }
    },
  }), [endDrag, liveMembers])

  /** A narrow-screen drawer must get out of the way after navigation; on
   *  desktop the sidebar stays exactly where it is. */
  const onNavigate = useCallback(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) toggle()
  }, [toggle])
  const dnd = useMemo(() => ({ register: registerRow, handle: rowHandle, activeId: dragId }), [registerRow, rowHandle, dragId])

  const rows = (l: Chat[], container: string) => {
    // The dragged row is replaced by the live placeholder so the destination
    // index always refers to the visible rows (no duplicates, no gaps). The
    // source index is carried through the pass instead of searched per row.
    const shown: { c: Chat; index: number }[] = []
    l.forEach((c, index) => { if (c.id !== dragId) shown.push({ c, index }) })
    const drop = dragId && target && container !== 'pinned' && container !== 'temporary' && container === target.project
      ? Math.max(0, Math.min(target.at, shown.length))
      : -1
    const items: ReactNode[] = []
    shown.forEach(({ c, index }, i) => {
      if (i === drop) items.push(<DndPlaceholder key="__drop" height={box?.h ?? 40} radius={box?.radius} />)
      items.push(<Row key={c.id} c={c} mv={mv} dnd={dnd} container={container} index={index} onNavigate={onNavigate} />)
    })
    if (drop === shown.length) items.push(<DndPlaceholder key="__drop" height={box?.h ?? 40} radius={box?.radius} />)
    return items
  }
  if (!open) return null
  const timeLeft = (c: Chat) => {
    if (!c.expiresAt) return 'until you leave'
    const mins = Math.max(0, Math.ceil((c.expiresAt - clock) / 60000))
    return mins >= 60 ? `${Math.floor(mins / 60)}h left` : `${mins}m left`
  }
  // Cap the temporary section at 30% of the sidebar so it can never crowd out
  // projects and Recent; beyond the cap the chat list scrolls within the frame.
  const tempMaxH = sideH ? Math.floor(sideH * 0.3) : undefined
  // How many temporary chats show before the section needs expanding. 0 means
  // "only the one I am reading" (none when a temporary chat is not open), 6
  // means everything.
  const tempPref = s.prefs.tempShow ?? 2
  const tempBase = tempPref >= 6 ? temporary : tempPref === 0 ? temporary.filter((c) => c.id === s.chat) : temporary.slice(0, tempPref)
  // A temporary chat that is still replying (or finished while another chat
  // was open) stays listed past that limit, so a background chat cannot vanish
  // from the sidebar mid-answer or before it is read. Expanding the section
  // lists everything regardless; the settings turn each exception off.
  const keepStreaming = s.prefs.tempShowStreaming !== false
  const keepFinished = s.prefs.tempShowDone !== false
  const tempVisible = !collapsed.temporary && (tempOpen || tempBase === temporary) ? temporary
    : keepStreaming || keepFinished ? temporary.filter((c) =>
      (!collapsed.temporary && tempBase.includes(c))
      || (keepStreaming && s.busyChats?.[c.id] === true)
      || (keepFinished && s.doneChats?.[c.id] === true))
    : collapsed.temporary ? [] : tempBase
  const tempMore = temporary.length - tempVisible.length
  /* Two row shapes on purpose: a menu item sits on a `surf` popup and highlights
   * with `hov`, while a sidebar row sits on `side` and steps up to `surf` — the
   * same ladder the chat rows above it use. One shared class made the library
   * highlight twice as loud as every row beside it. */
  const item = 'side-item group flex w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm hover:bg-hov'
  const libRow = 'side-item group flex w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm transition-colors hover:bg-surf'
  const curChat = s.chats.find((c) => c.id === s.chat)
  const safeWidth = clampSidebarWidth(width)
  const startChat = (temporary: boolean) => {
    changeQuery('')
    setShowArchived(false)
    s.newChat(temporary)
    focusComposer()
    onNavigate()
  }
  return (
    <aside ref={asideRef} aria-label="Chats and projects" style={{ width: safeWidth, maxWidth: '90vw', padding: 'var(--ui-side-pad)', gap: 'var(--ui-side-gap)' }} className="side-shell sd-fade-body z-20 flex min-w-0 shrink-0 flex-col bg-side max-md:fixed max-md:inset-y-0 max-md:left-0">
      <div className="flex items-center gap-2">
        <NewChatButton temporary={!!s.prefs.temporaryByDefault} start={startChat} />
        <Btn icon={PanelLeftClose} title="Hide sidebar" onClick={toggle} />
      </div>
      <SearchInput value={q} set={changeQuery} clear label="Search titles and messages"
        placeholder={showArchived ? 'Search archived chats' : 'Search chats'}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape' && q) {
            e.stopPropagation()
            changeQuery('')
          } else if (e.key === 'Enter' && hits[0] && !searching) {
            e.preventDefault()
            jump(hits[0].chatId, hits[0].msgId)
          }
        }} />
      <nav ref={navRef} aria-label="Chats" data-dnd-scroll="" className="-mx-1 flex-1 space-y-3 overflow-y-auto px-1">
        {k ? (
          <div aria-busy={searching}>
            <div role="group" aria-label="Search in" className="mb-3 flex flex-wrap gap-1 rounded-xl bg-surf/60 p-1">
              {([['all', 'All'], ['titles', 'Titles'], ['user', 'You'], ['assistant', 'Replies']] as const).map(([key, label]) =>
                <button key={key} type="button" aria-pressed={scope === key} onClick={() => setScope(key)}
                  className={cx('min-h-8 flex-1 rounded-lg px-1.5 text-xs font-medium transition-colors',
                    scope === key ? 'bg-hov text-tx' : 'text-mu hover:text-tx')}>{label}</button>
              )}
            </div>
            <div role="status" className="px-2.5 pb-1 text-xs font-medium text-mu">
              {hits.length ? `Top matches (${hits.length})` : 'No matches'}
            </div>
            {!hits.length && scope !== 'all' && <button className="px-2.5 py-2 text-sm text-ac hover:underline" onClick={() => setScope('all')}>Search all fields</button>}
            <div className="side-rows">{hits.map((h) => {
              const c = s.chats.find((x) => x.id === h.chatId)
              if (!c) return null
              return (
                <button key={h.chatId} onClick={() => jump(h.chatId, h.msgId)} className={cx('side-item block w-full rounded-lg px-2.5 text-left text-sm transition-colors hover:bg-surf', s.chat === h.chatId && 'bg-hov')}>
                  <span className="flex items-center gap-2">
                    {c.pin ? <Pin size={13} className="shrink-0 text-ac" /> : <span aria-hidden="true" className="size-[13px] shrink-0" />}
                    <span className="fade-name font-medium">{c.title}</span>
                  </span>
                  {!h.title && (h.pre || h.match) && (
                    <span className="mt-1 line-clamp-2 break-words text-xs leading-relaxed text-mu">{h.pre.length > 16 ? '…' + h.pre.slice(-16) : h.pre}<mark className="rounded-sm bg-ac/25 px-0.5 text-tx">{h.match}</mark>{h.post}</span>
                  )}
                </button>
              )
            })}
            </div>
          </div>
        ) : (
        <>
        {showArchived ? (
          <div ref={registerZone('archived')}>
            <div className="px-2.5 pb-1 text-xs font-medium text-mu">Archived chats</div>
            <div className="side-rows sd-fade-body">{rows(L, 'archived')}</div>
            {!L.length && <p className="px-2.5 py-2 text-sm text-mu">{k ? 'No archived chats match.' : 'No archived chats. Choose Archive from a chat’s menu to move it here.'}</p>}
          </div>
        ) : (<>
        {!!needs.length && (
          <div>
            <div className="flex items-center justify-between px-2.5 pb-1 text-xs font-medium" style={{ color: 'var(--ac2)' }}>
              <span>Needs you</span>
              <span className="tabular-nums">{needs.length}</span>
            </div>
            <div className="side-rows sd-fade-body">
              {needs.map((c) => <Row key={`need-${c.id}`} c={c} mv={mv} dnd={null} container="needs" index={0} onNavigate={onNavigate} />)}
            </div>
          </div>
        )}
        <NeedsYouTray />
        {!!pinned.length && <div>
          <div className="flex">{section('pinned', 'Pinned', pinned.length)}</div>
          {!collapsed.pinned && <div className="side-rows sd-fade-body">{rows(pinned, 'pinned')}</div>}
        </div>}
        <div>
          <div className="flex items-center pr-1 text-xs font-medium text-mu">
            {s.projects.length ? section('projects', 'Projects', s.projects.length) :
              <button onClick={() => setNewModal(true)} className="flex flex-1 items-center gap-2 px-2.5 py-2 hover:text-tx"><FolderPlus size={16} />New project</button>}
            <span className="flex items-center gap-0.5">
              <button aria-label="Organize chats into projects" title="Organize chats into projects and suggest new ones" disabled={s.organizeBusy} onClick={() => void s.organizeChats()} className="-my-1 grid size-6 place-items-center rounded-md hover:text-tx disabled:opacity-50"><Sparkles size={14} className={cx(s.organizeBusy && 'animate-pulse')} /></button>
              {!!s.projects.length && <button aria-label="New project" title="New project" onClick={() => setNewModal(true)} className="-my-1 grid size-6 place-items-center rounded-md hover:text-tx"><FolderPlus size={14} /></button>}
            </span>
          </div>
          {s.projectSuggestions.slice(0, 2).map((sg) => (
            <div key={sg.id} className="mt-1.5 rounded-xl border border-bor bg-surf/50 p-2.5 text-xs">
              <div className="truncate font-medium text-tx">{sg.name}</div>
              <div className="mt-0.5 text-mu">{sg.chatIds.length} chats · {sg.reason}</div>
              <div className="mt-2 flex items-center gap-1.5">
                <Btn v="soft" compact icon={Check} onClick={() => s.acceptProjectSuggestion(sg.id)}>Create project</Btn>
                <Btn compact icon={X} title="Dismiss suggestion" onClick={() => s.dismissProjectSuggestion(sg.id)} />
              </div>
            </div>
          ))}
          {orderedProjects.length > 0 && (!collapsed.projects || dragId) && <div className="side-rows sd-fade-body">
          {orderedProjects.map((f) => {
            const group = projectRows.get(f.id) ?? []
            // Projects stay collapsed unless they are the context the reader is
            // in: the open project home, or a chat that belongs to the project.
            const o = s.activeProject === f.id || curChat?.project === f.id
            const l = o ? sortChatsByActivity(group, activitySort) : group
            const active = s.activeProject === f.id
            return (
              <div key={f.id} ref={registerZone(f.id)} className="rounded-lg">
                <div className={cx('group flex items-center rounded-lg pr-1 text-sm transition-colors hover:bg-surf', active && 'bg-hov')}>
                  {fe === f.id ? <Name v={f.name} save={(t) => s.renameProject(f.id, t)} done={() => setFe('')} /> : (
                    <button onClick={() => { s.openProject(f.id); onNavigate() }} onDoubleClick={() => setFe(f.id)}
                      title="Open the project overview"
                      aria-expanded={o} className="side-item flex min-w-0 flex-1 items-center gap-2 px-2.5 text-left">
                      <Folder size={16} className={active ? 'shrink-0 text-ac' : 'shrink-0 text-mu'} />
                      <span className="min-w-0 flex-1 truncate">{f.name}</span>
                      <span className="text-xs tabular-nums text-mu">{group.length}<span className="sr-only"> chats</span></span>
                      <ChevronRight size={14} className={cx('shrink-0 text-mu transition-transform', o && 'rotate-90')} />
                    </button>
                  )}
                  <span className="hidden shrink-0 max-md:flex md:group-hover:flex md:group-focus-within:flex">
                    <button aria-label={`Rename ${f.name}`} title="Rename project" onClick={() => setFe(f.id)} className={act}><Pencil size={14} /></button>
                    <button aria-label={`Delete ${f.name} project`} title="Delete project (its chats are kept)" onClick={() => setProjectId(f.id)} className={cx(act, 'hover:text-er')}><Trash2 size={14} /></button>
                  </span>
                </div>
                {o && <div className="ml-4 border-l border-bor pl-2"><div className="side-rows sd-fade-body">{rows(l, f.id)}{!l.length && !dragId && <p className="px-2.5 py-1 text-xs text-mu/70">Drop chats here.</p>}</div></div>}
              </div>
            )
          })}
          </div>}
        </div>
        {temporary.length > 0 && (
          <div className="flex flex-col rounded-lg" style={{ maxHeight: tempMaxH }}>
            <div className="flex shrink-0">{section('temporary', 'Temporary chats', temporary.length)}</div>
            <div className="side-rows sd-fade-body min-h-0 overflow-y-auto">
              {tempVisible.map((c) => <Row key={c.id} c={c} mv={mv} dnd={null} container="temporary" index={0} onNavigate={onNavigate} time={timeLeft(c)} />)}
            </div>
            {!collapsed.temporary && (tempMore > 0 || tempOpen) && (
              <button onClick={() => setTempOpen((v) => !v)} aria-expanded={tempOpen} className={cx('shrink-0 rounded-lg px-2.5 text-left text-xs font-medium text-mu hover:bg-surf hover:text-tx', tempVisible.length > 0 ? 'mt-0.5 py-1.5' : 'py-1')}>
                {tempOpen ? 'Show less' : `Show more (${tempMore})`}
              </button>
            )}
          </div>
        )}
        {(free.length > 0 || dragId) && <div ref={registerZone('')}>
          <div className="flex">{section('recent', 'Recent', free.length)}</div>
          {(!collapsed.recent || dragId) && <div className="side-rows sd-fade-body">{rows(free, '')}</div>}
        </div>}
        {!!marks.length && (
          <div>
            <div className="flex items-center justify-between px-2.5 pb-1 text-xs font-medium text-mu">
              <span>Bookmarks</span>
              <span className="tabular-nums">{marks.length}</span>
            </div>
            <div className="side-rows sd-fade-body">
              {(marksAll ? marks : marks.slice(0, 4)).map((b) => (
                <div key={b.msgId} className="group flex items-center rounded-lg pr-1 text-sm transition-colors hover:bg-surf">
                  <button onClick={() => jump(b.chatId, b.msgId)} title={`${b.chatTitle}: ${b.text}`} className="side-item flex min-w-0 flex-1 items-start gap-2 px-2.5 text-left">
                    <Bookmark size={14} className="mt-0.5 shrink-0 text-ac" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="fade-name block text-xs font-medium">{b.chatTitle}</span>
                      <span className="mt-0.5 block truncate text-xs text-mu">{b.text || 'Empty message'}</span>
                    </span>
                  </button>
                  <button onClick={() => useS.getState().bookmarkMsg(b.msgId)} aria-label={`Remove bookmark from ${b.chatTitle}`} title="Remove bookmark" className="hidden size-7 shrink-0 place-items-center rounded-md text-mu hover:bg-hov hover:text-tx group-hover:grid group-focus-within:grid max-md:grid"><X size={13} /></button>
                </div>
              ))}
            </div>
            {marks.length > 4 && (
              <button onClick={() => setMarksAll((v) => !v)} aria-expanded={marksAll} className="mt-0.5 w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-mu hover:bg-surf hover:text-tx">
                {marksAll ? 'Show less' : `Show all (${marks.length})`}
              </button>
            )}
          </div>
        )}
        </>)}
        </>
        )}
      </nav>
      {featOn(s, 'library') && library.length > 0 && (
        <div className="space-y-0.5">
          <div className="flex">{section('library', 'Library')}</div>
          {!collapsed.library && <div className="max-h-[30dvh] overflow-y-auto">
              {library.map(([key, l, I, n]) => (
                <button key={key} onClick={() => cfg(key)} className={libRow}>
                  <I size={16} className="text-mu transition-colors group-hover:text-tx" /><span className="flex-1 text-left">{l}</span>{n !== null && <span className="text-xs text-mu">{n}</span>}
                </button>
              ))}
          </div>}
        </div>
      )}
      <div className="flex items-center gap-1 border-t border-bor pt-2">
        <Btn icon={Settings} className="flex-1 justify-start" onClick={() => cfg('overview')}>Settings</Btn>
        <Btn icon={showArchived ? ArchiveRestore : Archive} title={showArchived ? 'Back to chats' : 'Show archived chats'} aria-pressed={showArchived} onClick={() => setShowArchived((v) => !v)} />
        <span ref={themeTriggerRef} className="inline-flex"><Btn icon={Palette} title={`Theme: ${THEMES[themeKeyOf(s)]} · Shift-click to cycle`} aria-haspopup="menu" aria-expanded={!!themeMenu} onClick={(e) => {
          // Shift-click keeps the old gesture: cycle to the next theme.
          if (e.shiftKey) { s.patch({ ...themePatch(s, thNext as keyof typeof THEMES, resolvedMode), prefs: { ...s.prefs, fontOverrides: {} } }); return }
          const r = e.currentTarget.getBoundingClientRect()
          setThemeMenu({ x: r.right, y: r.top })
        }} /></span>
      </div>
      {themeMenu && (
        <ContextMenu menuRef={themeMenuRef} label="Choose a theme" onKeyDown={themeMenuKeys} className="max-h-[min(65dvh,28rem)] overflow-y-auto"
          left={Math.max(8, Math.min(themeMenu.x - 208, (typeof window !== 'undefined' ? window.innerWidth : 0) - 216))} top={Math.max(8, themeMenu.y - 8 - Math.min(window.innerHeight * 0.65, 448, (th.length + menuThemes.length) * 40 + 104))}>
          <div className="px-2.5 pb-1 text-xs font-medium text-mu">{resolvedMode === 'light' ? 'Light themes' : 'Dark themes'}</div>
          {th.map((k) => {
            const active = k === thCur
            const accent = k === 'custom' ? (resolvedMode === 'light' ? s.customLightColors.ac : s.customDarkColors.ac) : THEME_COLORS[k]?.ac
            return (
              <button key={k} role="menuitemradio" aria-checked={active} onClick={() => {
                s.patch({ ...themePatch(s, k as keyof typeof THEMES, resolvedMode), prefs: { ...s.prefs, fontOverrides: {} } })
                setThemeMenu(null)
              }} className={item}>
                <span aria-hidden="true" className="size-4 shrink-0 rounded-full border border-bor" style={{ background: accent }} />
                <span className="min-w-0 flex-1 truncate">{THEMES[k as keyof typeof THEMES]}</span>
                {active && <Check size={14} className="shrink-0 text-ac" />}
              </button>
            )
          })}
          {menuThemes.length > 0 && <div className="mt-1 border-t border-bor px-2.5 py-2 text-xs font-medium text-mu">Saved themes</div>}
          {menuThemes.map(t => (
            <button key={t.id} role="menuitem" className={item} onClick={() => { s.applySavedTheme(t.id); setThemeMenu(null) }}>
              <span aria-hidden="true" className="size-4 shrink-0 rounded-full border border-bor" style={{ background: t.theme.accent }} />
              <span className="truncate">{t.name}</span>
            </button>
          ))}
          <button role="menuitem" className={item} onClick={() => { setThemeMenu(null); cfg('look#theme-picker') }}>
            <Settings size={16} />Manage themes
          </button>
        </ContextMenu>
      )}
      {menu && (
        <ContextMenu menuRef={projectMenuRef} label="Move chat to a project" onKeyDown={projectMenuKeys} left={Math.min(menu.x, Math.max(8, (typeof window !== 'undefined' ? window.innerWidth : 0) - 216))} top={Math.min(menu.y, Math.max(8, (typeof window !== 'undefined' ? window.innerHeight : 0) - (60 + (s.projects.length + 1) * 36)))}>
          <button role="menuitem" onClick={() => { s.moveChat(menu.id, ''); setMenu(null) }} className={item}><FolderMinus size={16} className="text-mu transition-colors group-hover:text-tx" />Recent</button>
          {orderedProjects.map((f) => <button key={f.id} role="menuitem" onClick={() => { s.moveChat(menu.id, f.id); setMenu(null) }} className={item}><Folder size={16} className="text-mu transition-colors group-hover:text-tx" /><span className="truncate">{f.name}</span></button>)}
          {!s.projects.length && <p className="px-2.5 py-2 text-xs text-mu">Create a project first with the project button.</p>}
        </ContextMenu>
      )}
      {projectId && <Confirm title="Delete this project?" text="The project is removed; its chats are kept and move back to Recent." ok="Delete project" close={() => setProjectId('')} run={() => s.delProject(projectId)} />}
      {newModal && <ProjectModal close={() => setNewModal(false)} />}
      <DndLiveRegion message={dndMsg} />
    </aside>
  )
}
