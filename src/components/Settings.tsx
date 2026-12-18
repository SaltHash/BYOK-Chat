import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { X, ArrowLeft, ArrowRight, ChevronRight, SlidersHorizontal, LayoutGrid } from 'lucide-react'

import { useS, FEATURES, FEATURE_TABS, featOn, type FeatureId } from '../store'

import { SETTINGS_TABS, SETTINGS_GROUPS, SETTINGS_TAB_HINTS, visibleTabs, searchSettings, splitSettingTarget, linksForTab, groupForTab, type SettingsTabId } from '../settingsCatalog'
import { DataTab, KeysTab } from './Extra'

import { Btn, SearchInput, SearchSelect, DialogPanel, Modal, cx } from './ui'
import { ArenaTab, EpsTab, ToolsTab, FeaturesTab, QualitiesTab, SkillsTab, Pls, Cmds, UsageStats, flashAnchor, warmTab } from './settingsTabs'
import { WorkspaceTab, McpTab, MemoryTab, WidgetsTab, LibraryTab, Chats, VoiceTab, AdvancedTab } from './settingsSystemTabs'
import { SettingsSearchStage, SettingsAtlas } from './settingsSearch'
export { Card } from './settingsPrimitives'









import { ErrorBoundary } from './ErrorBoundary'
import { AppearanceSettings } from './AppearanceSettings'



const ArenaView = () => <ArenaTab />
const EpsView = () => <EpsTab />
const ToolsView = () => <ToolsTab />
const VIEWS: Record<string, () => ReactNode> = { features: FeaturesTab, eps: EpsView, prompts: QualitiesTab, skills: SkillsTab, pls: Pls, cmds: Cmds, workspace: WorkspaceTab, tools: ToolsView, mcp: McpTab, memory: MemoryTab, widgets: WidgetsTab, library: LibraryTab, look: AppearanceSettings, chats: Chats, voice: VoiceTab, keys: KeysTab, data: DataTab, adv: AdvancedTab, arena: ArenaView }

export function Settings({ tab, setTab }: { tab: string; setTab: (t: string) => void }) {
  const features = useS((s) => s.features)
  const showOff = useS((s) => s.prefs.showDisabledFeatures === true)
  const tabs = visibleTabs(features)
  const visibleIds = useMemo(() => new Set(tabs.map(([k]) => k)), [tabs])
  // Disabled features disappear from the nav unless the reader asked to keep
  // them listed (then they stay, marked Off).
  const navGroups = useMemo(() => SETTINGS_GROUPS
    .map((g) => ({ label: g.label, tabs: g.tabs.filter((id) => showOff || visibleIds.has(id)) }))
    .filter((g) => g.tabs.length), [showOff, visibleIds])
  const orderedTabs = useMemo(() => navGroups.flatMap((g) => g.tabs), [navGroups])
  const mobileTabs = useMemo(() => SETTINGS_TABS.filter(([k]) => showOff || visibleIds.has(k)), [showOff, visibleIds])

  const [query, setQuery] = useState('')
  const [resultIndex, setResultIndex] = useState(0)
  const [recent, setRecent] = useState<SettingsTabId[]>([])
  const results = useMemo(() => {
    // Keep the displayed grouping and keyboard order identical: sections first,
    // then individual settings, each in the catalog's score order.
    const all = searchSettings(query)
    return [...all.filter((r) => r.section === 'Section'), ...all.filter((r) => r.section !== 'Section')]
  }, [query])
  const safeResultIndex = results.length ? Math.min(resultIndex, results.length - 1) : 0
  const changeQuery = (v: string) => { setQuery(v); setResultIndex(0) }

  const { tab: rawTab, anchor } = splitSettingTarget(tab)
  const isOverview = rawTab === 'overview'
  const active: SettingsTabId = SETTINGS_TABS.find(([k]) => k === rawTab)?.[0] ?? 'features'
  const activeMeta = SETTINGS_TABS.find(([k]) => k === active)!
  const ActiveIcon = activeMeta[2]
  const activeGroup = groupForTab(active)
  const activeLinks = useMemo(() => (isOverview ? [] : linksForTab(active)), [isOverview, active])
  const activeIdx = orderedTabs.indexOf(active)
  const prevTab = !isOverview && activeIdx > 0 ? orderedTabs[activeIdx - 1] : null
  const nextTab = !isOverview && activeIdx >= 0 && activeIdx < orderedTabs.length - 1 ? orderedTabs[activeIdx + 1] : null
  const disabledFeature = isOverview
    ? undefined
    : Object.entries(FEATURE_TABS).find(([f, ids]) => (ids as string[]).includes(active) && !featOn({ features }, f as FeatureId))?.[0] as FeatureId | undefined
  const featureLabel = FEATURES.find(([id]) => id === disabledFeature)?.[1] ?? 'This feature'

  const navigateTo = (target: string) => {
    changeQuery('')
    const parsed = splitSettingTarget(target)
    if (parsed.tab === active && parsed.anchor && !isOverview) {
      try { window.dispatchEvent(new CustomEvent('byok:anchor', { detail: parsed.anchor })) } catch { /* ignore */ }
      setTimeout(() => flashAnchor(parsed.anchor), 30)
      return
    }
    setTab(target)
  }

  useEffect(() => {
    if (isOverview) return
    setRecent((prev) => [active, ...prev.filter((x) => x !== active)].slice(0, 5))
  }, [active, isOverview])

  const V = VIEWS[active] ?? FeaturesTab
  const settingsOpacity = useS((s) => s.prefs.settingsOpacity)
  const settingsTabs = useS((s) => s.prefs.settingsTabs ?? 'vertical')
  const settingsWidth = 1120
  const settingsHeight = 820
  /* The pane keeps its scroll offset across a tab change unless it is reset,
     which opened every tab that follows a long one part-way down. */
  const pane = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (pane.current) pane.current.scrollTop = 0 }, [active, isOverview])
  useEffect(() => {
    if (!anchor || isOverview) return
    // Cards listen for this and open themselves when the anchor lives inside
    // one: the element does not exist in the DOM until they do, so dispatching
    // before the scroll is what makes deep links into collapsed cards work.
    try { window.dispatchEvent(new CustomEvent('byok:anchor', { detail: anchor })) } catch { /* scroll still runs */ }
    const t = setTimeout(() => flashAnchor(anchor), 60)
    return () => clearTimeout(t)
  }, [active, anchor, disabledFeature, isOverview])
  useEffect(() => {
    const jump = (e: Event) => {
      const t = (e as CustomEvent<string>).detail
      if (typeof t === 'string' && t) setTab(t)
    }
    window.addEventListener('byok:setting', jump)
    return () => window.removeEventListener('byok:setting', jump)
  }, [setTab])
  /* Focus the settings search from anywhere in the panel: "/" when not typing,
     or Cmd/Ctrl+K. Nested dialogs keep their own keyboard handling. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (document.querySelectorAll('[role="dialog"]').length > 1) return
      const target = e.target as HTMLElement | null
      const typing = !!target?.closest('input, textarea, select, [contenteditable="true"]')
      const modK = (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k'
      if (!modK && (e.key !== '/' || e.shiftKey || typing)) return
      const el = document.getElementById('settings-search-omni') as HTMLInputElement | null
      if (!el) return
      e.preventDefault()
      el.focus()
      el.select()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    if (!query.trim()) return
    document.getElementById('settings-results-stage')?.querySelector<HTMLElement>(`[data-settings-result="${safeResultIndex}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [query, safeResultIndex, results.length])

  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (!query.trim()) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!results.length) return
      e.preventDefault()
      setResultIndex((i) => {
        const cur = Math.min(i, results.length - 1)
        return e.key === 'ArrowDown' ? Math.min(results.length - 1, cur + 1) : Math.max(0, cur - 1)
      })
    } else if (e.key === 'Enter') {
      if (!results.length) return
      e.preventDefault()
      navigateTo(results[safeResultIndex].target)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      changeQuery('')
    }
  }

  const searching = query.trim().length > 0

  return (
    <Modal close={() => setTab('')} blur={false} opacity={settingsOpacity} labelledBy="settings-title">
      <DialogPanel padded={false} gap={false} style={{ width: `min(${settingsWidth}px, 100%)`, height: `min(${settingsHeight}px, 92dvh)` }} className="settings-root overflow-hidden">
        {/* Top Command Bar: unified across desktop and mobile so search and the
            Atlas are always one click or one "/" keystroke away. */}
        <div className="flex h-14 shrink-0 items-center gap-3 border-b border-bor bg-side px-4 sm:h-16 sm:px-5">
          <button
            type="button"
            onClick={() => navigateTo('overview')}
            title="View all settings"
            className="flex shrink-0 items-center gap-2.5 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-hov/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50"
          >
            <SlidersHorizontal size={17} aria-hidden="true" className="shrink-0 text-ac" />
            <h2 id="settings-title" className="font-display text-[18px] font-semibold leading-6 tracking-[-0.015em] text-tx">Settings</h2>
          </button>
          <div className="relative mx-auto min-w-0 max-w-md flex-1">
            <SearchInput
              id="settings-search-omni"
              size="sm"
              value={query}
              set={changeQuery}
              label="Search all settings"
              placeholder="Jump to any setting…"
              clear
              onKeyDown={onSearchKey}
            />
            {!query && (
              <kbd aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-bor bg-bg px-1.5 py-0.5 font-mono text-[10px] leading-4 text-mu sm:inline">/</kbd>
            )}
          </div>
          <Btn sm icon={X} title="Close settings" onClick={() => setTab('')} />
        </div>

        <div className={cx('flex min-h-0 flex-1', settingsTabs === 'horizontal' && 'flex-col')}>
          {/* Desktop Navigation Rail (hidden when the horizontal tab bar is chosen) */}
          <nav aria-label="Settings sections" className={cx('hidden w-56 shrink-0 flex-col border-r border-bor bg-side md:flex lg:w-60', settingsTabs === 'horizontal' && 'md:hidden')}>
            <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-3">
              <button
                type="button"
                onClick={() => navigateTo('overview')}
                aria-current={!searching && isOverview ? 'page' : undefined}
                className={cx(
                  'group relative mb-2.5 flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50',
                  !searching && isOverview
                    ? 'border-bor/80 bg-surf font-medium text-tx'
                    : 'border-transparent text-mu hover:bg-hov/60 hover:text-tx',
                )}
              >
                {!searching && isOverview && <span aria-hidden="true" className="absolute left-0 top-1/2 h-4 w-[2.5px] -translate-y-1/2 rounded-full bg-ac" />}
                <LayoutGrid size={16} aria-hidden="true" className={cx('shrink-0 transition-colors', !searching && isOverview ? 'text-ac' : 'text-mu group-hover:text-tx')} />
                <span className="min-w-0 flex-1 truncate leading-5">All settings</span>
              </button>

              {navGroups.map((group, gi) => (
                <div
                  key={group.label || `group-${gi}`}
                  className={cx(group.label
                    ? (navGroups.slice(0, gi).some((g) => g.label) ? 'mt-3 border-t border-bor/65 pt-3' : 'mt-2 border-t border-bor/65 pt-3')
                    : 'pb-1')}
                >
                  {group.label && <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider leading-4 text-mu/85">{group.label}</div>}
                  <div className="space-y-0.5">
                    {group.tabs.map((id) => {
                      const [k, l, I] = SETTINGS_TABS.find(([x]) => x === id)!
                      const off = !visibleIds.has(k)
                      const isActive = !searching && !isOverview && active === k
                      return (
                        <button
                          key={k}
                          type="button"
                          onClick={() => navigateTo(k)}
                          onPointerEnter={() => warmTab(k)}
                          onFocus={() => warmTab(k)}
                          aria-current={isActive ? 'page' : undefined}
                          title={SETTINGS_TAB_HINTS[k]}
                          className={cx(
                            'group relative flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50',
                            isActive
                              ? 'border-bor/80 bg-surf font-medium text-tx'
                              : 'border-transparent text-mu hover:bg-hov/60 hover:text-tx',
                          )}
                        >
                          {isActive && <span aria-hidden="true" className="absolute left-0 top-1/2 h-4 w-[2.5px] -translate-y-1/2 rounded-full bg-ac" />}
                          <I size={15} aria-hidden="true" className={cx('shrink-0 transition-colors', isActive ? 'text-ac' : 'text-mu group-hover:text-tx')} />
                          <span className="min-w-0 flex-1 truncate leading-5">{l}</span>
                          {off && <span className="shrink-0 rounded-md border border-bor bg-bg px-1.5 py-0.5 text-[10px] font-medium leading-4 text-mu">Off</span>}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </nav>

          {settingsTabs === 'horizontal' && (
            <nav aria-label="Settings sections" className="hidden shrink-0 items-center gap-0.5 overflow-x-auto border-b border-bor bg-side px-4 py-2 md:flex">
              <button
                type="button"
                onClick={() => navigateTo('overview')}
                aria-current={!searching && isOverview ? 'page' : undefined}
                className={cx(
                  'inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50',
                  !searching && isOverview ? 'border-bor/80 bg-surf font-medium text-tx' : 'border-transparent text-mu hover:bg-hov/60 hover:text-tx',
                )}
              >
                <LayoutGrid size={14} aria-hidden="true" className={!searching && isOverview ? 'text-ac' : 'text-mu'} />All settings
              </button>
              {navGroups.map((group, gi) => (
                <div key={group.label || `hgroup-${gi}`} className="flex shrink-0 items-center gap-0.5">
                  {group.label && <span aria-hidden="true" className="mx-2 h-4 w-px shrink-0 bg-bor" />}
                  {group.tabs.map((id) => {
                    const [k, l, I] = SETTINGS_TABS.find(([x]) => x === id)!
                    const off = !visibleIds.has(k)
                    const isActive = !searching && !isOverview && active === k
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => navigateTo(k)}
                        onPointerEnter={() => warmTab(k)}
                        onFocus={() => warmTab(k)}
                        aria-current={isActive ? 'page' : undefined}
                        title={SETTINGS_TAB_HINTS[k]}
                        className={cx(
                          'inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50',
                          isActive ? 'border-bor/80 bg-surf font-medium text-tx' : 'border-transparent text-mu hover:bg-hov/60 hover:text-tx',
                        )}
                      >
                        <I size={14} aria-hidden="true" className={isActive ? 'text-ac' : 'text-mu'} />
                        {l}
                        {off && <span className="rounded-md border border-bor bg-bg px-1.5 py-0.5 text-[10px] font-medium leading-4 text-mu">Off</span>}
                      </button>
                    )
                  })}
                </div>
              ))}
            </nav>
          )}

          {/* Main Reading & Configuration Stage */}
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-bg">
            <div ref={pane} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
              {/* Mobile section switcher bar */}
              {!searching && (
                <div className="sticky top-0 z-20 flex items-center gap-2 border-b border-bor bg-bg/95 px-4 py-2.5 backdrop-blur md:hidden">
                  <button
                    type="button"
                    onClick={() => navigateTo('overview')}
                    aria-current={isOverview ? 'page' : undefined}
                    className={cx(
                      'inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors',
                      isOverview ? 'border-ac/50 bg-surf text-tx' : 'border-bor bg-surf/50 text-mu hover:text-tx',
                    )}
                  >
                    <LayoutGrid size={14} aria-hidden="true" className={isOverview ? 'text-ac' : 'text-mu'} />
                    All
                  </button>
                  <div className="min-w-0 flex-1">
                    <SearchSelect
                      ariaLabel="Settings section"
                      value={isOverview ? '' : active}
                      set={(v) => navigateTo(v || 'overview')}
                      placeholder="Jump to a section…"
                      opts={[
                        ['overview', 'All settings (Overview)'] as [string, string],
                        ...mobileTabs.map(([k, l]) => [k, `${l}${visibleIds.has(k) ? '' : ' (off)'}`] as [string, string]),
                      ]}
                    />
                  </div>
                </div>
              )}

              <div className="mx-auto w-full max-w-[900px] px-4 pb-16 pt-6 sm:px-8 sm:pb-20 sm:pt-8">
                {searching ? (
                  <SettingsSearchStage
                    query={query}
                    results={results}
                    active={safeResultIndex}
                    onActive={setResultIndex}
                    onOpen={navigateTo}
                    onClear={() => changeQuery('')}
                    onSuggest={changeQuery}
                  />
                ) : isOverview ? (
                  <SettingsAtlas navGroups={navGroups} visibleIds={visibleIds} recent={recent} onOpen={navigateTo} />
                ) : (
                  <>
                    <header className="mb-8 border-b border-bor pb-5">
                      <nav aria-label="Breadcrumb" className="mb-2.5 flex flex-wrap items-center gap-1 text-xs text-mu">
                        <button
                          type="button"
                          onClick={() => navigateTo('overview')}
                          className="rounded px-1 py-0.5 transition-colors hover:bg-hov hover:text-tx focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50"
                        >
                          All settings
                        </button>
                        {activeGroup && (
                          <>
                            <ChevronRight size={12} aria-hidden="true" className="text-mu/60" />
                            <span>{activeGroup}</span>
                          </>
                        )}
                        <ChevronRight size={12} aria-hidden="true" className="text-mu/60" />
                        <span className="font-medium text-tx">{activeMeta[1]}</span>
                      </nav>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                        <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-bor/80 bg-surf text-ac">
                          <ActiveIcon size={18} aria-hidden="true" />
                        </span>
                        <h3 className="font-display text-[1.85rem] font-semibold leading-tight tracking-[-0.02em] text-tx">{activeMeta[1]}</h3>
                        {disabledFeature && <span className="rounded-full border border-bor bg-surf px-2.5 py-0.5 text-[11px] font-medium text-mu">Feature off</span>}
                      </div>
                      <p className="mt-2 max-w-[68ch] text-sm leading-relaxed text-mu">{SETTINGS_TAB_HINTS[active]}</p>

                      {!disabledFeature && activeLinks.length >= 2 && (
                        <div aria-label="Jump to setting on this page" className="mt-4 flex flex-wrap items-center gap-1.5">
                          <span className="pr-1 text-[11px] font-medium text-mu">On this page:</span>
                          {activeLinks.slice(0, 10).map((link) => (
                            <button
                              key={link.anchor}
                              type="button"
                              onClick={() => navigateTo(`${active}#${link.anchor}`)}
                              className="rounded-full border border-bor/75 bg-surf/65 px-2.5 py-0.5 text-[11px] leading-5 text-mu transition-colors hover:border-ac/50 hover:bg-hov hover:text-tx focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50"
                            >
                              {link.title.replace(/^Feature:\s*/, '')}
                            </button>
                          ))}
                        </div>
                      )}
                    </header>

                    {disabledFeature ? (
                      <div className="rounded-xl border border-bor/70 bg-surf/45 p-6">
                        <h4 className="font-display text-lg font-semibold text-tx">{featureLabel} is off</h4>
                        <p className="mt-1 max-w-prose text-sm leading-relaxed text-mu">Its settings are hidden until you turn the feature back on. Your saved choices stay as they are.</p>
                        <Btn v="solid" className="mt-4" onClick={() => setTab(`features#feature-${disabledFeature}`)}>Open Features</Btn>
                      </div>
                    ) : active === 'stats' ? (
                      <UsageStats onOpenChat={(chatId, messageId) => { useS.getState().patch({ chat: chatId, flashMsg: messageId, activeProject: '' }); setTab('') }} />
                    ) : (
                      <ErrorBoundary compact title="These settings could not render" resetKey={active}><V /></ErrorBoundary>
                    )}

                    {(prevTab || nextTab) && (
                      <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-bor pt-6">
                        {prevTab ? (
                          <button
                            type="button"
                            onClick={() => navigateTo(prevTab)}
                            onPointerEnter={() => warmTab(prevTab)}
                            className="group flex items-center gap-2.5 rounded-xl border border-bor/70 bg-surf/45 px-3.5 py-2.5 text-left transition-colors hover:border-ac/45 hover:bg-hov/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50"
                          >
                            <ArrowLeft size={14} aria-hidden="true" className="text-mu transition-transform group-hover:-translate-x-0.5 group-hover:text-tx" />
                            <span>
                              <span className="block text-[10px] font-medium uppercase tracking-wider text-mu">Previous</span>
                              <span className="block text-sm font-medium text-tx">{SETTINGS_TABS.find(([k]) => k === prevTab)?.[1]}</span>
                            </span>
                          </button>
                        ) : <span />}
                        {nextTab && (
                          <button
                            type="button"
                            onClick={() => navigateTo(nextTab)}
                            onPointerEnter={() => warmTab(nextTab)}
                            className="group flex items-center gap-2.5 rounded-xl border border-bor/70 bg-surf/45 px-3.5 py-2.5 text-right transition-colors hover:border-ac/45 hover:bg-hov/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50"
                          >
                            <span>
                              <span className="block text-[10px] font-medium uppercase tracking-wider text-mu">Next</span>
                              <span className="block text-sm font-medium text-tx">{SETTINGS_TABS.find(([k]) => k === nextTab)?.[1]}</span>
                            </span>
                            <ArrowRight size={14} aria-hidden="true" className="text-mu transition-transform group-hover:translate-x-0.5 group-hover:text-tx" />
                          </button>
                        )}
                      </footer>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </DialogPanel>
    </Modal>
  )
}
