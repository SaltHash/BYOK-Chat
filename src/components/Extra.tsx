import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Server, Play, MessageSquare, Keyboard, RotateCcw, Download, Upload, FileText, Trash2, CircleCheck, CircleX, Gauge, ShieldCheck, DatabaseBackup, GitMerge, CalendarDays, RefreshCw, ArchiveRestore } from 'lucide-react'
import { useS, dl, BLANK, THEMES, themePatch, DEFAULT_FEATURES, DEFAULT_PREFS, DEFAULT_PARAMS, DEFAULT_WIDGET_PREFS, normCustomTheme, modelsOf, modelNameOf, normSearch, normAdvanced, normFeatureOrder, normDocs, featOn, errText, storageUsage, QUOTA_FLAG, type Ep, type Kind, type FeatureId } from '../store'
import { normQualityList } from '../flair'
import { normSkills } from '../skills'
import { normMcpServers } from '../mcp'
import { normImageGen } from '../imagegen'
import { normCodeRun } from '../codesandbox'
import { normVoice } from '../voice'
import { normGlobalPrompt } from '../flair'
import { combo, fmt, rec as R, testEp } from '../engine'
import { probeProviderCors, resolveProvider } from '../providerAdapter'
import { KEYS, TOOLS, DEFAULT_TOOLS } from '../meta'
import { DEFAULT_TOOL_APPROVAL, normToolApproval, normToolMode } from '../toolApprovals'
import { Btn, Toggle, Checkbox, Confirm, Dialog, Input, cx, type Ic } from './ui'
import { Panel, Anchor, Section, SettingRow } from './settingsPrimitives'
import { detectAvailableCategories, buildExportPayload, chatsInDateRange, mergeImportedSearch, withoutRetiredPrefs } from '../configIO'
import { getAutoBackup, setAutoBackup, runLocalBackup, listLocalBackups, readLocalBackup, deleteLocalBackup, getLastBackup, getLastBackupError, type BackupMeta } from '../storage/localBackup'
import { readSyncConflicts, dismissSyncConflict, clearSyncConflicts, conflictChat, type SyncConflict } from '../storage/syncConflicts'
import { encryptBackup, decryptBackup, isEncryptedBackup } from '../storage/backupCrypto'
import { SyncBox } from './SyncBox'
import { DEVICE_SYNC_ENABLED } from '../storage/syncRuntime'
import { useVaultLocked, vaultLocked } from '../storage/vaultRuntime'
import { durableUsage, durableEraseAll } from '../storage/durable'
import { compactDurable, beginDurableErase } from '../storage/boot'
import { keepLocalCredentials } from '../storage/syncMerge'
import { persistImportedAttachmentBytes } from '../storage/importAttachments'
import { eraseLocalAppStorage } from '../storage/eraseLocal'
import { runPool, withDeadline } from '../concurrency'

/* A connection test is a real (tiny) completion request. Four at a time makes
 * a long endpoint list finish quickly without tripping per-key rate limits,
 * and a 30 s deadline keeps one silent provider from trapping the whole run. */
const TEST_PARALLEL = 4
const TEST_TIMEOUT_MS = 30_000

export function Tutorial({ cfg }: { cfg: (t: string) => void }) {
  const { eps, add } = useS(useShallow((s) => ({ eps: s.eps, add: s.add })))
  const steps: [Ic, string, string][] = [
    [Server, 'Add an endpoint', 'Pick a provider preset or enter any base URL, then paste your API key and the model id. Keys are stored in this browser and only sent to the providers you choose (or relayed through this app’s own server when a provider blocks browser requests).'],
    [Play, 'Test it', 'Press Test connection on the endpoint. You will see whether it answers and how long it takes.'],
    [MessageSquare, 'Send a message', 'Type a message and press Enter. Type / for commands. Use the + button in the composer for web search or deep research.'],
  ]
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col justify-center gap-6 px-4 py-6">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">Connect a model to begin</h2>
        <p className="text-sm text-mu">{eps.length ? 'Your endpoints are disabled or incomplete. Each one must be enabled and have a base URL and a model id.' : 'No models are built in. Bring your own endpoint and key.'}</p>
      </div>
      <ol className="space-y-2">
        {steps.map(([I, t, d], i) => (
          <li key={t} className="flex gap-3 rounded-xl border border-bor/70 bg-surf p-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-bg text-ac"><I size={18} /></span>
            <div><div className="text-sm font-medium">{i + 1}. {t}</div><div className="text-xs text-mu">{d}</div></div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Btn v="solid" icon={Server} onClick={() => { if (!eps.length) add('eps'); cfg('eps') }}>{eps.length ? 'Open endpoints' : 'Add an endpoint'}</Btn>
        <Btn v="soft" icon={Keyboard} onClick={() => cfg('keys')}>Keyboard shortcuts</Btn>
      </div>
    </div>
  )
}

export function TestRow({ e }: { e: Ep }) {
  const [r, setR] = useState<{ s: 'run' | 'ok' | 'err'; t: string; model: string }[]>([])
  const [cors, setCors] = useState<{ s: 'run' | 'ok' | 'err'; t: string } | null>(null)
  const provider = resolveProvider({ preset: e.preset, url: e.url })
  const checkCors = async () => {
    if (!provider || cors?.s === 'run') return
    setCors({ s: 'run', t: `Checking browser access to ${provider.name}…` })
    const result = await probeProviderCors(provider, e)
    setCors({
      s: result.ok ? 'ok' : 'err',
      t: result.ok
        ? `${provider.name} allows this origin (HTTP ${result.status}${result.allowOrigin ? `, Access-Control-Allow-Origin: ${result.allowOrigin}` : ''}).`
        : `${result.error ?? `${provider.name} failed its CORS preflight.`} Requests will be relayed through this app's server (Settings → Endpoints → Request routing).`,
    })
  }
  const run = async () => {
    const models = modelsOf(e)
    // Each model is its own request. Starting them together means one slow
    // model no longer holds back the ones after it; rows fill in as they land.
    setR(models.map((model) => ({ model, s: 'run', t: 'Waiting…' })))
    await runPool(models, TEST_PARALLEL, async (model) => {
      setR((rows) => rows.map((r) => r.model === model ? { ...r, t: 'Testing…' } : r))
      const t0 = Date.now()
      try {
        const x = await withDeadline(testEp({ ...e, model }), TEST_TIMEOUT_MS, e.name || 'The endpoint')
        setR((rows) => rows.map((r) => r.model === model ? { ...r, s: 'ok', t: `Reachable in ${Date.now() - t0} ms. Reply: ${x.slice(0, 40)}` } : r))
      } catch (x: any) {
        setR((rows) => rows.map((r) => r.model === model ? { ...r, s: 'err', t: errText(e, x?.message ?? String(x)) } : r))
      }
    })
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Btn v="soft" icon={Play} disabled={r.some((x) => x.s === 'run')} onClick={run}>Test all model connections</Btn>
        {provider && <Btn v="soft" icon={ShieldCheck} disabled={cors?.s === 'run'} onClick={() => void checkCors()}>Check browser access (CORS)</Btn>}
      </div>
      {cors && <div className={cx('flex items-start gap-2 text-sm', cors.s === 'err' ? 'text-er' : cors.s === 'ok' ? 'text-ac' : 'text-mu')}>
        {cors.s === 'err' ? <CircleX size={14} className="mt-0.5 shrink-0" /> : cors.s === 'ok' ? <CircleCheck size={14} className="mt-0.5 shrink-0" /> : null}
        <span>{cors.t}</span>
      </div>}
      {r.map((x) => <div key={x.model} className={cx('flex items-start gap-2 text-sm', x.s === 'err' ? 'text-er' : x.s === 'ok' ? 'text-ac' : 'text-mu')}>
        {x.s === 'err' ? <CircleX size={14} className="mt-0.5 shrink-0" /> : x.s === 'ok' ? <CircleCheck size={14} className="mt-0.5 shrink-0" /> : null}
        <span><b>{modelNameOf(e, x.model)}</b> <span className="text-mu">({x.model})</span>: {x.t}</span>
      </div>)}
    </div>
  )
}

export function TestAllEndpoints({ eps }: { eps: Ep[] }) {
  const [rows, setRows] = useState<{ key: string; endpoint: string; model: string; s: 'run' | 'ok' | 'err'; t: string }[]>([])
  const [running, setRunning] = useState(false)
  const run = async () => {
    const all = eps.flatMap((e) => modelsOf(e).map((model) => ({ e, model, key: `${e.id}:${model}` })))
    if (!all.length || running) return
    setRunning(true)
    setRows(all.map(({ e, model, key }) => ({ key, endpoint: e.name, model, s: 'run', t: 'Waiting…' })))
    try {
      // Every model of every endpoint goes through one bounded pool: the first
      // four start immediately, the rest start as slots free up, so a dead
      // endpoint costs one timeout rather than the whole run.
      await runPool(all, TEST_PARALLEL, async ({ e, model, key }) => {
        setRows((items) => items.map((x) => x.key === key ? { ...x, t: 'Testing…' } : x))
        const t0 = Date.now()
        try {
          const answer = await withDeadline(testEp({ ...e, model }), TEST_TIMEOUT_MS, e.name || 'The endpoint')
          setRows((items) => items.map((x) => x.key === key ? { ...x, s: 'ok', t: `Reachable in ${Date.now() - t0} ms. Reply: ${answer.slice(0, 40)}` } : x))
        } catch (x: any) {
          setRows((items) => items.map((row) => row.key === key ? { ...row, s: 'err', t: errText(e, x?.message ?? x) } : row))
        }
      })
    } finally {
      setRunning(false)
    }
  }
  return <div className="space-y-2 border-t border-bor/55 py-4">
    <div className="flex flex-wrap items-center gap-3">
      <Btn v="soft" icon={Play} disabled={running || !eps.some((e) => modelsOf(e).length)} onClick={run}>{running ? `Testing ${rows.filter((x) => x.s !== 'run').length}/${rows.length}…` : 'Test all endpoints'}</Btn>
    </div>
    {rows.map((x) => <div key={x.key} className={cx('flex items-start gap-2 text-sm', x.s === 'err' ? 'text-er' : x.s === 'ok' ? 'text-ac' : 'text-mu')}>
      {x.s === 'err' ? <CircleX size={14} className="mt-0.5 shrink-0" /> : x.s === 'ok' ? <CircleCheck size={14} className="mt-0.5 shrink-0" /> : null}
      <span><b>{x.endpoint}</b> <span className="text-mu">· {x.model}</span>: {x.t}</span>
    </div>)}
  </div>
}

const Box = ({ icon: I, t, d, children }: { icon: Ic; t: string; d?: string; children?: ReactNode }) => (
  <div className="flex min-h-14 flex-wrap items-center gap-3 py-3">
    <I size={16} className="shrink-0 text-mu" aria-hidden="true" />
    <div className="min-w-48 flex-1"><div className="text-sm">{t}</div>{d && <div className="mt-0.5 text-xs text-mu">{d}</div>}</div>
    {children}
  </div>
)

export function KeysTab() {
  const { keys, features, patch } = useS(useShallow((s) => ({ keys: s.keys, features: s.features, patch: s.patch })))
  const off = !featOn({ features }, 'shortcuts')
  const [rec, setRec] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!rec) return
    R.on = true
    const f = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation()
      if (e.key === 'Escape') { setRec(''); setErr(''); return }
      const c = combo(e); if (!c) return
      const k = c.split('+').pop()!
      if (k.length === 1 && !/Mod|Alt/.test(c)) { setErr('Add Ctrl/Cmd or Alt so the shortcut does not fire while you type.'); return }
      const dup = KEYS.find(([a]) => a !== rec && (keys[a] ?? '') === c)
      if (dup) { setErr(`${fmt(c)} is already used by "${dup[1]}".`); return }
      patch({ keys: { ...keys, [rec]: c } }); setRec(''); setErr('')
    }
    addEventListener('keydown', f, true)
    return () => { R.on = false; removeEventListener('keydown', f, true) }
  }, [rec, keys])
  if (off) return null
  return (
    <Panel id="keys">
      <Section>
        {KEYS.map(([id, label, def]) => {
          const cur = keys[id] ?? def
          return (
            <Anchor key={id} id={`key-${id}`}>
              <div className="flex min-h-11 flex-wrap items-center gap-3 py-3">
                <span className="min-w-40 flex-1 text-sm">{label}</span>
                {rec === id ? <span className="text-sm text-ac">Press the new keys…</span>
                  : <span className="flex gap-1">{cur.split('+').map((k, i) => <kbd key={i} className="rounded-md bg-hov px-1.5 py-0.5 text-xs font-medium">{fmt(k)}</kbd>)}</span>}
                <Btn v="soft" onClick={() => { setErr(''); setRec(rec === id ? '' : id) }}>{rec === id ? 'Cancel' : 'Change'}</Btn>
                <Btn sm icon={RotateCcw} title="Reset to default" disabled={cur === def} onClick={() => patch({ keys: { ...keys, [id]: def } })} />
              </div>
            </Anchor>
          )
        })}
      {err && <p className="py-2 text-sm text-er">{err}</p>}
      <div className="flex items-center justify-end py-3">
        <Anchor id="reset-all-keys"><Btn v="soft" icon={RotateCcw} onClick={() => patch({ keys: Object.fromEntries(KEYS.map(([k, , d]) => [k, d])) })}>Reset all</Btn></Anchor>
      </div>
      </Section>
    </Panel>
  )
}

function StorageBox() {
  const compactStorage = useS((s) => s.compactStorage)
  const [info, setInfo] = useState<{ localBytes: number; quota?: number; usage?: number } | null>(null)
  const [durable, setDurable] = useState<{ localBytes: number; durableBytes: number; opfs: boolean; backend: string } | null>(null)
  const [quotaFull, setQuotaFull] = useState(false)
  const [note, setNote] = useState('')
  const refresh = useCallback(() => {
    void storageUsage().then(setInfo)
    void durableUsage().then(setDurable).catch(() => {})
    try { setQuotaFull(localStorage.getItem(QUOTA_FLAG) != null) } catch { /* ignore */ }
  }, [])
  useEffect(() => {
    // Mount-only measurement plus a background compaction timer. Neither
    // depends on the chat list: compaction reads the live store when it fires,
    // so a streamed reply must not tear down and rebuild the interval.
    let live = true
    void storageUsage().then((v) => { if (live) setInfo(v) })
    void durableUsage().then((v) => { if (live) setDurable(v) }).catch(() => {})
    try { setQuotaFull(localStorage.getItem(QUOTA_FLAG) != null) } catch { /* ignore */ }
    // Background compaction every 5 min: prune the durable mirror.
    const timer = setInterval(() => {
      void compactDurable(useS.getState().chats as never).catch(() => null)
    }, 300_000)
    return () => { live = false; clearInterval(timer) }
  }, [])
  const kb = (n: number) => n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(2)} MB`
  const desc = info ? `Local store ~${kb(info.localBytes)}${durable ? ` · durable data ~${kb(durable.durableBytes)} (${durable.backend}${durable.opfs ? '+OPFS' : ''})` : ''}.` : 'Measure how much app data this browser holds.'
  return (
    <Box icon={Gauge} t="Browser storage" d={desc}>
      <Btn v="soft" onClick={refresh}>Refresh</Btn>
      <Btn v="soft" onClick={() => { setNote(compactStorage()); refresh() }}>Compact</Btn>
      <Btn v="soft" onClick={() => {
        void compactDurable(useS.getState().chats as never).then((r) => setNote(`Durable compaction: ${(r.freedChars / 1024).toFixed(1)} KB freed${r.droppedChats ? `, ${r.droppedChats} expired chats removed` : ''}.`)).catch(() => setNote('Durable compaction failed.'))
      }}>Compact durable</Btn>
      {quotaFull && <span className="basis-full text-xs text-er">The last save was interrupted or did not fit. Export a backup, then free space or check browser storage permissions.</span>}
      {note && <span className="basis-full text-xs text-mu">{note}</span>}
      <LargestChats kb={kb} />
    </Box>
  )
}

/** Per-chat storage breakdown: the five heaviest chats by serialized size,
 *  so a space emergency can be fixed chat by chat instead of by compaction. */
function LargestChats({ kb }: { kb: (n: number) => string }) {
  const [show, setShow] = useState(false)
  const sizes = useCallback(() => {
    const out: { id: string; title: string; chars: number }[] = []
    for (const c of useS.getState().chats) {
      let chars = 0
      try { chars = JSON.stringify(c.msgs ?? []).length } catch { /* unserializable attachments: skip counting this chat */ continue }
      out.push({ id: c.id, title: c.title || 'Untitled chat', chars })
    }
    return out.sort((a, b) => b.chars - a.chars).slice(0, 5)
  }, [])
  const [top, setTop] = useState(sizes)
  const del = (id: string) => {
    useS.getState().chatOp(id, 'del')
    setTop(sizes())
  }
  return (
    <div className="basis-full border-t border-bor pt-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm">Largest chats</span>
        <Btn v="soft" sm onClick={() => { if (!show) setTop(sizes()); setShow((v) => !v) }} aria-expanded={show}>{show ? 'Hide' : 'Show'}</Btn>
      </div>
      {show && (
        <div className="mt-2 space-y-1">
          {top.length ? top.map((c) => (
            <div key={c.id} className="flex items-center gap-2 rounded-lg bg-surf px-2 py-1 text-xs">
              <span className="min-w-0 flex-1 truncate text-tx" title={c.title}>{c.title}</span>
              <span className="shrink-0 text-mu">~{kb(c.chars)}</span>
              <button onClick={() => del(c.id)} title="Delete chat permanently" aria-label={`Permanently delete ${c.title}`} className="grid size-5 shrink-0 place-items-center rounded-sm text-mu hover:text-er"><Trash2 size={12} /></button>
            </div>
          )) : <span className="text-xs text-mu">No chats stored.</span>}
        </div>
      )}
    </div>
  )
}

/* ---- local backups ---- */
function LocalBackups({ onRestore }: { onRestore: (j: Record<string, any>) => void }) {
  const [auto, setAuto] = useState(getAutoBackup)
  const [items, setItems] = useState<BackupMeta[]>([])
  const [last, setLast] = useState(getLastBackup)
  const [lastError, setLastError] = useState(getLastBackupError)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(() => {
    void listLocalBackups().then((v) => setItems(v)).catch(() => setItems([]))
    setLast(getLastBackup())
    setLastError(getLastBackupError())
  }, [])
  useEffect(() => { refresh() }, [refresh])
  const kb = (n: number) => n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(2)} MB`
  const make = async () => {
    setBusy(true); setNote('')
    const r = await runLocalBackup(true)
    setBusy(false)
    setNote(r.ok ? `Backed up ${new Date(r.meta!.at).toLocaleString()}.` : `Backup failed: ${r.error ?? 'unknown error'}`)
    refresh()
  }
  const restore = async (id: string) => {
    setNote('')
    const raw = await readLocalBackup(id)
    if (!raw) { setNote('That local backup could not be read.'); return }
    try { onRestore(JSON.parse(raw)) } catch { setNote('That local backup is not valid JSON.') }
  }
  const download = async (id: string) => {
    const raw = await readLocalBackup(id)
    if (!raw) return
    dl(`chat-backup-${new Date(Number(id.split('-').pop()) || Date.now()).toISOString().slice(0, 10)}.json`, raw, 'application/json')
  }
  return (
    <div className="space-y-1 py-1">
      <div className="divide-y divide-bor">
        <SettingRow label={<span className="flex flex-wrap items-center gap-2"><DatabaseBackup size={16} className="shrink-0 text-mu" />Local backups<span className="text-xs text-mu">{items.length ? `${items.length} saved` : 'No backups yet'}{last ? ` · last backup ${new Date(last).toLocaleString()}` : ''}</span></span>}>
          <Btn v="soft" icon={RefreshCw} onClick={refresh}>Refresh</Btn>
          <Btn v="solid" icon={DatabaseBackup} disabled={busy} onClick={() => void make()}>{busy ? 'Backing up…' : 'Back up now'}</Btn>
        </SettingRow>
        <SettingRow label="Daily automatic backup">
          <Toggle on={auto} set={(v) => { setAuto(v); setAutoBackup(v) }} label="Daily automatic backup" />
        </SettingRow>
      </div>
      {lastError && !note && (
        <p role="status" className="rounded-lg bg-er/10 px-3 py-2 text-xs text-er">
          The last automatic backup failed at {new Date(lastError.at).toLocaleString()}: {lastError.error} It will retry in about 15 minutes while the app is open.
        </p>
      )}
      {note && <p className="py-2 text-sm text-mu">{note}</p>}
      {items.length ? (
        <div className="space-y-1.5">
          {items.map((b) => (
            <div key={b.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-bg px-2.5 py-2 text-xs">
              <CalendarDays size={13} className="shrink-0 text-ac" />
              <span className="min-w-0 flex-1 truncate">{new Date(b.at).toLocaleString()} <span className="text-mu">· {kb(b.bytes)}</span></span>
              <button type="button" onClick={() => void restore(b.id)} title="Load this backup into the import dialog" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-mu hover:bg-hov hover:text-tx"><ArchiveRestore size={13} />Restore</button>
              <button type="button" onClick={() => void download(b.id)} title="Download this backup" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-mu hover:bg-hov hover:text-tx"><Download size={13} />Download</button>
              <button type="button" onClick={() => { void deleteLocalBackup(b.id).then(refresh) }} title="Delete this backup" className="grid size-6 place-items-center rounded-md text-mu hover:bg-hov hover:text-er"><Trash2 size={13} /></button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/* ---- visible sync conflicts ---- */
function ConflictsBox() {
  const [items, setItems] = useState<SyncConflict[]>(readSyncConflicts)
  const [note, setNote] = useState('')
  const refresh = () => setItems(readSyncConflicts())
  const restore = (c: SyncConflict, side: 'local' | 'remote') => {
    const chat = conflictChat(c, side)
    if (!chat) { setNote('That side of the conflict could not be restored.'); return }
    const st = useS.getState()
    const exists = st.chats.some((x) => x.id === (chat as { id: string }).id)
    const chats = exists ? st.chats.map((x) => (x.id === (chat as { id: string }).id ? chat as never : x)) : [chat as never, ...st.chats]
    st.patch({ chats, chat: (chat as { id: string }).id })
    setItems(dismissSyncConflict(c.id))
    setNote(`Restored the ${side} version of “${c.title}”.`)
  }
  if (!items.length) return null
  return (
    <div className="space-y-2 rounded-xl border border-er/30 bg-er/5 p-4">
      <div className="flex items-center gap-2 text-sm font-medium"><GitMerge size={16} className="text-er" />Sync conflicts <span className="text-xs font-normal text-mu">{items.length}</span></div>

      {items.map((c) => (
        <div key={c.id} className="space-y-2 rounded-lg bg-bg p-2.5 text-xs">
          <div className="font-medium">{c.title}</div>
          <div className="grid gap-2 sm:grid-cols-2">
            {(['local', 'remote'] as const).map((side) => (
              <div key={side} className="space-y-1 rounded-md bg-surf p-2">
                <div className="flex items-center justify-between gap-2"><span className="font-medium capitalize">{side === 'local' ? 'This device' : 'Other device'}</span><span className="text-mu">{c[side].msgs} messages</span></div>
                <p className="line-clamp-3 text-mu">{c[side].last || 'No visible text'}</p>
                <Btn v="soft" compact onClick={() => restore(c, side)}>Restore this side</Btn>
              </div>
            ))}
          </div>
        </div>
      ))}
      {note && <p className="text-xs text-mu">{note}</p>}
      <div className="flex gap-2"><button type="button" onClick={() => { clearSyncConflicts(); refresh() }} className="text-xs text-mu hover:text-tx">Dismiss all</button></div>
    </div>
  )
}

export function DataTab() {
  /* A data export can carry credentials (endpoint keys and headers, MCP env,
     search keys, sandbox keys). While the vault is locked they could be neither
     sealed nor written, so the import is refused rather than half-applied and
     erased on the next reload. */
  const locked = useVaultLocked()
  /* The export payload needs the whole store, but only at click time: this
     reads it from the live state instead of subscribing to it, so the tab only
     re-renders when the feature switches or the chat count change. */
  const { features, chatCount, patch } = useS(useShallow((s) => ({ features: s.features, chatCount: s.chats.length, patch: s.patch })))
  const [withKeys, setWithKeys] = useState(false)
  const catFeature: Record<string, FeatureId> = { prompts: 'prompts', pls: 'playlists', cmds: 'commands', skills: 'skills', memory: 'memory', keys: 'shortcuts', tools: 'tools', widgets: 'widgets', stats: 'stats' }
  const categories = ([['eps', 'Endpoints'], ['prompts', 'Chat prompts'], ['pls', 'Playlists'], ['cmds', 'Commands'], ['skills', 'Skills'], ['memory', 'Memory'], ['keys', 'Shortcuts'], ['appearance', 'Appearance'], ['features', 'Features'], ['tools', 'Tools'], ['tuning', 'Model tuning'], ['widgets', 'Widget settings'], ['stats', 'Usage stats'], ['chats', 'Chat history']] as [string, string][]).filter(([id]) => !catFeature[id] || featOn({ features }, catFeature[id])) as unknown as [['eps', 'Endpoints'], ['prompts', 'Chat prompts'], ['pls', 'Playlists'], ['cmds', 'Commands'], ['skills', 'Skills'], ['memory', 'Memory'], ['keys', 'Shortcuts'], ['appearance', 'Appearance'], ['features', 'Features'], ['tools', 'Tools'], ['tuning', 'Model tuning'], ['widgets', 'Widget settings'], ['stats', 'Usage stats'], ['chats', 'Chat history']]
  type Category = typeof categories[number][0]
  const allOn = { eps: true, prompts: true, pls: true, cmds: true, skills: true, memory: true, keys: true, appearance: true, features: true, tools: true, tuning: true, widgets: true, stats: true, chats: true }
  const allOff = { eps: false, prompts: false, pls: false, cmds: false, skills: false, memory: false, keys: false, appearance: false, features: false, tools: false, tuning: false, widgets: false, stats: false, chats: false }
  const [exports, setExports] = useState<Record<Category, boolean>>({ ...allOn })
  const [fileData, setFileData] = useState<Record<string, any> | null>(null)
  const [imports, setImports] = useState<Record<Category, boolean>>({ ...allOff })
  const [available, setAvailable] = useState<Record<Category, boolean>>({ ...allOff })
  const [merge, setMerge] = useState(true)
  const [cf, setCf] = useState(0)
  const [msg, setMsg] = useState('')
  // Export password: empty exports plain JSON, non-empty encrypts the file.
  const [expPw, setExpPw] = useState('')
  const [expMsg, setExpMsg] = useState('')
  // Optional active-date window for chat history exports.
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  // A chosen file that is password-encrypted, awaiting its password before it
  // can be parsed and offered for import.
  const [pendingEnc, setPendingEnc] = useState<{ text: string } | null>(null)
  const [impPw, setImpPw] = useState('')
  const [impErr, setImpErr] = useState('')
  useEffect(() => {
    const f = (e: Event) => {
      const j = (e as CustomEvent).detail
      if (!j || typeof j !== 'object') return
      try {
        // Read live features: the listener is mounted once, so a render-time
        // category list can be stale after a feature toggle.
        const live = useS.getState().features
        const has = detectAvailableCategories(j, THEMES)
        setAvailable(has)
        setImports(Object.fromEntries((Object.keys(allOn) as Category[]).map((id) => [id, (!catFeature[id] || featOn({ features: live }, catFeature[id])) && (has as Record<string, boolean>)[id]]) ) as Record<Category, boolean>)
        setFileData(j)
        setMerge(true)
        setMsg('')
      } catch { setMsg('Import failed: that file is not a valid data export.') }
    }
    window.addEventListener('byok:import-backup', f)
    return () => window.removeEventListener('byok:import-backup', f)
  }, [])
  const exp = async () => {
    const live = useS.getState()
    const chats = exports.chats ? chatsInDateRange(live.chats, fromDate || undefined, toDate || undefined) : live.chats
    const data = buildExportPayload({ ...(live as unknown as Parameters<typeof buildExportPayload>[0]), chats }, exports, withKeys, normSkills, normSearch)
    const json = JSON.stringify(data, null, 1)
    if (!expPw) { dl('chat-config.json', json, 'application/json'); return }
    setExpMsg('Encrypting…')
    try {
      const enc = await encryptBackup(json, expPw)
      dl('chat-config.encrypted.json', enc, 'application/json')
      setExpMsg('Exported an encrypted data file. Import it with the same password.')
    } catch (e) { setExpMsg(`Export failed: ${(e as Error).message}`) }
  }
  const loadParsed = (j: Record<string, any>) => {
    const has = detectAvailableCategories(j, THEMES)
    setAvailable(has)
    setImports(Object.fromEntries(categories.map(([id]) => [id, has[id]])) as Record<Category, boolean>)
    setFileData(j)
    setMerge(true)
    setMsg('')
  }
  /* Restoring a local snapshot opens the same review dialog as importing a
   * file, but defaults to Replace so it actually rolls back instead of merging
   * today's data into yesterday's copy. */
  const restoreParsed = (j: Record<string, any>) => {
    loadParsed(j)
    setMerge(false)
  }
  const chooseFile = async (f?: File) => {
    if (!f) return
    // A data export is a few hundred KB at most. Refuse giant files
    // up front instead of freezing the tab on a multi-megabyte JSON.parse.
    if (f.size > 5 * 1024 * 1024) { setMsg('Import failed: that file is over 5 MB and is not a data export.'); return }
    try {
      const text = await f.text()
      // An encrypted file cannot be parsed until its password is supplied.
      if (isEncryptedBackup(text)) { setPendingEnc({ text }); setImpPw(''); setImpErr(''); return }
      const j = JSON.parse(text)
      if (!j || typeof j !== 'object') throw 0
      loadParsed(j)
    } catch { setMsg('Import failed: that file is not a valid data export.') }
  }
  const decryptAndLoad = async () => {
    if (!pendingEnc) return
    try {
      const j = JSON.parse(await decryptBackup(pendingEnc.text, impPw))
      if (!j || typeof j !== 'object') throw 0
      setPendingEnc(null); setImpPw(''); setImpErr('')
      loadParsed(j)
    } catch (e) { setImpErr((e as Error).message) }
  }
  const imp = () => {
    if (!fileData) return
    if (vaultLocked()) {
      setMsg('Unlock the key vault before importing. Imported data can contain credentials, and a credential received while the vault is locked would not be saved.')
      return
    }
    try {
      const j = fileData
      const fix = (k: Kind) => (Array.isArray(j[k]) ? j[k] : []).filter((y: any) => y && typeof y.id === 'string').map((y: any) => ({ ...BLANK[k](), ...y }))
      const m = (k: Kind, a: any[]) => { const b = fix(k); return merge ? [...a.filter((x) => !b.some((y: any) => y.id === x.id)), ...b] : b }
      // Only known tool ids are accepted; hidden runtime capabilities (e.g. use_skill) are never stored.
      const toolIds = new Set(TOOLS.map(([name]) => name))
      const cleanBools = (v: unknown): Record<string, boolean> => (v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, val]) => typeof val === 'boolean')) as Record<string, boolean> : {})
      const cleanTools = (v: unknown): Record<string, boolean> => (v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k, val]) => toolIds.has(k) && typeof val === 'boolean')) as Record<string, boolean> : {})
      const cleanStrings = (v: unknown): Record<string, string> => (v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, val]) => typeof val === 'string')) as Record<string, string> : {})
      const cleanFeatures = (v: unknown): Record<string, boolean> => (v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k, val]) => Object.hasOwn(DEFAULT_FEATURES, k) && typeof val === 'boolean')) as Record<string, boolean> : {})
      // Widget settings are spread into state: accept only known keys with the
      // right primitive types, and only shortcut ids that actually exist.
      const cleanWidgetPrefs = (v: unknown): Record<string, any> => {
        if (!v || typeof v !== 'object') return {}
        const w = v as Record<string, unknown>
        const out: Record<string, any> = {}
        for (const k of ['usageGroup', 'usageMode', 'usageFormat', 'usagePeriod', 'timeUnit', 'usageFrom', 'usageTo']) if (typeof w[k] === 'string') out[k] = w[k]
        for (const k of ['usageTotal', 'lastSpeed', 'showDisabledEndpoints', 'hideDoneTodos']) if (typeof w[k] === 'boolean') out[k] = w[k]
        for (const k of ['contextLimit', 'scratchRows', 'snippetLimit', 'costDecimals', 'charsPerToken']) if (Number.isFinite(Number(w[k]))) out[k] = Number(w[k])
        for (const k of ['widgetOrder', 'shortcuts']) if (Array.isArray(w[k])) out[k] = (w[k] as unknown[]).filter((x): x is string => typeof x === 'string' && (k !== 'shortcuts' || KEYS.some(([id]) => id === x)))
        return out
      }
      const importedChats = Array.isArray(j.chats) ? j.chats
        .filter((c: any) => c && typeof c.id === 'string' && typeof c.title === 'string' && Array.isArray(c.msgs))
        .map((c: any) => ({ ...c, msgs: c.msgs.filter((m: any) => m && typeof m.id === 'string' && typeof m.t === 'string') })) : []
      useS.setState((st) => {
        // Projects were renamed from folders; legacy config exports still
        // carry `folders`, so accept both keys here.
        const importedProjects = (Array.isArray(j.projects) ? j.projects : Array.isArray(j.folders) ? j.folders : []).filter((f: any) => f && typeof f.id === 'string' && typeof f.name === 'string')

        const projects = !imports.chats ? st.projects : merge ? [...st.projects.filter((f) => !importedProjects.some((x: any) => x.id === f.id)), ...importedProjects] : importedProjects
        const chats = !imports.chats ? st.chats : merge ? [...st.chats.filter((c) => !importedChats.some((x: any) => x.id === c.id)), ...importedChats] : importedChats
        const validSel = j.sel && typeof j.sel === 'object' && (j.sel.k === 'ep' || j.sel.k === 'pl') && typeof j.sel.id === 'string'
          ? { k: j.sel.k, id: j.sel.id, ...(typeof j.sel.model === 'string' && j.sel.model ? { model: j.sel.model } : {}) } : null
        const validFavs = Array.isArray(j.favs) ? j.favs.filter((x: unknown): x is string => typeof x === 'string' && x.includes('::')) : []
        const validMemories = Array.isArray(j.memories) ? j.memories.filter((x: any) => x && typeof x.id === 'string' && typeof x.text === 'string').map((x: any) => ({ id: x.id, text: String(x.text).slice(0, 500), category: typeof x.category === 'string' ? x.category.slice(0, 60) || 'General' : 'General', createdAt: typeof x.createdAt === 'number' ? x.createdAt : Date.now(), updatedAt: typeof x.updatedAt === 'number' ? x.updatedAt : Date.now() })) : []
        const validTodos = Array.isArray(j.todos) ? j.todos.filter((x: any) => x && typeof x.id === 'string' && typeof x.t === 'string').map((x: any) => ({ id: x.id, t: String(x.t).slice(0, 500), done: x.done === true })) : []
        return {
        ...(imports.eps ? { eps: (() => { const incoming = m('eps', st.eps) as Ep[]; const list = merge ? keepLocalCredentials(st as unknown as Record<string, unknown>, { eps: incoming }).eps as Ep[] : incoming; return list.map((e: Ep) => ({ ...e, models: Array.isArray(e.models) ? e.models.filter((x: unknown) => typeof x === 'string') : [] })) })(), ...(validSel ? { sel: validSel } : {}), ...(Array.isArray(j.favs) ? { favs: merge ? [...new Set([...st.favs, ...validFavs])] : validFavs } : {}) } : {}),
        ...(imports.prompts ? { ...(j.globalPrompt && typeof j.globalPrompt === 'object' ? { globalPrompt: normGlobalPrompt(j.globalPrompt) } : {}), ...(Array.isArray(j.qualities) ? { qualities: normQualityList(j.qualities) } : {}) } : {}),
        ...(imports.pls ? { pls: m('pls', st.pls) } : {}), ...(imports.cmds ? { cmds: m('cmds', st.cmds) } : {}),
        ...(imports.skills && Array.isArray(j.skills) ? { skills: normSkills(merge ? [...(st as any).skills ?? [], ...j.skills] : j.skills).skills } : {}),
        ...(imports.memory ? { ...(Array.isArray(j.memories) ? { memories: merge ? [...st.memories.filter((x) => !validMemories.some((y: any) => y.id === x.id)), ...validMemories] : validMemories } : {}), ...(j.memoryPrefs && typeof j.memoryPrefs === 'object' ? { memoryPrefs: { ...st.memoryPrefs, ...(merge ? {} : { enabled: false, intent: 'balanced', recall: 'contextual', method: 'local', classifierEp: '', classifierModel: '', tempChats: true }), ...Object.fromEntries(Object.entries(j.memoryPrefs).filter(([k]) => ['enabled', 'intent', 'recall', 'method', 'classifierEp', 'classifierModel', 'tempChats'].includes(k))) } } : {}) } : {}),
        ...(imports.keys ? { keys: merge ? { ...st.keys, ...cleanStrings(j.keys) } : Object.fromEntries(Object.entries(cleanStrings(j.keys)).filter(([k]) => KEYS.some(([id]) => id === k))) } : {}),
        ...(imports.appearance ? { ...(j.themeMode === 'dark' || j.themeMode === 'light' || j.themeMode === 'system' ? { themeMode: j.themeMode } : {}), ...(Object.hasOwn(THEMES, j.themeDark) ? { themeDark: j.themeDark } : {}), ...(Object.hasOwn(THEMES, j.themeLight) ? { themeLight: j.themeLight } : {}), ...(j.customDarkColors && typeof j.customDarkColors === 'object' ? { customDarkColors: merge ? { ...st.customDarkColors, ...j.customDarkColors } : j.customDarkColors } : {}), ...(j.customLightColors && typeof j.customLightColors === 'object' ? { customLightColors: merge ? { ...st.customLightColors, ...j.customLightColors } : j.customLightColors } : {}), ...(j.customDarkTheme && typeof j.customDarkTheme === 'object' ? { customDarkTheme: normCustomTheme(merge ? { ...st.customDarkTheme, ...j.customDarkTheme } : j.customDarkTheme, st.customDarkTheme) } : {}), ...(j.customLightTheme && typeof j.customLightTheme === 'object' ? { customLightTheme: normCustomTheme(merge ? { ...st.customLightTheme, ...j.customLightTheme } : j.customLightTheme, st.customLightTheme) } : {}), ...(Object.hasOwn(THEMES, j.theme) ? themePatch(st, j.theme) : {}), ...(j.customColors && typeof j.customColors === 'object' ? { customDarkColors: merge ? { ...st.customDarkColors, ...j.customColors } : j.customColors } : {}), ...(j.prefs && typeof j.prefs === 'object' ? { prefs: withoutRetiredPrefs(merge ? { ...st.prefs, ...j.prefs } : { ...DEFAULT_PREFS, ...j.prefs }) } : {}) } : {}),
        ...(imports.features ? { ...(j.features && typeof j.features === 'object' ? { features: merge ? { ...st.features, ...cleanFeatures(j.features) } : { ...DEFAULT_FEATURES, ...cleanFeatures(j.features) } } : {}), ...(j.libraryShow && typeof j.libraryShow === 'object' ? { libraryShow: merge ? { ...st.libraryShow, ...j.libraryShow } : j.libraryShow } : {}), ...(Array.isArray(j.featureOrder) ? { featureOrder: normFeatureOrder(merge ? [...st.featureOrder ?? [], ...j.featureOrder] : j.featureOrder) } : {}), ...(j.advanced && typeof j.advanced === 'object' ? { advanced: normAdvanced(merge ? { ...st.advanced, ...j.advanced } : j.advanced) } : {}) } : {}),
        ...(imports.tools ? { tools: merge ? { ...st.tools, ...cleanTools(j.tools) } : { ...DEFAULT_TOOLS, ...cleanTools(j.tools) }, ...(j.toolMode ? { toolMode: normToolMode(j.toolMode) } : {}), ...(j.toolApproval && typeof j.toolApproval === 'object' ? { toolApproval: merge ? { ...st.toolApproval, ...normToolApproval(j.toolApproval) } : { ...DEFAULT_TOOL_APPROVAL, ...normToolApproval(j.toolApproval) } } : {}), ...(Array.isArray(j.mcps) ? (() => { const incoming = normMcpServers(j.mcps); const list = merge ? [...st.mcps.filter((x) => !incoming.some((y) => y.id === x.id)), ...incoming] : incoming; return { mcps: merge ? keepLocalCredentials(st as unknown as Record<string, unknown>, { mcps: list }).mcps as typeof st.mcps : list } })() : {}), ...(j.imageGen && typeof j.imageGen === 'object' ? { imageGen: normImageGen(merge ? { ...st.imageGen, ...j.imageGen } : j.imageGen) } : {}), ...(j.codeRun && typeof j.codeRun === 'object' ? { codeRun: (() => { const incoming = normCodeRun(merge ? { ...st.codeRun, ...j.codeRun } : j.codeRun); return merge ? keepLocalCredentials(st as unknown as Record<string, unknown>, { codeRun: incoming }).codeRun as typeof st.codeRun : incoming })() } : {}), ...(j.search && typeof j.search === 'object' ? { search: mergeImportedSearch(normSearch((st as any).search), normSearch(j.search)) } : {}) } : {}),
        ...(imports.tuning ? { ...(j.params && typeof j.params === 'object' ? { params: { ...(merge ? st.params : DEFAULT_PARAMS), ...Object.fromEntries(Object.entries(j.params).filter(([k]) => ['def', 'temp', 'topp', 'max', 'maxToolRounds', 'highToolsUnlocked'].includes(k))) } } : {}), ...(j.effort && typeof j.effort === 'object' ? { effort: merge ? { ...st.effort, ...cleanStrings(j.effort) } : cleanStrings(j.effort) } : {}), ...(j.workspacePrefs && typeof j.workspacePrefs === 'object' ? (() => { const w = j.workspacePrefs as Record<string, unknown>; const clean: Record<string, any> = {}; if (typeof w.defaultView === 'string') clean.defaultView = w.defaultView; if (typeof w.autoOpen === 'boolean') clean.autoOpen = w.autoOpen; if (typeof w.autoFollow === 'boolean') clean.autoFollow = w.autoFollow; return { workspacePrefs: { ...(merge ? st.workspacePrefs : { defaultView: 'latest', autoOpen: true, autoFollow: true }), ...clean } } })() : {}), ...(j.docPrefs && typeof j.docPrefs === 'object' ? { docPrefs: normDocs(merge ? { ...st.docPrefs, ...j.docPrefs } : j.docPrefs) } : {}), ...(j.voicePrefs && typeof j.voicePrefs === 'object' ? { voicePrefs: normVoice(merge ? { ...st.voicePrefs, ...j.voicePrefs } : j.voicePrefs) } : {}) } : {}),
        ...(imports.widgets ? { widgets: merge ? { ...st.widgets, ...cleanBools(j.widgets) } : cleanBools(j.widgets), widgetPrefs: j.widgetPrefs ? { ...(merge ? st.widgetPrefs : { ...DEFAULT_WIDGET_PREFS, widgetOrder: [...DEFAULT_WIDGET_PREFS.widgetOrder], shortcuts: [...DEFAULT_WIDGET_PREFS.shortcuts] }), ...cleanWidgetPrefs(j.widgetPrefs) } : st.widgetPrefs } : {}),
        ...(imports.stats && j.stats && typeof j.stats === 'object' ? { stats: merge ? { ...st.stats, ...j.stats } : j.stats } : {}),
        ...(imports.stats && j.routeStats && typeof j.routeStats === 'object' && !Array.isArray(j.routeStats) ? { routeStats: merge ? { ...st.routeStats, ...j.routeStats } : j.routeStats } : {}),
        ...(imports.chats ? { chats, projects, chat: chats.some((c) => c.id === st.chat) ? st.chat : chats[0]?.id ?? '', ...(Array.isArray(j.todos) ? { todos: merge ? [...st.todos.filter((x) => !validTodos.some((y: any) => y.id === x.id)), ...validTodos] : validTodos } : {}), ...(Array.isArray(j.snips) ? { snips: merge ? [...st.snips, ...j.snips.filter((x: any) => typeof x === 'string')] : j.snips.filter((x: any) => typeof x === 'string') } : {}), ...(typeof j.pad === 'string' ? { pad: merge && st.pad ? st.pad : j.pad } : {}) } : {}),
      }})
      if (imports.chats && importedChats.length) void persistImportedAttachmentBytes(importedChats).catch(() => {})
      setFileData(null)
      setMsg(merge ? 'Imported the selected data and merged it with existing settings.' : 'Imported the selected data and replaced those settings.')
    } catch { setMsg('Import failed: that file is not a valid data export.') }
  }
  return (
    <Panel id="data">
      <Section title="Transfer and backups">
      {DEVICE_SYNC_ENABLED && <Anchor id="device-sync"><SyncBox /></Anchor>}
      {DEVICE_SYNC_ENABLED && <Anchor id="sync-conflicts"><ConflictsBox /></Anchor>}
      <Anchor id="local-backups"><LocalBackups onRestore={restoreParsed} /></Anchor>
      <Anchor id="export">
      <Box icon={Download} t="Export data">
        <Btn v="soft" onClick={() => { setExpMsg(''); setCf(3) }}>Export</Btn>
        {expMsg && <span className="basis-full text-xs text-mu">{expMsg}</span>}
      </Box>
      </Anchor>
      <Anchor id="import">
      <Box icon={Upload} t="Import data">
        <label className="inline-flex h-9 cursor-pointer items-center rounded-lg bg-hov px-3 text-sm font-medium hover:opacity-80">
          <input type="file" accept=".json,application/json" hidden onChange={(e) => { chooseFile(e.target.files?.[0]); e.target.value = '' }} />Choose file
        </label>
        {msg && <span className="basis-full text-xs text-mu">{msg}</span>}
      </Box>
      </Anchor>
      </Section>
      <Section title="Storage">
      <Anchor id="browser-storage"><StorageBox /></Anchor>
      </Section>
      <Section title="Danger zone">
      <Anchor id="chat-history">
      <Box icon={FileText} t="Chat history">
        <Btn v="danger" disabled={!chatCount} onClick={() => setCf(1)}>Delete all</Btn>
      </Box>
      </Anchor>
      <Anchor id="erase-everything">
      <Box icon={Trash2} t="Erase everything">
        <Btn v="danger" onClick={() => setCf(2)}>Erase</Btn>
      </Box>
      </Anchor>
      </Section>
      {cf === 1 && <Confirm title="Delete all chats?" text="Every saved chat is removed. Stats and settings are kept." ok="Delete all" close={() => setCf(0)} run={() => patch({ chats: [], chat: '' })} />}
      {cf === 2 && <Confirm title="Erase everything?" text="Endpoints, API keys, prompts, playlists, commands, skills, memories, chats, stats and all other settings are removed from this browser. This cannot be undone." ok="Erase" close={() => setCf(0)} run={() => { void (async () => {
        // Cancel queued writes first: a pending persist flush or durable
        // mirror would otherwise recreate what we are about to delete.
        try { await useS.persist.clearStorage() } catch { /* the sweep below still clears it */ }
        await beginDurableErase()
        await durableEraseAll().catch(() => {})
        // Remove every local app row, not only the store main record and chat
        // shards: the usage ledger, sync conflicts, vault record, sync/backup
        // flags and discovery cache live under their own keys.
        eraseLocalAppStorage()
        location.reload()
      })() }} />}
      {cf === 3 && <Dialog title="Export data" close={() => setCf(0)} width="xl" footer={<><Btn v="soft" onClick={() => setCf(0)}>Cancel</Btn><Btn v="solid" icon={Download} onClick={() => { void exp(); setCf(0) }}>Export</Btn></>}>
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-surf p-3 sm:grid-cols-3">{categories.map(([id, label]) => <Checkbox key={id} checked={exports[id]} set={(checked) => setExports({ ...exports, [id]: checked })} label={label} />)}</div>
        {exports.eps && <div className="rounded-xl bg-surf p-3"><Checkbox checked={withKeys} set={setWithKeys} label="Include API keys" /></div>}
        {exports.chats && (
          <div className="space-y-1.5 rounded-xl bg-surf p-3">
            <div className="text-xs font-medium">Only chats active between (optional)</div>
            <div className="flex items-center gap-2">
              <Input type="date" aria-label="Export chats from date" value={fromDate} set={setFromDate} tone="bg" className="flex-1" />
              <span className="text-xs text-mu">to</span>
              <Input type="date" aria-label="Export chats to date" value={toDate} set={setToDate} tone="bg" className="flex-1" />
            </div>
          </div>
        )}
        <div className="space-y-1.5 rounded-xl bg-surf p-3">
          <Input type="password" value={expPw} set={setExpPw} placeholder="Password (optional)" />

        </div>
      </Dialog>}
      {pendingEnc && <Dialog title="Encrypted file" close={() => setPendingEnc(null)} width="sm" footer={<><Btn v="soft" onClick={() => setPendingEnc(null)}>Cancel</Btn><Btn v="solid" disabled={!impPw} onClick={() => void decryptAndLoad()}>Decrypt</Btn></>}>
        <Input type="password" value={impPw} set={setImpPw} placeholder="File password" />
        {impErr && <p className="text-sm text-er">{impErr}</p>}
      </Dialog>}
      {fileData && <Dialog title="Import data" close={() => setFileData(null)} width="xl" footer={<><Btn v="soft" onClick={() => setFileData(null)}>Cancel</Btn><Btn v="solid" icon={Upload} onClick={imp} disabled={!Object.values(imports).some(Boolean) || locked} title={locked ? 'Unlock the key vault first' : undefined}>Import</Btn></>}>
        {locked && <p role="status" className="rounded-xl border border-bor bg-surf p-3 text-sm text-mu">The key vault is locked. Unlock it under Endpoints → Key vault before importing: an imported export can contain credentials, and they cannot be saved while it is locked.</p>}
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-surf p-3 sm:grid-cols-3">{categories.map(([id, label]) => <Checkbox key={id} checked={imports[id]} disabled={!available[id] || locked} set={(checked) => setImports({ ...imports, [id]: checked })} label={label} />)}</div>
        <div className="rounded-xl bg-surf p-3"><Checkbox checked={merge} set={setMerge} label="Merge with existing data" /></div>
      </Dialog>}
    </Panel>
  )
}
