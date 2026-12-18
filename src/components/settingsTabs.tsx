import { useEffect, useRef, useState } from 'react'
import { X, Plus, Trash2, ArrowUp, ArrowDown, CornerDownRight, Download, Check, Cpu, Route, GripVertical, ListMusic, TrendingUp, Brain, Pencil, Sparkles, RotateCcw, SlidersHorizontal, Library, Star } from 'lucide-react'

import { useS, useSConfig, FEATURES, FEATURE_TABS, modelsOf, modelNameOf, GENERAL_PROMPT_TEXT, uid, type FeatureId } from '../store'
import { estimateTokens } from '../engine'
import { normSkills, resolveSkill, validateCustomSkill, slugifySkillId, BUILTIN_SKILLS, type SkillState } from '../skills'
import { SKILL_SOURCES, installListing, loadSkillCatalog, searchListings, type SkillListing } from '../skillCatalog'

import { CI } from '../meta'
import { SETTINGS_TABS, settingDomId } from '../settingsCatalog'
import { normQualityFavs, type GlobalPrompt, type PromptQuality, type Quality } from '../flair'

import { Btn, Field, Input, Area, Sel, SearchInput, Toggle, Seg, Dialog, Chip, cx, type Ic } from './ui'
import { Anchor, Panel, Section, SettingRow, Card, SortableCards, Acts } from './settingsPrimitives'
import { SortableList } from './dnd'










import { retryable } from '../chunkLoad'


export const TABS = SETTINGS_TABS
// The stats dashboard is a large, self-contained surface. Keep it out of the
// Settings chunk until its tab is actually opened.
export const UsageStats = retryable(() => import('./UsageStats').then((m) => ({ default: m.UsageStats })), { loading: <div role="status" className="py-10 text-center text-sm text-mu">Loading stats…</div> })
export const ArenaTab = retryable(() => import('./Arena').then((m) => ({ default: m.ArenaTab })), { loading: <div role="status" className="py-10 text-center text-sm text-mu">Loading the arena…</div> })
// The Endpoints and Tools tabs are the heaviest remaining bodies in this
// file. Like UsageStats and Arena above, they live in their own modules so
// the Settings chunk only carries them once their tab is opened; hovering
// or focusing the tab button warms the chunk first (see warmTab below).
export const EpsTab = retryable(() => import('./settingsEndpoints').then((m) => ({ default: m.EpsTab })), { loading: <div role="status" className="py-10 text-center text-sm text-mu">Loading endpoints…</div> })
export const ToolsTab = retryable(() => import('./settingsTools').then((m) => ({ default: m.ToolsTab })), { loading: <div role="status" className="py-10 text-center text-sm text-mu">Loading tools…</div> })
export const warmTab = (k: string) => {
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

/** Pointer card replacing a removed duplicate helper-model picker. */
export function HelperPointer({ anchor, title, current }: { anchor: string; title: string; current: string }) {
  return (
    <Anchor id={anchor}>
      <SettingRow label={<><span className="block">{title}</span><span className="mt-0.5 block text-xs text-mu">Current: <span className="text-tx">{current}</span></span></>}>
        <Btn v="soft" icon={Cpu} onClick={() => goSetting('eps#helper-models')}>Open helper models</Btn>
      </SettingRow>
    </Anchor>
  )
}
export function FeaturesTab() {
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

export function QualitiesTab() {
  const { patch, globalPrompt } = useSConfig()
  const prefs = useS((s) => s.prefs)
  const charsPerToken = useS((s) => s.widgetPrefs.charsPerToken)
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
              <button type="button" aria-label={isFav('global') ? 'Remove global prompt from the composer' : 'Pin global prompt to the composer'} aria-pressed={isFav('global')} onClick={() => toggleFav('global')} title={isFav('global') ? 'Remove from the composer' : 'Pin to the composer for quick switching'} className={cx('grid size-9 shrink-0 place-items-center rounded-lg border transition-colors', isFav('global') ? 'border-ac/50 bg-ac/10 text-ac' : 'border-bor text-mu hover:bg-hov hover:text-tx')}><Star size={16} fill={isFav('global') ? 'currentColor' : 'none'} /></button>
              <Toggle on={g.on} set={(on) => setG({ on })} label="Apply global prompt to every message" />
            </div>
            <Field label="Prompt text">
              <Area rows={8} value={g.text} set={(v) => setG({ text: v })} className="border border-bor bg-bg" />
              <p className="text-xs text-mu">About {estimateTokens(g.text, charsPerToken).toLocaleString()} tokens</p>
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
                    onClick={() => toggleQuality(q.id)}
                    className={cx('flex cursor-pointer flex-col gap-2 rounded-xl border p-3.5 text-left transition-colors', on ? 'border-ac/50 bg-ac/[0.06]' : 'border-bor bg-bg hover:bg-hov/60')}
                  >
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={on}
                        onClick={(e) => { e.stopPropagation(); toggleQuality(q.id) }}
                        className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/40"
                      >
                        <span aria-hidden="true" className={cx('grid size-4 shrink-0 place-items-center rounded border transition-colors', on ? 'border-ac bg-ac text-acx' : 'border-bor bg-bg')}>{on && <Check size={11} strokeWidth={3} />}</span>
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">{q.label}</span>
                      </button>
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
export function Pls() {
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
                      <div className="flex items-center gap-2 border-t border-bor/45 px-0.5 py-2 text-sm first:border-t-0">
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
          <div className="space-y-3 border-t border-bor/60 pt-4">
              <Anchor id="classifier-routing"><div className="flex items-center gap-2 text-sm font-medium"><Route size={16} className="text-mu" />Classifier routing</div></Anchor>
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
            <div key={r.key} className="flex items-center gap-2 border-t border-bor/45 px-0.5 py-2 text-xs">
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

export function Cmds() {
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

export function SkillsTab() {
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
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3 border-b border-bor/70 pb-5">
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
        {!!note && <p role="status" className="border-l-2 border-bor py-0.5 pl-3 text-xs leading-relaxed text-tx">{note}</p>}
      </div>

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

