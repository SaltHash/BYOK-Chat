import { useEffect, useState } from 'react'
import { RefreshCw, Link2, Unlink, Copy, Check, GitMerge, CloudUpload, CloudDownload } from 'lucide-react'
import { generateSyncToken, parseSyncToken, maskSyncToken } from '../storage/sync'
import { syncStatus } from '../storage/syncClient'
import type { SyncData, SyncMergeMode } from '../storage/syncMerge'
import {
  getSyncToken, setSyncToken, getAutoSync, setAutoSync, getLastSync,
  getSyncChats, setSyncChats, getSyncKeys, setSyncKeys,
  fetchRemote, pushNow, pullAndMerge, linkAndMerge, startSyncRuntime,
} from '../storage/syncRuntime'
import { Btn, Checkbox, Dialog, Input } from './ui'

const LINK_LABEL: Record<SyncMergeMode, string> = { merge: 'Merge both devices', remote: 'Use the other device', local: 'Use this device' }

export function SyncBox() {
  const [token, setToken] = useState(getSyncToken())
  const [input, setInput] = useState('')
  const [auto, setAuto] = useState(getAutoSync())
  const [status, setStatus] = useState('')
  const [backend, setBackend] = useState('…')
  const [shared, setShared] = useState(true)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [chats, setChats] = useState(getSyncChats())
  const [keys, setKeys] = useState(getSyncKeys())
  // A pasted token whose remote data is fetched and awaiting a merge choice.
  const [linked, setLinked] = useState<{ token: string; data: SyncData; updatedAt: number; seq: number } | null>(null)
  useEffect(() => { void syncStatus().then((s) => { setBackend(s.configured ? 'Neon' : s.backend); setShared(s.shared !== false) }).catch(() => { setBackend('unreachable'); setShared(false) }) }, [])
  useEffect(() => { setAutoSync(auto) }, [auto])
  const last = getLastSync()

  const generate = () => {
    const t = generateSyncToken()
    setSyncToken(t); setAutoSync(true); setToken(t); setAuto(true); startSyncRuntime()
    setBusy(true); setStatus('Generating, encrypting and pushing this device…')
    void pushNow(t).then((r) => setStatus(`Token created and this device pushed at ${new Date(r.updatedAt).toLocaleTimeString()}. Copy it to your other device.`))
      .catch((e) => setStatus(`Token created, but the first push failed: ${(e as Error).message}`))
      .finally(() => setBusy(false))
  }

  const link = () => {
    let t: string
    try { parseSyncToken(input); t = input.trim() } catch (e) { setStatus((e as Error).message); return }
    setBusy(true); setStatus('Fetching the other device’s data…')
    void fetchRemote(t)
      .then(({ data, updatedAt, seq }) => { setLinked({ token: t, data, updatedAt, seq }) })
      .catch((e) => {
        const msg = String((e as Error).message ?? '')
        // An empty slot means the other device has not pushed yet: link and
        // seed it from here rather than blocking on a merge choice.
        if (/empty/i.test(msg)) {
          setSyncToken(t); setAutoSync(true); setToken(t); setAuto(true); startSyncRuntime()
          return pushNow(t).then((r) => setStatus(`Linked. This device seeded the slot at ${new Date(r.updatedAt).toLocaleTimeString()}.`))
        }
        setStatus(`Link failed: ${msg}`)
      })
      .finally(() => setBusy(false))
  }

  const applyMode = (mode: SyncMergeMode) => {
    if (!linked) return
    const { token: t, data, seq } = linked
    setBusy(true); setStatus(`${LINK_LABEL[mode]}…`)
    void linkAndMerge(t, mode, data, seq)
      .then((r) => {
        setSyncToken(t); setAutoSync(true); setToken(t); setAuto(true); startSyncRuntime(); setLinked(null)
        // Linking can adopt the slot's conversation policy; refresh the
        // checkboxes so they show what the next push will actually send.
        setChats(getSyncChats()); setKeys(getSyncKeys())
        const when = new Date(r.updatedAt).toLocaleTimeString()
        setStatus(mode === 'remote'
          ? `Linked at ${when}. This device now follows the other device. Automatic sync is on.`
          : mode === 'local'
            ? `Linked at ${when}. This device's data replaced the slot. Automatic sync is on.`
            : `Linked and merged at ${when} via ${r.backend}. Automatic sync is on.`)
      })
      .catch((e) => setStatus(`Merge failed: ${(e as Error).message}`))
      .finally(() => setBusy(false))
  }

  const push = () => {
    if (!token) { setStatus('Generate or paste a token first.'); return }
    setBusy(true); setStatus('Encrypting and pushing…')
    void pushNow(token).then((r) => setStatus(r.backend === 'up-to-date' ? 'Already up to date.' : `Pushed ${new Date(r.updatedAt).toLocaleTimeString()} via ${r.backend}.`))
      .catch((e) => setStatus(`Push failed: ${(e as Error).message}`)).finally(() => setBusy(false))
  }

  const pull = () => {
    if (!token) { setStatus('Paste the token from your other device first.'); return }
    setBusy(true); setStatus('Pulling and merging…')
    void pullAndMerge(token).then((r) => {
      setChats(getSyncChats()); setKeys(getSyncKeys())
      setStatus(`Pulled and merged ${new Date(r.updatedAt).toLocaleTimeString()} via ${r.backend}.`)
    })
      .catch((e) => setStatus(`Pull failed: ${(e as Error).message}`)).finally(() => setBusy(false))
  }

  /* Both options change what the slot is allowed to hold, so the choice is
   * written first and then a full push rewrites the slot under the new rules
   * (turning chats off also deletes the stored conversations). */
  const applyStorage = (nextChats: boolean, nextKeys: boolean, message: string) => {
    setChats(nextChats); setKeys(nextKeys)
    setBusy(true); setStatus(message)
    void pushNow(token).then((r) => setStatus(`${message} Synced at ${new Date(r.updatedAt).toLocaleTimeString()}.`))
      .catch((e) => setStatus(`${message} The push failed: ${(e as Error).message}`))
      .finally(() => setBusy(false))
  }

  return (
    <div className="divide-y divide-bor">
      <div className="flex min-h-11 flex-wrap items-center gap-3 py-3">
        <div className="min-w-48 flex-1">
          <div className="flex items-center gap-2 text-sm font-medium"><Link2 size={16} className="text-ac" />Device sync</div>
          {last ? <div className="mt-0.5 text-xs text-mu">Last sync {new Date(last).toLocaleTimeString()}</div> : null}
        </div>
        {!token && <Btn v="solid" icon={Link2} disabled={busy} onClick={generate}>Generate sync token</Btn>}
      </div>
      {!token ? (
        <div className="flex flex-wrap items-center gap-2 py-3">
          <div className="min-w-0 flex-1 basis-full sm:basis-auto sm:min-w-64">
            <Input value={input} set={setInput} placeholder="Paste token from other device (byok1-…)" />
          </div>
          <Btn v="soft" disabled={busy || !input.trim()} onClick={link}>Link</Btn>
        </div>
      ) : (
        <div className="space-y-2 py-3">
          <div className="flex items-center gap-2 rounded-lg bg-surf p-2 font-mono text-xs"><span className="min-w-0 flex-1 truncate" title="Masked for shoulder-surfing; Copy copies the full token">{maskSyncToken(token)}</span>
            <Btn sm icon={copied ? Check : Copy} title="Copy token" onClick={() => { const p = navigator.clipboard?.writeText(token); if (!p) return; void p.then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200) }).catch(() => {}) }} />
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {!auto && (
              <>
                <Btn v="solid" icon={RefreshCw} disabled={busy} onClick={push}>Push now</Btn>
                <Btn v="soft" icon={RefreshCw} disabled={busy} onClick={pull}>Pull &amp; merge now</Btn>
              </>
            )}
            <Btn v="soft" icon={Unlink} disabled={busy} onClick={() => { setToken(''); setSyncToken(''); setAuto(false); setStatus('Unlinked on this device. The server slot is kept.') }}>Unlink</Btn>
            <Checkbox checked={auto} disabled={busy} set={(v) => { setAuto(v); startSyncRuntime() }} label="Automatic sync" className="text-mu" />
          </div>
          <div className="space-y-2 rounded-lg bg-surf p-3">
            <div className="text-xs font-medium text-mu">What this slot stores</div>
            <Checkbox
              checked={chats}
              disabled={busy}
              set={(v) => { setSyncChats(v); applyStorage(v, keys, v ? 'Chat storage is on.' : 'Chat storage is off.') }}
              label="Store chats on the server"
            />
            <p className="pl-6 text-xs text-mu">
              Off by default. When off, only settings are stored. When on, each message is stored as its own
              encrypted entry, without uploaded files, tool arguments or tool results, so a device downloads only the
              messages it does not already have.
            </p>
            <Checkbox
              checked={keys}
              disabled={busy}
              set={(v) => { setSyncKeys(v); applyStorage(chats, v, v ? 'API key storage is on.' : 'API key storage is off.') }}
              label="Store API keys in the slot"
            />
            <p className="pl-6 text-xs text-mu">
              Off by default. Endpoint keys, search-provider keys and MCP headers stay on this device unless this is on.
              Everything in the slot is encrypted with this sync token.
            </p>
          </div>
        </div>
      )}
      {status && <p className="py-2 text-xs text-mu">{status}</p>}
      {linked && (
        <Dialog title="You are linking a device" close={() => setLinked(null)} width="lg" footer={<Btn v="ghost" disabled={busy} onClick={() => setLinked(null)}>Cancel</Btn>}>
            <div className="space-y-2">
              <button type="button" disabled={busy} onClick={() => applyMode('merge')} className="flex w-full items-center gap-3 rounded-xl bg-surf p-3 text-left text-sm font-medium hover:opacity-90 disabled:opacity-40">
                <GitMerge size={18} className="shrink-0 text-ac" />Merge both devices <span className="text-xs font-normal text-ac">recommended</span>
              </button>
              <button type="button" disabled={busy} onClick={() => applyMode('remote')} className="flex w-full items-center gap-3 rounded-xl bg-surf p-3 text-left text-sm font-medium hover:opacity-90 disabled:opacity-40">
                <CloudDownload size={18} className="shrink-0 text-ac" />Take the other device’s data
              </button>
              <button type="button" disabled={busy} onClick={() => applyMode('local')} className="flex w-full items-center gap-3 rounded-xl bg-surf p-3 text-left text-sm font-medium hover:opacity-90 disabled:opacity-40">
                <CloudUpload size={18} className="shrink-0 text-ac" />Use this device’s data
              </button>
            </div>
        </Dialog>
      )}
    </div>
  )
}

