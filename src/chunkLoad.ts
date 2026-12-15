import { createElement, useEffect, useState, type ComponentType, type ReactNode } from 'react'

/* `createElement` has no overload for a component of unknown props `P`; the
 * props are handed through untouched, so this cast is safe. */
const el = createElement as (type: unknown, props?: unknown) => ReactNode

/* Recovery for lazily loaded chunks across a deployment.
 *
 * Chunk filenames are content-hashed and a new build replaces the whole
 * `assets` directory, so a tab still running the previous shell asks for a file
 * that no longer exists. The dynamic import 404s and surfaces as
 * "Failed to fetch dynamically imported module: …/assets/Rich-<oldhash>.js".
 *
 * One retry comes first: a request that failed mid-deploy or on a flaky
 * connection usually succeeds the second time. If it still fails the chunk is
 * really gone, so the tab reloads to pick up the current shell — at most
 * RELOAD_MAX_ATTEMPTS times per tab session and at most once per
 * RELOAD_WINDOW, so a build whose own shell is broken cannot trap the page in
 * a reload loop; after that the error goes to the caller instead.
 */

const RELOAD_KEY = 'byok:chunk-reload'
const RELOAD_COUNT_KEY = 'byok:chunk-reloads'
const RETRY_MS = 250
/* Longer than the reload takes to unload and boot the new shell, short enough
 * that a later deployment in the same tab can still recover on its own. */
const RELOAD_WINDOW_MS = 10_000
/* Total recovery reloads allowed in one tab session. The window alone was not
 * enough: a broken build could reload, fail again after the window expired,
 * reload again, forever. Once this cap is spent the caller gets the error (and
 * the retry UI in `retryable` below), and only a manual reload starts over. */
const RELOAD_MAX_ATTEMPTS = 3
/* How long a triggered reload is given to unload the document before the
 * caller is handed the original import failure instead. */
const RELOAD_SETTLE_MS = 1500

/* Session storage is the only place the reload can be remembered across the
 * document that triggers it. When it is unavailable (some privacy modes) the
 * page is left alone rather than risk reloading on every failed chunk. */
function reloadForFreshShell(): boolean {
  if (typeof globalThis.location?.reload !== 'function') return false
  // Offline reloads never fetch the missing chunk; keep the tab and let the
  // caller show its fallback or retry panel until the connection returns.
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0)
    if (Date.now() - last < RELOAD_WINDOW_MS) return false
    const attempts = Number(sessionStorage.getItem(RELOAD_COUNT_KEY) ?? 0)
    if (attempts >= RELOAD_MAX_ATTEMPTS) return false
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
    sessionStorage.setItem(RELOAD_COUNT_KEY, String(attempts + 1))
  } catch {
    return false
  }
  globalThis.location.reload()
  return true
}

type Loaded<P> = { default: ComponentType<P> }

/**
 * A lazily loaded panel that cannot take the screen down with it.
 *
 * `React.lazy` caches a rejected loader promise for the lifetime of the lazy
 * type, so a chunk that fails once (a deploy landing while the tab is open, a
 * dropped connection) fails every later mount until a full page reload — and
 * when the nearest boundary is the whole chat or the whole settings dialog,
 * one missing piece replaces everything. This loader instead:
 *
 * - loads through `loadChunk` (one retry, then a capped recovery reload),
 * - forgets a failed attempt, so the next mount — or the Try again button —
 *   really does fetch the chunk again instead of re-throwing the cached
 *   rejection,
 * - renders `fallback` on failure when one is given (pass `null` to degrade
 *   quietly), or a small retry panel otherwise, rather than throwing to the
 *   nearest error boundary,
 * - renders `loading` (a node, or a component receiving the same props)
 *   while the chunk is in flight.
 *
 * A successful load is cached per `retryable` call and shared by every
 * instance, so remounts render immediately without refetching.
 */
export function retryable<P>(
  load: () => Promise<Loaded<P>>,
  options?: { fallback?: ComponentType<P> | null; loading?: ReactNode | ComponentType<P> },
): ComponentType<P> {
  const fallback = options?.fallback
  const hasFallback = !!options && 'fallback' in options
  const loading = options?.loading
  let cached: ComponentType<P> | null = null
  let inflight: Promise<Loaded<P>> | null = null
  const start = (): Promise<Loaded<P>> => {
    inflight ??= loadChunk(load)
      .then((m) => { cached = m.default; return m })
      .catch((error) => { inflight = null; throw error })
    return inflight
  }
  function Retryable(props: P) {
    const [retry, setRetry] = useState(0)
    /* A component is a function, and React calls a function handed to a
     * setter (or to useState as its initial value) as an updater/lazy
     * initializer — with the previous state, here null. Storing the loaded
     * component bare therefore invoked it as `Comp(null)`, and any panel
     * destructuring its props died with "Cannot destructure property …
     * of 'object null'" instead of rendering. Wrap it in an arrow so React
     * stores the function itself. */
    const [Comp, setComp] = useState<ComponentType<P> | null>(() => cached)
    const [failed, setFailed] = useState(false)
    useEffect(() => {
      if (cached) { setComp(() => cached); return }
      let live = true
      start().then((m) => { if (live) setComp(() => m.default) }).catch(() => {
        if (!live) return
        /* "Try again" goes through the same loadChunk path, which owns the
         * capped recovery reload. Reloading here as well bypassed that cap and
         * could pin a broken build in a reload loop. The failure panel keeps
         * its explicit Reload page button for a manual fresh start. */
        setFailed(true)
      })
      return () => { live = false }
    }, [retry])
    if (Comp) return el(Comp, props)
    if (failed) {
      if (hasFallback) return fallback ? el(fallback, props) : null
      return createElement(
        'div',
        { role: 'alert', className: 'space-y-3 rounded-xl border border-er/40 bg-surf p-4 text-tx' },
        createElement('p', { className: 'text-sm font-semibold' }, 'This panel could not load'),
        createElement('p', { className: 'text-xs leading-5 text-mu' }, 'Your saved data is safe. Try again, or reload the page for the latest version.'),
        createElement(
          'div',
          { className: 'flex flex-wrap gap-2' },
          createElement(
            'button',
            {
              type: 'button',
              className: 'inline-flex h-9 items-center rounded-lg bg-ac px-3 text-sm font-medium text-acx hover:opacity-90',
              onClick: () => { setFailed(false); setRetry((r) => r + 1) },
            },
            'Try again',
          ),
          createElement(
            'button',
            {
              type: 'button',
              className: 'inline-flex h-9 items-center rounded-lg bg-hov px-3 text-sm font-medium hover:opacity-80',
              onClick: () => globalThis.location?.reload(),
            },
            'Reload page',
          ),
        ),
      )
    }
    if (typeof loading === 'function') return el(loading, props)
    return (loading ?? null) as ReactNode
  }
  return Retryable
}

/** Like `loadChunk`, but a chunk that still cannot be loaded resolves to
 *  `fallback` instead of rejecting. Use it where a missing chunk should
 *  degrade one panel (e.g. plain-text markdown) rather than reach an error
 *  boundary and replace the whole screen. */
export async function loadChunkOr<T>(load: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await loadChunk(load)
  } catch {
    return fallback
  }
}

export async function loadChunk<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load()
  } catch {
    /* retried below */
  }
  try {
    return await new Promise<T>((resolve, reject) => {
      setTimeout(() => { load().then(resolve, reject) }, RETRY_MS)
    })
  } catch (error) {
    if (reloadForFreshShell()) {
      // Normally the document unloads here. It may not: the app asks before
      // closing while a research run is in flight, and if the user stays the
      // page survives. Settle either way, so whatever was waiting on this
      // chunk gets an error instead of waiting forever.
      return await new Promise<T>((_, reject) => {
        setTimeout(() => reject(error), RELOAD_SETTLE_MS)
      })
    }
    throw error
  }
}
