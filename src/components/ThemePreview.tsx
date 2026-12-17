import { cx } from './ui'
import { fontStack } from '../theme'
import type { ChatLayout } from '../style'

/** The colours a preview needs. Every palette carries them, built-in or
 *  generated, so the same miniature paints any theme. */
export type PreviewColors = { bg: string; side: string; surf: string; hov: string; tx: string; mu: string; ac: string; ac2?: string }

/** A miniature of the app painted in a theme's own colours and, when given,
 *  its display font: sidebar, a card with two lines of text, and a raised row
 *  with an accent mark. Showing the real surface ladder and a letterform is
 *  what lets two families be compared at a glance.
 *
 *  Plain spans, no interactivity, so the whole preview can sit inside the
 *  button that selects the theme. */
export function ThemePreview({ colors, className, font }: { colors: PreviewColors; className?: string; font?: string }) {
  return (
    <span aria-hidden="true" className={cx('relative flex h-14 w-full overflow-hidden rounded-md', className)} style={{ background: colors.bg }}>
      <span className="flex w-[26%] shrink-0 flex-col gap-1 p-1.5" style={{ background: colors.side }}>
        <span className="h-1.5 w-full rounded-full" style={{ background: colors.ac }} />
        <span className="h-1 w-3/4 rounded-full" style={{ background: colors.mu }} />
        <span className="h-1 w-2/3 rounded-full opacity-60" style={{ background: colors.mu }} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-1 p-1.5">
        <span className="rounded-sm px-1 py-1" style={{ background: colors.surf }}>
          <span className="block h-1 w-4/5 rounded-full" style={{ background: colors.tx }} />
          <span className="mt-1 block h-1 w-3/5 rounded-full" style={{ background: colors.mu }} />
        </span>
        <span className="ml-auto rounded-sm px-1 py-0.5" style={{ background: colors.hov }}>
          <span className="block h-1 w-7 rounded-full" style={{ background: colors.tx }} />
        </span>
      </span>
      {font && (
        <span className="pointer-events-none absolute bottom-0.5 right-1.5 text-[15px] leading-none opacity-80" style={{ color: colors.tx, fontFamily: fontStack(font, 'display') }}>Aa</span>
      )}
    </span>
  )
}

/** Miniature architectural diagram for each Chat UI layout. Uses only theme
 *  utility tokens so it adapts live to the active palette and light/dark mode. */
export function LayoutPreview({ layout, className }: { layout: ChatLayout; className?: string }) {
  if (layout === 'ledger') {
    return (
      <span aria-hidden="true" className={cx('flex h-20 w-full flex-col overflow-hidden rounded-md border border-bor/70 bg-bg text-[8px]', className)}>
        <span className="flex items-center gap-1 border-b border-bor/70 bg-side/70 px-1.5 py-1">
          <span className="size-1.5 rounded-full bg-ac" />
          <span className="h-1 w-6 rounded-full bg-tx/65" />
          <span className="ml-auto h-1 w-4 rounded-full bg-mu/50" />
          <span className="h-1 w-4 rounded-full bg-mu/35" />
        </span>
        <span className="grid flex-1 grid-cols-[22px_1fr] divide-x divide-bor/60">
          <span className="flex flex-col gap-1.5 bg-side/40 px-1 py-1.5 font-mono text-[7px] text-mu">
            <span className="text-ac">#01</span>
            <span>#02</span>
          </span>
          <span className="flex flex-col divide-y divide-bor/50">
            <span className="flex flex-col gap-1 px-1.5 py-1.5">
              <span className="h-1 w-2/3 rounded-full bg-tx/75" />
              <span className="h-1 w-4/5 rounded-full bg-mu/55" />
            </span>
            <span className="flex flex-col gap-1 bg-surf/45 px-1.5 py-1.5">
              <span className="h-1 w-1/2 rounded-full bg-ac/80" />
              <span className="h-1 w-3/4 rounded-full bg-mu/50" />
            </span>
          </span>
        </span>
      </span>
    )
  }
  if (layout === 'repl') {
    return (
      <span aria-hidden="true" className={cx('flex h-20 w-full flex-col justify-between overflow-hidden rounded-md border border-bor/70 bg-bg p-1.5 font-mono text-[7px]', className)}>
        <span className="flex items-center gap-1 rounded-sm border border-bor/60 bg-code px-1.5 py-1">
          <span className="text-ac">❯</span>
          <span className="h-1 w-1/2 rounded-full bg-tx/75" />
          <span className="ml-auto text-mu">In[1]</span>
        </span>
        <span className="flex gap-1.5 pl-1">
          <span className="w-0.5 shrink-0 rounded-full bg-ac" />
          <span className="flex min-w-0 flex-1 flex-col gap-1 py-0.5">
            <span className="flex items-center gap-1">
              <span className="rounded-sm bg-ac/15 px-1 py-0.5 text-[6px] text-ac">ts</span>
              <span className="h-1 w-3/5 rounded-full bg-tx/70" />
            </span>
            <span className="h-1 w-4/5 rounded-full bg-mu/55" />
          </span>
        </span>
        <span className="flex items-center gap-1 border-t border-bor/60 pt-1 text-mu">
          <span className="text-ac">❯</span>
          <span className="h-1 w-8 rounded-full bg-mu/50" />
        </span>
      </span>
    )
  }
  if (layout === 'editorial') {
    return (
      <span aria-hidden="true" className={cx('relative flex h-20 w-full flex-col items-center justify-center gap-1.5 overflow-hidden rounded-md border border-bor/70 bg-bg px-3 py-2', className)}>
        <span className="absolute inset-x-0 top-0 h-0.5 bg-bor/40"><span className="block h-full w-2/3 bg-ac/75" /></span>
        <span className="h-1 w-1/2 rounded-full bg-mu/45" />
        <span className="font-display text-[9px] italic leading-none text-tx/85">“A quiet question”</span>
        <span className="flex items-center gap-1 text-[7px] text-mu/60">· · ·</span>
        <span className="flex w-full flex-col items-center gap-1">
          <span className="h-1 w-5/6 rounded-full bg-tx/70" />
          <span className="h-1 w-2/3 rounded-full bg-mu/55" />
        </span>
      </span>
    )
  }
  if (layout === 'split') {
    return (
      <span aria-hidden="true" className={cx('grid h-20 w-full grid-cols-[36%_64%] overflow-hidden rounded-md border border-bor/70 bg-bg', className)}>
        <span className="flex flex-col gap-1 border-r border-bor/70 bg-side/60 p-1.5">
          <span className="rounded-sm bg-ac/15 px-1 py-1 ring-1 ring-ac/40">
            <span className="block h-1 w-4/5 rounded-full bg-ac" />
          </span>
          <span className="rounded-sm bg-surf/80 px-1 py-1">
            <span className="block h-1 w-3/4 rounded-full bg-mu/60" />
          </span>
          <span className="rounded-sm bg-surf/50 px-1 py-1">
            <span className="block h-1 w-2/3 rounded-full bg-mu/40" />
          </span>
        </span>
        <span className="flex flex-col justify-between p-1.5">
          <span className="space-y-1">
            <span className="h-1.5 w-3/5 rounded-full bg-tx/80" />
            <span className="block h-1 w-full rounded-full bg-mu/55" />
            <span className="block h-1 w-4/5 rounded-full bg-mu/45" />
          </span>
          <span className="flex items-center justify-end gap-1">
            <span className="size-2 rounded-full bg-surf ring-1 ring-bor" />
            <span className="size-2 rounded-full bg-ac/75" />
          </span>
        </span>
      </span>
    )
  }
  if (layout === 'timeline') {
    return (
      <span aria-hidden="true" className={cx('relative flex h-20 w-full flex-col justify-center gap-2 overflow-hidden rounded-md border border-bor/70 bg-bg pl-5 pr-2 py-2', className)}>
        <span className="absolute bottom-2 left-2.5 top-2 w-px bg-bor" />
        <span className="relative flex items-center">
          <span className="absolute -left-[13px] size-2 rounded-full bg-ac ring-2 ring-bg" />
          <span className="w-3/4 rounded-md bg-hov px-1.5 py-1">
            <span className="block h-1 w-4/5 rounded-full bg-tx/80" />
          </span>
        </span>
        <span className="relative flex items-center">
          <span className="absolute -left-[13px] size-2 rounded-full border border-ac bg-bg" />
          <span className="w-full rounded-md border border-bor/70 bg-surf px-1.5 py-1.5 space-y-1">
            <span className="block h-1 w-5/6 rounded-full bg-tx/75" />
            <span className="block h-1 w-3/5 rounded-full bg-mu/55" />
          </span>
        </span>
      </span>
    )
  }
  return (
    <span aria-hidden="true" className={cx('flex h-20 w-full flex-col justify-between overflow-hidden rounded-md border border-bor/70 bg-bg p-1.5', className)}>
      <span className="ml-auto w-1/2 rounded-lg bg-hov px-1.5 py-1">
        <span className="block h-1 w-4/5 rounded-full bg-tx/75" />
      </span>
      <span className="w-4/5 space-y-1 px-0.5">
        <span className="block h-1 w-full rounded-full bg-tx/70" />
        <span className="block h-1 w-3/4 rounded-full bg-mu/55" />
      </span>
      <span className="mx-auto h-2.5 w-4/5 rounded-full border border-bor/70 bg-surf" />
    </span>
  )
}
