import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Plus, Trash2, ArrowUp, ArrowDown, ChevronLeft, ChevronRight, Eye, EyeOff, Play, ShieldCheck, Check, CircleCheck, CircleX, Cpu, Route, GripVertical, Server, ListMusic, ScrollText, Terminal, TrendingUp, Search, Pencil, Database, Lock, LockOpen, Star, TriangleAlert } from 'lucide-react'
import { discoveredModelPatch, modelListEdit, priceText, tierAllowed } from '../models'
import { useS, useSConfig, PRE, BLANK, normSearch, modelsOf, modelNameOf, helperRef, helperPlRef, helperFlowModelsOf, isPlaylistRef, splitHelperRef, favRef, toggleFavRef, MODEL_TIERS, HELPER_TASKS, HELPER_REQUIRED, helperAutoEffort, type HelperTask, type ModelPrice } from '../store'
import { stream } from '../engine'
import { TestRow, TestAllEndpoints } from './Extra'
import { Btn, Field, Input, Area, Sel, SearchInput, SearchSelect, Toggle, Seg, Checkbox, Radio, Dialog, Chip, cx, type Ic } from './ui'
import { Card, SortableCards, Acts, helperEffortLabel, helperEffortRank } from './settingsPrimitives'
import { Anchor, Panel, Section, SettingRow } from './settingsPrimitives'
import { SortableList } from './dnd'
import { fetchModelCatalogCached, clearCatalogCache, prefetchModelCatalog, fetchModelProviders, filterCatalogByEndpoint, prioritizeProviderRows, discoverEndpointModels, clearModelDiscoveryCache, type CatalogEntry, type CatalogProvider, type CatalogSource } from '../catalog'
import { resolveProvider } from '../providerRegistry'
import { clearProviderDiscoveryCache } from '../providerAdapter'
import { apiCompanyOf, apiUrlFor } from '../endpointUrl'
import { parseCurlCommand, type CurlProvider } from '../curlImport'
import { ENDPOINT_AUTH_OPTIONS, endpointAuthOf, headerBlockOf, type EndpointAuth } from '../endpointAuth'
import { providerFetch } from '../net'
import { VAULT_MIN_PASSPHRASE, vaultOptions } from '../storage/keyVault'
import { changeVaultSecurity, disableVault, enableVault, lockVault, unlockVault, useVaultLocked, vaultLocked, vaultStatus } from '../storage/vaultRuntime'
import { normalizeVaultOptions, vaultCostLabel, vaultOptionsSummary, vaultWorkUnits, VAULT_OPTION_LIMITS, type VaultCipher, type VaultHash, type VaultOptions } from '../storage/vaultKdf'


/* Work factors for the vault's passphrase seal (`storage/vaultKdf.ts`).
 *
 * The controls are the four things a reader can actually change: the hash, the
 * iteration count, how many parallel lanes stretch the passphrase, how much
 * memory the extra fold touches, and the cipher. Post-quantum pins the widest
 * pair (SHA-512 + AES-256) and is recorded in the authenticated header.
 *
 * Nothing typed here reaches the KDF raw: the iteration and memory fields keep
 * a draft string while editing (so a half-typed "1" is not snapped to 100,000
 * under the cursor) and `normalizeVaultOptions` clamps every value on blur and
 * again when the settings are applied. The total-work budget is shown as a
 * cost word so a reader can see what they are asking the device to do. */
function VaultSecurity({ options, setOptions, locked = false, onApply, busy }: {
  options: VaultOptions
  setOptions: (next: VaultOptions) => void
  /** Show what is stored, with no controls: a new envelope needs the
   *  passphrase, so an edit here could only be lost. */
  locked?: boolean
  onApply?: () => void
  /** A seal is running: no editor, and no summary that claims a setting saved. */
  busy: boolean
}) {
  const [open, setOpen] = useState(false)
  const [iterText, setIterText] = useState(String(options.iterations))
  const [memText, setMemText] = useState(String(options.memoryMiB))
  /* A pinned option (post-quantum) or a change of lanes can move the values
   * under the text fields; mirror the normalized result when that happens. */
  const show = (next: VaultOptions) => {
    setOptions(next)
    setIterText(String(next.iterations))
    setMemText(String(next.memoryMiB))
  }
  const commit = (raw: string, field: 'iterations' | 'memoryMiB') => {
    const n = raw.trim() === '' ? options[field] : Number(raw)
    show(normalizeVaultOptions({ ...options, [field]: n }))
  }
  function setField<K extends keyof VaultOptions>(key: K, value: VaultOptions[K]) {
    show(normalizeVaultOptions({ ...options, [key]: value }))
  }
  const summary = vaultOptionsSummary(options)
  if (locked) {
    return (
      <div className="space-y-2 border-t border-bor/55 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium">Security</span>
          <Chip>{vaultCostLabel(options)}</Chip>
        </div>
        <p className="text-xs text-mu">{summary}</p>
        <p className="text-xs text-mu">Unlock the vault to change these.</p>
      </div>
    )
  }
  return (
    <div className="space-y-2 border-t border-bor/55 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">Security</span>
        <div className="flex items-center gap-2">
          <Chip>{vaultCostLabel(options)}</Chip>
          <Btn v="link" className="text-xs" disabled={busy} onClick={() => setOpen((v) => !v)} aria-expanded={open}>{open ? 'Hide options' : 'Customize'}</Btn>
        </div>
      </div>
      <p className="text-xs text-mu">{busy ? 'Applying the new settings…' : summary}</p>
      {open && !busy && (
        <div className="space-y-2 pt-1">
          <fieldset disabled={options.postQuantum} className={cx('m-0 min-w-0 border-0 p-0', options.postQuantum && 'opacity-60')}>
            <Field label="Passphrase hash">
              <Sel value={options.hash} set={(v) => setField('hash', v as VaultHash)} opts={[['SHA-256', 'SHA-256'], ['SHA-512', 'SHA-512']]} ariaLabel="Passphrase hash" />
            </Field>
          </fieldset>
          <Field label="Iterations">
            <Input
              type="number"
              min={VAULT_OPTION_LIMITS.iterations.min}
              max={VAULT_OPTION_LIMITS.iterations.max}
              step={VAULT_OPTION_LIMITS.iterations.step}
              value={iterText}
              set={(v) => { setIterText(v); if (v.trim() !== '' && Number.isFinite(Number(v))) setOptions(normalizeVaultOptions({ ...options, iterations: Number(v) })) }}
              onBlur={() => commit(iterText, 'iterations')}
              aria-label="Passphrase iterations"
            />
          </Field>
          <Field label={`Parallel lanes (${VAULT_OPTION_LIMITS.lanes.min}–${VAULT_OPTION_LIMITS.lanes.max})`}>
            <Sel value={String(options.lanes)} set={(v) => setField('lanes', Number(v))} opts={[['1', '1 lane'], ['2', '2 lanes'], ['3', '3 lanes'], ['4', '4 lanes']]} ariaLabel="Parallel derivation lanes" />
          </Field>
          <Field label={`Memory mixing (0–${VAULT_OPTION_LIMITS.memoryMiB.max} MiB)`}>
            <Input
              type="number"
              min={VAULT_OPTION_LIMITS.memoryMiB.min}
              max={VAULT_OPTION_LIMITS.memoryMiB.max}
              step={VAULT_OPTION_LIMITS.memoryMiB.step}
              value={memText}
              set={(v) => { setMemText(v); if (v.trim() !== '' && Number.isFinite(Number(v))) setOptions(normalizeVaultOptions({ ...options, memoryMiB: Number(v) })) }}
              onBlur={() => commit(memText, 'memoryMiB')}
              aria-label="Memory mixing in MiB"
            />
          </Field>
          <fieldset disabled={options.postQuantum} className={cx('m-0 min-w-0 border-0 p-0', options.postQuantum && 'opacity-60')}>
            <Field label="Cipher">
              <Sel value={options.cipher} set={(v) => setField('cipher', v as VaultCipher)} opts={[['AES-GCM-256', 'AES-256-GCM'], ['AES-GCM-192', 'AES-192-GCM'], ['AES-GCM-128', 'AES-128-GCM']]} ariaLabel="Vault cipher" />
            </Field>
          </fieldset>
          <div className="flex items-start justify-between gap-3 py-1">
            <div className="min-w-0">
              <span className="block text-sm">Post-quantum mode</span>
              <span className="block text-xs text-mu">Pins SHA-512 and AES-256-GCM, and records the intent in the authenticated header. There is no key exchange here for Shor's algorithm; a 256-bit key keeps roughly 128 bits against Grover.</span>
            </div>
            <Toggle on={options.postQuantum} set={(on) => setField('postQuantum', on)} label="Post-quantum mode" />
          </div>
          <p className="text-xs text-mu">
            Values are clamped to {VAULT_OPTION_LIMITS.iterations.min.toLocaleString('en-US')}–{VAULT_OPTION_LIMITS.iterations.max.toLocaleString('en-US')} iterations, {VAULT_OPTION_LIMITS.lanes.max} lanes and {VAULT_OPTION_LIMITS.memoryMiB.max} MiB, so a mistyped number cannot lock up the device. This configuration asks for {vaultWorkUnits(options).toLocaleString('en-US')} passphrase steps in total (the cap is {VAULT_OPTION_LIMITS.maxTotalWork.toLocaleString('en-US')}).
          </p>
          {onApply && <Btn v="soft" icon={ShieldCheck} disabled={busy} onClick={onApply}>Apply security settings</Btn>}
        </div>
      )}
    </div>
  )
}

/* Optional passphrase vault for the credentials this device keeps
 * (`storage/keyVault.ts`). While it exists the app stores blank keys, so the
 * fields stay empty until it is unlocked; typing a key while locked would only
 * be saved in plain text, which is the thing the vault prevents. */

function KeyVaultPanel() {
  const [status, setStatus] = useState(vaultStatus)
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmOff, setConfirmOff] = useState(false)
  const [opts, setOpts] = useState<VaultOptions>(() => normalizeVaultOptions(vaultOptions()))
  const notice = (t: string) => useS.getState().patch({ notice: { t } })
  const syncOptions = () => setOpts(normalizeVaultOptions(vaultOptions()))
  const run = (fn: () => Promise<void>, ok: string) => {
    setBusy(true)
    void fn()
      .then(() => { notice(ok); setPass('') })
      .catch((x: any) => notice(x?.message ?? 'The vault action failed.'))
      .finally(() => { setBusy(false); setStatus(vaultStatus()); syncOptions() })
  }
  const short = pass.length < VAULT_MIN_PASSPHRASE
  const stored = normalizeVaultOptions(vaultOptions())
  const chosen = normalizeVaultOptions(opts)
  const changed = JSON.stringify(chosen) !== JSON.stringify(stored)
  return (
    <div className="space-y-3 py-2">
      <p className="text-xs text-mu">
        {status.enabled
          ? 'Provider keys, endpoint header blocks, search and reader keys, MCP headers and env values, share tokens, sandbox keys and the Gist token are sealed with your passphrase and blanked in browser storage. A reload starts locked, and those fields are read-only until you unlock here, so nothing can be typed into them and lost. Its work factors can be raised below.'
          : 'Optional. Seal the provider keys, search keys and Gist token with a passphrase so they are not kept as plain text in this browser. A reload then starts locked until you unlock it. Forgetting the passphrase means re-entering the keys. The work factors below are chosen before the vault is created.'}
      </p>
      {!status.enabled && <>
        <Field label="Vault passphrase"><Input type="password" value={pass} set={setPass} placeholder={`At least ${VAULT_MIN_PASSPHRASE} characters`} aria-label="Vault passphrase" /></Field>
        <VaultSecurity options={chosen} setOptions={setOpts} busy={busy} />
        <Btn v="soft" icon={Lock} disabled={busy || short} onClick={() => run(() => enableVault(pass, chosen), 'Key vault enabled. A reload will start locked.')}>Enable vault</Btn>
      </>}
      {status.enabled && !status.unlocked && <>
        <Field label="Unlock"><Input type="password" value={pass} set={setPass} placeholder="Vault passphrase" aria-label="Vault passphrase" onKeyDown={(ev) => { if (ev.key === 'Enter' && pass && !busy) run(() => unlockVault(pass), 'Key vault unlocked.') }} /></Field>
        <Btn v="solid" icon={LockOpen} disabled={busy || !pass} onClick={() => run(() => unlockVault(pass), 'Key vault unlocked.')}>Unlock</Btn>
        <VaultSecurity options={stored} setOptions={setOpts} locked busy={false} />
      </>}
      {status.enabled && status.unlocked && <>
        <VaultSecurity options={chosen} setOptions={setOpts} busy={busy} onApply={changed ? () => run(() => changeVaultSecurity(chosen), 'Vault security updated.') : undefined} />
      </>}
      {status.enabled && status.unlocked && <div className="flex flex-wrap gap-2">
        <Btn v="soft" icon={Lock} disabled={busy} onClick={() => { lockVault(); setStatus(vaultStatus()); notice('Key vault locked. Keys are no longer in memory.') }}>Lock now</Btn>
        <Btn v="soft" disabled={busy} onClick={() => {
          if (!confirmOff) { setConfirmOff(true); return }
          try { disableVault(); setStatus(vaultStatus()); setConfirmOff(false); notice('Key vault removed. Keys are stored in plain text again.') }
          catch (x: any) { notice(x?.message ?? 'Could not remove the vault.') }
        }}>{confirmOff ? 'Remove the vault and keep the keys in plain text?' : 'Remove vault'}</Btn>
      </div>}
    </div>
  )
}
/** The base URL a custom endpoint needs. An OpenAI-compatible server is almost
 *  always at https://api.<company>.com/v1, so the company is asked for in
 *  place, with the rest of the URL as text around it; a server that does not
 *  fit that shape (localhost with a port, a gateway path) switches to a full
 *  URL. */
function BaseUrlField({ url, set, type }: { url: string; set: (v: string) => void; type: 'openai' | 'anthropic' }) {
  const company = apiCompanyOf(url)
  const [full, setFull] = useState(() => !!url.trim() && company === null)
  if (type !== 'openai') return <Input value={url} set={set} placeholder="https://api.company.com/v1" aria-label="Base URL" />
  if (full)
    return (
      <div className="space-y-1.5">
        <Input value={url} set={set} placeholder="https://api.company.com/v1" aria-label="Base URL" />
        <Btn v="link" className="text-xs" onClick={() => setFull(false)}>
          {'Use the https://api.<company>.com/v1 shape'}
        </Btn>
      </div>
    )
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-surf px-2.5 py-2 font-mono text-sm">
        <span className="shrink-0 select-none text-mu">https://api.</span>
        <Input
          value={company ?? ''}
          set={(v) => set(apiUrlFor(v))}
          placeholder="company"
          aria-label="Company domain"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          size="sm"
          tone="bg"
          className="min-w-24 flex-1"
        />
        <span className="shrink-0 select-none text-mu">.com/v1</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-mu">
        <span className="min-w-0">
          {company ? <span className="font-mono">{url}</span> : 'The company part of the API host, e.g. “acme” for api.acme.com.'}
        </span>
        <Btn v="link" className="shrink-0" onClick={() => setFull(true)}>Use another URL</Btn>
      </div>
    </div>
  )
}

type EpStep = 'provider' | 'connection' | 'key' | 'model'

const WIZARD_STEP_LABEL: Record<EpStep, string> = {
  provider: 'Choose a provider',
  connection: 'Connect the endpoint',
  key: 'Add your API key',
  model: 'Pick a model',
}

/** Add-endpoint wizard: provider → connection → key → model. The connection
 *  step only exists for a preset that has no URL of its own, so a named
 *  provider is two screens and a custom server is three. A provider that is not
 *  in the list is routed to the OpenAI-compatible preset, which nearly every
 *  API speaks; everything chosen here stays editable on the endpoint's card. */

function EndpointWizard({ close }: { close: () => void }) {
  // Same rule as the endpoint cards: a key entered while the vault is locked
  // could not be sealed or stored, so the field stays read-only.
  const locked = useVaultLocked()
  const [preset, setPreset] = useState('')
  const [type, setType] = useState<'openai' | 'anthropic'>('openai')
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [key, setKey] = useState('')
  const [model, setModel] = useState('')
  const [step, setStep] = useState(0)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<CatalogEntry[]>([])
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  // The dialog mirrors the composer's model picker so the two read as the same
  // size: same width and the same fixed 480px menu height.
  const pickerHeight = 480

  // A preset that carries its own URL needs no connection step at all.
  const custom = !PRE[preset]?.[1]
  const steps: EpStep[] = custom ? ['provider', 'connection', 'key', 'model'] : ['provider', 'key', 'model']
  const at = steps[Math.min(step, steps.length - 1)]
  const company = apiCompanyOf(url)
  const derivedName = name.trim() || company || (/^Other /i.test(preset) ? '' : preset) || 'New endpoint'
  let host = ''
  try { host = new URL(url).host } catch { /* the URL is still being typed */ }

  const findModels = async () => {
    setBusy(true)
    setStatus('Looking for a model list…')
    try {
      const out = await discoverEndpointModels({ ...BLANK.eps(), name: derivedName, type, url: url.trim(), key: key.trim(), preset }, providerFetch)
      setFound(out.entries)
      const n = out.entries.length
      setStatus(n
        ? `${n} model${n === 1 ? '' : 's'} found${out.workingUrl ? ` · ${out.workingUrl}` : ''}.`
        : `${out.error || 'No model list was returned.'} Enter the model ID below.`)
    } catch (err: any) {
      setStatus(`${err?.message || 'The model list could not be loaded.'} Enter the model ID below.`)
    } finally { setBusy(false) }
  }
  // The model step is the one place where waiting is worse than fetching: the
  // endpoint usually answers with its own list, and a typed id is the fallback.
  useEffect(() => {
    if (at !== 'model' || !/^https?:\/\//i.test(url.trim()) || found.length || status || busy) return
    void findModels()
  }, [at])

  const choose = (k: string) => {
    const info = PRE[k]
    if (!info) return
    const [t, u] = info
    setPreset(k); setType(t); setUrl(u); setName(u ? k : '')
    setFound([]); setStatus(''); setModel('')
    setStep(1)
  }
  const canFinish = !!model.trim()
  const next = () => setStep((n) => Math.min(n + 1, steps.length - 1))
  const back = () => setStep((n) => Math.max(n - 1, 0))
  const canNext = at === 'provider' ? !!preset : at === 'connection' ? /^https?:\/\/\S+$/i.test(url.trim()) : true
  /* Enter takes the same step the Continue button would, so a keyboard user
     never has to leave the field they are typing in. */
  const enter = (ev: { key: string; preventDefault: () => void; nativeEvent?: { isComposing?: boolean } }) => {
    if (ev.key !== 'Enter' || ev.nativeEvent?.isComposing) return
    ev.preventDefault()
    if (!canNext) return
    if (at === 'model') { if (canFinish) finish(); return }
    next()
  }
  const finish = () => {
    const base = { ...BLANK.eps(), name: derivedName, type, url: url.trim(), key: key.trim(), preset }
    // Only the model chosen here joins the endpoint. Discovery answers with a
    // provider's whole catalog (often hundreds of ids), and saving all of them
    // buries the model picker; more models can be added from the card later.
    const picked = model.trim()
    const models = discoveredModelPatch(found.filter((f) => f.id === picked), picked)
    const endpoint = {
      ...base,
      ...modelListEdit(base, models.models, Date.now(), models.model),
      ...(models.modelNames ? { modelNames: models.modelNames } : {}),
      ...(models.modelContext ? { modelContext: models.modelContext } : {}),
      ...(models.modelModalities ? { modelModalities: models.modelModalities } : {}),
      ...(models.modelParams ? { modelParams: models.modelParams } : {}),
    }
    // New endpoints land at the top of the list, where the card is in view.
    const state = useS.getState()
    state.patch({ eps: [endpoint, ...state.eps] })
    close()
  }

  const known = Object.keys(PRE).filter((k) => !/^Other .+-compatible$/i.test(k))
  const matches = known.filter((k) => k.toLowerCase().includes(query.trim().toLowerCase()))
  const providerStep = (
    <div className="space-y-3">
      <SearchInput autoFocus value={query} set={setQuery} label="Search providers" placeholder="Search providers" />
      <div className="dd-list max-h-56 space-y-0.5 overflow-y-auto overscroll-contain pr-1">
        {matches.map((k) => {
          const [t, u] = PRE[k]
          let h = ''
          try { h = new URL(u).host } catch { /* a preset without a URL */ }
          return (
            <button key={k} type="button" onClick={() => choose(k)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-hov focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/40">
              <span className="min-w-0 flex-1 truncate text-sm">{k}</span>
              <span className="shrink-0 text-xs text-mu">{h || (t === 'anthropic' ? 'Anthropic Messages' : '')}</span>
              <ChevronRight size={14} className="shrink-0 text-mu" aria-hidden="true" />
            </button>
          )
        })}
        {!matches.length && <p className="px-2 py-6 text-center text-sm text-mu">No provider matches “{query}”.</p>}
      </div>
      <div className="rounded-xl bg-surf p-3">
        <p className="text-sm font-medium">Can’t find your provider?</p>
        <p className="mt-1 text-xs text-mu">Most APIs work through the OpenAI-compatible preset — you only need the company part of its base URL.</p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <Btn v="solid" icon={Cpu} onClick={() => choose('Other OpenAI-compatible')}>Use OpenAI-compatible</Btn>
          <Btn v="soft" icon={ScrollText} onClick={() => choose('Other Anthropic-compatible')}>Anthropic Messages</Btn>
        </div>
      </div>
    </div>
  )
  const connectionStep = (
    <div className="space-y-4">
      <p className="text-sm text-mu">{preset === 'Other Anthropic-compatible' ? 'Enter the base URL of an endpoint that speaks the Anthropic Messages API.' : 'Enter the base URL of your OpenAI-compatible endpoint.'}</p>
      <Field label="Base URL"><BaseUrlField url={url} set={setUrl} type={type} /></Field>
      <Field label="Endpoint name"><Input value={name} set={setName} placeholder={derivedName} aria-label="Endpoint name" onKeyDown={enter} /></Field>
      <p className="text-xs text-mu">This is the part of the URL before <span className="font-mono">/chat/completions</span>; your provider’s docs list it.</p>
    </div>
  )
  const keyStep = (
    <div className="space-y-4">
      <div className="rounded-xl bg-surf px-3 py-2 text-xs text-mu">
        <span className="text-tx">{derivedName}</span>
        {host ? <span className="font-mono"> · {host}</span> : null}
        {preset ? <span> · {preset}</span> : null}
        {model ? <span className="font-mono"> · {model}</span> : null}
      </div>
      <Field label="API key"><Input autoFocus type="password" value={key} set={setKey} placeholder={locked ? 'Unlock the key vault first' : 'sk-…'} aria-label="API key" disabled={locked} onKeyDown={enter} /></Field>
      <p className="text-xs text-mu">The key stays in this browser and is only sent to this provider. Leave it empty for a local server.</p>
    </div>
  )
  const modelStep = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-xs text-mu">{status || 'Looking for a model list…'}</p>
        <Btn sm icon={Search} disabled={busy} onClick={() => void findModels()}>{busy ? 'Looking…' : 'Refresh list'}</Btn>
      </div>
      {found.length > 0 && <Field label="Model"><SearchSelect ariaLabel="Model" value={model} set={setModel} opts={[['', 'Choose a model'], ...found.map((f) => [f.id, f.id] as [string, string])]} placeholder="Search models" /></Field>}
      <Field label="Model ID"><Input autoFocus={!found.length} value={model} set={setModel} placeholder="e.g. gpt-5.5-mini" aria-label="Model ID" onKeyDown={enter} /></Field>
      <p className="text-xs text-mu">Only the model you pick is added to the endpoint. Add more from its card in Settings → Endpoints, where prices and routing can be set too.</p>
    </div>
  )
  return (
    <Dialog
      title="Add endpoint" icon={Server} close={close} width="xl" scroll
      /* Same box as the composer's model picker (26rem wide, the Menu height
         preference tall) and fixed, so stepping through never resizes it. */
      style={{ width: 'min(26rem, 100%)', height: `min(${pickerHeight}px, 85dvh)` }}
      /* The total depends on the provider: a preset with its own URL skips the
         connection step. Before that choice is made there is no honest total,
         so the counter shows only the position. */
      sub={`Step ${step + 1}${preset ? ` of ${steps.length}` : ''} · ${WIZARD_STEP_LABEL[at]}`}
      footer={<div className="flex w-full items-center justify-between gap-2">
        {step > 0 ? <Btn v="soft" icon={ChevronLeft} onClick={back}>Back</Btn> : <span />}
        {/* Picking a provider advances on its own, so that step gets a hint
            instead of a button that could never be enabled. */}
        {at === 'provider'
          ? <span className="text-xs text-mu">Choose a provider to continue</span>
          : at === 'model'
            ? <Btn v="solid" icon={Check} disabled={!canFinish} title={canFinish ? undefined : 'Pick a model first'} onClick={finish}>Add endpoint</Btn>
            : <Btn v="solid" icon={ChevronRight} disabled={!canNext} onClick={next}>Continue</Btn>}
      </div>}
    >
      {at === 'provider' ? providerStep : at === 'connection' ? connectionStep : at === 'key' ? keyStep : modelStep}
    </Dialog>
  )
}

const presetForUrl = (url: string) => Object.entries(PRE).find(([, p]) => p[1] && (() => { try { return new URL(p[1]).host === new URL(url).host } catch { return false } })())
const modelIdCompare = (a: string, b: string) => {
  const aa = a.match(/\d+|\D+/g) ?? [a], bb = b.match(/\d+|\D+/g) ?? [b]
  for (let i = 0; i < Math.min(aa.length, bb.length); i++) {
    const an = /^\d+$/.test(aa[i]), bn = /^\d+$/.test(bb[i])
    const cmp = an && bn ? Number(bb[i]) - Number(aa[i]) : aa[i].localeCompare(bb[i], undefined, { sensitivity: 'base' })
    if (cmp) return cmp
  }
  return bb.length - aa.length
}
const contextLabel = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(2).replace(/\.00$/, '')}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}K` : String(n)

function ProviderStat({ icon: I, title, children }: { icon: Ic; title: string; children: ReactNode }) {
  return <span title={title} className="inline-flex min-w-0 items-center gap-1 rounded-md border border-bor bg-surf px-1.5 py-1 text-[11px] text-mu"><I size={11} className="shrink-0" aria-hidden="true" /><span className="truncate">{children}</span></span>
}

/** The service tier a provider endpoint sells (Fast, Turbo, Flex, ...). The
 *  hue comes from `--tier-*` in index.css so no component holds a colour:
 *  purple for the priority tier, orange for ultrafast, green for flex, blue
 *  for any other named tier. */
function TierBadge({ tier, children }: { tier: CatalogProvider['tier']; children: ReactNode }) {
  return <span className="tier-badge" style={{ '--tier': `var(--tier-${tier ?? 'other'})` } as CSSProperties}>{children}</span>
}

/** Per-model inference provider picker (OpenRouter only). Kept behind one
 *  low-key button under a model row so it stays out of the way for the many
 *  users who never care which provider serves a model. */
function ProviderPicker({ e, model, openRouter, update }: { e: any; model: string; openRouter: boolean; update: (p: object) => void }) {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState('')
  const [providers, setProviders] = useState<CatalogProvider[]>([])
  const [manual, setManual] = useState('')
  const current: { tag: string; name: string } | undefined = e.modelProviders?.[model]
  if (!openRouter || !model) return null
  const load = async () => {
    setOpen(true); setStatus('Loading providers…')
    const { providers: found, error } = await fetchModelProviders(model, e)
    setProviders(found)
    setStatus(error && !found.length ? `${error} You can enter a provider slug below.`
      : found.length ? `${found.length} provider${found.length === 1 ? '' : 's'} currently serve this model.`
        : 'No providers were returned. You can enter a provider slug below.')
  }
  const pick = (tag: string, name: string) => {
    update({ modelProviders: { ...(e.modelProviders ?? {}), [model]: { tag, name } } })
    setOpen(false)
  }
  const clear = () => {
    const next = { ...(e.modelProviders ?? {}) }
    delete next[model]
    update({ modelProviders: next })
    setOpen(false)
  }
  return <>
    <button type="button" onClick={() => void load()} title="Choose the inference provider for this model" className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 hover:bg-hov hover:text-tx">
      <Server size={12} />Provider: <span className={current ? 'font-medium text-tx' : ''}>{current?.name ?? 'Automatic'}</span>
    </button>
    {open && <Dialog title="Inference provider" sub={model} close={() => setOpen(false)} width="lg" scroll>
        <div className="flex flex-wrap items-center gap-2"><Btn v="soft" onClick={() => void load()}>Refresh providers</Btn><p className="min-w-0 flex-1 text-xs text-mu">{status}</p></div>
        <div role="radiogroup" aria-label="Inference provider" className="space-y-1">
          <Radio checked={!current} onSelect={clear} label="Automatic">Automatic</Radio>
          {providers.map((p) => {
            const on = current?.tag === p.tag
            return <Radio key={p.tag} checked={on} onSelect={() => pick(p.tag, p.name)} label={p.name}>
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">{p.name}</span>
                {p.tier && p.tierLabel && <TierBadge tier={p.tier}>{p.tierLabel}</TierBadge>}
              </span>
              <span className="mt-1 flex flex-wrap gap-1 text-[11px] text-mu">
                {p.throughput !== undefined && <ProviderStat icon={TrendingUp} title="Measured output speed over the last 30 minutes">{Math.round(p.throughput)} tok/s</ProviderStat>}
                {p.context !== undefined && <ProviderStat icon={Database} title="Maximum context window">{contextLabel(p.context)} ctx</ProviderStat>}
                {p.inputPrice !== undefined && <ProviderStat icon={ArrowDown} title={`$${priceText(p.inputPrice)} per million input tokens`}>${priceText(p.inputPrice)}/M in</ProviderStat>}
                {p.outputPrice !== undefined && <ProviderStat icon={ArrowUp} title={`$${priceText(p.outputPrice)} per million output tokens`}>${priceText(p.outputPrice)}/M out</ProviderStat>}
                {p.cacheReadPrice !== undefined && <ProviderStat icon={Route} title={`$${priceText(p.cacheReadPrice)} per million cached input tokens`}>${priceText(p.cacheReadPrice)}/M cache</ProviderStat>}
                {p.quantization && <ProviderStat icon={Cpu} title="Quantization">{p.quantization}</ProviderStat>}
              </span>
            </Radio>
          })}
        </div>
        <div className="space-y-1.5">
          <span className="text-xs font-medium">Or enter a provider slug</span>
          <div className="flex gap-2">
            <Input value={manual} set={setManual} placeholder="e.g. amazon-bedrock" aria-label="Provider slug" className="flex-1" />
            <Btn v="solid" disabled={!manual.trim()} onClick={() => pick(manual.trim(), manual.trim())}>Use</Btn>
          </div>
        </div>
    </Dialog>}
  </>
}

function ModelsEditor({ e, update }: { e: any; update: (p: object) => void }) {
  const refs = useRef<(HTMLInputElement | null)[]>([])
  const [picker, setPicker] = useState(false)
  const [catalog, setCatalog] = useState<CatalogEntry[]>([])
  const [catalogState, setCatalogState] = useState('')
  const [catalogSource, setCatalogSource] = useState<CatalogSource>('openrouter')
  const [query, setQuery] = useState('')
  const [searchIdea, setSearchIdea] = useState<string | null>(null)
  const [selectedModels, setSelectedModels] = useState<string[]>([])
  const favs = useS((st) => st.favs)
  const models: string[] = e.models ?? [e.model]
  const presetInfo = (e.preset && PRE[e.preset]) || presetForUrl(e.url)?.[1]
  const endpointId = e.endpointId ?? presetInfo?.[2] ?? ''
  const endpointFilter = e.endpointFilter ?? presetInfo?.[3] ?? 'author'
  const isOpenRouter = /openrouter\.ai/i.test(e.url)
  // Direct provider lists return bare, endpoint-native IDs. Only aggregated
  // catalogs need the OpenRouter-style `author/model` prefix added or removed.
  const directCatalog = catalogSource === 'provider' || catalogSource === 'base'
  const storedId = (id: string) => !isOpenRouter && endpointFilter === 'author' && endpointId && id.toLowerCase().startsWith(`${endpointId.toLowerCase()}/`) ? id.slice(endpointId.length + 1) : id
  const catalogId = (id: string) => directCatalog ? id : !id.includes('/') && endpointFilter === 'author' && endpointId ? `${endpointId}/${id}` : id
  const priceSource = catalogSource === 'openrouter' ? 'openrouter' as const : 'provider' as const
  const priceFrom = (item: CatalogEntry | undefined) => item && item.inputPrice !== undefined && item.outputPrice !== undefined
    ? { input: item.inputPrice, output: item.outputPrice, source: priceSource, ...(item.cacheReadPrice !== undefined ? { cacheRead: item.cacheReadPrice } : {}) }
    : undefined
  // Every model-list edit stamps each added or removed id, so a deletion is
  // something the sync merge can represent instead of a shorter array that a
  // stale copy can overwrite.
  const setModels = (next: string[]) => update(modelListEdit({ ...e, models }, next))
  // Stable row identities (value + occurrence) so rows keep their content across reorders.
  const rowIds = useMemo(() => {
    const seen = new Map<string, number>()
    return models.map((m) => { const n = (seen.get(m) ?? 0) + 1; seen.set(m, n); return `${n}#${m}` })
  }, [models])
  const indexOfRow = (rid: string) => rowIds.indexOf(rid)
  const loadCatalog = async () => {
    setPicker(true); setCatalogState('Loading documented models…')
    try {
      const { entries, error, source = 'openrouter', stale } = await fetchModelCatalogCached(e)
      setCatalogSource(source)
      if (error && !entries.length) { setCatalogState(`${error} You can still enter a model ID below.`); return }
      // The request awaited: re-read the live endpoint so edits made meanwhile
      // are not overwritten by the write below with a stale snapshot.
      const cur = useS.getState().eps.find((x) => x.id === e.id) ?? e
      const liveModels = Array.isArray(cur.models) ? cur.models : models
      // A provider's own list is already scoped to that provider. Aggregated
      // OpenRouter/LiteLLM catalogs still need endpoint-brand filtering.
      let found = source === 'provider' || source === 'base'
        ? entries
        : endpointId ? filterCatalogByEndpoint(entries, endpointId, endpointFilter) : entries
      if (source === 'openrouter') found = prioritizeProviderRows(found, endpointId, endpointFilter)
      setCatalog(found)
      const detectedEntries = found.filter(x => liveModels.includes(storedId(x.id)) && x.source === 'auto' && !cur.modelEffortSource?.[storedId(x.id)])
      const detected = Object.fromEntries(detectedEntries.map(x => [storedId(x.id), x.efforts]))
      const detectedSources = Object.fromEntries(detectedEntries.map(x => [storedId(x.id), 'auto']))
      const providedNames = Object.fromEntries(found.filter(x => liveModels.includes(storedId(x.id)) && x.name && !cur.modelNames?.[storedId(x.id)]).map(x => [storedId(x.id), x.name]))
      const providedContext = Object.fromEntries(found.filter(x => liveModels.includes(storedId(x.id)) && x.context && Number(x.context) > 0).map(x => [storedId(x.id), Number(x.context)]))
      const providedModalities = Object.fromEntries(found.filter(x => liveModels.includes(storedId(x.id)) && x.inputModalities?.length && !cur.modelModalities?.[storedId(x.id)]).map(x => [storedId(x.id), x.inputModalities!]))
      const providedParams = Object.fromEntries(found.filter(x => liveModels.includes(storedId(x.id)) && x.supportedParams?.length).map(x => [storedId(x.id), x.supportedParams!]))
      const providedPrices = Object.fromEntries(found.filter(x => liveModels.includes(storedId(x.id)) && !cur.prices?.[storedId(x.id)] && x.inputPrice !== undefined && x.outputPrice !== undefined).map(x => [storedId(x.id), { input: x.inputPrice!, output: x.outputPrice!, source: source === 'openrouter' ? 'openrouter' as const : 'provider' as const, ...(x.cacheReadPrice !== undefined ? { cacheRead: x.cacheReadPrice } : {}) }]))
      if (Object.keys(detected).length || Object.keys(providedNames).length || Object.keys(providedContext).length || Object.keys(providedModalities).length || Object.keys(providedPrices).length || Object.keys(providedParams).length) update({ modelEfforts: { ...cur.modelEfforts, ...detected }, modelEffortSource: { ...cur.modelEffortSource, ...detectedSources }, modelNames: { ...cur.modelNames, ...providedNames }, modelContext: { ...cur.modelContext, ...providedContext }, ...(Object.keys(providedModalities).length ? { modelModalities: { ...cur.modelModalities, ...providedModalities } } : {}), ...(Object.keys(providedPrices).length ? { prices: { ...cur.prices, ...providedPrices } } : {}), ...(Object.keys(providedParams).length ? { modelParams: { ...cur.modelParams, ...providedParams } } : {}) })
      const from = source === 'provider' ? 'this provider' : source === 'openrouter' ? 'OpenRouter' : source === 'litellm' ? 'the LiteLLM catalog' : 'this server'
      const staleNote = stale && error ? ` Showing the last known list because the refresh failed: ${error}` : ''
      setCatalogState(found.length ? `${found.length} models found from ${from}.${staleNote || ' Catalog entries are suggestions; confirm any model ID.'}` : 'No catalog entries were returned. Enter a model ID below.')
    } catch (err: any) { setCatalogState(`${err?.message || 'Catalog lookup failed.'} You can still enter a model ID below.`) }
  }
  // Bulk-add from the picker. Extracted from the button so pricing and effort
  // metadata from direct provider lists stay in one place.
  const addSelected = () => {
    const adding = [...new Set([...selectedModels, ...(searchIdea ? [searchIdea] : [])])]
    const next = [...new Set([...models.filter(Boolean), ...adding])]
    const itemFor = (id: string) => catalog.find(x => storedId(x.id) === id)
    const effortEntries = selectedModels.flatMap(id => { const item = itemFor(id); return item ? [[id, item.efforts] as const] : [] })
    const modelNames = Object.fromEntries(adding.flatMap(id => { const name = itemFor(id)?.name; return name ? [[id, name] as const] : [] }))
    const modelCtx = Object.fromEntries(adding.flatMap(id => { const ctx = itemFor(id)?.context; return ctx && Number(ctx) > 0 ? [[id, Number(ctx)] as const] : [] }))
    const modelMods = Object.fromEntries(adding.flatMap(id => { const mods = itemFor(id)?.inputModalities; return mods?.length && !e.modelModalities?.[id] ? [[id, mods] as const] : [] }))
    const modelParamsAdd = Object.fromEntries(adding.flatMap(id => { const params = itemFor(id)?.supportedParams; return params?.length ? [[id, params] as const] : [] }))
    const modelPrices = Object.fromEntries(adding.flatMap(id => { const price = priceFrom(itemFor(id)); return price && !e.prices?.[id] ? [[id, price] as const] : [] }))
    update({ ...modelListEdit({ ...e, models }, next), modelNames: { ...e.modelNames, ...modelNames }, modelContext: { ...e.modelContext, ...modelCtx }, ...(Object.keys(modelMods).length ? { modelModalities: { ...e.modelModalities, ...modelMods } } : {}), ...(Object.keys(modelPrices).length ? { prices: { ...e.prices, ...modelPrices } } : {}), ...(Object.keys(modelParamsAdd).length ? { modelParams: { ...e.modelParams, ...modelParamsAdd } } : {}), modelEfforts: { ...e.modelEfforts, ...Object.fromEntries(effortEntries) }, modelEffortSource: { ...e.modelEffortSource, ...Object.fromEntries(effortEntries.map(([id, levels]) => [id, levels.length ? 'auto' : itemFor(id)?.source ?? 'manual'])) } })
    setPicker(false); setSelectedModels([]); setSearchIdea(null)
  }
  return <div className="space-y-2">
    <SortableList
      ids={rowIds}
      onCommit={(from, to) => { if (from === to) return; const next = [...models]; const [x] = next.splice(from, 1); next.splice(to, 0, x); setModels(next) }}
      label="Model"
      className="space-y-2"
      renderItem={(rid, api) => {
        const i = indexOfRow(rid)
        if (i < 0) return null
        const model = models[i] ?? ''
        return <div className="rounded-xl bg-bg p-2">
      <div className="grid grid-cols-[auto_auto_minmax(0,1fr)_minmax(0,1fr)_auto_auto] items-center gap-2">
      <span {...api.handleProps(`Reorder model ${i + 1}`)} title="Drag to reorder" className="dnd-handle cursor-grab text-mu"><GripVertical size={16} /></span>
      <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-hov text-xs text-mu">{i + 1}</span>
      <Input ref={(el) => { refs.current[i] = el }} value={model} set={(v) => { const next = [...models]; next[i] = v; setModels(next) }} onKeyDown={(ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); if (i < models.length - 1) refs.current[i + 1]?.focus(); else if (model.trim()) { setModels([...models, '']); setTimeout(() => refs.current[i + 1]?.focus(), 0) } }
      }} placeholder="Model ID" aria-label={`Model ID ${i + 1}`} size="sm" tone="none" className="min-w-0" />
      <Input value={model ? modelNameOf(e, model).replace(/^~+/, '') : ''} set={(v) => update({ modelNames: { ...e.modelNames, [model]: v } })} placeholder="Model name" aria-label={`Model name ${i + 1}`} size="sm" className="min-w-0" />
      <button type="button" title={favs.includes(favRef(e.id, model)) ? 'Remove from favorites' : 'Add to favorites'} aria-label={favs.includes(favRef(e.id, model)) ? 'Remove from favorites' : 'Add to favorites'} aria-pressed={favs.includes(favRef(e.id, model))} disabled={!model} onClick={() => { if (model) useS.getState().patch({ favs: toggleFavRef(favs, favRef(e.id, model)) }) }} className={cx('grid size-7 place-items-center rounded-md hover:bg-hov hover:text-tx disabled:opacity-0', favs.includes(favRef(e.id, model)) ? 'text-ac' : 'text-mu')}><Star size={14} fill={favs.includes(favRef(e.id, model)) ? 'currentColor' : 'none'} /></button>
      <button type="button" aria-label={model ? `Remove ${model}` : 'Remove model'} title="Remove model" onClick={() => setModels(models.filter((_, j) => j !== i))} className="grid size-7 place-items-center rounded-md text-mu hover:bg-hov hover:text-er"><Trash2 size={14} /></button>
      </div>
      {!!model && (isOpenRouter || e.modelEffortSource?.[model] !== 'auto') && <div className="ml-8 mt-1 flex flex-wrap items-center gap-3 text-xs text-mu">
        <ProviderPicker e={e} model={model} openRouter={isOpenRouter} update={update} />
        {isOpenRouter && tierAllowed(model) && <Anchor id="model-routing-tier"><span className="flex items-center gap-1.5" title="How OpenRouter picks the provider for this model">Routing:<Seg v={e.modelTiers?.[model] ?? 'standard'} set={(v) => { const next = { ...(e.modelTiers ?? {}) }; if (v === 'standard') delete next[model]; else next[model] = v as 'nitro' | 'floor'; update({ modelTiers: next }) }} opts={[['standard', 'Standard'], ...MODEL_TIERS]} size="sm" label="Routing tier" /></span></Anchor>}
        {e.modelEffortSource?.[model] !== 'auto' && <span className="flex flex-wrap items-center gap-2"><span>Reasoning effort support:</span>{(['low','medium','high','xhigh','max','minimal','none'] as const).map(level => { const levels: string[] = e.modelEfforts?.[model] ?? []; const checked = levels.includes(level); return <Checkbox key={level} checked={checked} set={() => update({ modelEfforts: { ...e.modelEfforts, [model]: checked ? levels.filter(x => x !== level) : [...new Set([...levels, level])] }, modelEffortSource: { ...e.modelEffortSource, [model]: 'manual' } })} label={<span className="capitalize">{level}</span>} /> })}<span className="opacity-70">(manual)</span></span>}
      </div>}
    </div>
      }}
    />
    <button onClick={() => { setPicker(true); setSelectedModels([]); void loadCatalog() }} className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-bor py-2 text-sm text-mu hover:text-tx"><Plus size={14} />Add model</button>
    {picker && <Dialog title="Choose a model" sub={`${e.name}${endpointId ? ` · ${endpointId}` : ''}`} close={() => setPicker(false)} width="xl" scroll
      footer={(selectedModels.length > 0 || searchIdea) ? <Btn v="solid" onClick={addSelected}>Add selected models ({selectedModels.length + (searchIdea ? 1 : 0)})</Btn> : undefined}>
      <div className="flex flex-wrap gap-2"><Btn v="soft" onClick={loadCatalog}>{catalog.length ? 'Refresh model catalog' : 'Load available models'}</Btn>
      <Btn v="soft" onClick={() => { clearModelDiscoveryCache(e.url); clearCatalogCache(e.id); clearProviderDiscoveryCache(); void loadCatalog() }} title="Clear cached working and failed model-list URLs for this endpoint, then probe them again.">Retry model-list checks</Btn></div>
      {catalogState && <p className="text-xs text-mu">{catalogState}</p>}
      <SearchInput value={query} set={setQuery} label="Search available models" placeholder="Search available models" />
      <div className="space-y-1">{[...catalog].sort((a,b) => modelIdCompare(storedId(a.id).replace(/^~+/, ''), storedId(b.id).replace(/^~+/, ''))).filter(x => `${x.name.replace(/^~+/, '')} ${storedId(x.id).replace(/^~+/, '')}`.toLowerCase().includes(query.toLowerCase()) && !models.includes(storedId(x.id))).slice(0,250).map(x => { const id = storedId(x.id), visibleId = id.replace(/^~+/, ''), checked = selectedModels.includes(id); return <Checkbox key={x.id} checked={checked} set={() => setSelectedModels(checked ? selectedModels.filter(m => m !== id) : [...selectedModels, id])} label={visibleId} sub={(x.context || x.inputPrice !== undefined || x.outputPrice !== undefined) ? [x.context ? `${contextLabel(x.context)} context` : '', x.inputPrice !== undefined ? `$${priceText(x.inputPrice)}/M in` : '', x.outputPrice !== undefined ? `$${priceText(x.outputPrice)}/M out` : ''].filter(Boolean).join(' · ') : undefined} className="w-full px-2 py-2 hover:bg-hov" />})}
        {query.trim() && !models.includes(catalogId(query.trim())) && <Checkbox checked={searchIdea === catalogId(query.trim())} set={() => setSearchIdea(searchIdea === catalogId(query.trim()) ? null : catalogId(query.trim()))} label={`Add “${catalogId(query.trim())}” model`} className="w-full px-2 py-2 hover:bg-hov" />}
      </div>
    </Dialog>}
  </div>
}

function HelperModels() {
  const s = useSConfig()
  const search = normSearch(s.search)
  const refs = {
    cls: helperRef(s.memoryPrefs.classifierEp, s.memoryPrefs.classifierModel),
    recall: helperRef(s.prefs.recallEp, s.prefs.recallModel),
    title: helperRef(s.prefs.titleEp, s.prefs.titleModel),
    // 'main' writes the handoff with the replying model; 'none' turns it off.
    compact: !s.prefs.compactEp || s.prefs.compactEp === 'main'
      ? 'main'
      : s.prefs.compactEp === 'none'
        ? 'none'
        // Saves from before per-task picks split the pair hold `ep::model` here.
        : String(s.prefs.compactEp).includes('::') ? String(s.prefs.compactEp) : helperRef(s.prefs.compactEp, s.prefs.compactModel),
    page: search.readerSummaryFlow && search.readerSummaryPl
      ? helperPlRef(search.readerSummaryPl)
      : helperRef(search.readerSummaryEp, search.readerSummaryModel),
    organize: helperRef(s.prefs.organizeEp ?? '', s.prefs.organizeModel ?? ''),
  }
  /* A helper flow is one model or a whole playlist, so this switcher decides
   * which list the pickers below offer — the same Models/Playlists switch the
   * composer's model picker uses. It starts on whatever is in use today. */
  const [source, setSource] = useState<'ep' | 'pl'>(() =>
    HELPER_TASKS.some((t) => isPlaylistRef(splitHelperRef(refs[t])[0])) ? 'pl' : 'ep')
  const efforts = s.prefs.helperEffort ?? {}
  /* The models a helper ref resolves to, with each model resolved the same way
   * the helper call resolves it. A playlist ref yields all of its entries. */
  const helperModels = (ref: string) => {
    const [id, model] = splitHelperRef(ref)
    return helperFlowModelsOf(s, id, model)
  }
  /* The reasoning levels a helper's models report, merged for a playlist flow.
   * A model that reports none can only run at whatever its provider defaults
   * to, and one that lacks the chosen level runs at its own automatic level. */
  const levelsOf = (ref: string): string[] => {
    const levels = helperModels(ref).flatMap((e) => e.modelEfforts?.[e.model] ?? [])
    return [...new Set(levels.filter((l): l is string => typeof l === 'string' && !!l))].sort((a, b) => helperEffortRank(a) - helperEffortRank(b))
  }
  const autoLabel = (task: HelperTask, ref: string): string => {
    const e = helperModels(ref)[0]
    const auto = e ? helperAutoEffort(task, e) : ''
    return auto ? `Automatic · ${helperEffortLabel(auto)}` : 'Automatic'
  }
  const effortOpts = (task: HelperTask, ref: string): [string, string][] => [
    ['', autoLabel(task, ref)],
    ...levelsOf(ref).map((l) => [l, helperEffortLabel(l)] as [string, string]),
  ]
  /* A level the helper's model does not report is treated as automatic at call
   * time, so the row shows it as automatic too. */
  const storedEffort = (task: HelperTask): string => {
    const raw = efforts[task] ?? ''
    return raw && levelsOf(refs[task]).some((l) => l.toLowerCase() === raw.toLowerCase()) ? raw : ''
  }
  const bulkLevels = [...new Set(HELPER_TASKS.flatMap((t) => levelsOf(refs[t])))].sort((a, b) => helperEffortRank(a) - helperEffortRank(b))
  /* The bulk row reads the stored choices, not what each row ends up showing:
   * a level some helper cannot take is still the level that was chosen, and
   * that helper's own row explains that it falls back to automatic. */
  const chosen = (task: HelperTask): string => efforts[task] ?? ''
  const bulkEffort = HELPER_TASKS.every((t) => chosen(t) === chosen('cls')) ? chosen('cls') : '__mixed__'
  const setEffort = (task: HelperTask, level: string) => s.patch({ prefs: { ...s.prefs, helperEffort: { ...efforts, [task]: level } } })
  const bulkOpts: [string, string][] = [['', 'Automatic'], ...(bulkEffort === '__mixed__' ? [['__mixed__', 'Mixed'] as [string, string]] : []), ...bulkLevels.map((l) => [l, helperEffortLabel(l)] as [string, string])]
  const setAllEfforts = (level: string) => {
    if (level === '__mixed__') return
    const next: Partial<Record<HelperTask, string>> = {}
    for (const t of HELPER_TASKS) next[t] = level
    s.patch({ prefs: { ...s.prefs, helperEffort: next } })
  }
  /* Context handoff's main/none values are not models, so they are left out
   * of the "one model for all helpers" comparison. */
  const unique = new Set([refs.cls, refs.recall, refs.title, refs.page, refs.organize])
  const mixed = unique.size > 1
  const main = mixed ? '__mixed__' : refs.cls
  const refLabel = (ref: string) => {
    if (!ref) return 'None'
    const [id, model] = splitHelperRef(ref)
    if (isPlaylistRef(id)) {
      const pl = s.pls.find((p) => p.id === model)
      return pl ? `Playlist: ${pl.name}` : 'Removed playlist'
    }
    const e = s.eps.find((x) => x.id === id)
    if (!e) return 'Removed endpoint'
    const m = model && modelsOf(e).includes(model) ? model : e.model
    return `${e.name} · ${modelNameOf(e, m || model)}`
  }
  /* The switcher picks the list every row offers; a row whose flow is the
   * other kind keeps its own label instead of showing a raw ref. */
  const pickOpts: [string, string][] = source === 'pl'
    ? s.pls.map((p) => [helperPlRef(p.id), `Playlist: ${p.name}`] as [string, string])
    : s.eps.flatMap((e) => modelsOf(e).map((m) => [`${e.id}::${m}`, `${e.name} · ${modelNameOf(e, m)}`] as [string, string]))
  const withCurrent = (list: [string, string][], ref: string): [string, string][] =>
    !ref || ref === '__mixed__' || list.some(([k]) => k === ref) ? list : [...list, [ref, refLabel(ref)]]
  const opts: [string, string][] = [
    ['', 'None'],
    ...(mixed ? [['__mixed__', 'Mixed'] as [string, string]] : []),
    ...pickOpts,
  ]
  const singleOpts: [string, string][] = [['', 'None'], ...pickOpts]
  const setAll = (ref: string) => {
    if (ref === '__mixed__') return
    const [ep, model] = splitHelperRef(ref)
    const pl = isPlaylistRef(ep)
    s.patch({
      prefs: { ...s.prefs, titleEp: ep, titleModel: model, recallEp: ep, recallModel: model, compactEp: ep, compactModel: model, organizeEp: ep, organizeModel: model },
      memoryPrefs: { ...s.memoryPrefs, classifierEp: ep, classifierModel: model },
      search: { ...search, readerSummaryEp: pl ? '' : ep, readerSummaryModel: pl ? '' : model, readerSummaryFlow: pl, readerSummaryPl: pl ? model : '', readerSummary: !!ep },
    })
  }
  /* A playlist ref rides in the endpoint slot as `pl`, with the playlist id in
   * the model slot, so every helper setting keeps its two-field shape. */
  const setOne = (which: HelperTask, ref: string) => {
    const [ep, model] = splitHelperRef(ref)
    if (which === 'cls') s.patch({ memoryPrefs: { ...s.memoryPrefs, classifierEp: ep, classifierModel: model } })
    else if (which === 'title') s.patch({ prefs: { ...s.prefs, titleEp: ep, titleModel: model } })
    else if (which === 'recall') s.patch({ prefs: { ...s.prefs, recallEp: ep, recallModel: model } })
    else if (which === 'organize') s.patch({ prefs: { ...s.prefs, organizeEp: ep, organizeModel: model } })
    else if (which === 'page') s.patch({ search: { ...search, readerSummaryEp: isPlaylistRef(ep) ? '' : ep, readerSummaryModel: isPlaylistRef(ep) ? '' : model, readerSummaryFlow: isPlaylistRef(ep), readerSummaryPl: isPlaylistRef(ep) ? model : '', readerSummary: !!ep } })
    else if (ref === 'main' || ref === 'none' || !ref) s.patch({ prefs: { ...s.prefs, compactEp: ref || 'main', compactModel: '' } })
    else s.patch({ prefs: { ...s.prefs, compactEp: ep, compactModel: model } })
  }
  const handleOpts = (ref: string): [string, string][] => [['main', 'The replying model'], ['none', 'Off (trim instead)'], ...withCurrent(singleOpts.slice(1), ref)]
  const row = (label: string, task: HelperTask, ref: string, set: (v: string) => void, list: [string, string][] = singleOpts) => {
    const error = HELPER_REQUIRED.includes(task) && !ref ? REQUIRED_HELPER_ERROR : undefined
    return (
      <div className="grid gap-x-4 gap-y-2 py-3 md:grid-cols-[minmax(7.5rem,0.8fr)_minmax(0,1.7fr)_minmax(0,1.1fr)] md:items-center">
        <div className="text-sm font-medium text-tx">{label}</div>
        <div className="min-w-0">
          <span className="mb-1 block text-[11px] text-mu md:hidden">Model</span>
          <Sel value={ref} set={set} opts={withCurrent(list, ref)} ariaLabel={`Model for ${label}`} className="w-full" />
          {error && <p className="mt-1.5 text-xs leading-relaxed text-er">{error}</p>}
        </div>
        <div className="min-w-0">
          <span className="mb-1 block text-[11px] text-mu md:hidden">Reasoning</span>
          <Sel value={storedEffort(task)} set={(v) => setEffort(task, v)} opts={effortOpts(task, ref)} ariaLabel={`Reasoning level for ${label}`} className="w-full" />
        </div>
      </div>
    )
  }
  /* Model routing is the one required helper: a multi-model playlist cannot
   * choose a model without it, so choosing None is an error, not a fallback. */
  const REQUIRED_HELPER_ERROR = 'This helper is required: model routing picks the model for multi-model playlists, and a reply that needs it fails while it is set to None.'
  const cols = 'md:grid-cols-[minmax(7.5rem,0.8fr)_minmax(0,1.7fr)_minmax(0,1.1fr)]'
  return (
    <Anchor id="helper-models">
      <div className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
          <span className="text-sm text-tx">Pick helpers from</span>
          <Seg label="Helper flow source" v={source} set={setSource} opts={[['ep', 'Models', Cpu], ['pl', 'Playlists', ListMusic]]} />
        </div>
        <div className="border-t border-bor/55">
          <div className={`hidden gap-x-4 pb-2 pt-3 text-xs font-medium text-mu md:grid ${cols}`}>
            <span>Helper</span><span>Model</span><span>Reasoning</span>
          </div>
          <div className={`grid gap-x-4 gap-y-2 border-t border-bor/55 py-3 md:items-center ${cols}`}>
            <div className="text-sm font-medium text-tx">All helpers</div>
            <div className="min-w-0">
              <span className="mb-1 block text-[11px] text-mu md:hidden">Model</span>
              <Sel value={main} set={setAll} opts={withCurrent(opts, main)} ariaLabel="Model for all helpers" className="w-full" />
            </div>
            <div className="min-w-0">
              <span className="mb-1 block text-[11px] text-mu md:hidden">Reasoning</span>
              <Sel value={bulkEffort} set={setAllEfforts} opts={bulkOpts} ariaLabel="Reasoning level for all helpers" className="w-full" />
            </div>
            <p className="text-xs leading-relaxed text-mu md:col-span-3">A helper whose model does not offer the level runs at its automatic level.</p>
          </div>
          <div className="border-t border-bor/55 pt-4">
            <h5 className="font-display text-sm font-semibold text-tx">Decision helpers</h5>
            <div className="mt-1 divide-y divide-bor/45">
              {row('Model routing', 'cls', refs.cls, (v) => setOne('cls', v))}
              {row('Memory recall', 'recall', refs.recall, (v) => setOne('recall', v))}
              {row('Chat organizer', 'organize', refs.organize, (v) => setOne('organize', v))}
            </div>
          </div>
          <div className="border-t border-bor/55 pt-4">
            <h5 className="font-display text-sm font-semibold text-tx">Writing helpers</h5>
            <div className="mt-1 divide-y divide-bor/45">
              {row('Chat titles', 'title', refs.title, (v) => setOne('title', v))}
              {row('Context handoff', 'compact', refs.compact, (v) => setOne('compact', v), handleOpts(refs.compact))}
              {row('Page summaries', 'page', refs.page, (v) => setOne('page', v))}
            </div>
          </div>
        </div>
        <p className="max-w-[74ch] border-t border-bor/55 pt-3 text-xs leading-relaxed text-mu">With a helper set to None: model routing stops playlists that need it with an error; memory recall ranks on this device; chat titles are left alone; context handoff trims instead (or uses the replying model); page reads send the raw page; the chat organizer sorts by keywords on this device. A playlist flow tries its models in order until one answers.</p>
      </div>
    </Anchor>
  )
}
/* Paste a copied cURL command, inspect what was understood, then create the
 * endpoint. Discovery runs after the endpoint exists, so a slow or blocked
 * model list never prevents the provider from being added. */

function CurlImportModal({ close, importProvider, locked }: { close: () => void; importProvider: (provider: CurlProvider) => Promise<string>; locked: boolean }) {
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [format, setFormat] = useState<'openai' | 'anthropic'>('openai')
  const [auth, setAuth] = useState<EndpointAuth>('bearer')
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [done, setDone] = useState('')
  const parsed = useMemo(() => parseCurlCommand(text), [text])
  const parsedKey = parsed.ok ? [parsed.provider.baseUrl, parsed.provider.type, parsed.provider.auth, parsed.provider.key, parsed.provider.model].join('\n') : ''
  useEffect(() => {
    if (!parsed.ok) return
    setName(parsed.provider.name)
    setFormat(parsed.provider.type)
    setAuth(parsed.provider.auth)
  }, [parsedKey])
  useEffect(() => { setTestResult(null) }, [text])
  const draftEndpoint = () => {
    if (!parsed.ok) return null
    return {
      ...BLANK.eps(),
      name: name.trim() || parsed.provider.name,
      type: format,
      url: parsed.provider.baseUrl,
      key: parsed.provider.key,
      auth,
      headers: headerBlockOf(parsed.provider.headers),
      model: parsed.provider.model,
    }
  }
  const testIt = async () => {
    if (!parsed.ok || busy || testing) return
    const endpoint = draftEndpoint()
    if (!endpoint || !endpoint.model) {
      setTestResult({ ok: false, text: 'Add a model id before testing the connection.' })
      return
    }
    setTesting(true)
    setTestResult(null)
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), 20_000)
    try {
      const out = await stream(endpoint, '', [{ role: 'user', content: 'Reply with exactly: OK' }], () => {}, ac, { cap: 24, temp: 0 })
      setTestResult({ ok: true, text: out.text.trim().slice(0, 300) || '(connected, but the reply was empty)' })
    } catch (err: any) {
      setTestResult({ ok: false, text: err?.message || 'The connection test failed.' })
    } finally {
      clearTimeout(timer)
      setTesting(false)
    }
  }
  const importIt = async () => {
    if (!parsed.ok || busy) return
    if (locked) {
      setDone('Unlock the key vault before adding a provider. The cURL command carries its key and headers, and they cannot be saved while the vault is locked.')
      return
    }
    setBusy(true)
    try {
      const message = await importProvider({ ...parsed.provider, name: name.trim() || parsed.provider.name, type: format, auth })
      setDone(message)
    } catch (err: any) {
      setDone(`Could not add the provider: ${err?.message ?? 'unknown error'}`)
    } finally { setBusy(false) }
  }
  const mask = (key: string) => !key ? 'No key found' : `••••${key.slice(-4)}`
  return <Dialog title="Add provider from cURL" icon={Terminal} close={close} width="2xl" scroll>
      {locked && !done && <p role="status" className="rounded-xl border border-bor bg-surf p-3 text-sm text-mu">The key vault is locked, so this provider's key and headers could not be saved. Unlock it under Endpoints → Key vault, then add the provider.</p>}
      {done ? <div className="space-y-3">
        <div className="flex items-start gap-2 rounded-xl bg-surf p-3 text-sm"><CircleCheck size={18} className="mt-0.5 shrink-0 text-ac" /><span>{done}</span></div>
        <div className="flex justify-end gap-2"><Btn v="soft" onClick={() => { setDone(''); setText(''); setName('') }}>Add another</Btn><Btn v="solid" onClick={close}>Close</Btn></div>
      </div> : <>
        <Area rows={8} value={text} set={setText} spellCheck={false} placeholder={`curl https://api.example.com/v1/chat/completions \\\n  -H "Authorization: Bearer sk-..." \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"example-model","messages":[{"role":"user","content":"Hi"}]}'`} className="w-full resize-y rounded-lg bg-surf px-3 py-2 font-mono text-xs outline-none focus:ring-2 focus:ring-ac/40" />
        {text.trim() && !parsed.ok && <p className="rounded-lg bg-er/10 p-2.5 text-sm text-er">{parsed.error}</p>}
        {parsed.ok && <div className="space-y-3 rounded-xl bg-surf p-3">
          <div className="grid gap-2 text-sm sm:grid-cols-2">
            <label className="space-y-1 text-xs text-mu">Provider name<Input value={name} set={setName} tone="bg" aria-label="Provider name" /></label>
            <div className="space-y-1 text-xs text-mu">API format<Seg v={format} set={setFormat} opts={[['openai', 'OpenAI'], ['anthropic', 'Anthropic']]} /></div>
            <div className="space-y-1 text-xs text-mu sm:col-span-2">Base URL<div className="truncate rounded-lg bg-bg px-2.5 py-2 font-mono text-xs text-tx">{parsed.provider.baseUrl}</div></div>
            <div className="space-y-1 text-xs text-mu">API key<div className="rounded-lg bg-bg px-2.5 py-2 font-mono text-xs text-tx">{mask(parsed.provider.key)}</div></div>
            <div className="space-y-1 text-xs text-mu">Model<div className="truncate rounded-lg bg-bg px-2.5 py-2 font-mono text-xs text-tx">{parsed.provider.model || 'Not set'}</div></div>
            <div className="space-y-1 text-xs text-mu">Auth<Sel value={auth} set={(v) => setAuth(v as EndpointAuth)} opts={ENDPOINT_AUTH_OPTIONS} placeholder="Choose auth" /></div>
            <div className="space-y-1 text-xs text-mu">Extra headers<div className="rounded-lg bg-bg px-2.5 py-2 text-sm text-tx">{Object.keys(parsed.provider.headers).length ? `${Object.keys(parsed.provider.headers).length} custom header${Object.keys(parsed.provider.headers).length === 1 ? '' : 's'}` : 'None'}</div></div>
          </div>
          {!!parsed.provider.warnings.length && <ul className="space-y-1 text-xs text-mu">{parsed.provider.warnings.map((warning, i) => <li key={i} className="flex gap-1.5"><TriangleAlert size={12} className="mt-0.5 shrink-0 text-c3" aria-hidden="true" /><span>{warning}</span></li>)}</ul>}
          {testResult && <div className={cx('flex items-start gap-2 rounded-lg p-2.5 text-sm', testResult.ok ? 'bg-ac/10 text-ac' : 'bg-er/10 text-er')}>{testResult.ok ? <CircleCheck size={16} className="mt-0.5 shrink-0" /> : <CircleX size={16} className="mt-0.5 shrink-0" />}<span className="min-w-0 break-words">{testResult.ok ? `Connected. Reply: ${testResult.text}` : testResult.text}</span></div>}
        </div>}
        <div className="flex flex-wrap justify-end gap-2"><Btn v="soft" onClick={close}>Cancel</Btn><Btn v="soft" icon={Play} disabled={!parsed.ok || busy || testing || !parsed.provider.model} onClick={testIt}>{testing ? 'Testing…' : 'Test connection'}</Btn><Btn v="solid" icon={Plus} disabled={!parsed.ok || busy || testing || locked} onClick={importIt}>{busy ? 'Adding…' : 'Add provider'}</Btn></div>
      </>}
  </Dialog>
}

export function EpsTab() {
  // While the vault is locked, a credential typed here could be neither sealed
  // (no passphrase-derived key) nor written in plain text, so it would be lost.
  // The field is read-only until the vault is unlocked.
  const locked = useVaultLocked()
  const { eps, upd } = useSConfig()
  const s = useSConfig()
  // Warm every enabled endpoint's catalog while the tab is being read, so
  // opening a model editor is instant instead of a fresh network wait.
  useEffect(() => { for (const e of eps) if (e.on !== false && e.url) prefetchModelCatalog(e) }, [eps])
  const [show, setShow] = useState('')
  const [editingName, setEditingName] = useState('')
  const [advanced, setAdvanced] = useState<string[]>([])
  const [curlOpen, setCurlOpen] = useState(false)
  const [wizard, setWizard] = useState(false)
  const catalogPrefs = (endpointId: string) => Object.values(PRE).find((x) => x[2] && x[2] === endpointId)?.[3] ?? 'author'
  const selectPreset = (id: string, name: string) => {
    const [type, url, endpointId, endpointFilter] = PRE[name]
    upd('eps', id, { preset: name, type, url, name, endpointId, endpointFilter })
  }
  const importCurl = async (provider: CurlProvider): Promise<string> => {
    // Hard guard as well as the disabled button: the modal is not the only way
    // this handler can be reached.
    if (vaultLocked()) throw Error('Unlock the key vault before adding a provider: its key and headers cannot be saved while it is locked.')
    const endpoint = {
      ...BLANK.eps(),
      name: provider.name,
      type: provider.type,
      url: provider.baseUrl,
      key: provider.key,
      auth: provider.auth,
      headers: headerBlockOf(provider.headers),
      model: provider.model,
      models: provider.model ? [provider.model] : [''],
      preset: provider.type === 'anthropic' ? 'Other Anthropic-compatible' : 'Other OpenAI-compatible',
    }
    const state = useS.getState()
    state.patch({ eps: [endpoint, ...state.eps] })
    const found = await discoverEndpointModels(endpoint, providerFetch)
    const live = useS.getState().eps.find((x) => x.id === endpoint.id)
    if (!live) return 'The endpoint was added, then removed before discovery finished.'
    const ids = found.entries.map((x) => x.id).filter(Boolean)
    if (provider.model && !ids.includes(provider.model)) ids.unshift(provider.model)
    const models = ids.length ? [...new Set(ids)] : (provider.model ? [provider.model] : [''])
    const names = Object.fromEntries(found.entries.filter((x) => x.name).map((x) => [x.id, x.name]))
    const contexts = Object.fromEntries(found.entries.filter((x) => x.context && x.context > 0).map((x) => [x.id, x.context!]))
    const modalities = Object.fromEntries(found.entries.filter((x) => x.inputModalities?.length).map((x) => [x.id, x.inputModalities!]))
    const paramLists = Object.fromEntries(found.entries.filter((x) => x.supportedParams?.length).map((x) => [x.id, x.supportedParams!]))
    s.upd('eps', endpoint.id, {
      ...modelListEdit({ ...live, models: live.models ?? endpoint.models }, models, Date.now(), provider.model || models[0] || ''),
      ...(Object.keys(names).length ? { modelNames: { ...live.modelNames, ...names } } : {}),
      ...(Object.keys(contexts).length ? { modelContext: { ...live.modelContext, ...contexts } } : {}),
      ...(Object.keys(modalities).length ? { modelModalities: { ...live.modelModalities, ...modalities } } : {}),
      ...(Object.keys(paramLists).length ? { modelParams: { ...live.modelParams, ...paramLists } } : {}),
    })
    if (found.entries.length) return `Added ${provider.name}. Found ${found.entries.length} model${found.entries.length === 1 ? '' : 's'} at ${found.workingUrl}.`
    return `Added ${provider.name}. ${found.error || 'No model list was found.'} The model from the cURL command is still ready to use, and failed model-list URLs are cached so they are not retried.`
  }
  const quickActions = <div className="space-y-2 py-3.5">
    <div className="flex flex-wrap gap-2">
      <Btn v="solid" icon={Plus} onClick={() => setWizard(true)}>Add endpoint</Btn>
      <Btn v="soft" icon={Terminal} onClick={() => setCurlOpen(true)}>Add provider from cURL</Btn>
    </div>
    <p className="text-xs text-mu">Most providers are listed. If yours is not, choose OpenAI-compatible — nearly every API speaks it.</p>
  </div>
  return (
    <Panel id="eps" n={eps.length}>
      <Section title="Your endpoints">
      <Anchor id="add-endpoint">{quickActions}</Anchor>
      <SortableCards k="eps" ids={eps.map((x) => x.id)} label="Endpoint" renderCard={(eid, handle) => {
        const e = eps.find((x) => x.id === eid)
        if (!e) return null
        const u = (p: object) => upd('eps', e.id, p)
        const provider = resolveProvider({ preset: e.preset, url: e.url })
        // A preset with its own URL never needs the field; a custom server
        // cannot work without one, so it is asked for in the card body.
        const needsUrl = !PRE[e.preset ?? '']?.[1]
        return (
          <Anchor key={eid} id={`ep-${e.id}`}>
          <Card handle={handle} icon={Server} title={editingName === e.id
            ? <Input autoFocus value={e.name} set={(v) => u({ name: v })} onBlur={() => setEditingName('')} onKeyDown={(ev) => { ev.stopPropagation(); if (ev.key === 'Enter' || ev.key === 'Escape') { ev.preventDefault(); setEditingName('') } }} onClick={(ev) => ev.stopPropagation()} aria-label="Endpoint name" size="sm" tone="bg" className="min-w-0 font-medium" />
            : <span className="inline-flex min-w-0 items-center gap-1.5"><span className="truncate">{e.name}</span><button type="button" title="Rename endpoint" aria-label="Rename endpoint" onClick={(ev) => { ev.stopPropagation(); setEditingName(e.id) }} className="grid size-6 shrink-0 place-items-center rounded-sm text-mu hover:bg-hov hover:text-tx"><Pencil size={13}/></button></span>} sub={e.model || 'No model id'} open0={!e.model && !e.key} muted={!e.on} right={<Toggle on={e.on} set={(v) => u({ on: v })} label={`Enable ${e.name}`} />}>
            <div className="space-y-3">
              <Anchor id="models"><section className="space-y-3 border-t border-bor/55 pt-4">
              <Field label="Preset"><SearchSelect ariaLabel="Endpoint preset" value={e.preset ?? presetForUrl(e.url)?.[0] ?? ''} set={(v) => v ? selectPreset(e.id, v) : u({ preset: '', endpointId: '', endpointFilter: 'author' })} opts={[[ '', 'Choose a preset'], ...Object.keys(PRE).map((k) => [k, k] as [string, string])]} placeholder="Search endpoints" /></Field>
              {needsUrl && <Field label="Base URL"><BaseUrlField url={e.url} set={(v: string) => u({ url: v })} type={e.type} /></Field>}
              <Field label="Models">
                <ModelsEditor e={e} update={u} />
              </Field>
              <Anchor id="model-behavior"><Field label="Model behavior" row>
                <Seg v={e.modelsMode ?? 'separate'} set={(modelsMode) => u({ modelsMode })} opts={[["separate", "Separate models"], ["playlist", "Treat as playlist"]]} />
              </Field></Anchor>
              </section></Anchor>
              <Anchor id="credentials"><section className="space-y-3 border-t border-bor/55 pt-4"><div className="text-sm font-medium">Credentials</div>
              <Field label="API key">
                <div className="relative">
                  <Input aria-label="Endpoint API key" type={show === e.id ? 'text' : 'password'} value={e.key} set={(v) => u({ key: v })} placeholder={locked ? 'Unlock the key vault to edit' : 'Leave empty for local servers'} disabled={locked} />
                  <button onClick={() => setShow(show === e.id ? '' : e.id)} aria-label={show === e.id ? 'Hide API key' : 'Show API key'} title={show === e.id ? 'Hide API key' : 'Show API key'} className="absolute right-2 top-1/2 -translate-y-1/2 text-mu hover:text-tx">{show === e.id ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                </div>
              </Field>
              {!provider && <Field label="Auth method" row>
                <Sel value={endpointAuthOf(e)} set={(v) => u({ auth: v as EndpointAuth })} opts={ENDPOINT_AUTH_OPTIONS} placeholder="Choose auth" />
              </Field>}
              <Field label="Extra headers">
                <Area rows={3} value={e.headers ?? ''} set={(v) => u({ headers: v })} placeholder={locked ? 'Unlock the key vault to edit' : 'HTTP-Referer: https://example.com\nX-Title: BYOK Chat'} className="font-mono text-xs" spellCheck={false} disabled={locked} />
              </Field>
              </section></Anchor>
              <Anchor id="advanced-connection"><details open={advanced.includes(e.id)} onToggle={(ev) => { const isOpen = ev.currentTarget.open; setAdvanced(current => isOpen ? [...new Set([...current, e.id])] : current.filter(id => id !== e.id)) }} className="border-t border-bor/55"><summary className="flex cursor-pointer list-none items-center gap-2 py-3 text-sm font-medium text-mu"><span>Advanced connection settings</span><ChevronRight size={16} aria-hidden="true" className={cx('transition-transform', advanced.includes(e.id) && 'rotate-90')} /></summary><div className="space-y-3 pb-1">
                {!needsUrl && <Field label="Base URL"><Input value={e.url} set={(v) => { const match = presetForUrl(v); u({ url: v, ...(match ? { preset: match[0], endpointId: match[1][2], endpointFilter: match[1][3] } : { preset: '', endpointId: '', endpointFilter: 'author' }) }) }} placeholder="https://…/v1" /></Field>}
                <Field label="API format" row><Seg label="API format" v={e.type} set={(v) => u({ type: v })} opts={[[ 'openai', 'OpenAI-compatible'], ['anthropic', 'Anthropic Messages']]} /></Field>
                <Field label="Endpoint ID"><Input value={e.endpointId ?? presetForUrl(e.url)?.[1][2] ?? ''} set={(endpointId) => u({ endpointId, endpointFilter: catalogPrefs(endpointId) })} placeholder="e.g. anthropic" /></Field>
                {provider?.accountScoped && <Field label="Account ID"><Input value={e.accountId ?? ''} set={(accountId) => u({ accountId })} placeholder="Cloudflare account ID" /></Field>}
                {provider?.gatewayHeader && <Field label={provider.gatewayHeader.label}><Input value={e.gatewayId ?? ''} set={(gatewayId) => u({ gatewayId })} placeholder="Optional AI Gateway id" /></Field>}
                <Field label="Request routing" row>
                  <Seg label="Request routing" v={(s.prefs.proxyMode ?? 'auto') as 'auto' | 'always' | 'off'} set={(v) => s.patch({ prefs: { ...s.prefs, proxyMode: v } })} opts={[['auto', 'Auto'], ['always', 'Always relay'], ['off', 'Direct only']]} />
                </Field>
              </div></details></Anchor>
            </div>
            {useS.getState().prefs.showModelPricing && modelsOf(e).length > 0 && <Anchor id="model-pricing"><div className="space-y-3 border-t border-bor/55 pt-4">
              <div className="text-sm font-medium">Model pricing</div>
              {modelsOf(e).map((model) => {
                const price = e.prices?.[model] ?? { input: 0, output: 0 }
                const detect = async () => {
                  try {
                    const base = e.url.trim().replace(/\/+$/, '')
                    const res = await providerFetch(`${base}/models`, { headers: e.key ? { authorization: `Bearer ${e.key}` } : {} })
                    if (!res.ok) throw Error(`Catalog request failed (HTTP ${res.status})`)
                    const body = await res.json()
                    const item = body.data?.find((x: any) => x.id === model)
                    if (!item?.pricing?.prompt || !item?.pricing?.completion) throw Error('This model has no published token pricing in the catalog.')
                    const round2 = (n: number) => Math.round((n + Number.EPSILON) * 1e4) / 1e4
                    // Re-read after the fetch: prices edited while it was in
                    // flight must not be overwritten by the stale snapshot.
                    const cur = useS.getState().eps.find((x) => x.id === e.id) ?? e
                    // OpenRouter publishes the cache rates alongside the base
                    // ones; keep them so cached prompt tokens can be billed at
                    // their real (discounted / surcharged) price.
                    const read = Number(item.pricing.input_cache_read ?? 0) * 1e6
                    const write = Number(item.pricing.input_cache_write ?? 0) * 1e6
                    const mods = Array.isArray(item.architecture?.input_modalities) ? item.architecture.input_modalities.map((m: unknown) => String(m).toLowerCase()).filter(Boolean) as string[] : []
                    const params = Array.isArray(item.supported_parameters) ? item.supported_parameters.map((m: unknown) => String(m).toLowerCase()).filter(Boolean) as string[] : []
                    u({ prices: { ...cur.prices, [model]: { input: round2(Number(item.pricing.prompt) * 1e6), output: round2(Number(item.pricing.completion) * 1e6), source: 'openrouter', ...(read > 0 ? { cacheRead: round2(read) } : {}), ...(write > 0 ? { cacheWrite: round2(write) } : {}) } }, ...(Number(item.context_length) > 0 ? { modelContext: { ...cur.modelContext, [model]: Number(item.context_length) } } : {}), ...(mods.length && !cur.modelModalities?.[model] ? { modelModalities: { ...cur.modelModalities, [model]: mods } } : {}), ...(params.length ? { modelParams: { ...cur.modelParams, [model]: params } } : {}) })
                  } catch (x: any) { useS.getState().patch({ notice: { t: x?.message ?? 'Could not detect a price.' } }) }
                }
                const setPrice = (kind: 'input' | 'output', value: string) => u({ prices: { ...e.prices, [model]: { ...price, [kind]: Math.max(0, Math.round(((Number(value) || 0) + Number.EPSILON) * 100) / 100), source: 'manual' } } })
                // Cache rates are optional: clearing a field deletes the key so
                // prices fall back to the plain input rate again.
                const setCache = (kind: 'cacheRead' | 'cacheWrite', value: string) => {
                  const next: ModelPrice = { ...price }
                  if (value.trim() === '') delete next[kind]
                  else next[kind] = Math.max(0, Math.round(((Number(value) || 0) + Number.EPSILON) * 100) / 100)
                  u({ prices: { ...e.prices, [model]: next } })
                }
                return <div key={model} className="border-l border-bor/70 pl-3">
                  <div className="mb-2 truncate text-sm font-medium">{model}</div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="text-xs text-mu">Input $/1M<Input type="number" min="0" step="0.01" value={price.input} set={(v) => setPrice('input', v)} size="xs" className="mt-1" /></label>
                    <label className="text-xs text-mu">Output $/1M<Input type="number" min="0" step="0.01" value={price.output} set={(v) => setPrice('output', v)} size="xs" className="mt-1" /></label>
                    <label className="text-xs text-mu">Cache read $/1M<Input type="number" min="0" step="0.01" value={price.cacheRead ?? ''} set={(v) => setCache('cacheRead', v)} placeholder={String(price.input)} size="xs" className="mt-1" /></label>
                    <label className="text-xs text-mu">Cache write $/1M<Input type="number" min="0" step="0.01" value={price.cacheWrite ?? ''} set={(v) => setCache('cacheWrite', v)} placeholder={String(price.input)} size="xs" className="mt-1" /></label>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2"><span className="text-xs text-mu">{price.source === 'openrouter' || price.source === 'provider' ? 'Detected price' : e.prices?.[model] ? 'Entered manually' : 'No price set'}</span>{/openrouter\.ai/i.test(e.url) && <Btn sm icon={Search} onClick={detect}>Auto-detect</Btn>}</div>
                </div>
              })}
            </div></Anchor>}
            <Anchor id="test-connection"><TestRow e={e} /></Anchor>
            <Acts k="eps" id={e.id} />
          </Card>
          </Anchor>
        )
      }} />
      {!!eps.length && <TestAllEndpoints eps={eps} />}
      </Section>
      <Section title="Key vault">
        <KeyVaultPanel />
      </Section>
      <Section title="Helper models" hint="Each helper runs on one model, or on a whole playlist in its list order.">
        <HelperModels />
      </Section>
      <Section title="Model pricing">
        <Anchor id="model-pricing-toggle">
          <SettingRow label="Show model pricing controls" hint="Adds input and output price fields to every endpoint card."><Toggle on={s.prefs.showModelPricing} set={(showModelPricing) => s.patch({ prefs: { ...s.prefs, showModelPricing } })} label="Show model pricing controls" /></SettingRow>
        </Anchor>
      </Section>
      {wizard && <EndpointWizard close={() => setWizard(false)} />}
      {curlOpen && <CurlImportModal close={() => setCurlOpen(false)} importProvider={importCurl} locked={locked} />}
    </Panel>
  )
}



/* The {variable} placeholders a system prompt can use, described in the
 * help tooltip instead of insert buttons. */
