import { ArrowRight, ChevronRight, SlidersHorizontal, LayoutGrid, Search, Clock } from 'lucide-react'

import { useS } from '../store'

import { SETTINGS_TABS, SETTINGS_TAB_HINTS, searchSettings, splitSettingTarget, linksForTab, type SettingsTabId } from '../settingsCatalog'

import { Btn, cx } from './ui'
import { warmTab } from './settingsTabs'












const escapeSearchText = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Match terms inside a setting name without changing the surrounding copy.
 *  Every term is highlighted with the theme's subtle accent wash, not a colour
 *  literal, so it stays legible in both modes and custom themes. */
function HighlightMatch({ text, query }: { text: string; query: string }) {
  const terms = query.trim().split(/\s+/).filter(Boolean).map(escapeSearchText)
  if (!terms.length) return <>{text}</>
  const parts = text.split(new RegExp(`(${terms.join('|')})`, 'ig'))
  return <>{parts.map((part, i) => i % 2 === 1 ? <mark key={i} className="rounded-sm bg-ac/15 px-0.5 text-tx">{part}</mark> : part)}</>
}

type SettingsResult = ReturnType<typeof searchSettings>[number]

const QUICK_SEARCH_CHIPS = ['theme', 'api key', 'tools', 'backup', 'shortcuts', 'temporary'] as const

const QUICK_TASKS: { target: string; title: string; sub: string; tab: SettingsTabId }[] = [
  { target: 'eps#credentials', title: 'API keys & endpoints', sub: 'Connect or edit providers', tab: 'eps' },
  { target: 'look#theme-picker', title: 'Theme & typography', sub: 'Colors, mode and spacing', tab: 'look' },
  { target: 'prompts#global-prompt', title: 'Global prompt & qualities', sub: 'Default tone and style', tab: 'prompts' },
  { target: 'tools#tool-access', title: 'Tool access & search', sub: 'Permissions, search and code', tab: 'tools' },
  { target: 'chats#temporary-chats', title: 'Replies & history', sub: 'Streaming, temp chats, docs', tab: 'chats' },
  { target: 'data#local-backups', title: 'Backups & device sync', sub: 'Export, import and sync', tab: 'data' },
]

/** Full-stage live search view: replaces the cramped sidebar list so users see
 *  section hints and a scannable 2-column grid of direct setting jumps. */
export function SettingsSearchStage({ query, results, active, onActive, onOpen, onClear, onSuggest }: {
  query: string
  results: SettingsResult[]
  active: number
  onActive: (i: number) => void
  onOpen: (target: string) => void
  onClear: () => void
  onSuggest: (q: string) => void
}) {
  if (!results.length) {
    return (
      <div className="mx-auto max-w-md py-14 text-center">
        <span aria-hidden="true" className="mx-auto grid size-11 place-items-center rounded-2xl border border-bor bg-surf text-mu"><Search size={18} /></span>
        <h3 className="mt-4 font-display text-lg font-semibold text-tx">No settings match “{query.trim()}”</h3>
        <p className="mt-1 text-sm leading-relaxed text-mu">Try a shorter keyword or pick a common topic below.</p>
        <div className="mt-4 flex flex-wrap justify-center gap-1.5">
          {QUICK_SEARCH_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => onSuggest(chip)}
              className="rounded-full border border-bor bg-surf px-3 py-1 text-xs font-medium text-mu transition-colors hover:border-ac/50 hover:text-tx"
            >
              {chip}
            </button>
          ))}
        </div>
        <Btn v="soft" sm className="mt-5" onClick={onClear}>Clear search</Btn>
      </div>
    )
  }
  const rows = results.map((result, i) => ({ ...result, i }))
  const sections = rows.filter((r) => r.section === 'Section')
  const settings = rows.filter((r) => r.section !== 'Section')
  return (
    <div id="settings-results-stage" className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-bor pb-4">
        <div>
          <h3 className="font-display text-xl font-semibold tracking-[-0.015em] text-tx">
            {results.length} {results.length === 1 ? 'result' : 'results'} for “{query.trim()}”
          </h3>
          <p className="mt-0.5 text-xs text-mu">Use ↑↓ to select, Enter to jump straight to the setting, or Esc to return.</p>
        </div>
        <Btn v="soft" sm onClick={onClear}>Clear search</Btn>
      </div>

      {sections.length > 0 && (
        <section>
          <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-mu">Sections</h4>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {sections.map((r) => {
              const tabId = splitSettingTarget(r.target).tab as SettingsTabId
              const I = SETTINGS_TABS.find(([k]) => k === tabId)?.[2] ?? SlidersHorizontal
              const selected = active === r.i
              return (
                <button
                  key={r.target}
                  type="button"
                  data-settings-result={r.i}
                  aria-current={selected ? 'true' : undefined}
                  onMouseEnter={() => onActive(r.i)}
                  onClick={() => onOpen(r.target)}
                  className={cx(
                    'group flex items-start gap-3 rounded-xl border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50',
                    selected ? 'border-ac/50 bg-hov/80 text-tx' : 'border-bor/70 bg-surf/45 text-tx hover:border-bor hover:bg-hov/50',
                  )}
                >
                  <span className={cx('grid size-8 shrink-0 place-items-center rounded-lg border transition-colors', selected ? 'border-ac/40 bg-ac/10 text-ac' : 'border-bor/70 bg-bg text-mu group-hover:text-tx')}>
                    <I size={15} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium leading-5 text-tx"><HighlightMatch text={r.title} query={query} /></span>
                    <span className="mt-0.5 block line-clamp-1 text-xs leading-4 text-mu">{SETTINGS_TAB_HINTS[tabId]}</span>
                  </span>
                  <ChevronRight size={14} aria-hidden="true" className={cx('mt-1 shrink-0 transition-transform', selected ? 'translate-x-0.5 text-ac' : 'text-mu/60 group-hover:translate-x-0.5 group-hover:text-tx')} />
                </button>
              )
            })}
          </div>
        </section>
      )}

      {settings.length > 0 && (
        <section>
          <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-mu">Individual settings</h4>
          <div className="grid gap-2 sm:grid-cols-2">
            {settings.map((r) => {
              const tabId = splitSettingTarget(r.target).tab as SettingsTabId
              const I = SETTINGS_TABS.find(([k]) => k === tabId)?.[2] ?? SlidersHorizontal
              const selected = active === r.i
              return (
                <button
                  key={r.target}
                  type="button"
                  data-settings-result={r.i}
                  aria-current={selected ? 'true' : undefined}
                  onMouseEnter={() => onActive(r.i)}
                  onClick={() => onOpen(r.target)}
                  className={cx(
                    'group flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50',
                    selected ? 'border-ac/50 bg-hov/80 text-tx' : 'border-bor/70 bg-surf/45 text-tx hover:border-bor hover:bg-hov/50',
                  )}
                >
                  <I size={15} aria-hidden="true" className={cx('shrink-0 transition-colors', selected ? 'text-ac' : 'text-mu group-hover:text-tx')} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium leading-5 text-tx"><HighlightMatch text={r.title} query={query} /></span>
                    <span className="mt-0.5 block truncate text-[11px] leading-4 text-mu">{r.section}</span>
                  </span>
                  <ArrowRight size={13} aria-hidden="true" className={cx('shrink-0 transition-transform', selected ? 'translate-x-0.5 text-ac' : 'text-mu/50 group-hover:translate-x-0.5 group-hover:text-tx')} />
                </button>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}

/** Visual Settings Atlas ("All settings"): every section organized as scannable
 *  category cards with live status pills and direct one-click setting jumps so
 *  any control can be reached without guessing which tab owns it. */
export function SettingsAtlas({ navGroups, visibleIds, recent, onOpen }: {
  navGroups: { label: string; tabs: SettingsTabId[] }[]
  visibleIds: Set<SettingsTabId>
  recent: SettingsTabId[]
  onOpen: (target: string) => void
}) {
  const epCount = useS((s) => s.eps.length)
  const plCount = useS((s) => s.pls.length)
  const cmdCount = useS((s) => s.cmds.length)
  const memCount = useS((s) => s.memories.length)
  const mcpCount = useS((s) => s.mcps.length)
  const themeMode = useS((s) => s.themeMode)
  const themeDark = useS((s) => s.themeDark)
  const themeLight = useS((s) => s.themeLight)
  const tempDefault = useS((s) => s.prefs.temporaryByDefault)
  const themeFamily = themeMode === 'light' ? themeLight : themeDark

  const badgeFor = (id: SettingsTabId, off: boolean): string | null => {
    if (off) return 'Off'
    switch (id) {
      case 'eps': return epCount ? `${epCount} ${epCount === 1 ? 'endpoint' : 'endpoints'}` : 'Setup needed'
      case 'look': return `${themeFamily} · ${themeMode}`
      case 'chats': return tempDefault ? 'Temp default' : null
      case 'pls': return plCount ? `${plCount} ${plCount === 1 ? 'route' : 'routes'}` : null
      case 'cmds': return cmdCount ? `${cmdCount} ${cmdCount === 1 ? 'command' : 'commands'}` : null
      case 'memory': return memCount ? `${memCount} saved` : null
      case 'mcp': return mcpCount ? `${mcpCount} ${mcpCount === 1 ? 'server' : 'servers'}` : null
      default: return null
    }
  }

  return (
    <div className="space-y-9">
      <header className="border-b border-bor pb-6">
        <div className="flex flex-wrap items-center gap-2.5">
          <LayoutGrid size={19} aria-hidden="true" className="shrink-0 text-ac" />
          <h3 className="font-display text-[1.9rem] font-semibold leading-tight tracking-[-0.02em] text-tx">All settings</h3>
        </div>
        <p className="mt-2 max-w-[68ch] text-sm leading-relaxed text-mu">
          Every section and direct setting jump in one place. Click any pill to jump straight to that control, or press <kbd className="rounded border border-bor bg-surf px-1.5 py-0.5 font-mono text-[11px] text-tx">/</kbd> to search.
        </p>

        {recent.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 pr-1 text-[11px] font-medium text-mu"><Clock size={12} aria-hidden="true" /> Recent</span>
            {recent.map((id) => {
              const meta = SETTINGS_TABS.find(([k]) => k === id)
              if (!meta) return null
              const [, label, I] = meta
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onOpen(id)}
                  onPointerEnter={() => warmTab(id)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-bor/80 bg-surf/70 px-2.5 py-1 text-xs font-medium text-tx transition-colors hover:border-ac/50 hover:bg-hov"
                >
                  <I size={12} aria-hidden="true" className="text-mu" />
                  {label}
                </button>
              )
            })}
          </div>
        )}
      </header>

      <section>
        <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-mu">Quick jump</h4>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {QUICK_TASKS.filter((t) => visibleIds.has(t.tab)).map((t) => {
            const I = SETTINGS_TABS.find(([k]) => k === t.tab)?.[2] ?? SlidersHorizontal
            return (
              <button
                key={t.target}
                type="button"
                onClick={() => onOpen(t.target)}
                onPointerEnter={() => warmTab(t.tab)}
                className="group flex items-center gap-3 rounded-xl border border-bor/70 bg-surf/45 px-3.5 py-3 text-left transition-colors hover:border-ac/45 hover:bg-hov/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50"
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-bor/70 bg-bg text-mu transition-colors group-hover:border-ac/40 group-hover:text-ac">
                  <I size={15} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium leading-5 text-tx">{t.title}</span>
                  <span className="block truncate text-xs leading-4 text-mu">{t.sub}</span>
                </span>
              </button>
            )
          })}
        </div>
      </section>

      {navGroups.map((group, gi) => (
        <section key={group.label || `atlas-group-${gi}`}>
          <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-mu">{group.label || 'Switchboard'}</h4>
          <div className="grid gap-3 sm:grid-cols-2">
            {group.tabs.map((id) => {
              const [, label, I] = SETTINGS_TABS.find(([k]) => k === id)!
              const off = !visibleIds.has(id)
              const badge = badgeFor(id, off)
              const links = linksForTab(id)
              const previewLinks = links.slice(0, 4)
              const extraCount = Math.max(0, links.length - previewLinks.length)
              return (
                <div
                  key={id}
                  onPointerEnter={() => warmTab(id)}
                  className={cx(
                    'flex flex-col rounded-xl border border-bor/70 bg-surf/45 p-4 transition-colors hover:border-bor',
                    off && 'opacity-70',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onOpen(id)}
                    className="group flex w-full items-start gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50 rounded-lg"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-bor/70 bg-bg text-mu transition-colors group-hover:border-ac/40 group-hover:text-ac">
                      <I size={16} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-[15px] font-semibold leading-5 text-tx group-hover:text-ac transition-colors">{label}</span>
                        {badge && (
                          <span className="rounded-full border border-bor/80 bg-bg px-2 py-0.5 text-[10px] font-medium capitalize leading-4 text-mu">
                            {badge}
                          </span>
                        )}
                      </span>
                      <span className="mt-1 block text-xs leading-relaxed text-mu">{SETTINGS_TAB_HINTS[id]}</span>
                    </span>
                    <ChevronRight size={15} aria-hidden="true" className="mt-1 shrink-0 text-mu/60 transition-transform group-hover:translate-x-0.5 group-hover:text-tx" />
                  </button>

                  {!off && previewLinks.length > 0 && (
                    <div className="mt-3.5 flex flex-wrap gap-1.5 border-t border-bor/55 pt-3">
                      {previewLinks.map((link) => (
                        <button
                          key={link.anchor}
                          type="button"
                          onClick={() => onOpen(`${id}#${link.anchor}`)}
                          className="rounded-md border border-bor/70 bg-bg px-2 py-0.5 text-[11px] leading-4 text-mu transition-colors hover:border-ac/50 hover:bg-hov hover:text-tx focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50"
                        >
                          {link.title.replace(/^Feature:\s*/, '')}
                        </button>
                      ))}
                      {extraCount > 0 && (
                        <button
                          type="button"
                          onClick={() => onOpen(id)}
                          className="rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-4 text-mu transition-colors hover:text-tx"
                        >
                          +{extraCount} more
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}

