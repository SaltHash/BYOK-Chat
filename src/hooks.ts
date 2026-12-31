import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { THEME_COLORS, THEME_COLOR_KEYS, themeKeyOf, themeCustomOf, themeFamilyOf, themeModeOf, resolveThemeMode, systemPrefersDark, type ThemeMode, type ResolvedMode } from './store'
import { clampSidebarWidth, clampWidgetWidth, roundFrac } from './layout'
import { normDensity, normStylePreset, spacingVars, type SpacingOverrides } from './style'
import { createFrameThrottle } from './throttle'
import { useS } from './store'

export const canUseDOM = () => typeof window !== 'undefined' && typeof document !== 'undefined'

/** Focus the message composer for an explicit "start typing here" action
 *  (new chat, new temporary chat). The click that asked for it focuses its own
 *  button, and React may still be committing the screen, so the focus is
 *  applied on the next frame and re-asserted briefly. A dialog owns the
 *  interaction while it is open, and a field the user is already typing in is
 *  never stolen from. */
export function focusComposer(): void {
  if (!canUseDOM()) return
  let frames = 0
  const step = () => {
    const el = document.getElementById('composer')
    if (el && !document.querySelector('[role="dialog"]')) {
      const ae = document.activeElement
      const typing = ae instanceof HTMLInputElement || ae instanceof HTMLTextAreaElement || (ae instanceof HTMLElement && ae.isContentEditable && ae !== el)
      if (!typing) el.focus({ preventScroll: true })
    }
    if (++frames < 3) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

/** Tracks Shift across window focus changes, for controls that swap their
 *  destructive action while the key is held. */
export function useShiftHeld(): boolean {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.key === 'Shift') setHeld(true) }
    const up = (e: KeyboardEvent) => { if (e.key === 'Shift') setHeld(false) }
    const blur = () => setHeld(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur) }
  }, [])
  return held
}

/** The mode a System setting resolves to right now. Re-renders when the OS
 *  flips light/dark, so a system user sees the app follow without a reload. */
export function useResolvedMode(themeMode: ThemeMode): ResolvedMode {
  const [prefersDark, setPrefersDark] = useState(() => systemPrefersDark())
  useEffect(() => {
    if (!canUseDOM() || themeMode !== 'system') return
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => setPrefersDark(query.matches)
    update()
    query.addEventListener?.('change', update)
    return () => query.removeEventListener?.('change', update)
  }, [themeMode])
  return resolveThemeMode(themeMode, prefersDark)
}

/** Applies the family/mode attributes, custom colors, the OS color-scheme,
 *  scrollbar paint and the mobile browser chrome. Components never read the
 *  active theme: they only consume CSS variables. */
export function useThemeCss(opts: {
  themeMode: ThemeMode
  themeDark: Parameters<typeof themeKeyOf>[0]['themeDark']
  themeLight: Parameters<typeof themeKeyOf>[0]['themeLight']
  customDarkColors: Parameters<typeof themeCustomOf>[0]['customDarkColors']
  customLightColors: Parameters<typeof themeCustomOf>[0]['customLightColors']
  resolvedMode: ResolvedMode
  modalBlur: number
}) {
  const theme = themeKeyOf(opts, opts.resolvedMode)
  const customColors = themeCustomOf(opts, opts.resolvedMode)
  useEffect(() => {
    if (!canUseDOM()) return
    const root = document.documentElement
    const family = themeFamilyOf(theme)
    const mode = theme === 'custom' ? opts.resolvedMode : themeModeOf(theme)
    root.dataset.theme = family
    root.dataset.mode = mode
    // Legacy attribute kept for anything that still reads it, and for the
    // command palette's theme list.
    root.dataset.t = theme
    root.style.colorScheme = mode
    root.style.setProperty('--modal-blur', `${opts.modalBlur ?? 12}px`)
    if (customColors) {
      for (const key of THEME_COLOR_KEYS) root.style.setProperty(`--${key}`, customColors[key])
      if (customColors.bor) root.style.setProperty('--bor', customColors.bor)
      if (customColors.bors) root.style.setProperty('--bors', customColors.bors)
    } else {
      for (const key of THEME_COLOR_KEYS) root.style.removeProperty(`--${key}`)
      root.style.removeProperty('--bor')
      root.style.removeProperty('--bors')
    }
    const background = customColors?.bg ?? THEME_COLORS[theme]?.bg
    if (background) {
      root.style.backgroundColor = background
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background)
    }
  }, [theme, customColors, opts.modalBlur, opts.resolvedMode])
}

/** Applies the style preset (`data-style`), the density (`data-density`) and
 *  the resolved spacing tokens. Radius and shadow values live in index.css so
 *  the preset is correct before React mounts; this only selects one and writes
 *  the spacing pixels, which depend on user overrides. */
export function useStyleCss(preset: unknown, density: unknown, spacing?: SpacingOverrides): void {
  const style = normStylePreset(preset)
  const mode = normDensity(density)
  useEffect(() => {
    if (!canUseDOM()) return
    const root = document.documentElement
    root.dataset.style = style
    root.dataset.density = mode
    for (const [name, value] of Object.entries(spacingVars(mode, spacing))) root.style.setProperty(name, value)
  }, [style, mode, spacing])
}

/** Applies the visual-detail prefs that are pure document attributes: the
 *  root text-size scale (a percentage of the browser default, so every rem
 *  size in the app scales together), code-block soft-wrapping, the flat
 *  (reduced-transparency) switch and the high-contrast switch. Nothing here
 *  changes the layout itself. */
export function useVisualPrefs(textScale: unknown, codeWrap: unknown, reduceTransparency: unknown, highContrast: unknown): void {
  useEffect(() => {
    if (!canUseDOM()) return
    const root = document.documentElement
    const scale = typeof textScale === 'number' && Number.isFinite(textScale) ? Math.min(200, Math.max(50, textScale)) : 100
    if (scale === 100) root.style.removeProperty('font-size')
    else root.style.fontSize = `${Math.round(scale)}%`
    if (codeWrap === true) root.dataset.codewrap = ''
    else delete root.dataset.codewrap
    if (reduceTransparency === true) root.dataset.flat = ''
    else delete root.dataset.flat
    if (highContrast === true) root.dataset.contrast = ''
    else delete root.dataset.contrast
  }, [textScale, codeWrap, reduceTransparency, highContrast])
}

/** Run a horizontal pointer drag. `onMove(clientX)` fires at most once per
 *  frame plus once more on release, and text selection is locked for the
 *  duration. Returns a function that ends the drag. */
export function startPointerDrag(e: { preventDefault: () => void; clientX: number; pointerId?: number; currentTarget?: EventTarget | null }, onMove: (clientX: number) => void): () => void {
  e.preventDefault()
  const frames = createFrameThrottle(onMove)
  const target = e.currentTarget as (Element & { releasePointerCapture?: (id: number) => void }) | null | undefined
  const release = () => {
    if (target && typeof e.pointerId === 'number') { try { target.releasePointerCapture?.(e.pointerId) } catch { /* already released */ } }
  }
  const move = (ev: PointerEvent) => {
    // A pointerup that happened outside the window (or on another element)
    // leaves `buttons` at 0: stop the drag instead of tracking the cursor.
    if (ev.buttons === 0) { stop(ev); return }
    frames.call(ev.clientX)
  }
  const stop = (ev?: PointerEvent) => {
    if (ev) frames.call(ev.clientX)
    frames.flush()
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop as EventListener)
    window.removeEventListener('pointercancel', stop as EventListener)
    release()
    if (canUseDOM() && document.body) document.body.style.userSelect = ''
  }
  if (canUseDOM() && document.body) document.body.style.userSelect = 'none'
  // Capture keeps the drag alive when the pointer leaves the handle.
  if (target && typeof e.pointerId === 'number') { try { target.setPointerCapture?.(e.pointerId) } catch { /* unsupported */ } }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop as EventListener)
  window.addEventListener('pointercancel', stop as EventListener)
  return stop
}

/** Pointer-drag resizer for sidebar / widget panels (single clamp source).
 *  Live updates are frame-throttled and the final position is committed on
 *  pointerup/pointercancel, so a drag costs at most one store write per frame
 *  instead of one per pointer event. */
export function usePanelResize() {
  return (key: 'sidebarWidth' | 'widgetWidth', invert = false) => (e: { preventDefault: () => void; clientX: number }) => {
    const clamp = key === 'sidebarWidth' ? clampSidebarWidth : clampWidgetWidth
    const startX = e.clientX
    const startWidth = clamp(useS.getState().prefs[key])
    startPointerDrag(e, (clientX) => {
      const next = roundFrac(clamp(startWidth + (clientX - startX) * (invert ? -1 : 1)))
      const s = useS.getState()
      if (s.prefs[key] === next) return
      s.patch({ prefs: { ...s.prefs, [key]: next } })
    })
  }
}

/** Keep sticky code controls clear of the actual bar, including custom spacing. */
export function useHeaderHeight() {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const bar = ref.current
    const host = bar?.parentElement
    if (!bar || !host) return
    const measure = () => host.style.setProperty('--bar-height', bar.offsetHeight + 'px')
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    return () => {
      observer.disconnect()
      host.style.removeProperty('--bar-height')
    }
  }, [])
  return ref
}
