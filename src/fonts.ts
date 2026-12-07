import { useEffect } from 'react'
import type { ThemeFonts } from './theme'
import { fontStack } from './theme'
import { canUseDOM } from './hooks'

/* Allow-listed font names: letters, digits, spaces and common separators.
 * Kept for callers that accept a typed font name. */
export function sanitizeFontName(name: string): string | null {
  const clean = name.replace(/["'\\<>;:{}/()@]/g, '').trim().replace(/\s+/g, ' ').slice(0, 60)
  if (!clean || clean.length < 1) return null
  if (!/^[A-Za-z0-9 \-+_.,&]+$/.test(clean)) return null
  return clean
}

/** Applies the active theme's three type roles. The files are self-hosted
 *  (see the @font-face block in index.css), so switching families never waits
 *  on a network request to a font CDN. */
export function useFontCss(fonts: ThemeFonts): void {
  useEffect(() => {
    if (!canUseDOM()) return
    const root = document.documentElement
    root.style.setProperty('--font-display', fontStack(fonts.display, 'display'))
    root.style.setProperty('--font-body', fontStack(fonts.body, 'body'))
    root.style.setProperty('--font-mono', fontStack(fonts.mono, 'mono'))
  }, [fonts.display, fonts.body, fonts.mono])
}
