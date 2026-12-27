import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { ChevronRight, Cpu, Info, ListMusic, Settings, SlidersHorizontal, Star, X } from 'lucide-react'
import { useS, featOn, helperRef, toggleFavRef, type Ep } from '../store'
import { modelDetails, modelEffort, modelFilters, modelNameOf, modelsOf, stripLabPrefix, type ModelFilter } from '../models'
import { Item, SearchInput, Seg, cx } from './ui'

export default function ModelMenu({ close, cfg }: { close: () => void; cfg: (t: string) => void }) {
  const s = useS(useShallow(({ eps, pls, sel, prefs, favs, effort, features, patch }) =>
    ({ eps, pls, sel, prefs, favs, effort, features, patch })))
  const plsOn = featOn(s, 'playlists')
  const [t, setT] = useState<'pl' | 'ep'>(plsOn ? s.sel?.k ?? 'ep' : 'ep')
  const [q, setQ] = useState('')
  const query = q.trim().toLowerCase()
  const favs = Array.isArray(s.favs) ? s.favs : []
  const favSet = new Set(favs)
  const favsOn = s.prefs.favoritesSection !== false
  const hideFavs = favsOn && s.prefs.hideFavoritesInProviders !== false
  const collapsed = s.prefs.collapsedProviders ?? []
  const labelOf = (x: Ep, model: string) => {
    const primary = s.prefs.modelPrimary ?? 'name'
    const secondary = s.prefs.modelSecondary ?? 'none'
    const alias = modelNameOf(x, model)
    // The picker groups rows under the provider heading, so a lab name that
    // opens the model name is noise here. `full` keeps it for the tooltip.
    const owners = [x.name, x.endpointId, model.split('/')[0]]
    const full = (primary === 'name' ? alias : model).replace(/^~+/, '')
    const title = stripLabPrefix(full, owners)
    const rawSub = secondary === 'provider' ? x.name : secondary === 'none' || secondary === primary ? '' : (secondary === 'name' ? alias : model).replace(/^~+/, '')
    const sub = secondary === 'provider' ? rawSub : stripLabPrefix(rawSub, owners)
    return { title, sub, full }
  }
  /* Favorites are addressed by endpoint, so the provider is shown beside a
   * starred model by default. Some people star models precisely to stop
   * thinking about which provider serves them, hence the setting. */
  const favSub = (x: Ep) => (s.prefs.hideFavoriteProvider ? '' : x.name)
  const [filters, setFilters] = useState<ModelFilter[]>([])
  const [showFilters, setShowFilters] = useState(false)
  const [detailRef, setDetailRef] = useState('')
  const filtering = !!query || filters.length > 0
  const catalog = useMemo(() => {
    const available = new Set<ModelFilter>()
    const groups = s.eps.map(x => {
      const rows = modelsOf(x).map(model => {
        const { summary, filters } = modelDetails(x, model)
        for (const f of filters) available.add(f)
        const search = [x.name, model, modelNameOf(x, model), summary].join(' ').toLowerCase()
        return { x, model, summary, filters, search, ref: helperRef(x.id, model) }
      })
      return { x, rows }
    })
    return { groups, available }
  }, [s.eps])
  type Row = typeof catalog.groups[number]['rows'][number]
  const favorites = new Map<string, Row>()
  const terms = query.split(/\s+/)
  const groups = t === 'ep' ? catalog.groups.flatMap(({ x, rows }) => {
    const playlist = plsOn && x.modelsMode === 'playlist'
    const models = rows.filter(row => {
      if (!filters.every(f => row.filters.includes(f)) || !terms.every(term => row.search.includes(term))) return false
      if (favsOn && favSet.has(row.ref)) {
        favorites.set(row.ref, row)
        if (hideFavs && !playlist) return false
      }
      return true
    })
    // A routed playlist can choose any member. Never advertise a capability
    // based on just the first matching member.
    if (!models.length || (playlist && !rows.every(row => filters.every(f => row.filters.includes(f))))) return []
    return [{ x, models, playlist, count: rows.length }]
  }) : []
  const favModels = favs.flatMap(ref => favorites.get(ref) ?? [])
  const playlists = t === 'pl' ? s.pls.filter(x => x.name.toLowerCase().includes(query)) : []
  const detailGroup = detailRef && groups.find(group => group.models.some(row => row.ref === detailRef))
  const detail = favorites.get(detailRef) ?? (detailGroup ? detailGroup.models.find(row => row.ref === detailRef) : undefined)
  // A model row gets a star so it can be favorited without leaving the menu.
  const modelRow = ({ x, model, ref, summary }: Row, favorite = false) => {
    const { title, sub, full } = labelOf(x, model)
    const secondary = favorite ? favSub(x) : sub
    const selected = s.sel?.k === 'ep' && s.sel.id === x.id && s.sel.model === model
    return <Item key={ref} off={x.on === false} on={selected} aria-pressed={selected}
      className={cx('h-10', selected && 'bg-ac/10 text-ac')}
      action={<button type="button" title="Model details" aria-label={`Details for ${full}`} aria-expanded={detailRef === ref}
        className={cx('grid size-8 place-items-center rounded-md hover:bg-surf focus-visible:opacity-100', detailRef === ref ? 'text-ac' : 'text-mu [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100')}
        onClick={() => setDetailRef(detailRef === ref ? '' : ref)}><Info size={15} /></button>}
      title={[full, summary].filter(Boolean).join('\n')}
      star={{ on: favSet.has(ref), set: () => s.patch({ favs: toggleFavRef(s.favs, ref) }) }}
      onClick={() => { s.patch({ sel: { k: 'ep', id: x.id, model } }); close() }}>
      <span className="flex items-baseline gap-2">
        <span className="truncate font-medium">{title}</span>
        {secondary && <span className="ml-auto max-w-[40%] shrink-0 truncate text-xs text-mu">{secondary}</span>}
      </span>
    </Item>
  }
  const activeEp = t === 'ep' && s.sel?.k === 'ep' && s.sel.model ? s.eps.find((x) => x.id === s.sel?.id) : undefined
  const activeModel = activeEp && s.sel?.model
  const { levels: effortChoices, current: activeEffort } = modelEffort(activeEp, activeModel, activeModel ? s.effort[activeModel] : undefined)
  const effortLabel = activeEp && activeModel ? labelOf(activeEp, activeModel).title : ''
  const toggleProvider = (id: string) => s.patch({ prefs: { ...s.prefs, collapsedProviders: collapsed.includes(id) ? collapsed.filter((x) => x !== id) : [...collapsed, id] } })
  return (
    <div className="flex min-w-0 flex-col overflow-y-auto" style={{ height: 'min(420px, var(--pop-height, 85dvh))' }}>
      <div className="flex shrink-0 items-center gap-1">
        <div className="min-w-0 flex-1">
          {plsOn ? <Seg label="Model source" v={t} set={setT} opts={[['ep', 'Models', Cpu], ['pl', 'Playlists', ListMusic]]} /> : <span className="px-2 text-sm font-medium">Models</span>}
        </div>
        <button type="button" title={t === 'pl' ? 'Manage playlists' : 'Manage endpoints'}
          className="grid size-9 shrink-0 place-items-center rounded-lg text-mu hover:bg-hov hover:text-tx"
          onClick={() => { close(); cfg(t === 'pl' ? 'pls' : 'eps') }}><Settings size={16} /></button>
      </div>
      <div className="my-1 flex shrink-0 items-center gap-1">
        <div className="min-w-0 flex-1"><SearchInput value={q} set={setQ} label="Search models and playlists" placeholder={t === 'ep' ? 'Search models' : 'Search playlists'} clear /></div>
        {t === 'ep' && catalog.available.size > 0 && <button type="button" title="Filter models" aria-label="Filter models" aria-expanded={showFilters}
          className={cx('flex h-9 items-center gap-1 rounded-lg px-2 text-xs hover:bg-hov', filters.length || showFilters ? 'bg-ac/10 text-ac' : 'text-mu')}
          onClick={() => setShowFilters(!showFilters)}><SlidersHorizontal size={16} />{filters.length || null}</button>}
      </div>
      {t === 'ep' && showFilters && <div role="group" aria-label="Reported model capabilities" className="mb-2 flex flex-wrap gap-1 px-1">
        {modelFilters.filter(f => catalog.available.has(f)).map(f => {
          const active = filters.includes(f)
          return <button key={f} type="button" aria-pressed={active}
            className={cx('rounded-full px-3 py-1.5 text-xs font-medium', active ? 'bg-ac text-acx' : 'bg-hov text-mu hover:text-tx')}
            onClick={() => setFilters(active ? filters.filter(v => v !== f) : [...filters, f])}>{f}</button>
        })}
      </div>}
      <div className="min-h-24 flex-1 overflow-y-auto">
      {t === 'ep' && favsOn && favModels.length > 0 && <>
        <div className="flex items-center gap-1.5 px-3 pb-1 pt-2 text-xs font-semibold text-ac"><Star size={12} fill="currentColor" />Favorites<span className="ml-auto font-normal normal-case opacity-70">{favModels.length}</span></div>
        {favModels.map(row => modelRow(row, true))}
        <div className="mx-2 my-1 border-t border-bor" />
      </>}
      {playlists.map(x => <Item key={x.id} className="h-10" icon={ListMusic} on={s.sel?.k === 'pl' && s.sel.id === x.id}
        sub={`${x.e.length} models`} onClick={() => { s.patch({ sel: { k: 'pl', id: x.id } }); close() }}>{x.name}</Item>)}
      {groups.map(({ x, models, playlist, count }) => {
        if (playlist) return <Item key={x.id} className="h-10" icon={Cpu} off={x.on === false} on={s.sel?.id === x.id && !s.sel?.model}
          sub={`${count} model playlist`} onClick={() => { s.patch({ sel: { k: 'ep', id: x.id } }); close() }}>{x.name}</Item>
        const isCollapsed = !filtering && collapsed.includes(x.id)
        return <div key={x.id}>
          <button type="button" disabled={filtering} aria-expanded={!isCollapsed} onClick={() => toggleProvider(x.id)} className="group flex w-full items-center gap-1.5 rounded-md px-3 pb-1 pt-2 text-left text-xs font-semibold text-mu hover:text-tx">
            <ChevronRight size={12} className={cx('shrink-0 transition-transform', !isCollapsed && 'rotate-90')} />
            <span className="min-w-0 flex-1 truncate">{x.name}</span>
            <span className="font-normal normal-case opacity-70">{models.length}</span>
          </button>
          {!isCollapsed && models.map(row => modelRow(row))}
        </div>
      })}
      {!groups.length && !favModels.length && !playlists.length && <div className="px-3 py-6 text-center text-sm text-mu" role="status">
        {query || (t === 'ep' && filters.length) ? <>
          <p>No matching {t === 'ep' ? 'models' : 'playlists'}.</p>
          <button className="mt-2 text-ac hover:underline" onClick={() => { setQ(''); if (t === 'ep') setFilters([]) }}>Clear search and filters</button>
        </> : t === 'ep' ? 'Add an endpoint to choose a model.' : 'Create a playlist to group models.'}
      </div>}
      </div>
      {detail && <div className="flex max-h-32 shrink-0 items-start gap-2 overflow-y-auto border-t border-bor p-2 text-xs" role="status">
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <div className="font-medium">{modelNameOf(detail.x, detail.model)}</div>
          <div className="mt-1 text-mu">{detail.model}</div>
          {detail.summary && <div className="mt-1 leading-relaxed text-mu">{detail.summary}</div>}
        </div>
        <button type="button" title="Close details" className="rounded-md p-1 hover:bg-hov" onClick={() => setDetailRef('')}><X size={15} /></button>
      </div>}
      {activeModel && effortChoices.length > 1 && <label className="flex shrink-0 items-center justify-between gap-2 border-t border-bor px-3 py-2 text-xs text-mu">
        <span className="truncate">Effort · {effortLabel}</span>
        <select className="max-w-[45%] rounded-md bg-hov px-2 py-1 capitalize text-tx" value={activeEffort}
          onChange={e => s.patch({ effort: { ...s.effort, [activeModel]: e.target.value } })}>
          {effortChoices.map(level => <option key={level} value={level}>{level}</option>)}
        </select>
      </label>}
    </div>
  )
}
