import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useS, exportChat, featOn, themeFontsOf } from './store'
import { isArchivedChatExpired } from './archive'
import { combo, rec } from './engine'
import { clampSidebarWidth, clampWidgetWidth } from './layout'
import { canUseDOM, focusComposer, useThemeCss, useResolvedMode, useStyleCss, useVisualPrefs, usePanelResize } from './hooks'
import { useFontCss, sanitizeFontName } from './fonts'
import { nextThemePatch, stepModelSelection } from './selection'
import { Sidebar } from './components/Sidebar'
import { Chat } from './components/Chat'
const Welcome = retryable<{ addEndpoint: () => void; close: () => void }>(() => import('./components/Welcome').then((m) => ({ default: m.Welcome })), { fallback: null })
import { Notice } from './components/Toast'

/* Settings, the command palette, the widget rail and the share view are all
 * opened on demand. Loading them lazily keeps their editors, charts and share
 * reader off the first-paint path; the chat shell and composer stay eager.
 * `retryable` loads through the chunk-recovery path and, if the chunk still
 * cannot be fetched, shows a small retry panel in place instead of throwing
 * to the boundary below and replacing the whole screen. */
const Settings = retryable<{ tab: string; setTab: (t: string) => void }>(() => import('./components/Settings').then((m) => ({ default: m.Settings })), { loading: <div role="status" className="fixed inset-0 z-40 grid place-items-center bg-bg/70 text-sm text-mu backdrop-blur-sm">Loading settings…</div> })
const Palette = retryable<{ close: () => void; cfg: (t: string) => void; toggleSide: () => void }>(() => import('./components/Palette').then((m) => ({ default: m.Palette })))
const Widgets = retryable<{ width: number }>(() => import('./components/Widgets').then((m) => ({ default: m.Widgets })), { fallback: null })
const ShareView = retryable<{ id: string }>(() => import('./components/ShareView').then((m) => ({ default: m.ShareView })), { loading: <div role="status" className="grid h-dvh place-items-center bg-bg text-sm text-mu">Loading shared chat…</div> })
const FolioBar = retryable<{ deckOpen: boolean; toggleDeck: () => void; cfg: (t: string) => void; pal: () => void; title: string }>(() => import('./components/FolioShell').then((m) => ({ default: m.FolioBar })), { fallback: null })
const FolioDeck = retryable<{ close: () => void; cfg: (t: string) => void }>(() => import('./components/FolioShell').then((m) => ({ default: m.FolioDeck })), { fallback: null })
import { shareIdFromHash, shareHash, updateShare } from './share'
import { chatHash, chatIdFromHash, chatLinkOutcome, historyAction } from './chatRoute'
import { retryable } from './chunkLoad'
import { getStorageWarning, subscribeStorageWarning, SYNC_CHATS_FLAG } from './persistence'
import { Btn } from './components/ui'
import { ErrorBoundary } from './components/ErrorBoundary'
import { dropChatAttachmentBlobs } from './storage/chatBlobs'

const syncChatsOn = (): boolean => {
  try { return localStorage.getItem(SYNC_CHATS_FLAG) === '1' } catch { return false }
}

export default function App() {
  const { themeMode, themeDark, themeLight, customDarkColors, customLightColors, customDarkTheme, customLightTheme, rail, widgets, prefs, setupDone, features } = useS(useShallow((s) => ({
    themeMode: s.themeMode, themeDark: s.themeDark, themeLight: s.themeLight,
    customDarkColors: s.customDarkColors, customLightColors: s.customLightColors,
    customDarkTheme: s.customDarkTheme, customLightTheme: s.customLightTheme,
    rail: s.rail, widgets: s.widgets, prefs: s.prefs, setupDone: s.setupDone, features: s.features,
  })))
  const [storageWarning, setStorageWarning] = useState(getStorageWarning)
  useEffect(() => subscribeStorageWarning(() => setStorageWarning(getStorageWarning())), [])
  const [side, setSide] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1024) >= 768)
  const [deckOpen, setDeckOpen] = useState(false)
  const folio = prefs.uiLayout === 'folio'
  const [cfg, setCfg] = useState('')
  const [pal, setPal] = useState(false)
  const [shareId, setShareId] = useState(() => (canUseDOM() ? shareIdFromHash(window.location.hash) : ''))
  const currentChat = useS((s) => s.chat)
  const activeTitle = useS((s) => {
    const c = s.chats.find((x) => x.id === s.chat)
    if (c) return c.title
    const p = s.activeProject ? s.projects.find((x) => x.id === s.activeProject) : undefined
    if (p) return p.name
    return s.chat === '' && s.newChatPending === 'temporary' ? 'Temporary chat' : 'New chat'
  })
  const chatRoute = useRef(false)
  const routeReady = useRef(false)
  const prevChat = useRef(currentChat)
  const prevSettingsOpen = useRef(!!cfg)
  const resumedRuns = useRef(false)
  const pendingChat = useRef('')
  useEffect(() => {
    if (!canUseDOM()) return
    const openRoute = () => {
      // A share link replaces the whole shell with the read-only view.
      const share = shareIdFromHash(window.location.hash)
      setShareId(share)
      if (share) return
      const chatId = chatIdFromHash(window.location.hash)
      pendingChat.current = ''
      if (chatId) {
        chatRoute.current = true
        const st = useS.getState()
        const outcome = chatLinkOutcome(st.chats.some((c) => c.id === chatId), syncChatsOn())
        if (outcome === 'open') {
          if (st.chat !== chatId) st.patch({ chat: chatId, activeProject: '' })
        } else if (outcome === 'wait') {
          pendingChat.current = chatId
          st.patch({ notice: { t: 'Opening this chat once sync brings it to this device.' } })
        } else {
          st.patch({ notice: { t: 'That chat link is not available in this browser. Chat links only open where the chat is stored.' } })
        }
        setCfg('')
        return
      }
      const route = window.location.hash.replace(/^#\/?/, '')
      if (route === 'chat') { setCfg(''); return }
      const match = route.match(/^settings(?:\/([^#]+))?(?:#(.+))?$/)
      if (match) setCfg(match[2] ? `${match[1] || 'eps'}#${match[2]}` : (match[1] || 'eps'))
    }
    openRoute()
    window.addEventListener('hashchange', openRoute)
    window.addEventListener('popstate', openRoute)
    return () => {
      window.removeEventListener('hashchange', openRoute)
      window.removeEventListener('popstate', openRoute)
    }
  }, [])
  // A link that arrived before sync delivered its chat opens as soon as it lands.
  useEffect(() => useS.subscribe((s, prev) => {
    const id = pendingChat.current
    if (!id || s.chats === prev.chats || !s.chats.some((c) => c.id === id)) return
    pendingChat.current = ''
    if (s.chat !== id) s.patch({ chat: id, activeProject: '' })
  }), [])
  useEffect(() => {
    if (!canUseDOM() || shareId) return
    const hash = cfg ? `#settings/${cfg}` : chatHash(currentChat)
    if (window.location.hash === hash) {
      routeReady.current = true
      prevChat.current = currentChat
      prevSettingsOpen.current = !!cfg
      return
    }
    const url = `${window.location.pathname}${window.location.search}${hash}`
    // First paint and deep-link restoration normalize the URL without adding
    // an extra entry. Later chat switches push; tab changes within Settings
    // replace so Back closes Settings instead of walking every tab.
    const action = historyAction({ ready: routeReady.current, sameHash: false, prevChat: prevChat.current, chat: currentChat, prevSettingsOpen: prevSettingsOpen.current, settingsOpen: !!cfg })
    if (action === 'push') window.history.pushState(null, '', url)
    else if (action === 'replace') window.history.replaceState(null, '', url)
    routeReady.current = true
    prevChat.current = currentChat
    prevSettingsOpen.current = !!cfg
  }, [cfg, shareId, currentChat])
  const resize = usePanelResize()
  const resolvedMode = useResolvedMode(themeMode)
  useFontCss(themeFontsOf({ themeMode, themeDark, themeLight, customDarkTheme, customLightTheme, prefs }, resolvedMode))
  useStyleCss(prefs.stylePreset, prefs.density, prefs.uiSpacing)
  useVisualPrefs(prefs.textScale, prefs.codeWrap, prefs.reduceTransparency, prefs.highContrast, prefs.uiLayout)
  // Reduced transparency removes the modal blur entirely rather than dimming
  // it, so the overlay switch is the single source of the flat look.
  useThemeCss({
    themeMode, themeDark, themeLight, customDarkColors, customLightColors, resolvedMode,
    modalBlur: prefs.reduceTransparency ? 0 : 12,
  })
  useEffect(() => {
    if (!canUseDOM()) return
    const purge = () => {
      const s = useS.getState(), now = Date.now()
      const expired = s.chats.filter(c =>
        (c.temporary && ((s.prefs.tempHours === 0 && c.id !== s.chat && !s.busyChats?.[c.id]) || (c.expiresAt != null && c.expiresAt <= now)))
        || (c.archived === true && isArchivedChatExpired(c.archivedAt, s.prefs.archiveDays, now)))
      if (expired.length) {
        const ids = new Set(expired.map(c => c.id)), chats = s.chats.filter(c => !ids.has(c.id))
        void dropChatAttachmentBlobs(expired)
        s.patch({ chats, chat: ids.has(s.chat) ? chats[0]?.id ?? '' : s.chat })
      }
    }
    purge()
    const timer = setInterval(purge, 15000)
    const leave = () => {
      const s = useS.getState()
      if (s.prefs.tempHours === 0) {
        const gone = s.chats.filter(c => c.temporary)
        const chats = s.chats.filter(c => !c.temporary)
        if (gone.length) void dropChatAttachmentBlobs(gone)
        s.patch({ chats, chat: s.chats.find(c => c.id === s.chat)?.temporary ? chats[0]?.id ?? '' : s.chat })
      }
    }
    window.addEventListener('pagehide', leave)
    return () => { clearInterval(timer); window.removeEventListener('pagehide', leave) }
  }, [])
  // Durable hydration completes before mounting. Restore this device's last
  // selected chat for the default mode; explicit startup modes still apply.
  useEffect(() => {
    if (!canUseDOM() || chatRoute.current) return
    const st = useS.getState()
    const mode = st.prefs.startup ?? 'recent'
    if (mode === 'new' || mode === 'temporary') { st.newChat(mode === 'temporary'); return }
    const current = st.chats.find(c => c.id === st.chat)
    if (mode === 'recent' && (current || st.chat === '')) return
    const pick = mode === 'permanent' ? st.chats.find(c => !c.temporary && !c.archived) : st.chats.find(c => !c.archived)
    if (st.chat !== (pick?.id ?? '')) st.patch({ chat: pick?.id ?? '' })
  }, [])
  // A fresh tab cannot continue a run where it left off, but it can restart it
  // from the last persisted reply and tool rounds. StrictMode replays effects,
  // so only the first call may resume anything.
  useEffect(() => {
    if (!canUseDOM() || resumedRuns.current) return
    resumedRuns.current = true
    useS.getState().resumeOrphanedRuns()
  }, [])
  // Auto-updating shares: when a chat with `auto` set changes, refresh its
  // snapshot (debounced). Best-effort; a failure keeps the old hash so the next
  // change retries.
  useEffect(() => {
    if (!canUseDOM()) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let running = false
    const run = async () => {
      if (running) return
      running = true
      try {
        for (const rec of useS.getState().shares.filter((s) => s.auto)) {
          const chat = useS.getState().chats.find((c) => c.id === rec.chatId)
          if (!chat) continue
          const hash = shareHash(chat)
          if (!hash || hash === rec.hash) continue
          try {
            await updateShare(rec.id, rec.token, chat, { private: rec.private })
            useS.getState().patch({ shares: useS.getState().shares.map((x) => (x.id === rec.id ? { ...x, hash } : x)) })
          } catch { /* keep the old hash so a later change retries */ }
        }
      } finally { running = false }
    }
    const unsub = useS.subscribe((s, prev) => {
      if (s.chats === prev.chats || !s.shares.some((x) => x.auto)) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => { timer = null; void run() }, 1500)
    })
    return () => { unsub(); if (timer) clearTimeout(timer) }
  }, [])
  useEffect(() => {
    if (!canUseDOM()) return
    // Ordinary replies are journaled and resumed on the next visit, so only a
    // research run (which is not resumed) still asks before closing.
    const f = (e: BeforeUnloadEvent) => {
      const research = useS.getState().chats.some((c) => c.msgs.some((m) => m.research && ['running', 'writing', 'planning', 'questions', 'plan', 'tier-pick'].includes(m.research.status)))
      if (research) e.preventDefault()
    }
    window.addEventListener('beforeunload', f)
    return () => window.removeEventListener('beforeunload', f)
  }, [])
  // Opt-in local backups run lazily (boot and returning to the tab), not on a
  // timer: the snapshot is only useful once a day and never worth blocking a
  // keystroke for.
  useEffect(() => {
    if (!canUseDOM()) return
    const run = () => { void import('./storage/localBackup').then(({ maybeRunDailyBackup }) => maybeRunDailyBackup()).catch(() => {}) }
    const boot = setTimeout(run, 5000)
    const visibility = () => { if (document.visibilityState === 'visible') run() }
    document.addEventListener('visibilitychange', visibility)
    return () => { clearTimeout(boot); document.removeEventListener('visibilitychange', visibility) }
  }, [])
  useEffect(() => {
    if (!canUseDOM()) return
    const f = (e: KeyboardEvent) => {
      if (rec.on) return
      const st = useS.getState()
      if (!featOn(st, 'shortcuts')) return
      const c = combo(e); if (!c) return
      const s = st, a = Object.entries(s.keys).find(([, v]) => v === c)?.[0]
      if (!a) return
      e.preventDefault()
      if (a === 'palette') setPal((v) => !v)
      else if (a === 'newChat') { s.newChat(); focusComposer() }
      else if (a === 'sidebar') { if (s.prefs.uiLayout === 'folio') setDeckOpen((v) => !v); else setSide((v) => !v) }
      else if (a === 'settings') setCfg((v) => (v ? '' : 'eps'))
      else if (a === 'focus') document.getElementById('composer')?.focus()
      else if (a === 'stop') s.stop()
      else if (a === 'regen') s.regen()
      else if (a === 'widgets') { if (!featOn(s, 'widgets')) setCfg('features'); else if (Object.values(s.widgets).some(Boolean)) s.patch({ rail: !s.rail }); else setCfg('widgets') }
      else if (a === 'theme') s.patch({ ...nextThemePatch(st), prefs: { ...st.prefs, fontOverrides: {} } })
      else if (a === 'export') exportChat()
      else if (a === 'nextModel' || a === 'prevModel') {
        const next = stepModelSelection(s.eps, s.sel, a === 'nextModel' ? 1 : -1)
        if (next) s.patch({ sel: next })
      }
      else if (a === 'tempChat') { s.newChat(true); focusComposer() }
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [])
  if (shareId) return <ShareView id={shareId} />
  return (
    <>
      <a
        href="#conversation"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:border focus:border-bor focus:bg-surf focus:px-3 focus:py-2 focus:text-sm focus:text-tx focus:shadow-lg"
      >Skip to conversation</a>
      <div className={folio ? 'relative z-10 flex h-dvh flex-col overflow-hidden' : 'relative z-10 flex h-dvh overflow-hidden'}>
      {storageWarning && <div role="alert" className="fixed inset-x-3 top-3 z-50 flex flex-wrap items-center gap-2 rounded-xl border border-er bg-bg p-3 text-sm shadow-lg">
        <span className="min-w-0 flex-1">{storageWarning}</span>
        <Btn v="soft" onClick={() => setCfg('data#export')}>Export data</Btn>
        <Btn sm onClick={() => setStorageWarning('')}>Dismiss</Btn>
      </div>}
      {folio ? (
        <>
          <FolioBar deckOpen={deckOpen} toggleDeck={() => setDeckOpen((v) => !v)} cfg={setCfg} pal={() => setPal(true)} title={activeTitle} />
          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            <ErrorBoundary compact fill resetKey={currentChat} title="This chat could not be shown">
              <Chat side={false} toggle={() => setDeckOpen(true)} cfg={setCfg} pal={() => setPal(true)} folio openDeck={() => setDeckOpen(true)} />
            </ErrorBoundary>
            {rail && featOn({ features }, 'widgets') && Object.values(widgets).some(Boolean) && (
              <>
                <div className="fixed inset-0 z-10 lg:hidden" style={{ backgroundColor: 'color-mix(in srgb, var(--scrim) 50%, transparent)' }} onClick={() => useS.getState().patch({ rail: false })} />
                <div role="separator" aria-orientation="vertical" aria-label="Resize widget panel" onPointerDown={resize('widgetWidth', true)} className="shell-resizer hidden w-4 shrink-0 cursor-col-resize lg:block" />
                <Widgets width={clampWidgetWidth(prefs.widgetWidth)} />
              </>
            )}
          </div>
          {deckOpen && <FolioDeck close={() => setDeckOpen(false)} cfg={setCfg} />}
        </>
      ) : (
        <>
          {side && <div className="fixed inset-0 z-10 md:hidden" style={{ backgroundColor: 'color-mix(in srgb, var(--scrim) 50%, transparent)' }} onClick={() => setSide(false)} />}
          <Sidebar open={side} toggle={() => setSide((v) => !v)} cfg={setCfg} width={clampSidebarWidth(prefs.sidebarWidth)} />
          {side && <div role="separator" aria-orientation="vertical" aria-label="Resize sidebar" onPointerDown={resize('sidebarWidth')} className="shell-resizer hidden w-4 shrink-0 cursor-col-resize md:block" />}
          {/* A render failure inside the conversation stays in the conversation:
           *  the sidebar keeps working, and opening another chat resets it. */}
          <ErrorBoundary compact fill resetKey={currentChat} title="This chat could not be shown">
            <Chat side={side} toggle={() => setSide(true)} cfg={setCfg} pal={() => setPal(true)} />
          </ErrorBoundary>
          {rail && featOn({ features }, 'widgets') && Object.values(widgets).some(Boolean) && (
            <>
              <div className="fixed inset-0 z-10 lg:hidden" style={{ backgroundColor: 'color-mix(in srgb, var(--scrim) 50%, transparent)' }} onClick={() => useS.getState().patch({ rail: false })} />
              <div role="separator" aria-orientation="vertical" aria-label="Resize widget panel" onPointerDown={resize('widgetWidth', true)} className="shell-resizer hidden w-4 shrink-0 cursor-col-resize lg:block" />
              <Widgets width={clampWidgetWidth(prefs.widgetWidth)} />
            </>
          )}
        </>
      )}
      {pal && <Palette close={() => setPal(false)} cfg={setCfg} toggleSide={() => (folio ? setDeckOpen((v) => !v) : setSide((v) => !v))} />}
      {cfg && <Settings tab={cfg} setTab={setCfg} />}
      {!setupDone && <Welcome addEndpoint={() => { const s = useS.getState(); if (!s.eps.length) s.add('eps'); setCfg('eps') }} close={() => {}} />}
      </div>
      <Notice cfg={setCfg} />
    </>
  )
}
export { sanitizeFontName }
