import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { X, Plus, Trash2, ArrowUp, ArrowDown, CornerDownRight, Eye, EyeOff, Play, Download, Upload, Check, CircleX, Cpu, Route, GripVertical, ListMusic, TrendingUp, Brain, Pencil, Sparkles, RotateCcw, SlidersHorizontal, Library, LayoutTemplate, Share2, Plug, Star, Search } from 'lucide-react'

import { useS, useSConfig, FEATURES, LIBRARY_ITEMS, FEATURE_TABS, FEATURE_WIDGETS, DEFAULT_LIBRARY_SHOW, DEFAULT_ADVANCED, featOn, normDocs, usable, normLogDetail, modelsOf, modelNameOf, helperRef, GENERAL_PROMPT_TEXT, STARTUP_MODES, normStartup, PROMPT_RECALL_MODES, normPromptRecall, uid, REPLY_METRICS, DEFAULT_REPLY_STATS, type ReplyMetric, type ReplyModelLabel, type FeatureId, type DocPrefs } from '../store'
import { can } from '../engine'
import { normSkills, resolveSkill, validateCustomSkill, slugifySkillId, BUILTIN_SKILLS, type SkillState } from '../skills'
import { SKILL_SOURCES, installListing, loadSkillCatalog, searchListings, type SkillListing } from '../skillCatalog'
import { findDuplicatePairs, mergeMemory } from '../recall'

import { CI, WIDGETS, KEYS } from '../meta'
import { SETTINGS_TABS, SETTINGS_GROUPS, SETTINGS_TAB_HINTS, visibleTabs, searchSettings, splitSettingTarget, settingDomId } from '../settingsCatalog'
import { normQualityFavs, type GlobalPrompt, type PromptQuality, type Quality } from '../flair'
import { DataTab, KeysTab } from './Extra'

import { Btn, Field, Input, Area, Sel, SearchInput, SearchSelect, Toggle, Seg, RangeSlider, Checkbox, Dialog, DialogPanel, Modal, Chip, Confirm, cx, type Ic } from './ui'
import { Anchor, Panel, Section, SettingRow, fadeDurationLabel, helperLabel, Card, SortableCards, Acts } from './settingsPrimitives'
export { Card } from './settingsPrimitives'
import { SortableList } from './dnd'






import { WORKSPACE_TEMPLATES } from '../workspace'
import { probeMcpServer, mcpToolName, parseMcpConfig, envBlockOf, parseEnvBlock, isMcpReady, isStdioMcp, type McpServer } from '../mcp'



import { normVoice, VOICE_LANGS, speak, stopSpeaking, speechAvailable, dictationAvailable } from '../voice'
import { USAGE_PERIODS } from '../usageStats'
import { normCompactAt } from '../compaction'
import { ARCHIVE_RETENTION_NEVER, archiveRetentionLabel, normArchiveDays } from '../archive'
import { ErrorBoundary } from './ErrorBoundary'
import { fadeMsOf } from '../replyFade'
import { AppearanceSettings } from './AppearanceSettings'

import { useVaultLocked } from '../storage/vaultRuntime'
import { retryable } from '../chunkLoad'


const TABS = SETTINGS_TABS
// The stats dashboard is a large, self-contained surface. Keep it out of the
// Settings chunk until its tab is actually opened.
const UsageStats = retryable(() => import('./UsageStats').then((m) => ({ default: m.UsageStats })), { loading: <div role="status" className="py-10 text-center text-sm text-mu">Loading stats…</div> })
const ArenaTab = retryable(() => import('./Arena').then((m) => ({ default: m.ArenaTab })), { loading: <div role="status" className="py-10 text-center text-sm text-mu">Loading the arena…</div> })
// The Endpoints and Tools tabs are the heaviest remaining bodies in this
// file. Like UsageStats and Arena above, they live in their own modules so
// the Settings chunk only carries them once their tab is opened; hovering
// or focusing the tab button warms the chunk first (see warmTab below).
const EpsTab = retryable(() => import('./settingsEndpoints').then((m) => ({ default: m.EpsTab })), { loading: <div role="status" className="py-10 text-center text-sm text-mu">Loading endpoints…</div> })
const ToolsTab = retryable(() => import('./settingsTools').then((m) => ({ default: m.ToolsTab })), { loading: <div role="status" className="py-10 text-center text-sm text-mu">Loading tools…</div> })
const warmTab = (k: string) => {
  if (k === 'eps') void import('./settingsEndpoints').catch(() => {})
  else if (k === 'tools') void import('./settingsTools').catch(() => {})
}
/** Briefly highlight a deep-linked section after scrolling to it. */
export function flashAnchor(anchor: string) {
  try {
    const el = document.getElementById(settingDomId(anchor))
    if (!el) return
    el.scrollIntoView({ block: 'start', behavior: 'smooth' })
    el.classList.add('setting-flash')
    setTimeout(() => el.classList.remove('setting-flash'), 1600)
  } catch { /* ignore */ }
}
/** Jump to another setting from inside a tab (tabs don't receive setTab). */
export const goSetting = (t: string) => {
  try { window.dispatchEvent(new CustomEvent('byok:setting', { detail: t })) } catch { /* ignore */ }
}

/* Work factors for the vault's passphrase seal (`storage/vaultKdf.ts`).
 *
 * The controls are the four things a reader can actually change: the hash, the
 * iteration count, how many parallel lanes stretch the passphrase, how much
 * memory the extra fold touches, and the cipher. Post-quantum pins the widest
 * pair (SHA-512 + AES-256) and is recorded in the authenticated header.
 *
 * Nothing typed here reaches the KDF raw: the iteration and memory fields keep
 * a draft string while editing (so a half-typed "1" is not snapped to 100,000
 * under the cursor) and `normalizeVaultOptions` clamps every value on blur and
 * again when the settings are applied. The total-work budget is shown as a
 * cost word so a reader can see what they are asking the device to do. */
function HelperPointer({ anchor, title, current }: { anchor: string; title: string; current: string }) {
  return (
    <Anchor id={anchor}>
      <SettingRow label={<><span className="block">{title}</span><span className="mt-0.5 block text-xs text-mu">Current: <span className="text-tx">{current}</span></span></>}>
        <Btn v="soft" icon={Cpu} onClick={() => goSetting('eps#helper-models')}>Open helper models</Btn>
      </SettingRow>
    </Anchor>
  )
}
/** The base URL a custom endpoint needs. An OpenAI-compatible server is almost
 *  always at https://api.<company>.com/v1, so the company is asked for in
 *  place, with the rest of the URL as text around it; a server that does not
 *  fit that shape (localhost with a port, a gateway path) switches to a full
 *  URL. */
function FeaturesTab() {
  const s = useSConfig()
  const F = s.features
  const setF = (id: FeatureId, on: boolean) => s.patch({ features: { ...F, [id]: on } })
  const [confirm, setConfirm] = useState<'stats' | 'memory' | null>(null)
  const toggle = (id: FeatureId, on: boolean) => {
    // Destructive-adjacent disables ask first: delete existing data or keep it dormant.
    if (!on && (id === 'stats' || id === 'memory')) { setConfirm(id); return }
    setF(id, on)
    if (id === 'widgets' && on === false) s.patch({ rail: false })
  }
  // Each feature row uses its own settings tab icon; features without a tab keep a fallback.
  const iconFor = (id: FeatureId): Ic => {
    if (id === 'library') return Library
    return TABS.find(([k]) => (FEATURE_TABS[id] ?? []).includes(k))?.[2] ?? SlidersHorizontal
  }
  const order = (s.featureOrder ?? []).filter((id) => FEATURES.some(([f]) => f === id))
  for (const [id] of FEATURES) if (!order.includes(id)) order.push(id)
  const move = (id: FeatureId, d: number) => {
    const next = [...order], i = next.indexOf(id), j = i + d
    if (i < 0 || j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j], next[i]]
    s.patch({ featureOrder: next })
  }
  const byId = (id: FeatureId) => FEATURES.find(([f]) => f === id)!
  return (
    <Panel id="features">
      <Section title="Feature switches">
      <Anchor id="show-disabled-features">
        <SettingRow label="Show disabled features" hint="Keep features that are switched off listed in Settings, marked Off.">
          <Toggle on={s.prefs.showDisabledFeatures === true} set={(showDisabledFeatures) => s.patch({ prefs: { ...s.prefs, showDisabledFeatures } })} label="Show disabled features" />
        </SettingRow>
      </Anchor>
      {order.map((id) => {
        const [, label, description] = byId(id)
        return (
        <Anchor key={id} id={`feature-${id}`}>
        <Card icon={iconFor(id)} title={label} sub={description} muted={!F[id]} right={<span className="flex items-center gap-1"><Btn sm icon={ArrowUp} title={`Move ${label} up`} disabled={order.indexOf(id) === 0} onClick={() => move(id, -1)} /><Btn sm icon={ArrowDown} title={`Move ${label} down`} disabled={order.indexOf(id) === order.length - 1} onClick={() => move(id, 1)} /><Toggle on={!!F[id]} set={(on) => toggle(id, on)} label={`Enable ${label}`} /></span>} />
        </Anchor>
        )
      })}
      </Section>
      {confirm === 'stats' && (
        <Dialog title="Turn off stats?" icon={TrendingUp} close={() => setConfirm(null)} width="sm" footer={<div className="flex w-full flex-col gap-2">
          <Btn v="danger" onClick={() => { s.resetStats(); setF('stats', false); setConfirm(null) }}>Delete totals and turn off</Btn>
          <Btn v="soft" onClick={() => { setF('stats', false); setConfirm(null) }}>Keep totals and turn off</Btn>
          <Btn v="soft" onClick={() => setConfirm(null)}>Cancel</Btn>
        </div>} />
      )}
      {confirm === 'memory' && (
        <Dialog title="Turn off memory?" icon={Brain} close={() => setConfirm(null)} width="sm" footer={<div className="flex w-full flex-col gap-2">
          <Btn v="danger" onClick={() => { s.patch({ memories: [] }); setF('memory', false); setConfirm(null) }}>Delete all memories and turn off</Btn>
          <Btn v="soft" onClick={() => { setF('memory', false); setConfirm(null) }}>Keep memories and turn off</Btn>
          <Btn v="soft" onClick={() => setConfirm(null)}>Cancel</Btn>
        </div>} />
      )}
    </Panel>
  )
}

function QualityEditor({ initial, existingIds, close, save }: { initial?: Quality; existingIds: string[]; close: () => void; save: (q: Quality) => void }) {
  const [label, setLabel] = useState(initial?.label ?? '')
  const [desc, setDesc] = useState(initial?.desc ?? '')
  const [text, setText] = useState(initial?.text ?? '')
  const [effort, setEffort] = useState<'none' | 'lowest' | 'highest'>(initial?.effect?.effort ?? 'none')
  const [skillsOff, setSkillsOff] = useState(initial?.effect?.skillsOff === true)
  const [safetyAsk, setSafetyAsk] = useState(initial?.effect?.safety === 'ask')
  const ok = label.trim().length > 0
  const submit = () => {
    if (!ok) return
    const base = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `quality-${uid()}`
    let id = initial?.id ?? base
    if (!initial) {
      let n = 2
      while (existingIds.includes(id)) id = `${base}-${n++}`
    }
    const effect = {
      ...(effort !== 'none' ? { effort } : {}),
      ...(skillsOff ? { skillsOff: true } : {}),
      ...(safetyAsk ? { safety: 'ask' as const } : {}),
    }
    save({ id, label: label.trim().slice(0, 60), desc: desc.trim().slice(0, 200), text, ...(Object.keys(effect).length ? { effect } : {}) })
  }
  return (
    <Dialog title={initial ? 'Edit quality' : 'New quality'} icon={Sparkles} close={close} width="xl" scroll
      footer={<><Btn v="soft" onClick={close}>Cancel</Btn><Btn v="solid" disabled={!ok} onClick={submit}>{initial ? 'Save quality' : 'Add quality'}</Btn></>}>
        <Field label="Name"><Input value={label} set={setLabel} placeholder="e.g. Evidence-led" maxLength={60} /></Field>
        <Field label="Short description"><Input value={desc} set={setDesc} placeholder="What this quality changes" maxLength={200} /></Field>
        <Field label="Prompt addition"><Area rows={6} value={text} set={setText} placeholder="Write the instruction the model should always follow…" /></Field>
        <Field label="Reasoning effort"><Seg v={effort} set={setEffort} opts={[['none', 'Model default'], ['lowest', 'Lowest'], ['highest', 'Highest']]} /></Field>
        <div className="flex items-center justify-between gap-3 text-sm"><span>Turn off all skills</span><Toggle on={skillsOff} set={setSkillsOff} label="Turn off all skills" /></div>
        <div className="flex items-start justify-between gap-3 text-sm"><span className="min-w-0 flex-1">Always ask before using a tool</span><Toggle on={safetyAsk} set={setSafetyAsk} label="Always ask before using a tool" /></div>
    </Dialog>
  )
}

function QualitiesTab() {
  const { patch, globalPrompt } = useSConfig()
  const prefs = useS((s) => s.prefs)
  const qualityList = useS((s) => s.qualities)
  const [editQ, setEditQ] = useState<Quality | 'new' | null>(null)
  const g = globalPrompt ?? { on: false, text: '', qualities: [] }
  const qualities = g.qualities ?? []
  const setG = (v: Partial<GlobalPrompt>) => patch({ globalPrompt: { ...g, ...v } })
  const favs = normQualityFavs(prefs.qualityFavs, qualityList.map((q) => q.id))
  const isFav = (id: string) => favs.includes(id)
  const toggleFav = (id: string) => {
    const next = isFav(id) ? favs.filter((x) => x !== id) : [...favs, id]
    patch({ prefs: { ...prefs, qualityFavs: next } })
  }
  const toggleQuality = (id: PromptQuality) => {
    const on = qualities.includes(id)
    setG({ qualities: on ? qualities.filter((x) => x !== id) : [...qualities, id] })
  }
  const moveQuality = (id: string, delta: number) => {
    const from = qualityList.findIndex((q) => q.id === id)
    const to = from + delta
    if (from < 0 || to < 0 || to >= qualityList.length) return
    const next = [...qualityList]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    patch({ qualities: next })
  }
  const saveQuality = (q: Quality) => {
    const exists = qualityList.some((x) => x.id === q.id)
    patch({ qualities: exists ? qualityList.map((x) => (x.id === q.id ? q : x)) : [...qualityList, q] })
    setEditQ(null)
  }
  return (
    <Panel id="prompts">
      <Section title="System prompt">
        <Anchor id="global-prompt">
          <div className="space-y-4 py-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1 text-sm">Global system prompt</div>
              <button type="button" aria-pressed={isFav('global')} onClick={() => toggleFav('global')} title={isFav('global') ? 'Remove from the composer' : 'Pin to the composer for quick switching'} className={cx('grid size-9 shrink-0 place-items-center rounded-lg border transition-colors', isFav('global') ? 'border-ac/50 bg-ac/10 text-ac' : 'border-bor text-mu hover:bg-hov hover:text-tx')}><Star size={16} fill={isFav('global') ? 'currentColor' : 'none'} /></button>
              <Toggle on={g.on} set={(on) => setG({ on })} label="Apply global prompt to every message" />
            </div>
            <Field label="Prompt text">
              <Area rows={8} value={g.text} set={(v) => setG({ text: v })} className="border border-bor bg-bg" />
            </Field>
            <div className="flex justify-end">
              <Btn v="soft" icon={CornerDownRight} onClick={() => setG({ on: true, text: GENERAL_PROMPT_TEXT, qualities: [] })}>Revert to default</Btn>
            </div>
          </div>
        </Anchor>
      </Section>

      <Section title="Response qualities">
        <Anchor id="qualities">
          <div className="py-4">
            <div className="mb-3 flex justify-end">
              <Btn v="soft" icon={Plus} onClick={() => setEditQ('new')}>Add quality</Btn>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {qualityList.map((q, qi) => {
                const on = qualities.includes(q.id)
                const fav = isFav(q.id)
                const effect = q.effect
                return (
                  <div
                    key={q.id}
                    role="switch"
                    aria-checked={on}
                    tabIndex={0}
                    onClick={() => toggleQuality(q.id)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleQuality(q.id) } }}
                    className={cx('flex cursor-pointer flex-col gap-2 rounded-xl border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/40', on ? 'border-ac/50 bg-ac/[0.06]' : 'border-bor bg-bg hover:bg-hov/60')}
                  >
                    <div className="flex items-center gap-2">
                      <span className={cx('grid size-4 shrink-0 place-items-center rounded border transition-colors', on ? 'border-ac bg-ac text-acx' : 'border-bor bg-bg')}>{on && <Check size={11} strokeWidth={3} />}</span>
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{q.label}</span>
                      <button type="button" aria-label={`Move ${q.label} up`} disabled={qi === 0} onClick={(e) => { e.stopPropagation(); moveQuality(q.id, -1) }} title="Move up" className="grid size-6 shrink-0 place-items-center rounded-md text-mu/70 transition-colors hover:bg-hov hover:text-tx disabled:cursor-not-allowed disabled:opacity-25"><ArrowUp size={13} /></button>
                      <button type="button" aria-label={`Move ${q.label} down`} disabled={qi === qualityList.length - 1} onClick={(e) => { e.stopPropagation(); moveQuality(q.id, 1) }} title="Move down" className="grid size-6 shrink-0 place-items-center rounded-md text-mu/70 transition-colors hover:bg-hov hover:text-tx disabled:cursor-not-allowed disabled:opacity-25"><ArrowDown size={13} /></button>
                      <button type="button" aria-pressed={fav} aria-label={fav ? `Unpin ${q.label}` : `Pin ${q.label} to the composer`} onClick={(e) => { e.stopPropagation(); toggleFav(q.id) }} title={fav ? 'Pinned to the composer' : 'Pin to the composer'} className={cx('grid size-6 shrink-0 place-items-center rounded-md transition-colors hover:bg-hov', fav ? 'text-ac' : 'text-mu/70 hover:text-tx')}><Star size={14} fill={fav ? 'currentColor' : 'none'} /></button>
                      <button type="button" aria-label={`Edit ${q.label}`} onClick={(e) => { e.stopPropagation(); setEditQ(q) }} title="Edit quality" className="grid size-6 shrink-0 place-items-center rounded-md text-mu/70 transition-colors hover:bg-hov hover:text-tx"><Pencil size={13} /></button>
                    </div>
                    <p className="text-xs leading-relaxed text-mu">{q.desc}</p>
                    {(effect?.effort || effect?.skillsOff || effect?.safety) && (
                      <div className="mt-auto flex flex-wrap gap-1.5 pt-0.5">
                        {effect.effort && <span className="rounded-md bg-bg px-1.5 py-0.5 text-[11px] text-mu">{effect.effort === 'highest' ? 'Highest reasoning' : 'Lowest reasoning'}</span>}
                        {effect.skillsOff && <span className="rounded-md bg-bg px-1.5 py-0.5 text-[11px] text-mu">Skills off</span>}
                        {effect.safety === 'ask' && <span className="rounded-md bg-bg px-1.5 py-0.5 text-[11px] text-mu">Always asks</span>}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </Anchor>
      </Section>

      {editQ && <QualityEditor key={editQ === 'new' ? 'new' : editQ.id} {...(editQ === 'new' ? {} : { initial: editQ })} existingIds={qualityList.map((q) => q.id)} close={() => setEditQ(null)} save={saveQuality} />}

    </Panel>
  )
}
function Pls() {
  const { pls, eps, upd } = useSConfig()
  const routingMode = useS((s) => s.prefs.routingMode ?? 'ordered')
  const routeStats = useS((s) => s.routeStats ?? {})
  const statRows = Object.entries(routeStats)
    .map(([key, st]) => {
      const [epId, ...rest] = key.split('::')
      const e = eps.find((x) => x.id === epId)
      return { key, name: e ? `${e.name} · ${rest.join('::')}` : key, ...st, avg: st.calls ? Math.round(st.ms / st.calls) : 0 }
    })
    .sort((a, b) => b.calls - a.calls)
  return (
    <Panel id="pls" k="pls" add="Add playlist" addId="add-playlist">
      <Section>
      {!pls.length && <p className="py-6 text-center text-sm text-mu">No playlists yet.</p>}
      <SortableCards k="pls" ids={pls.map((x) => x.id)} label="Playlist" renderCard={(plid, handle) => {
        const p = pls.find((x) => x.id === plid)
        if (!p) return null
        const u = (x: object) => upd('pls', p.id, x)
        return (
          <Anchor key={plid} id={`playlist-${p.id}`}>
          <Card handle={handle} icon={ListMusic} title={p.name} sub={`${p.e.length} entries${p.cls && p.cls !== 'none' ? ' · classifier' : ''}`}>
            <Field label="Name"><Input value={p.name} set={(v) => u({ name: v })} /></Field>
            <Field label="System prompt"><Area value={p.sys} set={(v) => u({ sys: v })} /></Field>
            <Field label="Models">
              <div className="space-y-1.5">
                <SortableList
                  ids={(() => { const seen = new Map<string, number>(); return p.e.map((r) => { const n = (seen.get(r) ?? 0) + 1; seen.set(r, n); return `${p.id}#${n}#${r}` }) })()}
                  onCommit={(from, to) => { if (from === to) return; const a = [...p.e]; const [x] = a.splice(from, 1); a.splice(to, 0, x); u({ e: a }) }}
                  label="Playlist entry"
                  className="space-y-1.5"
                  renderItem={(iid, entryApi) => {
                    const idsNow: string[] = (() => { const seen = new Map<string, number>(); return p.e.map((r) => { const n = (seen.get(r) ?? 0) + 1; seen.set(r, n); return `${p.id}#${n}#${r}` }) })()
                    const i = idsNow.indexOf(iid)
                    const ref = p.e[i]
                    if (i < 0 || ref == null) return null
                    const [id, model] = ref.includes('::') ? [ref.slice(0, ref.indexOf('::')), ref.slice(ref.indexOf('::') + 2)] : [ref, '']
                    const e = eps.find((x) => x.id === id)
                    return (
                      <div className="flex items-center gap-2 rounded-lg bg-bg px-2 py-1.5 text-sm">
                        <span {...entryApi.handleProps('Reorder playlist entry')} title="Drag to reorder" className="dnd-handle cursor-grab text-mu"><GripVertical size={16} /></span><span className="w-5 text-mu">{i + 1}</span><Cpu size={15} className="text-mu" />
                        <span className="flex-1 truncate">{e?.name ?? 'Removed endpoint'}<span className="ml-2 text-mu">{model || 'All models'}</span></span>
                        <Btn sm icon={X} title="Remove entry" onClick={() => u({ e: p.e.filter((x) => x !== ref) })} />
                      </div>
                    )
                  }}
                />
                <Sel value="" set={(v) => v && u({ e: [...p.e, v] })} opts={[['', 'Add model…'], ...eps.flatMap((ep) => modelsOf(ep).map((model) => [`${ep.id}::${model}`, `${ep.name} · ${model}`] as [string, string])).filter(([ref]) => !p.e.includes(ref))]} />
              </div>
            </Field>
          <div className="space-y-3 rounded-xl border border-bor/60 bg-bg p-3">
              <Anchor id="classifier-routing"><div className="flex items-center gap-2 text-sm font-medium"><Route size={16} className="text-ac" />Classifier routing</div></Anchor>
              <Field label="Classifier endpoint" row>
                <Sel value={p.cls} set={(v) => u(v === 'none' ? { cls: v, clsModel: '' } : { cls: v })} opts={[['', 'Default'], ['none', 'None'], ...eps.map((e) => [e.id, e.name] as [string, string])]} />
              </Field>
              {p.cls && p.cls !== 'none' && eps.find((e) => e.id === p.cls) && <Field label="Classifier model" row><Sel value={p.clsModel ?? ""} set={(v) => u({ clsModel: v })} opts={[["", "Default model"], ...modelsOf(eps.find((e) => e.id === p.cls)!).map((model) => [model, modelNameOf(eps.find((e) => e.id === p.cls)!, model) + " · " + model] as [string, string])]} /></Field>}
              <Field label="Routing instructions"><Area rows={3} value={p.rule} set={(v) => u({ rule: v })} /></Field>
            </div>
            <Acts k="pls" id={p.id} />
          </Card>
          </Anchor>
        )
      }} />
      </Section>
      <Section title="Routing">
      <Anchor id="routing-mode"><Card icon={Route} title="Routing mode">
        <Field label="Candidate order" row>
          <Seg v={routingMode} set={(v) => useS.getState().patch({ prefs: { ...useS.getState().prefs, routingMode: v as typeof routingMode } })} opts={[['ordered', 'Ordered'], ['fastest', 'Fastest'], ['cheapest', 'Cheapest']]} />
        </Field>
        <div className="space-y-1">
          <Anchor id="observed-performance"><div className="flex items-center justify-between"><span className="text-sm font-medium">Observed performance</span><Btn v="soft" disabled={!statRows.length} onClick={() => useS.getState().patch({ routeStats: {} })}>Reset</Btn></div></Anchor>
          {statRows.slice(0, 12).map((r) => (
            <div key={r.key} className="flex items-center gap-2 rounded-lg bg-bg px-2.5 py-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="text-mu">{r.calls} tries · {r.fails} failed · ~{r.avg} ms</span>
            </div>
          ))}
        </div>
      </Card></Anchor>
      </Section>
    </Panel>
  )
}

function Cmds() {
  const { cmds, pls, upd } = useSConfig()
  return (
    <Panel id="cmds" k="cmds" add="Add command" addId="add-command">
      <Section>
      {!cmds.length && <p className="py-6 text-center text-sm text-mu">No commands yet.</p>}
      <SortableCards k="cmds" ids={cmds.map((x) => x.id)} label="Command" renderCard={(cid, handle) => {
        const c = cmds.find((x) => x.id === cid)
        if (!c) return null
        const u = (x: object) => upd('cmds', c.id, x)
        return (
          <Anchor key={cid} id={`command-${c.id}`}>
          <Card handle={handle} icon={CI[c.in]} title={'/' + c.name} sub={c.desc || c.in} muted={!c.on} right={<Toggle on={c.on} set={(v) => u({ on: v })} label={`Enable /${c.name}`} />}>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Name"><Input value={c.name} set={(v) => u({ name: v.replace(/[^\w-]/g, '') })} /></Field>
              <Field label="Description"><Input value={c.desc} set={(v) => u({ desc: v })} /></Field>
              <Field label="Argument hint"><Input value={c.args ?? ''} set={(v) => u({ args: v })} placeholder="<topic>" /></Field>
            </div>
            <Field label="Input type" row><Seg v={c.in} set={(v) => u({ in: v })} opts={[['text', 'Text', CI.text], ['image', 'Image', CI.image], ['image+text', 'Image + text', CI['image+text']], ['doc', 'Document', CI.doc]]} /></Field>
            <Field label="System prompt"><Area value={c.sys} set={(v) => u({ sys: v })} /></Field>
            <Field label="Message template"><Area rows={3} value={c.tpl} set={(v) => u({ tpl: v })} /></Field>
            <Field label="Run on" row>
              <Sel value={c.pl} set={(v) => u({ pl: v })} opts={[['', 'Any enabled endpoint, in list order'], ...pls.map((p) => [p.id, 'Playlist: ' + p.name] as [string, string])]} />
            </Field>
            <Acts k="cmds" id={c.id} />
          </Card>
          </Anchor>
        )
      }} />
      </Section>
    </Panel>
  )
}

function CatalogRow({ listing, installed, busy, onInstall }: { listing: SkillListing; installed: boolean; busy: boolean; onInstall: () => void }) {
  const label = listing.name || listing.id
  // Two lines of description, cut in JS: line-clamp would need a plugin the
  // project does not build with.
  const blurb = listing.description.length > 220 ? `${listing.description.slice(0, 217)}…` : listing.description
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-2 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-medium">{label}</span>
          {!!listing.group && <span className="rounded-md bg-hov px-1.5 py-0.5 text-[11px] text-mu">{listing.group}</span>}
        </div>
        <p className="mt-0.5 text-xs leading-relaxed text-mu">{blurb || 'No description in the skill file.'}</p>
      </div>
      {installed
        ? <Chip icon={Check}>Installed</Chip>
        : <Btn v="soft" compact icon={Download} disabled={busy} onClick={onInstall} aria-label={`Install ${label}`}>{busy ? 'Installing…' : 'Install'}</Btn>}
    </div>
  )
}

function SkillsTab() {
  const s = useSConfig()
  const { skills, warnings } = normSkills(s.skills)
  const setSkills = (next: SkillState[]) => s.patch({ skills: next })
  const upd = (id: string, p: Partial<SkillState>) => setSkills(skills.map((x) => (x.id === id ? { ...x, ...p } : x)))
  /** Custom skills leave the list; a built-in keeps a deleted marker so it stays removed after reload. */
  const remove = (id: string) => setSkills(BUILTIN_SKILLS.some((b) => b.id === id) ? skills.map((x) => (x.id === id ? { ...x, deleted: true } : x)) : skills.filter((x) => x.id !== id))
  const live = skills.filter((x) => x.deleted !== true)
  const removed = skills.filter((x) => x.deleted === true)
  const on = live.filter((x) => x.enabled && resolveSkill(x)).length
  const [note, setNote] = useState('')

  /* ---- install from the online catalogues ---- */
  const [srcId, setSrcId] = useState(SKILL_SOURCES[0].id)
  const source = SKILL_SOURCES.find((x) => x.id === srcId) ?? SKILL_SOURCES[0]
  const [catOpen, setCatOpen] = useState(false)
  const [cat, setCat] = useState<{ status: 'idle' | 'loading' | 'ready' | 'error'; listings: SkillListing[]; message: string }>({ status: 'idle', listings: [], message: '' })
  const [query, setQuery] = useState('')
  const [busyId, setBusyId] = useState('')
  const load = (force: boolean) => {
    setCat((c) => ({ ...c, status: 'loading', message: '' }))
    void loadSkillCatalog(source, { force }).then((r) => {
      setCat({ status: r.error ? 'error' : 'ready', listings: r.listings, message: r.error || r.warnings[0] || '' })
    })
  }
  // Read only once the card is open, and read the newly picked collection when
  // the source changes: this app asks the network nothing behind the reader's
  // back, and a slow reply from a source they left is dropped.
  useEffect(() => {
    if (!catOpen) return
    let live = true
    setCat((c) => ({ ...c, status: 'loading', message: '' }))
    void loadSkillCatalog(source).then((r) => {
      if (!live) return
      setCat({ status: r.error ? 'error' : 'ready', listings: r.listings, message: r.error || r.warnings[0] || '' })
    })
    return () => { live = false }
    // `source` follows `srcId`, so the id is the whole dependency.
  }, [catOpen, srcId])
  const install = async (listing: SkillListing) => {
    setBusyId(listing.id)
    setNote('')
    try {
      // Only ids that are actually in the list are taken; a name an older
      // build retired has been cleaned up and is free to install again.
      const taken = normSkills(useS.getState().skills).skills.map((x) => x.id)
      const state = await installListing(listing, taken)
      // Read the list again after the fetch: a sync pull or another tab may
      // have changed it while the skill file was loading.
      const fresh = normSkills(useS.getState().skills).skills
      setSkills([...fresh, state])
      setNote(`Installed “${state.name}”. It is in the list above, on and ready to edit.`)
      setTimeout(() => flashAnchor(`skill-${state.id}`), 60)
    } catch (x) {
      setNote((x as Error)?.message || 'That skill could not be installed.')
    } finally { setBusyId('') }
  }
  const installed = new Set(live.map((x) => x.source).filter((x): x is string => !!x))
  const shown = searchListings(cat.listings, query)

  /* ---- write a skill of your own ---- */
  const [writeOpen, setWriteOpen] = useState(false)
  const [draft, setDraft] = useState({ name: '', description: '', instructions: '' })
  const [error, setError] = useState('')
  const nameRef = useRef<HTMLInputElement>(null)
  const derivedId = slugifySkillId(draft.name)
  const missing = !draft.name.trim() ? 'a name' : !draft.description.trim() ? 'when it applies' : !draft.instructions.trim() ? 'its instructions' : ''
  const add = () => {
    try {
      const skill = validateCustomSkill({ ...draft, id: derivedId })
      if (skills.some((x) => x.id === skill.id)) throw new Error(`“${skill.id}” is already in use. Give the skill another name.`)
      setSkills([...skills, skill])
      setDraft({ name: '', description: '', instructions: '' })
      setError('')
      setNote(`Added “${skill.name}”. It is in the list above and on.`)
      setWriteOpen(false)
      setTimeout(() => flashAnchor(`skill-${skill.id}`), 60)
    } catch (x) { setError((x as Error)?.message || 'Could not add the skill.') }
  }
  const openCard = (which: 'skill-catalogue' | 'add-skill') => {
    setCatOpen(which === 'skill-catalogue')
    setWriteOpen(which === 'add-skill')
    // The fields only exist once the card is open, so scroll on the next tick.
    setTimeout(() => {
      flashAnchor(which)
      if (which === 'add-skill') nameRef.current?.focus({ preventScroll: true })
    }, 80)
  }

  return (
    <Panel id="skills">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-bor/80 bg-bg px-4 py-3.5 sm:px-5">
        <p className="min-w-0 flex-1 basis-56 text-sm leading-relaxed text-mu">
          {live.length
            ? `${on} of ${live.length} on. Each enabled skill adds one line to the prompt; the rest of it is loaded only when the model decides that skill applies.`
            : 'A skill is a set of instructions the model loads when it applies to your request.'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Btn v="soft" icon={Library} onClick={() => openCard('skill-catalogue')}>Catalogue</Btn>
          <Btn v="soft" icon={Plus} onClick={() => openCard('add-skill')}>Write a skill</Btn>
        </div>
      </div>

      {!!note && <p role="status" className="rounded-xl border border-bor/80 bg-bg px-3.5 py-2.5 text-xs leading-relaxed text-tx">{note}</p>}

      <Section title="Installed" hint="Turn one off to keep it out of the list the model chooses from.">
        {!!warnings.length && <p role="status" className="py-3 text-xs leading-relaxed text-er">{warnings[0]} Edit or remove the skill below to fix it.</p>}
        {live.map((st) => {
          const def = resolveSkill(st)
          if (!def) return <Anchor key={st.id} id={`skill-${st.id}`}><Card icon={Sparkles} title={st.id} sub="Needs instructions" muted><p className="text-sm text-er">This skill has no instructions, so it can't be used. Edit it or remove it.</p><div><Btn v="danger" icon={Trash2} onClick={() => remove(st.id)}>Remove</Btn></div></Card></Anchor>
          const builtin = BUILTIN_SKILLS.some((b) => b.id === st.id)
          const kind = builtin ? 'Built in' : def.source ? 'From the catalogue' : 'Written by you'
          return (
            <Anchor key={st.id} id={`skill-${st.id}`}>
            <Card icon={Sparkles} title={def.name} sub={st.enabled ? kind : `${kind} · off`} muted={!st.enabled} right={<Toggle on={st.enabled} set={(enabled) => upd(st.id, { enabled })} label={`Enable skill ${def.name}`} />}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-mu">
                <span className="font-mono">{st.id}</span>
                {!!def.source && <span className="min-w-0 truncate">{def.source}</span>}
              </div>
              <Field label="When to use"><Input value={st.description ?? def.description} set={(description) => upd(st.id, { description })} placeholder="When this skill applies." /></Field>
              <Field label="Instructions"><Area rows={8} value={st.instructions ?? def.instructions} set={(instructions) => upd(st.id, { instructions })} /></Field>
              <div className="flex gap-2">
                {builtin && <Btn v="soft" icon={RotateCcw} onClick={() => upd(st.id, { name: undefined, description: undefined, instructions: undefined } as Partial<SkillState>)}>Reset</Btn>}
                <Btn v="danger" icon={Trash2} onClick={() => remove(st.id)}>Remove</Btn>
              </div>
            </Card>
            </Anchor>
          )
        })}
        {!live.length && <p className="py-3 text-sm text-mu">Nothing yet. Install one from the catalogue, or write your own below.</p>}
      </Section>

      {!!removed.length && (
        <Section title="Removed" hint="A built-in skill stays here so it can be put back.">
          {removed.map((st) => (
            <div key={st.id} className="flex items-center gap-3 py-3">
              <Sparkles size={16} className="shrink-0 text-mu/60" />
              <span className="min-w-0 flex-1 truncate text-sm text-mu">{BUILTIN_SKILLS.find((b) => b.id === st.id)?.name ?? st.id}</span>
              <Btn v="soft" icon={RotateCcw} onClick={() => upd(st.id, { deleted: false })}>Restore</Btn>
            </div>
          ))}
        </Section>
      )}

      <Section title="Find a skill" hint="Skills are public instruction files. Installing one copies it into your own list, where you can edit or remove it.">
        <Card icon={Library} title="Online catalogue" sub={source.label} open={catOpen} onOpenChange={setCatOpen}>
          <Anchor id="skill-catalogue">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Sel className="w-44 shrink-0" ariaLabel="Skill catalogue source" value={srcId} set={setSrcId} opts={SKILL_SOURCES.map((x) => [x.id, x.label] as [string, string])} />
                <SearchInput size="sm" className="flex-1" value={query} set={setQuery} label="Search the skill catalogue" placeholder="Search skills" clear />
                <Btn sm icon={RotateCcw} title="Reload the catalogue" aria-label="Reload the catalogue" disabled={cat.status === 'loading'} onClick={() => load(true)} />
              </div>
              {cat.status === 'loading' && <p role="status" className="text-xs text-mu">Reading the catalogue…</p>}
              {cat.status === 'error' && <p role="alert" className="text-xs leading-relaxed text-er">{cat.message}</p>}
              {cat.status === 'ready' && (
                <div className="divide-y divide-bor">
                  {shown.map((l) => <CatalogRow key={l.url} listing={l} installed={installed.has(l.origin)} busy={busyId === l.id} onInstall={() => void install(l)} />)}
                  {!shown.length && <p className="py-3 text-sm text-mu">Nothing matches “{query}”.</p>}
                </div>
              )}
              {cat.status === 'ready' && !!cat.message && <p role="status" className="text-xs leading-relaxed text-mu">{cat.message}</p>}
              <p className="text-xs leading-relaxed text-mu">
                From <a href={source.home} target="_blank" rel="noreferrer noopener" className="underline decoration-mu/40 underline-offset-2 hover:text-tx">{source.label}</a>
                {cat.status === 'ready' ? ` · ${cat.listings.length} skills read from ${source.origin}.` : `. Only the catalogue and the skill files you install are fetched, never your chats or keys.`}
              </p>
            </div>
          </Anchor>
        </Card>

        <Card icon={Plus} title="Write your own" sub="Saved as a skill you can edit" open={writeOpen} onOpenChange={setWriteOpen}>
          <Anchor id="add-skill">
            <div className="space-y-4">
              <Field label="Name"><Input ref={nameRef} value={draft.name} set={(name) => setDraft({ ...draft, name })} placeholder="e.g. Data cleanup" /></Field>
              <Field label="When to use"><Input value={draft.description} set={(description) => setDraft({ ...draft, description })} placeholder="When this skill applies, in one line." /></Field>
              <Field label="Instructions"><Area rows={7} value={draft.instructions} set={(instructions) => setDraft({ ...draft, instructions })} placeholder="The guidance the model should follow. Markdown is fine." /></Field>
              <p className="text-xs text-mu">{derivedId ? <>Id: <span className="font-mono">{derivedId}</span>, the name the model calls.</> : 'The name becomes the id the model calls.'}</p>
              {!!error && <p role="alert" className="text-xs leading-relaxed text-er">{error}</p>}
              <div className="flex flex-wrap items-center gap-2">
                <Btn v="solid" icon={Plus} onClick={add} disabled={!!missing}>Add skill</Btn>
                {!!missing && <span className="text-xs text-mu">Still needs {missing}.</span>}
              </div>
            </div>
          </Anchor>
        </Card>
      </Section>
    </Panel>
  )
}

function VoiceTab() {
  const s = useSConfig()
  const v = normVoice(s.voicePrefs)
  const set = (p: Partial<typeof v>) => s.patch({ voicePrefs: { ...v, ...p } })
  const canDictate = dictationAvailable()
  const canSpeak = speechAvailable()
  return (
    <Panel id="voice">
      <Section title="Dictation">
        {!canDictate && <p role="status" className="py-3 text-sm text-er">This browser does not offer SpeechRecognition. Try Chrome, Edge, or Safari for dictation.</p>}
        <Anchor id="voice-dictation">
          <SettingRow label="Dictation language"><div className="w-56 max-w-full"><Sel value={v.dictLang} set={(dictLang) => set({ dictLang })} opts={VOICE_LANGS} inline /></div></SettingRow>
        </Anchor>
      </Section>
      <Section title="Read aloud">
        {!canSpeak && <p role="status" className="py-3 text-sm text-er">This browser does not offer speechSynthesis, so read-aloud is unavailable.</p>}
        <Anchor id="voice-read-aloud">
          <SettingRow label="Speaking language"><div className="w-56 max-w-full"><Sel value={v.speakLang} set={(speakLang) => set({ speakLang })} opts={VOICE_LANGS} inline /></div></SettingRow>
        </Anchor>
        <SettingRow label="Speaking rate">
          <RangeSlider label="Speaking rate" min={0.5} max={2} step={0.05} value={v.rate} valueText={`${v.rate.toFixed(2)}x`} set={(rate) => set({ rate: Math.round(rate * 100) / 100 })} className="w-40" />
          <span className="w-14 text-right text-sm tabular-nums">{v.rate.toFixed(2)}×</span>
        </SettingRow>
        <SettingRow label="Read every new reply automatically"><Toggle on={v.autoRead} set={(autoRead) => set({ autoRead })} label="Read replies automatically" /></SettingRow>
        <div className="flex gap-2 py-3">
          <Btn v="soft" icon={Play} disabled={!canSpeak} onClick={() => speak('This is how replies will sound. You can change the language and the speed here at any time.', v)}>Test voice</Btn>
          <Btn v="soft" icon={X} disabled={!canSpeak} onClick={() => stopSpeaking()}>Stop</Btn>
        </div>
      </Section>
    </Panel>
  )
}

function McpTab() {
  const s = useSConfig()
  const locked = useVaultLocked()
  const { mcps, upd, del, patch } = s
  const [busy, setBusy] = useState('')
  const [importText, setImportText] = useState('')
  const [importMsg, setImportMsg] = useState<{ bad: boolean; lines: string[] } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const toolsOn = featOn(s, 'tools')
  const test = async (m: McpServer) => {
    if (!isMcpReady(m)) { upd('mcps', m.id, { error: isStdioMcp(m) ? 'Enter the command first.' : 'Enter the server URL first.' }); return }
    setBusy(m.id)
    upd('mcps', m.id, { error: undefined })
    try {
      const { tools, serverInfo } = await probeMcpServer(m)
      upd('mcps', m.id, {
        tools,
        toolsAt: Date.now(),
        error: undefined,
        ...(m.name === 'New MCP server' && serverInfo?.name ? { name: serverInfo.name } : {}),
      })
      s.patch({ notice: { t: `Connected to ${serverInfo?.name || m.name}: ${tools.length} tool${tools.length === 1 ? '' : 's'} loaded.` } })
    } catch (x: any) {
      upd('mcps', m.id, { error: String(x?.message ?? x) })
    } finally {
      setBusy('')
    }
  }
  /** Import any of the JSON shapes other MCP clients use. */
  const importJson = (text: string) => {
    try {
      const result = parseMcpConfig(text, mcps)
      if (result.servers.length) patch({ mcps: [...mcps, ...result.servers] })
      const lines = [
        result.servers.length
          ? `Added ${result.servers.length} server${result.servers.length === 1 ? '' : 's'}: ${result.servers.map((m) => m.name).join(', ')}`
          : 'No servers were added.',
        ...result.skipped.map((skip) => `Skipped ${skip.name}: ${skip.reason}.`),
        ...result.notes,
      ]
      setImportMsg({ bad: !result.servers.length, lines })
      if (result.servers.length) setImportText('')
    } catch (e: any) {
      setImportMsg({ bad: true, lines: [String(e?.message ?? e)] })
    }
  }
  const chooseFile = async (file?: File) => {
    if (!file) return
    if (file.size > 512 * 1024) { setImportMsg({ bad: true, lines: ['That file is larger than 512 KB, which is not an MCP config.'] }); return }
    try { importJson(await file.text()) } catch { setImportMsg({ bad: true, lines: ['Could not read that file.'] }) }
  }
  return (
    <Panel id="mcp" k="mcps" add="Add server" addId="add-mcp">
      <Section title="Import from JSON">
      <Anchor id="import-mcp">
        <div className="space-y-3 py-3">
          <p className="text-sm text-mu">Paste a config from Claude Desktop, Claude Code, Cursor, VS Code or Zed. Remote servers (<code>url</code>) and local ones (<code>command</code> plus <code>args</code>) both work, and servers already in the list are skipped.</p>
          <Area rows={6} value={importText} set={setImportText} spellCheck={false} className="w-full resize-y rounded-lg bg-surf px-3 py-2 font-mono text-xs outline-none focus:ring-2 focus:ring-ac/40" placeholder={'{\n  "mcpServers": {\n    "Roblox_Studio": {\n      "command": "/home/you/.local/bin/roblox-studio-mcp.sh",\n      "args": ["--stdio"]\n    }\n  }\n}'} />
          <div className="flex flex-wrap items-center gap-2">
            <Btn v="solid" icon={Plus} disabled={!importText.trim()} onClick={() => importJson(importText)}>Import JSON</Btn>
            <Btn v="soft" icon={Upload} onClick={() => fileRef.current?.click()}>Choose file</Btn>
            <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { void chooseFile(e.target.files?.[0]); e.target.value = '' }} />
          </div>
          {importMsg && (
            <div role={importMsg.bad ? 'alert' : 'status'} className={`space-y-1 rounded-lg px-3 py-2 text-xs ${importMsg.bad ? 'bg-er/10 text-er' : 'bg-surf text-mu'}`}>
              {importMsg.lines.map((line, i) => <p key={i}>{line}</p>)}
            </div>
          )}
        </div>
      </Anchor>
      </Section>
      <Section>
      {!toolsOn && <p role="status" className="py-3 text-sm text-er">The Tools feature is off, so no MCP tool can be called. Turn on Tools in Settings → Features.</p>}
      {!mcps.length && <p className="py-6 text-center text-sm text-mu">No servers yet.</p>}
      {mcps.map((m) => {
        const tools = m.tools ?? []
        const stdio = isStdioMcp(m)
        return (
          <Anchor key={m.id} id={`mcp-${m.id}`}>
            <Card
              icon={Plug}
              title={m.name || 'MCP server'}
              sub={tools.length ? `${tools.length} tool${tools.length === 1 ? '' : 's'} loaded` : stdio ? (m.command ? `Local command · ${m.command}` : 'No command yet') : m.url ? 'No tools loaded yet' : 'No URL yet'}
              muted={!m.on}
              open0={!isMcpReady(m)}
              right={<Toggle on={m.on} set={(on) => upd('mcps', m.id, { on })} label={`Enable ${m.name}`} />}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Name"><Input value={m.name} set={(name) => upd('mcps', m.id, { name })} placeholder="e.g. Filesystem" /></Field>
                <Field label="Transport">
                  <Seg v={stdio ? 'stdio' : 'http'} set={(transport) => upd('mcps', m.id, { transport, error: undefined })} opts={[['http', 'Remote URL'], ['stdio', 'Local command']]} />
                </Field>
              </div>
              {stdio ? (
                <>
                  <Field label="Command"><Input value={m.command ?? ''} set={(command) => upd('mcps', m.id, { command, error: undefined })} placeholder="/path/to/server" /></Field>
                  <Field label="Arguments (one per line)">
                    <Area rows={3} value={(m.args ?? []).join('\n')} set={(v) => upd('mcps', m.id, { args: v.split('\n').map((x) => x.trim()).filter(Boolean) })} placeholder={'--stdio'} />
                  </Field>
                  <Field label="Environment (KEY=value per line)">
                    <Area rows={3} value={envBlockOf(m.env)} set={(v) => upd('mcps', m.id, { env: parseEnvBlock(v) })} placeholder={locked ? 'Unlock the key vault to edit' : 'API_KEY=…'} disabled={locked} />
                  </Field>
                  <Field label="Working directory (optional)"><Input value={m.cwd ?? ''} set={(cwd) => upd('mcps', m.id, { cwd: cwd.trim() || undefined })} placeholder="/home/you/project" /></Field>
                  <p className="text-xs text-mu">Local command servers start on the machine running the app’s Node host (npm start or npm run dev), and only from a localhost browser. They cannot run on a static or Cloudflare deployment. The working directory must be an absolute path to an existing project folder; filesystem roots and “..” are refused, and the server inherits only PATH, HOME, locale and temp settings from the host — never this app’s keys. A filesystem server also grants whatever directories you pass it in Arguments, so point it at a project folder rather than your home directory.</p>
                </>
              ) : (
                <>
                  <Field label="Server URL"><Input value={m.url} set={(url) => upd('mcps', m.id, { url, error: undefined })} placeholder="https://example.com/mcp" /></Field>
                  <Field label="Headers">
                    <Area rows={3} value={m.headers} set={(headers) => upd('mcps', m.id, { headers })} placeholder={locked ? 'Unlock the key vault to edit' : 'Authorization: Bearer …'} disabled={locked} />
                  </Field>
                </>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Btn v="soft" icon={Play} disabled={busy === m.id || !isMcpReady(m)} onClick={() => void test(m)}>{busy === m.id ? 'Connecting…' : tools.length ? 'Reconnect and refresh tools' : 'Test connection & load tools'}</Btn>
                {tools.length > 0 && m.toolsAt && <span className="text-xs text-mu">Loaded {new Date(m.toolsAt).toLocaleString()}</span>}
                <span className="flex-1" />
                <Btn v="danger" icon={Trash2} onClick={() => del('mcps', m.id)}>Remove</Btn>
              </div>
              {m.error && <p role="alert" className="flex items-start gap-2 rounded-lg bg-er/10 px-3 py-2 text-xs text-er"><CircleX size={14} className="mt-0.5 shrink-0" />{m.error}</p>}
              {tools.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-sm font-medium">Tools offered to the model</div>
                  {tools.map((t) => (
                    <div key={t.name} className="rounded-lg bg-surf p-2.5 text-sm">
                      <div className="font-mono text-xs text-ac">{mcpToolName(m, t.name)}</div>
                      <div className="mt-0.5 flex items-center gap-1.5">{t.title || t.name}</div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </Anchor>
        )
      })}
      </Section>
    </Panel>
  )
}

function MemoryTab() {
  const s = useSConfig(), mp = s.memoryPrefs
  const [draft, setDraft] = useState('')
  const [category, setCategory] = useState('General')
  const [dupes, setDupes] = useState<{ a: string; b: string; score: number }[] | null>(null)
  const [clearOpen, setClearOpen] = useState(false)
  const setPrefs = (p: Partial<typeof mp>) => s.patch({ memoryPrefs: { ...mp, ...p } })
  const addMemory = () => {
    const text = draft.trim(); if (!text) return
    const now = Date.now()
    const { memories, merged, id } = mergeMemory(s.memories, { id: Math.random().toString(36).slice(2, 9), text, category: category.trim() || 'General', createdAt: now, updatedAt: now })
    s.patch({ memories })
    setDraft('')
    if (merged) s.patch({ notice: { t: `Merged into an existing near-duplicate memory instead of storing a copy.` } })
    void id
  }
  const mergePair = (a: string, b: string) => {
    const A = s.memories.find((m) => m.id === a), B = s.memories.find((m) => m.id === b)
    if (!A || !B) return
    const kept = A.text.length >= B.text.length ? A : B
    const dropped = kept === A ? B : A
    s.patch({ memories: s.memories.filter((m) => m.id !== dropped.id).map((m) => m.id === kept.id ? { ...m, category: kept.category, updatedAt: Date.now() } : m) })
    setDupes((d) => (d ?? []).filter((p) => p.a !== a && p.b !== b && p.a !== b && p.b !== a))
  }
  return <Panel id="memory">
    <Section>
      <Anchor id="memory-tool"><SettingRow label="Memory tool"><Toggle on={mp.enabled} set={(enabled) => setPrefs({ enabled })} label="Memory tool" /></SettingRow></Anchor>
      <SettingRow label="Require approval"><Toggle on={!!s.toolApproval.memory} set={(v) => s.patch({ toolApproval: { ...s.toolApproval, memory: v } })} label="Require approval for memory writes" /></SettingRow>
      <Anchor id="memory-mode">
        <SettingRow label="Memory mode"><Seg v={mp.intent} set={(intent) => setPrefs({ intent })} opts={[["intentional", "Intentional"], ["balanced", "Balanced"], ["aggressive", "Aggressive"]]} /></SettingRow>
      </Anchor>
      <Anchor id="memory-temp-chats">
        <SettingRow label="Use memory in temporary chats"><Toggle on={mp.tempChats !== false} set={(tempChats) => setPrefs({ tempChats })} label="Use memory in temporary chats" /></SettingRow>
      </Anchor>
      <Anchor id="recall-method">
        <SettingRow label="Recall method"><Seg v={mp.method ?? 'local'} set={(method) => setPrefs({ method })} opts={[["local", "Local rank"], ["classifier", "Classifier call"]]} /></SettingRow>
      </Anchor>
      <Anchor id="recall-mode">
        <SettingRow label="Recall mode"><Seg v={mp.recall} set={(recall) => setPrefs({ recall })} opts={[["holistic", "Holistic"], ["contextual", "Contextual"], ["specific", "Specific"]]} /></SettingRow>
      </Anchor>
      {(mp.method ?? 'local') === 'classifier' && mp.recall !== 'holistic' && <HelperPointer anchor="recall-classifier" title="Memory recall model" current={helperLabel(s, helperRef(s.prefs.recallEp, s.prefs.recallModel) || helperRef(mp.classifierEp, mp.classifierModel), 'Classification model (fallback)')} />}
    </Section>
    <Section title="Your memories">
    <Anchor id="add-memory">
      <div className="space-y-2 py-3">
        <Area rows={2} value={draft} set={setDraft} placeholder="A short fact, preference, or reminder…" />
        <div className="flex flex-wrap gap-2">
          <div className="min-w-40 flex-1"><Input value={category} set={setCategory} placeholder="Category" /></div>
          <Btn v="solid" icon={Plus} onClick={addMemory}>Add memory</Btn>
        </div>
      </div>
    </Anchor>
    <Anchor id="stored-memories">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3 py-3">
        <span className="text-sm">Stored memories ({s.memories.length})</span>
        <div className="flex gap-2"><Btn v="soft" disabled={s.memories.length < 2} onClick={() => setDupes(findDuplicatePairs(s.memories))}>Check duplicates</Btn><Btn v="danger" icon={Trash2} disabled={!s.memories.length} onClick={() => setClearOpen(true)}>Delete all</Btn></div>
      </div>
    </Anchor>
    {clearOpen && <Confirm title="Delete all stored memories?" text="Every memory stored in this browser is removed. Chats and settings are not affected." ok="Delete all" close={() => setClearOpen(false)} run={() => s.patch({ memories: [] })} />}
    {dupes && (
      <Anchor id="check-duplicates">
      <div className="space-y-2 rounded-xl border border-bor/70 bg-bg p-4">
        <div className="text-sm font-medium">{dupes.length ? `${dupes.length} near-duplicate pair${dupes.length === 1 ? '' : 's'}` : 'No near-duplicates found.'}</div>
        {dupes.map((p) => {
          const A = s.memories.find((m) => m.id === p.a), B = s.memories.find((m) => m.id === p.b)
          if (!A || !B) return null
          return (
            <div key={`${p.a}-${p.b}`} className="space-y-1 rounded-lg border border-bor/60 bg-surf/40 p-3 text-sm">
              <p><span className="text-mu">A · {A.category}:</span> {A.text}</p>
              <p><span className="text-mu">B · {B.category}:</span> {B.text}</p>
              <div className="flex items-center justify-between"><span className="text-xs text-mu">{Math.round(p.score * 100)}% similar</span><Btn v="soft" onClick={() => mergePair(p.a, p.b)}>Merge (keep longer)</Btn></div>
            </div>
          )
        })}
      </div>
      </Anchor>
    )}
    {s.memories.length ? <div className="space-y-3 py-3.5">
      {s.memories.map((m) => <div key={m.id} className="space-y-2 rounded-xl border border-bor/70 bg-bg p-3"><div className="flex gap-2"><Input value={m.category} set={(category) => s.patch({ memories: s.memories.map((x) => x.id === m.id ? { ...x, category, updatedAt: Date.now() } : x) })} placeholder="Category" /><Btn v="danger" icon={Trash2} title="Delete memory" onClick={() => s.patch({ memories: s.memories.filter((x) => x.id !== m.id) })}>Delete</Btn></div><Area rows={2} value={m.text} set={(text) => s.patch({ memories: s.memories.map((x) => x.id === m.id ? { ...x, text, updatedAt: Date.now() } : x) })} /></div>)}
    </div> : <p className="py-5 text-sm text-mu">No memories stored.</p>}
    </Section>
  </Panel>
}

function WidgetsTab() {
  const s = useSConfig()
  const wp = s.widgetPrefs
  const setWp = (p: Partial<typeof wp>) => s.patch({ widgetPrefs: { ...wp, ...p } })
  const blockedBy = (k: string): string | null => {
    for (const [f, ids] of Object.entries(FEATURE_WIDGETS)) {
      if ((ids as string[]).includes(k) && !featOn(s, f as FeatureId)) return (FEATURES.find(([id]) => id === f)?.[1] ?? f)
    }
    return null
  }
  return (
    <Panel id="widgets">
      <Section title="Context meter">
        <Anchor id="context-meter"><SettingRow label="Show context meter"><Toggle on={s.prefs.showContextMeter ?? true} set={(showContextMeter) => s.patch({ prefs: { ...s.prefs, showContextMeter } })} label="Show context meter" /></SettingRow></Anchor>
        <Anchor id="context-limit"><SettingRow label="Manual context limit"><div className="w-32"><Input type="number" min="1000" step="1000" value={s.widgetPrefs.contextLimit} set={(v) => s.patch({ widgetPrefs: { ...s.widgetPrefs, contextLimit: Math.max(1000, Number(v) || 1000) } })} /></div></SettingRow></Anchor>
        <SettingRow label="Characters per estimated token"><div className="w-32"><Input type="number" min="1" max="10" value={s.widgetPrefs.charsPerToken} set={(v) => s.patch({ widgetPrefs: { ...s.widgetPrefs, charsPerToken: Math.min(10, Math.max(1, Number(v) || 4)) } })} /></div></SettingRow>
        <SettingRow label="Compact automatically"><Toggle on={s.prefs.compactAuto !== false} set={(compactAuto) => s.patch({ prefs: { ...s.prefs, compactAuto } })} label="Compact automatically" /></SettingRow>
        <Anchor id="context-compact">
          <SettingRow label="Auto-compact threshold">
            <RangeSlider label="Auto-compact threshold" min={5} max={100} step={5} disabled={s.prefs.compactAuto === false} value={normCompactAt(s.prefs.compactAt)} valueText={`${normCompactAt(s.prefs.compactAt)} percent`} set={(compactAt) => s.patch({ prefs: { ...s.prefs, compactAt: normCompactAt(compactAt) } })} className={cx('w-40', s.prefs.compactAuto === false && 'opacity-50')} />
            <span aria-hidden="true" className="w-12 text-right text-sm tabular-nums">{normCompactAt(s.prefs.compactAt)}%</span>
          </SettingRow>
        </Anchor>
      </Section>
      <Section title="Panels">
      {/* Enabled panels first; the rest keep their relevance order. */}
      {WIDGETS.map((w, i) => ({ w, i })).sort((a, b) => (s.widgets[a.w[0]] ? 0 : 1) - (s.widgets[b.w[0]] ? 0 : 1) || a.i - b.i).map(({ w: [k, n, I, d] }) => {
        const blocked = blockedBy(k)
        return (
        <Anchor key={k} id={`widget-${k}`}>
        <Card icon={I} title={n} sub={blocked ? `Needs the ${blocked} feature` : undefined} muted={!!blocked || !s.widgets[k]} right={blocked
          ? <span className="shrink-0 rounded-md bg-hov px-2 py-1 text-xs text-mu">Off</span>
          : <Toggle on={!!s.widgets[k]} set={(v) => s.patch({ widgets: { ...s.widgets, [k]: v }, rail: v || s.rail })} label={`Enable ${n} widget`} />}>
          <div className={blocked ? 'pointer-events-none opacity-50' : ''}>
          {k === 'usage' && <Anchor id="usage-settings"><div className="space-y-3">
            <Field label="Group usage" row><Seg v={wp.usageGroup} set={(usageGroup) => setWp({ usageGroup })} opts={[["endpoint", "Endpoint totals"], ["model", "Individual models"]]} /></Field>
            <Field label="Show" row><Seg v={wp.usageMode} set={(usageMode) => setWp({ usageMode })} opts={[["success", "OK / fails"], ["tokens", "Tokens"]]} /></Field>
            {wp.usageMode === 'tokens' && <Field label="Token format" row><div className="w-48"><Input value={wp.usageFormat} set={(usageFormat) => setWp({ usageFormat })} /></div></Field>}
            <Field label="Usage period" row><div className="w-44 max-w-full"><Sel value={wp.usagePeriod} set={(usagePeriod) => setWp({ usagePeriod: usagePeriod as typeof wp.usagePeriod })} opts={USAGE_PERIODS} inline /></div></Field>
            {wp.usagePeriod === 'custom' && <div className="grid grid-cols-2 gap-3"><Field label="From"><Input type="date" value={wp.usageFrom ?? ''} set={(usageFrom) => setWp({ usageFrom })} /></Field><Field label="Through"><Input type="date" value={wp.usageTo ?? ''} set={(usageTo) => setWp({ usageTo })} /></Field></div>}
            <Checkbox checked={wp.usageTotal} set={(usageTotal) => setWp({ usageTotal })} label="Show total across models and endpoints" />
          </div></Anchor>}
          {k === 'last' && <Anchor id="last-settings"><div className="space-y-3"><Checkbox checked={wp.lastSpeed} set={(lastSpeed) => setWp({ lastSpeed })} label="Show response speed" /><Field label="Time unit" row><Seg v={wp.timeUnit} set={(timeUnit) => setWp({ timeUnit })} opts={[["auto", "Auto"], ["ms", "Milliseconds"], ["s", "Seconds"]]} /></Field></div></Anchor>}
          {k === 'keys' && <Anchor id="shortcut-list"><div className="grid gap-2 sm:grid-cols-2">{KEYS.map(([id, label]) => <Checkbox key={id} checked={wp.shortcuts.includes(id)} set={(checked) => setWp({ shortcuts: checked ? [...wp.shortcuts, id] : wp.shortcuts.filter((x) => x !== id) })} label={label} />)}</div></Anchor>}
          {k === 'eps' && <Anchor id="show-disabled"><Checkbox checked={wp.showDisabledEndpoints} set={(showDisabledEndpoints) => setWp({ showDisabledEndpoints })} label="Show disabled endpoints" /></Anchor>}
          {k === 'pad' && <Anchor id="scratch-rows"><Field label="Visible note height" row><div className="w-24"><Input type="number" min="2" max="20" value={wp.scratchRows} set={(v) => setWp({ scratchRows: Math.min(20, Math.max(2, Number(v) || 6)) })} /></div></Field></Anchor>}
          {k === 'snips' && <Anchor id="snippet-limit"><Field label="Maximum snippets shown" row><div className="w-24"><Input type="number" min="1" max="100" value={wp.snippetLimit} set={(v) => setWp({ snippetLimit: Math.min(100, Math.max(1, Number(v) || 20)) })} /></div></Field></Anchor>}
          {k === 'cost' && <Anchor id="cost-decimals"><Field label="Decimal places" row><div className="w-24"><Input type="number" min="0" max="8" value={wp.costDecimals} set={(v) => setWp({ costDecimals: Math.min(8, Math.max(0, Number(v) || 0)) })} /></div></Field></Anchor>}
          {k === 'draft' && <Anchor id="chars-per-token"><Field label="Characters per estimated token" row><div className="w-24"><Input type="number" min="1" max="10" value={wp.charsPerToken} set={(v) => setWp({ charsPerToken: Math.min(10, Math.max(1, Number(v) || 4)) })} /></div></Field></Anchor>}
          {k === 'todo' && <Anchor id="hide-done"><Checkbox checked={wp.hideDoneTodos} set={(hideDoneTodos) => setWp({ hideDoneTodos })} label="Hide completed tasks" /></Anchor>}
          </div>
        </Card>
        </Anchor>
        )
      })}
      </Section>
    </Panel>
  )
}

function AdvancedTab() {
  const s = useSConfig()
  if (!featOn(s, 'advanced')) return null
  const a = { ...DEFAULT_ADVANCED, ...s.advanced }
  const setA = (p: Partial<typeof a>) => s.patch({ advanced: { ...a, ...p } })
  const row = (anchor: string, k: 'verboseErrors' | 'showHiddenTools' | 'showSystemPrompt' | 'showToolPayloads' | 'showTokenCounts' | 'showModelParams', t: string, d: string) => (
    <Anchor id={anchor}>
    <SettingRow label={t} hint={d}>
      <Toggle on={a[k]} set={(v) => setA({ [k]: v })} label={t} />
    </SettingRow>
    </Anchor>
  )
  return (
    <Panel id="adv">
      <Section title="Diagnostics">
      {row('verbose-errors', 'verboseErrors', 'Verbose errors', 'Show exact provider error messages in the process log and failure replies. The endpoint key is still masked; other key-like tokens are shown verbatim.')}
      {row('show-system-prompt', 'showSystemPrompt', 'Show full system prompt', 'Save the exact system prompt sent with each reply and show it in the process log: global prompt, selected prompt, tool guidance, skill catalog, and memory context.')}
      {row('show-tool-payloads', 'showToolPayloads', 'Show tool arguments and results', 'Render the full JSON arguments and returned text of every tool call in the process log instead of one-line summaries.')}
      {row('show-token-counts', 'showTokenCounts', 'Show per-step token counts', 'List reported input/output tokens beside each process-log entry when the provider reports them.')}
      </Section>
      <Section title="Interface">
      {row('show-hidden-tools', 'showHiddenTools', 'Show additional capabilities', 'List capabilities owned by other features in Settings → Tools. They stay read-only and cannot be toggled there.')}
      {row('show-model-params', 'showModelParams', 'Model parameters', 'Show the temperature, top-p, and max-tokens controls in the chat header. Turn off to hide them even while the Advanced feature stays on.')}
      </Section>
    </Panel>
  )
}

function WorkspaceTab() {
  const locked = useVaultLocked()
  const wp = useS((s) => s.workspacePrefs ?? { defaultView: 'latest', autoOpen: true, autoFollow: true })
  const set = (p: Partial<typeof wp>) => useS.getState().patch({ workspacePrefs: { ...useS.getState().workspacePrefs, ...p } })
  const gistToken = useS((s) => s.gistToken ?? '')
  const [showToken, setShowToken] = useState(false)
  const draft = useS((s) => s.draft)
  return (
    <Panel id="workspace">
      <Section title="Panel">
        <Anchor id="default-view"><SettingRow label="Default view"><Seg v={wp.defaultView ?? 'pinned'} set={(defaultView) => set({ defaultView: defaultView as typeof wp.defaultView })} opts={[['pinned', 'Pinned'], ['latest', 'Latest']]} /></SettingRow></Anchor>
        <Anchor id="auto-open"><SettingRow label="Auto-open panel"><Toggle on={wp.autoOpen ?? true} set={(autoOpen) => set({ autoOpen })} label="Auto-open panel" /></SettingRow></Anchor>
        <Anchor id="auto-follow"><SettingRow label="Auto-follow file"><Toggle on={wp.autoFollow ?? true} set={(autoFollow) => set({ autoFollow })} label="Auto-follow file" /></SettingRow></Anchor>
      </Section>
      <Section>
      <Anchor id="templates">
      <Card icon={LayoutTemplate} title="Project templates">
        <div className="space-y-2">
          {WORKSPACE_TEMPLATES.map((t) => (
            <Anchor key={t.id} id={`template-${t.id}`}>
            <div className="rounded-xl border border-bor/60 bg-bg p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-sm font-medium">{t.id}</span>
                <span className="text-sm">{t.name}</span>
                <span className="ml-auto text-xs text-mu">{t.files.length} files</span>
                <Btn v="soft" onClick={() => {
                  const st = useS.getState()
                  st.patch({ draft: `${draft ? `${draft}\n` : ''}Scaffold a "${t.name}" project (${t.files.map((f) => f.path).join(', ')}). Call workspace_upsert once with createNew:true, a workspaceName, template:"${t.id}", and a revisionName, then refine the files.` })
                }}>Draft prompt</Btn>
              </div>
              <p className="mt-1 text-xs text-mu">{t.description}</p>
              <p className="mt-1 font-mono text-xs text-mu">{t.files.map((f) => f.path).join(' · ')}</p>
            </div>
            </Anchor>
          ))}
        </div>
      </Card>
      </Anchor>
      </Section>
      <Section title="Sharing">
      <Anchor id="gist-sharing">
      <Card icon={Share2} title="GitHub Gist sharing">
        <Field label="Gist token (classic, gist scope)">
          <div className="relative">
            <Input type={showToken ? 'text' : 'password'} value={gistToken} set={(v) => useS.getState().patch({ gistToken: v })} placeholder={locked ? 'Unlock the key vault to edit' : 'ghp_…'} disabled={locked} />
            <button onClick={() => setShowToken(!showToken)} title="Show or hide token" className="absolute right-2 top-1/2 -translate-y-1/2 text-mu hover:text-tx">{showToken ? <EyeOff size={16} /> : <Eye size={16} />}</button>
          </div>
        </Field>
      </Card>
      </Anchor>
      </Section>
    </Panel>
  )
}

function DocumentsSettings() {
  const s = useSConfig()
  const d = normDocs(s.docPrefs)
  const set = (p: Partial<DocPrefs>) => s.patch({ docPrefs: { ...d, ...p } })
  const visionEps = s.eps.filter((e) => usable(e) && can(e, e.model, 'img'))
  const ocrEp = s.eps.find((e) => e.id === d.ocrEp)
  return (
    <Anchor id="documents">
    <div className="divide-y divide-bor/60">
      <SettingRow label="Extract PDF text"><Toggle on={d.pdfText} set={(pdfText) => set({ pdfText })} label="Extract PDF text" /></SettingRow>
      <SettingRow label="Read Office documents"><Toggle on={d.office} set={(office) => set({ office })} label="Read Office documents" /></SettingRow>
      <SettingRow label="Unpack archives"><Toggle on={d.archives} set={(archives) => set({ archives })} label="Unpack archives" /></SettingRow>
      <Field label="Image text extraction (OCR)" row>
        <Seg v={d.ocr} set={(ocr) => set({ ocr })} opts={[['off', 'Off'], ['auto', 'Auto'], ['always', 'Always']]} />
      </Field>
      <Anchor id="ocr">
      {d.ocr !== 'off' && (
        <div className="space-y-3 py-3">
          <Field label="OCR vision endpoint" row><Sel value={d.ocrEp} set={(ocrEp) => set({ ocrEp, ocrModel: '' })} opts={[['', 'First vision-capable endpoint'], ...visionEps.map((e) => [e.id, e.name] as [string, string])]} /></Field>
          {ocrEp && <Field label="OCR model" row><Sel value={d.ocrModel} set={(ocrModel) => set({ ocrModel })} opts={[['', 'Endpoint default'], ...modelsOf(ocrEp).map((m) => [m, m] as [string, string])]} /></Field>}
          {!visionEps.length && <p className="text-xs text-er">No usable vision-capable endpoint yet. Add one in Settings → Endpoints for OCR to work.</p>}
        </div>
      )}
      </Anchor>
      <Anchor id="per-file-chars">
      <Field label="Text per document" row>
        <Sel value={String(d.perFileChars)} set={(v) => set({ perFileChars: Number(v) })} opts={[['15000', '15k characters'], ['30000', '30k characters'], ['60000', '60k characters'], ['100000', '100k characters'], ['200000', '200k characters (max)']]} />
      </Field>
      </Anchor>
      <Anchor id="total-file-chars">
      <Field label="Text across all files" row>
        <Sel value={String(d.totalChars)} set={(v) => set({ totalChars: Number(v) })} opts={[['100000', '100k characters'], ['250000', '250k characters'], ['500000', '500k characters (default)'], ['750000', '750k characters'], ['1000000', '1M characters']]} />
      </Field>
      </Anchor>
      <Anchor id="private-file-names">
      <SettingRow label="Private file names"><Toggle on={d.privateNames} set={(privateNames) => set({ privateNames })} label="Private file names" /></SettingRow>
      </Anchor>
    </div>
    </Anchor>
  )
}

function Chats() {
  const s = useSConfig()
  const { prefs } = s
  const patch = (p: Partial<typeof prefs>) => s.patch({ prefs: { ...prefs, ...p } })
  const toggle = (anchor: string, key: keyof typeof prefs, label: string) => (
    <Anchor id={anchor}><SettingRow label={label}><Toggle on={key === 'seasonal' ? prefs[key] !== false : !!prefs[key]} set={(v) => patch({ [key]: v } as Partial<typeof prefs>)} label={label} /></SettingRow></Anchor>
  )
  const footerStats = prefs.replyStats ?? DEFAULT_REPLY_STATS
  /* The slider's value in milliseconds, through the same conversion the
   * renderer applies, so the label cannot disagree with what a reply does. */
  const fadeMs = fadeMsOf(prefs.streamFade)
  /* The retention and visible-count rows speak the same words they show, so a
   * screen reader never hears a bare "3" where the row reads "3 hours". */
  const tempHoursText = prefs.tempHours === 0 ? 'Immediate' : `${prefs.tempHours} hours`
  const tempShown = prefs.tempShow ?? 2
  const tempShownText = tempShown === 0 ? 'Current only' : tempShown >= 6 ? 'All' : `${tempShown} chat${tempShown === 1 ? '' : 's'}`
  const toggleFooterStat = (id: ReplyMetric) => {
    const next = new Set(footerStats)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    patch({ replyStats: REPLY_METRICS.map((metric) => metric.id).filter((metric) => next.has(metric)) })
  }
  return (
    <Panel id="chats">
      <Section title="Replies" hint="How replies are labelled, rendered and paced.">
        {toggle('show-by', 'showBy', 'Show which model answered')}
        <Anchor id="reply-model-label">
          <SettingRow label="Model label">
            <div className="w-60 max-w-full">
              <Sel
                value={prefs.replyModelLabel ?? 'name'}
                set={(value) => patch({ replyModelLabel: value as ReplyModelLabel })}
                opts={[['name', 'Display name'], ['slug', 'Model slug'], ['name-endpoint', 'Name + endpoint'], ['slug-endpoint', 'Slug + endpoint']]}
                inline
              />
            </div>
          </SettingRow>
        </Anchor>
        {toggle('show-log', 'showLog', 'Show model-use details')}
        <Anchor id="reply-footer">
          <SettingRow label="Reply footer">
            <div role="group" aria-label="Reply footer metrics" className="flex flex-wrap items-center gap-1.5">
              {REPLY_METRICS.map((metric) => {
                const on = footerStats.includes(metric.id)
                return (
                  <button
                    key={metric.id}
                    type="button"
                    aria-pressed={on}
                    title={`${on ? 'Hide' : 'Show'} ${metric.label.toLowerCase()} below replies`}
                    onClick={() => toggleFooterStat(metric.id)}
                    className={cx('rounded-full border px-2.5 py-1 text-xs font-medium transition-colors', on ? 'border-ac/40 bg-ac/10 text-ac' : 'border-bor text-mu hover:bg-surf hover:text-tx')}
                  >
                    {metric.label}
                  </button>
                )
              })}
            </div>
          </SettingRow>
        </Anchor>
        {toggle('stream-md', 'streamMd', 'Render markdown while streaming')}
        {toggle('custom-search', 'customSearch', 'Custom find in conversation (Ctrl+F)')}
        {toggle('remote-images', 'remoteImages', 'Load remote images')}
        {toggle('pinned-context', 'pinContext', 'Include the pinned reply in context')}
        <Anchor id="pinned-share">
          <SettingRow label="Pinned reply share">
            <RangeSlider label="Pinned reply share" min={5} max={50} step={5} value={prefs.pinContextPercent ?? 50} valueText={`${prefs.pinContextPercent ?? 50} percent`} set={(pinContextPercent) => patch({ pinContextPercent })} disabled={prefs.pinContext === false} className="w-40" />
            <span aria-hidden="true" className="w-12 text-right text-sm tabular-nums">{prefs.pinContextPercent ?? 50}%</span>
          </SettingRow>
        </Anchor>
        <Anchor id="stream-fade">
          <SettingRow label="Reply fade-in">
            <RangeSlider label="Reply fade-in duration" min={0} max={1} step={0.1} value={prefs.streamFade ?? 0} valueText={fadeDurationLabel(fadeMs)} set={(streamFade) => patch({ streamFade })} className="w-40" />
            {/* Through `fadeMsOf`, the same conversion the renderer uses, so a
                saved profile without the setting reads "Off" rather than
                "NaNms". `aria-hidden` because the slider announces the same
                value in words ("300 milliseconds", "Off") through valueText. */}
            <span aria-hidden="true" className="w-14 text-right text-sm tabular-nums">{fadeMs === 0 ? 'Off' : `${fadeMs}ms`}</span>
          </SettingRow>
        </Anchor>
      </Section>

      <Section title="Process to answer" hint="The step-by-step log shown beneath a reply while it runs.">
        <Anchor id="process-detail">
          <SettingRow label="Detail level">
            <Seg v={prefs.logDetail ?? 'standard'} set={(v) => patch({ logDetail: normLogDetail(v) })} opts={[['compact', 'Compact'], ['standard', 'Standard'], ['verbose', 'Detailed']]} />
          </SettingRow>
        </Anchor>
        {toggle('process-timing', 'logTiming', 'Show step timings')}
        {toggle('process-models', 'logModels', 'Show the model on each step')}
      </Section>

      <Anchor id="temporary-chats">
        <Section title="Temporary chats" hint="Temporary conversations stay out of saved history and disappear when their time runs out.">
          {toggle('temporary-default', 'temporaryByDefault', 'New chats are temporary by default')}
          <Anchor id="temp-retention">
            <SettingRow label="Temporary chat retention">
              <RangeSlider label="Temporary chat retention" min={0} max={48} step={1} value={prefs.tempHours} valueText={tempHoursText} set={(tempHours) => patch({ tempHours })} className="w-40" />
              <span aria-hidden="true" className="w-20 text-right text-sm tabular-nums">{tempHoursText}</span>
            </SettingRow>
          </Anchor>
          <Anchor id="temp-visible">
            <SettingRow label="Temporary chats shown">
              <RangeSlider label="Temporary chats shown" min={0} max={6} step={1} value={tempShown} valueText={tempShownText} set={(tempShow) => patch({ tempShow })} className="w-40" />
              <span aria-hidden="true" className="w-20 text-right text-sm tabular-nums">{tempShownText}</span>
            </SettingRow>
          </Anchor>
          {toggle('temp-streaming', 'tempShowStreaming', 'Keep replying temporary chats listed')}
          {toggle('temp-finished', 'tempShowDone', 'Keep finished temporary chats listed')}
        </Section>
      </Anchor>

      <Anchor id="archived-chats">
        <Section title="Archived chats" hint="Archived conversations are removed after this many days.">
          <Anchor id="archive-retention">
            <SettingRow label="Archived chat retention">
              <RangeSlider label="Archived chat retention" min={1} max={ARCHIVE_RETENTION_NEVER} step={1} value={normArchiveDays(prefs.archiveDays)} valueText={archiveRetentionLabel(prefs.archiveDays)} set={(n) => patch({ archiveDays: normArchiveDays(n) })} className="w-40" />
              <span className="w-20 text-right text-sm tabular-nums">{archiveRetentionLabel(prefs.archiveDays)}</span>
            </SettingRow>
          </Anchor>
        </Section>
      </Anchor>

      <Section title="Behavior" hint="How the composer, new chats and drafts behave.">
        {toggle('enter-sends', 'enterSends', 'Enter sends the message')}
        <Anchor id="send-while-busy">
          <SettingRow label="Sending while a reply is running">
            <Seg v={(prefs.sendWhileBusy ?? 'queue') as 'queue' | 'stop'} set={(sendWhileBusy) => patch({ sendWhileBusy })} opts={[['queue', 'Queue'], ['stop', 'Stop first']]} />
          </SettingRow>
        </Anchor>
        <Anchor id="revert-send">
          <SettingRow label="Revert send button">
            <Toggle on={prefs.revertSend === true} set={(revertSend) => patch({ revertSend })} label="Revert send button" />
          </SettingRow>
        </Anchor>
        <Anchor id="prompt-recall">
          <SettingRow label="Prompt recall (↑ / ↓)">
            <div className="w-52 max-w-full"><Sel value={normPromptRecall(prefs.promptRecall)} set={(promptRecall) => patch({ promptRecall: normPromptRecall(promptRecall) })} opts={PROMPT_RECALL_MODES as unknown as [string, string][]} inline /></div>
          </SettingRow>
        </Anchor>
        {toggle('auto-title', 'autoTitle', 'Auto-generate chat names')}
        <Anchor id="startup">
          <SettingRow label="Open on load">
            <div className="w-52 max-w-full"><Sel value={normStartup(prefs.startup)} set={(startup) => patch({ startup: normStartup(startup) })} opts={STARTUP_MODES as [string, string][]} inline /></div>
          </SettingRow>
        </Anchor>
        <Anchor id="draft-survival">
          <SettingRow label="Drafts across reloads">
            <div className="w-52 max-w-full"><Sel value={prefs.draftSurvive ?? 'both'} set={(draftSurvive) => patch({ draftSurvive: draftSurvive as typeof prefs.draftSurvive })} opts={[['off', 'Never'], ['new', 'New chat screen'], ['chats', 'Existing chats'], ['both', 'Both']]} inline /></div>
          </SettingRow>
        </Anchor>
      </Section>

      <Section title="Documents" hint="Which attachments are read, and how much text is kept for the model.">
        <DocumentsSettings />
        <HelperPointer anchor="title-model" title="Title generation model" current={helperLabel(s, helperRef(prefs.titleEp, prefs.titleModel), 'Default (model that answered)')} />
      </Section>
    </Panel>
  )
}

/** Library choices have their own tab: the Features switch only turns the
 *  sidebar list on or off, with nothing to expand underneath it. */
function LibraryTab() {
  const s = useSConfig()
  const show = s.libraryShow ?? DEFAULT_LIBRARY_SHOW
  return (
    <Panel id="library">
      <Section title="Sidebar entries" hint="Shortcut entries listed under your chats in the sidebar.">
        <Anchor id="library-entries">
          <div className="py-3.5">
          <Field label="Library entries">
            <div className="grid grid-cols-2 gap-2">
              {LIBRARY_ITEMS.map(([k, l]) => <Checkbox key={k} checked={show[k] ?? true} set={(v) => s.patch({ libraryShow: { ...show, [k]: v } })} label={l} />)}
            </div>
          </Field>
          </div>
        </Anchor>
      </Section>
    </Panel>
  )
}

const ArenaView = () => <ArenaTab />
const EpsView = () => <EpsTab />
const ToolsView = () => <ToolsTab />
const VIEWS: Record<string, () => ReactNode> = { features: FeaturesTab, eps: EpsView, prompts: QualitiesTab, skills: SkillsTab, pls: Pls, cmds: Cmds, workspace: WorkspaceTab, tools: ToolsView, mcp: McpTab, memory: MemoryTab, widgets: WidgetsTab, library: LibraryTab, look: AppearanceSettings, chats: Chats, voice: VoiceTab, keys: KeysTab, data: DataTab, adv: AdvancedTab, arena: ArenaView }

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

/** Grouped settings search results, shared by the desktop sidebar and the
 *  mobile dropdown. Section hits and individual setting hits are separated so
 *  a reader can tell a whole page from one control inside another page. */
function SettingsSearchResults({ query, results, active, onActive, onOpen, onClear, compact = false }: {
  query: string
  results: SettingsResult[]
  active: number
  onActive: (i: number) => void
  onOpen: (target: string) => void
  onClear: () => void
  compact?: boolean
}) {
  if (!results.length) {
    return (
      <div className={cx('px-3 text-center', compact ? 'py-4' : 'py-6')}>
        <span aria-hidden="true" className="mx-auto grid size-8 place-items-center rounded-full bg-surf text-mu"><Search size={14} /></span>
        <p className="mt-2 text-sm text-tx">No matches for “{query.trim()}”</p>
        <p className="mt-0.5 text-xs leading-relaxed text-mu">Try a shorter word like “theme”, “key” or “backup”.</p>
        {!compact && <Btn v="soft" sm className="mt-3" onClick={onClear}>Clear search</Btn>}
      </div>
    )
  }
  const rows = results.map((result, i) => ({ ...result, i }))
  const groups: [string, typeof rows][] = [
    ['Sections', rows.filter((r) => r.section === 'Section')],
    ['Settings', rows.filter((r) => r.section !== 'Section')],
  ]
  return (
    <>
      {groups.map(([label, items]) => items.length > 0 && (
        <div key={label} className="pb-1">
          <div className={cx('px-2.5 pb-1 text-[11px] font-semibold leading-4 text-mu', compact ? 'pt-1' : 'pt-2')}>{label}</div>
          <div className="space-y-0.5">
            {items.map((r) => {
              const tabId = splitSettingTarget(r.target).tab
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
                  className={cx('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50', selected ? 'bg-hov text-tx' : 'text-mu hover:bg-hov/60 hover:text-tx')}
                >
                  <span aria-hidden="true" className={cx('grid size-7 shrink-0 place-items-center rounded-md border transition-colors', selected ? 'border-ac/30 bg-ac/10 text-ac' : 'border-bor/60 bg-bg text-mu')}><I size={14} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm leading-5"><HighlightMatch text={r.title} query={query} /></span>
                    <span className="mt-0.5 block truncate text-[11px] leading-4 text-mu">{r.section === 'Section' ? 'Settings section' : r.section}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      ))}
      {!compact && <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-bor/60 px-2.5 pt-2 text-[11px] leading-4 text-mu"><span>↑↓ to move</span><span>Enter to open</span><span>Esc to clear</span></p>}
    </>
  )
}

export function Settings({ tab, setTab }: { tab: string; setTab: (t: string) => void }) {
  const features = useS((s) => s.features)
  const showOff = useS((s) => s.prefs.showDisabledFeatures === true)
  const tabs = visibleTabs(features)
  // Disabled features disappear from the nav unless the reader asked to keep
  // them listed (then they stay, marked Off).
  const navGroups = SETTINGS_GROUPS
    .map((g) => ({ label: g.label, tabs: g.tabs.filter((id) => showOff || tabs.some(([visible]) => visible === id)) }))
    .filter((g) => g.tabs.length)
  const mobileTabs = SETTINGS_TABS.filter(([k]) => showOff || tabs.some(([v]) => v === k))
  const [query, setQuery] = useState('')
  const [resultIndex, setResultIndex] = useState(0)
  const results = useMemo(() => searchSettings(query), [query])
  const safeResultIndex = results.length ? Math.min(resultIndex, results.length - 1) : 0
  const changeQuery = (v: string) => { setQuery(v); setResultIndex(0) }
  const { tab: rawTab, anchor } = splitSettingTarget(tab)
  const active = SETTINGS_TABS.some(([k]) => k === rawTab) ? rawTab : 'features'
  const activeMeta = SETTINGS_TABS.find(([k]) => k === active)!
  const ActiveIcon = activeMeta[2]
  const disabledFeature = Object.entries(FEATURE_TABS).find(([f, ids]) => (ids as string[]).includes(active) && !featOn({ features }, f as FeatureId))?.[0] as FeatureId | undefined
  const featureLabel = FEATURES.find(([id]) => id === disabledFeature)?.[1] ?? 'This feature'
  const openResult = (target: string) => { changeQuery(''); setTab(target) }
  const V = VIEWS[active] ?? FeaturesTab
  const settingsOpacity = useS((s) => s.prefs.settingsOpacity)
  const settingsWidth = useS((s) => s.prefs.settingsWidth ?? 1024)
  const settingsHeight = useS((s) => s.prefs.settingsHeight ?? 780)
  /* The pane keeps its scroll offset across a tab change unless it is reset,
     which opened every tab that follows a long one part-way down. */
  const pane = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (pane.current) pane.current.scrollTop = 0 }, [active])
  useEffect(() => {
    if (!anchor) return
    // Cards listen for this and open themselves when the anchor lives inside
    // one: the element does not exist in the DOM until they do, so dispatching
    // before the scroll is what makes deep links into collapsed cards work.
    try { window.dispatchEvent(new CustomEvent('byok:anchor', { detail: anchor })) } catch { /* scroll still runs */ }
    const t = setTimeout(() => flashAnchor(anchor), 60)
    return () => clearTimeout(t)
  }, [active, anchor, disabledFeature])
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
      const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('#settings-search-desktop, #settings-search-mobile'))
      const el = inputs.find((input) => input.getClientRects().length > 0) ?? inputs[0]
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
    for (const boxId of ['settings-results-desktop', 'settings-results-mobile']) {
      document.getElementById(boxId)?.querySelector<HTMLElement>(`[data-settings-result="${safeResultIndex}"]`)?.scrollIntoView({ block: 'nearest' })
    }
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
      openResult(results[safeResultIndex].target)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      changeQuery('')
    }
  }
  const searchHint = (
    <kbd aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-bor bg-bg px-1.5 py-0.5 font-mono text-[10px] leading-4 text-mu">/</kbd>
  )
  return (
    <Modal close={() => setTab('')} blur={false} opacity={settingsOpacity} labelledBy="settings-title">
      {/* The frame's radius comes from the shared dialog panel and its tone is
       *  set inline: `rounded-xl` and `bg-side` sat beside the panel's own
       *  `rounded-2xl` and `bg-bg`, so two utilities competed for one property
       *  and the winner was decided by stylesheet order, not by intent. */}
      <DialogPanel padded={false} gap={false} style={{ width: `min(${settingsWidth}px, 100%)`, height: `min(${settingsHeight}px, 92dvh)`, background: 'var(--side)' }} className="settings-root overflow-hidden">
        <div className="flex h-14 shrink-0 items-center gap-3 border-b border-bor bg-side px-4 sm:h-16 sm:px-5">
          <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg border border-ac/15 bg-ac/10 text-ac"><SlidersHorizontal size={16} /></span>
          <div className="min-w-0 flex-1">
            <h2 id="settings-title" className="font-display text-[17px] font-semibold leading-6 tracking-[-0.01em] text-tx">Settings</h2>
            <p className="hidden truncate text-xs leading-4 text-mu sm:block">Find a section or search every setting.</p>
          </div>
          <Btn sm icon={X} title="Close settings" onClick={() => setTab('')} />
        </div>
        <div className="flex min-h-0 flex-1">
        <nav aria-label="Settings sections" className="hidden w-56 shrink-0 flex-col border-r border-bor bg-side md:flex lg:w-64">
          <div className="shrink-0 p-3">
            <div className="relative">
              <SearchInput id="settings-search-desktop" size="sm" value={query} set={changeQuery} label="Search settings" placeholder="Search settings" clear onKeyDown={onSearchKey} />
              {!query && searchHint}
            </div>
          </div>
          {query.trim() ? (
            <div id="settings-results-desktop" className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
              <SettingsSearchResults query={query} results={results} active={safeResultIndex} onActive={setResultIndex} onOpen={openResult} onClear={() => changeQuery('')} />
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
              {navGroups.map((group, gi) => (
                <div
                  key={group.label || `group-${gi}`}
                  className={cx(group.label
                    // A heading and separator only once there is a labelled group
                    // above; the unlabelled first group is separated by margin.
                    ? (navGroups.slice(0, gi).some((g) => g.label) ? 'mt-2.5 border-t border-bor/70 pt-2.5' : 'pt-1')
                    : 'pb-1')}
                >
                  {group.label && <div className="px-2.5 pb-1.5 text-[11px] font-semibold leading-4 text-mu">{group.label}</div>}
                  <div className="space-y-0.5">
                  {group.tabs.map((id) => {
                    const [k, l, I] = SETTINGS_TABS.find(([x]) => x === id)!
                    const off = !tabs.some(([visible]) => visible === k)
                    return (
                      <button
                        key={k}
                        onClick={() => setTab(k)}
                        onPointerEnter={() => warmTab(k)}
                        onFocus={() => warmTab(k)}
                        aria-current={active === k ? 'page' : undefined}
                        title={SETTINGS_TAB_HINTS[k]}
                        className={cx('group relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/50', active === k ? 'bg-ac/10 font-medium text-tx' : 'text-mu hover:bg-hov/60 hover:text-tx')}
                      >
                        {active === k && <span aria-hidden="true" className="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-ac" />}
                        <I size={16} aria-hidden="true" className={cx('shrink-0 transition-colors', active === k ? 'text-ac' : 'text-mu group-hover:text-tx')} />
                        <span className="min-w-0 flex-1 truncate leading-5">{l}</span>
                        {off && <span className="shrink-0 rounded-md border border-bor px-1.5 py-0.5 text-[10px] font-medium leading-4 text-mu">Off</span>}
                      </button>
                    )
                  })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </nav>
        <div className="relative flex min-w-0 flex-1 flex-col bg-side">
          <div ref={pane} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
            {/* On phones and narrow tablets the section nav is hidden, so the
             *  way out of a long tab stays pinned at the top of the pane. */}
            <div className="sticky top-0 z-20 border-b border-bor bg-side/95 px-4 pb-3 pt-3 backdrop-blur md:hidden">
              <div className="relative">
                <SearchInput id="settings-search-mobile" value={query} set={changeQuery} label="Search settings" placeholder="Search settings" clear onKeyDown={onSearchKey} />
                {!query && searchHint}
              </div>
              {query.trim() ? (
                <div id="settings-results-mobile" className="mt-2 max-h-64 overflow-y-auto rounded-xl border border-bor bg-bg p-1.5">
                  <SettingsSearchResults query={query} results={results} active={safeResultIndex} onActive={setResultIndex} onOpen={openResult} onClear={() => changeQuery('')} compact />
                </div>
              ) : (
                <div className="mt-2">
                  <SearchSelect ariaLabel="Settings section" value={active} set={setTab} opts={mobileTabs.map(([k, l]) => [k, `${l}${tabs.some(([v]) => v === k) ? '' : ' (off)'}`] as [string, string])} />
                </div>
              )}
            </div>
            <div className="mx-auto w-full max-w-[860px] px-4 pb-12 pt-5 sm:px-7 sm:pb-14 sm:pt-6">
              <header className="mb-5 flex items-start gap-3 border-b border-bor/70 pb-5">
                <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl border border-ac/15 bg-ac/10 text-ac"><ActiveIcon size={19} /></span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-[1.55rem] font-semibold leading-tight tracking-[-0.015em] text-tx">{activeMeta[1]}</h3>
                    {disabledFeature && <span className="rounded-full border border-bor bg-bg px-2 py-0.5 text-[11px] font-medium text-mu">Feature off</span>}
                  </div>
                  <p className="mt-1 max-w-[62ch] text-sm leading-relaxed text-mu">{SETTINGS_TAB_HINTS[active]}</p>
                </div>
              </header>
              {disabledFeature ? (
                <div className="rounded-2xl border border-bor/80 bg-bg p-5 sm:p-6">
                  <h4 className="font-display text-lg font-semibold">{featureLabel} is off</h4>
                  <p className="mt-1 max-w-prose text-sm leading-relaxed text-mu">Its settings are hidden until you turn the feature back on. Your saved choices stay as they are.</p>
                  <Btn v="solid" className="mt-4" onClick={() => setTab(`features#feature-${disabledFeature}`)}>Open Features</Btn>
                </div>
              ) : active === 'stats' ? (
                <UsageStats onOpenChat={(chatId, messageId) => { useS.getState().patch({ chat: chatId, flashMsg: messageId, activeProject: '' }); setTab('') }} />
              ) : (
                <ErrorBoundary compact title="These settings could not render" resetKey={active}><V /></ErrorBoundary>
              )}
            </div>
          </div>
        </div>
        </div>
      </DialogPanel>
    </Modal>
  )
}
