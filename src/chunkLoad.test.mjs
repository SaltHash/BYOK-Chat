import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { loadChunk, loadChunkOr, retryable } from './chunkLoad'

// The helper reads these two globals at call time, so plain stand-ins are enough.
const cache = new Map()
globalThis.sessionStorage = {
  getItem: (k) => (cache.has(k) ? cache.get(k) : null),
  setItem: (k, v) => { cache.set(k, String(v)) },
  removeItem: (k) => { cache.delete(k) },
}
globalThis.location = { reloads: 0, reload() { this.reloads++ } }

/* A reload window resets between cases; the attempt cap does not. Forget the
 * window by ageing the stamp, or the cap would leak from one case to the
 * next. */
const forgetWindow = () => cache.set('byok:chunk-reload', String(Date.now() - 20_000))

const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms))

/* A failing dynamic import, as a browser reports a chunk the new build
 * replaced. */
const gone = () => Promise.reject(Error('Failed to fetch dynamically imported module: /assets/Rich-old.js'))

test('a chunk that loads first time is returned without touching the shell', async () => {
  cache.clear()
  globalThis.location.reloads = 0
  assert.equal(await loadChunk(() => Promise.resolve('rich')), 'rich')
  assert.equal(globalThis.location.reloads, 0)
})

test('a chunk that cannot be loaded falls back instead of throwing', async () => {
  // A recent reload means no second one is attempted: this is the worst case,
  // where the old chunk is really gone and the panel has to degrade.
  cache.set('byok:chunk-reload', String(Date.now()))
  globalThis.location.reloads = 0
  const fallback = { default: 'plain text' }
  assert.deepEqual(await loadChunkOr(() => Promise.reject(Error('offline')), fallback), fallback)
  assert.equal(globalThis.location.reloads, 0)
})

test('a request that fails once is retried before anything heavier', async () => {
  cache.clear()
  globalThis.location.reloads = 0
  let calls = 0
  const value = await loadChunk(() => (++calls === 1 ? Promise.reject(new Error('network')) : Promise.resolve('rich')))
  assert.equal(value, 'rich')
  assert.equal(calls, 2)
  assert.equal(globalThis.location.reloads, 0)
})

test('a chunk that is really gone reloads once for the fresh shell', async () => {
  cache.clear()
  globalThis.location.reloads = 0
  let settled = null
  const pending = loadChunk(gone)
  void pending.then(() => { settled = 'resolved' }, () => { settled = 'rejected' })
  await settle()
  assert.equal(globalThis.location.reloads, 1)
  // The reload gets a grace period: the renderer must not settle into a React
  // tree that is about to be thrown away with the document.
  assert.equal(settled, null)
  assert.ok(cache.get('byok:chunk-reload'))
  // ...and then it does settle, so a reload the browser refuses to perform
  // cannot leave whatever was Suspense-waiting pending forever.
  await assert.rejects(pending, /Failed to fetch/)
})

test('a failure right after the reload is surfaced instead of looping', async () => {
  cache.set('byok:chunk-reload', String(Date.now()))
  globalThis.location.reloads = 0
  await assert.rejects(loadChunk(() => Promise.reject(new Error('still 404'))), /still 404/)
  assert.equal(globalThis.location.reloads, 0)
})

/* The page can refuse to unload: App.tsx registers a `beforeunload` handler
 * while a research run is in flight, so `location.reload()` returns and the
 * document stays. The load must still settle, or whatever was Suspense-waiting
 * (Settings, the palette, the share view) waits forever. */
test('a blocked reload still settles instead of hanging', async () => {
  cache.clear()
  globalThis.location.reloads = 0
  // Race against a timer so a regression fails this test instead of wedging
  // the whole run (which is exactly what it did before the fix).
  const settled = await Promise.race([
    loadChunk(gone).then(() => 'resolved', (error) => error),
    new Promise((resolve) => setTimeout(() => resolve('hung'), 4000)),
  ])
  assert.notEqual(settled, 'hung', 'loadChunk must settle when the reload is blocked')
  assert.match(String(settled?.message), /Failed to fetch/)
  assert.equal(globalThis.location.reloads, 1, 'the recovery reload is still attempted')
})

test('recovery reloads are capped per session, so a broken build cannot loop forever', async () => {
  // The earlier cases already spent one recovery reload in this tab session
  // (the reload-once and blocked-reload cases). The cap allows two more
  // (three in total), then surfaces the failure instead of reloading again.
  // The window alone allowed one reload every ten seconds for as long as
  // the tab stayed open.
  cache.delete('byok:chunk-reloads')
  globalThis.location.reloads = 0
  for (let i = 0; i < 3; i++) {
    forgetWindow()
    await assert.rejects(loadChunk(gone), /Failed to fetch/)
  }
  assert.equal(globalThis.location.reloads, 3)
  forgetWindow()
  await assert.rejects(loadChunk(gone), /Failed to fetch/)
  assert.equal(globalThis.location.reloads, 3, 'no fourth reload in the same tab session')
})

/* A minimal hook renderer implementing React's documented useState
 * semantics — a function initial value is called as a lazy initializer and
 * a function given to a setter is called as an updater with the previous
 * state — so `retryable` can be driven without a DOM. This is the exact
 * semantics that made the loader invoke the loaded panel as `Panel(null)`:
 * a component is a function, and storing it bare in state calls it. The
 * probe destructures its props like Settings does, so the old code fails
 * here with the production TypeError, not a silent mismatch. */
function hookRenderer() {
  const internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
  const hooks = []
  let cursor = 0
  let dirty = false
  let current = null
  const dispatcher = {
    useState(init) {
      const i = cursor++
      if (!hooks[i]) hooks[i] = { value: typeof init === 'function' ? init() : init, queue: [] }
      const slot = hooks[i]
      for (const action of slot.queue) slot.value = typeof action === 'function' ? action(slot.value) : action
      slot.queue.length = 0
      return [slot.value, (action) => { slot.queue.push(action); dirty = true }]
    },
    useEffect(fn, deps) {
      const i = cursor++
      const slot = (hooks[i] ??= { pending: true })
      if (deps?.some((d, j) => !Object.is(d, slot.deps?.[j]))) slot.pending = true
      slot.fn = fn
      slot.nextDeps = deps
    },
  }
  const render = (el) => {
    const prev = internals.ReactCurrentDispatcher.current
    internals.ReactCurrentDispatcher.current = dispatcher
    try { cursor = 0; return el() } finally { internals.ReactCurrentDispatcher.current = prev }
  }
  return {
    mount(Comp, props) {
      current = { Comp, props }
      return render(() => Comp(props))
    },
    async settle() {
      for (let n = 0; n < 25; n++) {
        for (const slot of hooks) {
          if (slot?.pending && slot.fn) { slot.pending = false; slot.deps = slot.nextDeps; slot.fn() }
        }
        await new Promise((r) => setTimeout(r, 0))
        if (!dirty) return
        dirty = false
        this.last = render(() => current.Comp(current.props))
      }
      throw new Error('hook renderer did not settle')
    },
    last: undefined,
  }
}

test('retryable stores the loaded component instead of calling it as a state updater', async () => {
  const calls = []
  const Probe = ({ tab }) => { calls.push(tab); return React.createElement('div', null, tab) }
  const Panel = retryable(() => Promise.resolve({ default: Probe }), { loading: 'loading' })

  const r = hookRenderer()
  assert.equal(r.mount(Panel, { tab: 'eps' }), 'loading')
  await r.settle()
  assert.equal(r.last?.type, Probe, 'the loaded panel is rendered once its chunk arrives')
  assert.equal(r.last?.props?.tab, 'eps', 'and it receives the panel props untouched')
  assert.deepEqual(calls, [], 'the component must never be invoked as an updater')

  // A later mount finds the chunk already cached: the initial state must
  // not call the component as a lazy initializer either.
  const r2 = hookRenderer()
  const el2 = r2.mount(Panel, { tab: 'look' })
  assert.equal(el2?.type, Probe)
  assert.equal(el2?.props?.tab, 'look')
  assert.deepEqual(calls, [])
})

test('storage that throws leaves the page alone and surfaces the error', async () => {
  const storage = globalThis.sessionStorage
  globalThis.sessionStorage = { getItem: () => { throw Error('denied') }, setItem: () => { throw Error('denied') } }
  globalThis.location.reloads = 0
  try {
    await assert.rejects(loadChunk(gone), /Failed to fetch/)
    assert.equal(globalThis.location.reloads, 0)
  } finally {
    globalThis.sessionStorage = storage
  }
})
