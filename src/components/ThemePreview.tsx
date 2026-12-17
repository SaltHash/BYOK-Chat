import { useShallow } from 'zustand/react/shallow'
import { cx, Sel } from './ui'
import { fontStack } from '../theme'
import type { ChatLayout } from '../style'
import { useS, usable, modelsOf, modelNameOf, helperRef, helperPlRef, splitHelperRef } from '../store'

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

/** Miniature whole-shell diagram for each Chat UI layout. Uses only theme
 *  utility tokens so it adapts live to the active palette and light/dark mode. */
export function LayoutPreview({ layout, className }: { layout: ChatLayout; className?: string }) {
  if (layout === 'editorial') {
    return (
      <span aria-hidden="true" className={cx('relative flex h-20 w-full flex-col justify-between overflow-hidden rounded-md border border-bor/70 bg-bg', className)}>
        <span className="h-0.5 w-full bg-bor/35"><span className="block h-full w-2/3 bg-ac/80" /></span>
        <span className="flex flex-1 flex-col items-center justify-center gap-1 px-4">
          <span className="h-1 w-1/2 rounded-full bg-tx/80" />
          <span className="h-px w-8 bg-bor/70" />
          <span className="h-1 w-5/6 rounded-full bg-mu/65" />
          <span className="h-1 w-2/3 rounded-full bg-mu/45" />
        </span>
        <span className="flex items-center justify-between border-t border-bor/60 px-2.5 py-1">
          <span className="h-1 w-12 rounded-full bg-mu/50" />
          <span className="size-1.5 rounded-full bg-ac/75" />
        </span>
      </span>
    )
  }
  if (layout === 'split') {
    return (
      <span aria-hidden="true" className={cx('grid h-20 w-full grid-cols-[36%_64%] overflow-hidden rounded-md border border-bor/70 bg-bg', className)}>
        <span className="flex flex-col gap-1 border-r border-bor/70 bg-side/60 p-1.5">
          <span className="h-2 w-full rounded-sm bg-bg/70 ring-1 ring-bor/60" />
          <span className="rounded-sm bg-ac/15 px-1 py-1 ring-1 ring-ac/40">
            <span className="block h-1 w-4/5 rounded-full bg-ac" />
          </span>
          <span className="rounded-sm bg-surf/80 px-1 py-1">
            <span className="block h-1 w-3/4 rounded-full bg-mu/55" />
          </span>
        </span>
        <span className="flex flex-col justify-between">
          <span className="space-y-1 p-1.5">
            <span className="block h-1.5 w-3/5 rounded-full bg-tx/80" />
            <span className="block h-1 w-full rounded-full bg-mu/55" />
            <span className="block h-1 w-4/5 rounded-full bg-mu/45" />
          </span>
          <span className="mx-1.5 mb-1.5 h-3 rounded-md border border-bor/60 bg-surf/80" />
        </span>
      </span>
    )
  }
  if (layout === 'tree') {
    return (
      <span aria-hidden="true" className={cx('grid h-20 w-full grid-cols-[42%_58%] overflow-hidden rounded-md border border-bor/70 bg-bg', className)}>
        <span className="flex flex-col justify-center gap-1 border-r border-bor/70 bg-side/60 p-1.5">
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-ac" />
            <span className="h-1 w-10 rounded-full bg-tx/80" />
          </span>
          <span className="ml-1.5 flex items-center gap-1 border-l border-bor pl-1.5">
            <span className="size-1.5 rounded-full bg-ac/75" />
            <span className="h-1 w-8 rounded-full bg-ac" />
          </span>
          <span className="ml-1.5 flex items-center gap-1 border-l border-bor pl-1.5">
            <span className="size-1.5 rounded-full bg-mu/60" />
            <span className="h-1 w-7 rounded-full bg-mu/55" />
          </span>
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-mu/70" />
            <span className="h-1 w-9 rounded-full bg-mu/60" />
          </span>
        </span>
        <span className="flex flex-col justify-between">
          <span className="space-y-1 p-1.5">
            <span className="block h-1 w-1/2 rounded-full bg-ac/80" />
            <span className="block h-1 w-5/6 rounded-full bg-tx/70" />
            <span className="block h-1 w-2/3 rounded-full bg-mu/50" />
          </span>
          <span className="mx-1.5 mb-1.5 h-3 rounded-md border border-bor/60 bg-surf/80" />
        </span>
      </span>
    )
  }
  // Classic
  return (
    <span aria-hidden="true" className={cx('flex h-20 w-full flex-col justify-between overflow-hidden rounded-md border border-bor/70 bg-bg p-1.5', className)}>
      <span className="ml-auto rounded-md bg-hov px-2 py-1">
        <span className="block h-1 w-10 rounded-full bg-tx/80" />
      </span>
      <span className="space-y-1 pr-4">
        <span className="block h-1 w-5/6 rounded-full bg-tx/70" />
        <span className="block h-1 w-3/5 rounded-full bg-mu/55" />
      </span>
      <span className="h-3.5 w-full rounded-lg border border-bor/60 bg-surf/85" />
    </span>
  )
}

/** Inline helper-model selector shown whenever Thought Tree is chosen in
 *  Appearance settings or the Setup Wizard. */
export function TreeHelperPicker({ className }: { className?: string }) {
  const { eps, pls, prefs, patch } = useS(useShallow((s) => ({
    eps: s.eps, pls: s.pls, prefs: s.prefs, patch: s.patch,
  })))
  const value = prefs.treeEp ? helperRef(prefs.treeEp, prefs.treeModel) : ''
  const opts: [string, string][] = [
    ['', 'Active chat model (automatic)'],
    ...eps.filter(usable).flatMap((e) =>
      modelsOf(e).map((m) => [helperRef(e.id, m), `${e.name} · ${modelNameOf(e, m)}`] as [string, string]),
    ),
    ...pls.map((p) => [helperPlRef(p.id), `Playlist · ${p.name}`] as [string, string]),
  ]
  const onPick = (ref: string) => {
    const [treeEp, treeModel] = splitHelperRef(ref)
    patch({ prefs: { ...prefs, treeEp, treeModel } })
  }
  return (
    <div className={cx('rounded-xl border border-ac/35 bg-ac/[0.04] p-3.5', className)}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="text-sm font-medium text-tx">Thought Tree helper model</div>
          <p className="mt-0.5 text-xs leading-relaxed text-mu">
            Organizes each exchange into branching categories, creates sub-topics, and merges overlapping groups. A fast, lightweight model works best.
          </p>
        </div>
        <div className="shrink-0 sm:w-64">
          <Sel value={value} set={onPick} opts={opts} ariaLabel="Thought Tree helper model" />
        </div>
      </div>
    </div>
  )
}
