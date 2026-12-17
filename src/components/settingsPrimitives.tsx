import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, GripVertical, Plus, Trash2 } from 'lucide-react'
import { useS, useSConfig, isPlaylistRef, modelsOf, modelNameOf, splitHelperRef, type Kind } from '../store'
const settingDomId = (anchor: string): string => `setting-${anchor}`
import { Btn, cx, type Ic } from './ui'
import { SortableList, type SortHandleProps, type SortItemApi } from './dnd'

/** Small layout primitives shared by Settings and the lazily loaded Extra tabs.
 *  They live apart from Settings.tsx so Extra does not statically import the
 *  whole settings editor (which would drag it back onto the first-paint path). */

/** Addressable wrapper: renders id="setting-<anchor>" so the palette can
 *  deep-link to an individual setting. Unknown anchors still open the tab. */
export function Anchor({ id, children }: { id: string; children: ReactNode }) {
  return <div id={settingDomId(id)} data-anchor={id} className="scroll-mt-6">{children}</div>
}

/** A titled group of related settings inside a tab. It sits directly on the
 *  settings surface: no card, no fill. The heading shares a rule that runs to
 *  the right edge, and hairline dividers separate its rows. */
export function Section({ title, hint, children }: { title?: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="settings-section">
      {(title || hint) && (
        <header className="mb-1">
          {title && (
            <div className="flex items-center gap-3">
              <h4 className="font-display text-[17px] font-semibold leading-6 tracking-[-0.01em] text-tx">{title}</h4>
              <span aria-hidden="true" className="h-px min-w-4 flex-1 bg-bor" />
            </div>
          )}
          {hint && <p className={cx('max-w-[68ch] text-[13px] leading-relaxed text-mu', title && 'mt-1')}>{hint}</p>}
        </header>
      )}
      <div className="settings-section-body divide-y divide-bor/55">{children}</div>
    </section>
  )
}

/** Label on the left, control on the right. The shared shape for settings.
 *  Rows sit on the page surface with space instead of nested boxes; the
 *  controls move under the label when the pane is narrow. */
export function SettingRow({ label, hint, children, className = '' }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cx('grid min-h-12 gap-x-6 gap-y-2.5 py-3.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center', className)}>
      <div className="min-w-0">
        <div className="text-sm leading-5 text-tx">{label}</div>
        {hint && <p className="mt-1 max-w-[62ch] text-xs leading-relaxed text-mu">{hint}</p>}
      </div>
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:justify-end">{children}</div>
    </div>
  )
}

/** The Reply fade-in duration in words, for `aria-valuetext`. The slider's own
 *  value is a 0–1 fraction, so without this a screen reader announces "0.3" for
 *  a 300 ms fade and "0" for off; every other duration slider in Settings
 *  speaks its unit (see `archiveRetentionLabel` for the same pattern). */
export function fadeDurationLabel(ms: number): string {
  const value = Number.isFinite(ms) && ms > 0 ? Math.round(ms) : 0
  return value === 0 ? 'Off' : `${value} milliseconds`
}

export function Panel({ id, k, n, add, addId, children }: { id: string; k?: Kind; n?: number; add?: string; addId?: string; children: ReactNode }) {
  const a = useS((s) => s.add)
  return (
    <div className="space-y-10">
      {(k || add) && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex-1" />
          {k && <Anchor id={addId ?? `add-${id}`}><Btn v="solid" icon={Plus} onClick={() => a(k)}>{add}</Btn></Anchor>}
        </div>
      )}
      {n === 0 && <p className="border-y border-dashed border-bor py-8 text-center text-sm text-mu">{id === 'eps' ? 'No endpoints yet. Add your first endpoint below.' : 'Nothing here yet.'}</p>}
      {children}
    </div>
  )
}

const HELPER_EFFORT_LABELS: Record<string, string> = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }
const HELPER_EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
export const helperEffortLabel = (level: string): string => HELPER_EFFORT_LABELS[level.toLowerCase()] ?? level.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase())
export const helperEffortRank = (level: string): number => {
  const i = HELPER_EFFORT_ORDER.indexOf(level.toLowerCase())
  return i < 0 ? HELPER_EFFORT_ORDER.length : i
}

/* Anchors inside a collapsed card are not in the DOM, so a deep link
 * (palette → Settings) could not reach them. `Card` collects the `Anchor` ids
 * in its children and opens itself when one of them is requested. */
const collectAnchors = (node: ReactNode, out: string[] = []): string[] => {
  if (Array.isArray(node)) { for (const n of node) collectAnchors(n, out); return out }
  if (!node || typeof node !== 'object' || !('props' in (node as object))) return out
  const el = node as { type?: unknown; props?: { id?: unknown; children?: ReactNode } }
  if (el.type === Anchor && typeof el.props?.id === 'string') out.push(el.props.id)
  if (el.props?.children !== undefined) collectAnchors(el.props.children, out)
  return out
}

export function Card({ icon: I, title, sub, right, open0, open, onOpenChange, handle, children, muted }: { icon: Ic; title: ReactNode; sub?: string; right?: ReactNode; open0?: boolean; /** Controlled open state, for a tab that opens its card from a header button. */ open?: boolean; onOpenChange?: (open: boolean) => void; handle?: SortHandleProps | null; children?: ReactNode; muted?: boolean }) {
  const [inner, setInner] = useState(!!open0)
  const o = open ?? inner
  const setO = (v: boolean) => { setInner(v); onOpenChange?.(v) }
  const hasBody = children != null && children !== false
  const anchorKey = useMemo(() => collectAnchors(children).join('|'), [children])
  const bodyId = `${useId().replace(/:/g, '')}-card-body`
  useEffect(() => {
    if (!anchorKey) return
    const ids = anchorKey.split('|')
    const onRequest = (e: Event) => {
      const a = (e as CustomEvent<string>).detail
      if (typeof a === 'string' && ids.includes(a)) setO(true)
    }
    window.addEventListener('byok:anchor', onRequest)
    return () => window.removeEventListener('byok:anchor', onRequest)
  }, [anchorKey])
  return (
    <div className="settings-card">
      <div className="flex items-center gap-2.5 py-3.5 sm:gap-3">
        {handle && <span {...handle} title="Drag to reorder" className="dnd-handle -mr-1 cursor-grab text-mu"><GripVertical size={16} /></span>}
        <div
          role={hasBody ? 'button' : undefined}
          tabIndex={hasBody ? 0 : undefined}
          aria-expanded={hasBody ? o : undefined}
          aria-controls={hasBody ? bodyId : undefined}
          onClick={hasBody ? () => setO(!o) : undefined}
          onKeyDown={hasBody ? (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setO(!o) } } : undefined}
          className={cx('group/card flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ac/40', hasBody && 'cursor-pointer')}
        >
          <I size={16} aria-hidden="true" className={cx('shrink-0 transition-colors', muted ? 'text-mu/50' : 'text-mu', hasBody && 'group-hover/card:text-tx')} />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium leading-5 text-tx">{title}</span>
            {sub && <span className="mt-0.5 block text-xs leading-4 text-mu">{sub}</span>}
          </span>
        </div>
        {right && <div className="flex shrink-0 items-center gap-1.5">{right}</div>}
        {hasBody && <Btn sm icon={ChevronRight} title={o ? 'Collapse' : 'Expand'} aria-expanded={o} aria-controls={bodyId} onClick={() => setO(!o)} className={cx('transition-transform', o && 'rotate-90')} />}
      </div>
      {hasBody && o && <div id={bodyId} className="mb-4 ml-[7px] space-y-4 border-l border-bor/70 pb-0.5 pl-5">{children}</div>}
    </div>
  )
}

/** Vertical reorder list for settings cards: one connected stack with
 *  hairline dividers, animated through SortableList's spatial reflow. */
export function SortableCards({ k, ids, label, renderCard }: { k: Kind; ids: string[]; label: string; renderCard: (id: string, handle: SortHandleProps) => ReactNode }) {
  const reorder = useS((s) => s.reorder)
  return (
    <SortableList
      ids={ids}
      onCommit={(from, to) => { if (from !== to) reorder(k, ids[from], ids[to]) }}
      label={label}
      className="divide-y divide-bor/60"
      renderItem={(id, api: SortItemApi) => renderCard(id, api.handleProps(`Reorder ${label}`))}
    />
  )
}

export function Acts({ k, id }: { k: Kind; id: string }) {
  const { move, del } = useSConfig()
  return (
    <div className="flex items-center gap-1 pt-1">
      <Btn icon={ArrowUp} title="Move up" onClick={() => move(k, id, -1)} />
      <Btn icon={ArrowDown} title="Move down" onClick={() => move(k, id, 1)} />
      <span className="flex-1" />
      <Btn v="danger" icon={Trash2} onClick={() => del(k, id)}>Remove</Btn>
    </div>
  )
}

/** Readable label for a helper-model ref (`<epId>::<model>` or ''). */
export const helperLabel = (s: { eps: any[]; pls?: any[] }, ref: string, emptyLabel: string) => {
  if (!ref) return emptyLabel
  const [id, model] = splitHelperRef(ref)
  if (isPlaylistRef(id)) {
    const pl = (s.pls ?? []).find((p) => p.id === model)
    return pl ? `Playlist: ${pl.name}` : 'Removed playlist'
  }
  const e = s.eps.find((x) => x.id === id)
  if (!e) return 'Removed endpoint'
  const m = model && modelsOf(e).includes(model) ? model : e.model
  return `${e.name} · ${modelNameOf(e, m || model)}`
}
