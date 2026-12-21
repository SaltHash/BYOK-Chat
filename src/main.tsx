import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { useS } from './store'
import { hydrateDurable, mirrorToDurable } from './storage/boot'
import { startVaultRuntime } from './storage/vaultRuntime'
import { allowPersistWritesAfterBoot, persistStorage, withoutExpiredTemps } from './persistence'
import { setProxyMode } from './net'

// Keep the provider transport in step with the saved routing preference. The
// relay itself lives in net.ts so non-React modules (engine, adapters) can use
// it without importing the store.
setProxyMode(useS.getState().prefs.proxyMode)
useS.subscribe((s) => setProxyMode(s.prefs.proxyMode))

// Capture local data before rendering: startup effects can otherwise overwrite
// the sharded index while the durable migration is still reading it.
const initial = useS.getState()

// PWA shell service worker: production builds only, so hot reload in dev is
// never served from a stale cache. Model calls still need the network; this
// only keeps the app itself openable offline.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}

// Hydrate before mounting or starting sync. This prevents a slow IndexedDB
// read from replacing edits or navigation made after the UI became interactive.
const showBootFailure = () => {
  // Do not mount a fresh empty store or start sync after failed recovery.
  const root = document.getElementById('root')
  if (!root) return
  const message = document.createElement('div')
  message.setAttribute('role', 'alert')
  message.className = 'grid min-h-dvh place-items-center bg-bg p-6 text-tx'
  const card = document.createElement('div')
  card.className = 'w-full max-w-lg space-y-4 rounded-2xl border border-bor bg-surf p-6'
  const text = document.createElement('p')
  text.className = 'text-sm leading-6 text-mu'
  text.textContent = 'Could not restore local data. Reload to retry; do not clear browser storage.'
  const retry = document.createElement('button')
  retry.type = 'button'
  retry.textContent = 'Reload'
  retry.className = 'inline-flex h-9 items-center rounded-lg bg-ac px-3 text-sm font-medium text-acx hover:opacity-90'
  retry.onclick = () => window.location.reload()
  card.append(text, retry)
  message.append(card)
  root.replaceChildren(message)
}

// Start from a promise so even a synchronous throw from local storage snapshot
// reading reaches the error handler instead of leaving a blank document.
void Promise.resolve()
  .then(() => hydrateDurable((p) => useS.setState(p as Parameters<typeof useS.setState>[0]), initial))
  .then(() => {
    // Discard any migration/recovery writes queued while the saved data was
    // being inspected; then persist the fully hydrated state instead.
    try { persistStorage.flush() } catch { /* storage unavailable */ }
    allowPersistWritesAfterBoot()
    try { useS.setState({}); persistStorage.flush() } catch { /* storage unavailable */ }
    // First run with permanent statistics: adopt the attempts already saved on
    // this device, so old chats keep counting even after they are deleted.
    try { useS.getState().seedUsageHistory() } catch { /* statistics are best-effort */ }
    let prevChats: unknown = useS.getState().chats, prevWs: unknown = useS.getState().workspaces
    useS.subscribe((s) => {
      if (s.chats !== prevChats || s.workspaces !== prevWs) {
        prevChats = s.chats; prevWs = s.workspaces
        try { mirrorToDurable(withoutExpiredTemps(s.chats), s.workspaces) } catch { /* storage unavailable */ }
      }
    })
    try { mirrorToDurable(withoutExpiredTemps(useS.getState().chats), useS.getState().workspaces) } catch { /* storage unavailable */ }
    // Load the sync runtime off the critical first-paint bundle.
    void import('./storage/syncRuntime').then(({ startSyncRuntime, DEVICE_SYNC_ENABLED }) => {
      if (DEVICE_SYNC_ENABLED) { try { startSyncRuntime() } catch { /* sync is best-effort */ } }
    }).catch(() => {})
    // Watch credential edits only when a vault exists: from here on, a change
    // reseals the record instead of writing a plain-text key.
    try { startVaultRuntime() } catch { /* vault is best-effort */ }
    ;(window as Window & { __byokReady?: boolean }).__byokReady = true
    window.dispatchEvent(new Event('byok:ready'))
    createRoot(document.getElementById('root')!).render(<ErrorBoundary><App /></ErrorBoundary>)
  })
  .catch(showBootFailure)
