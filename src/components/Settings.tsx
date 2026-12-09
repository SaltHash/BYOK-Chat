import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { X, Plus, Trash2, ArrowUp, ArrowDown, CornerDownRight, ChevronLeft, ChevronRight, Eye, EyeOff, Play, ShieldCheck, Shield, Download, Upload, Check, CircleCheck, CircleX, Cpu, Route, GripVertical, Server, ListMusic, ScrollText, Terminal, Wrench, TrendingUp, Search, Brain, Pencil, Sparkles, RotateCcw, SlidersHorizontal, FlaskConical, Library, Database, Lock, LockOpen, LayoutTemplate, Share2, Plug, Image as ImageIcon, Code2, Star, TriangleAlert } from 'lucide-react'
import { discoveredModelPatch, modelListEdit, priceText, tierAllowed } from '../models'
import { useS, useSConfig, PRE, BLANK, SEARCH_PROVIDERS, READER_PROVIDERS, FEATURES, LIBRARY_ITEMS, FEATURE_TABS, FEATURE_WIDGETS, DEFAULT_LIBRARY_SHOW, DEFAULT_ADVANCED, featOn, normSearch, normLogDetail, normDocs, usable, modelsOf, modelNameOf, helperRef, helperPlRef, helperFlowModelsOf, isPlaylistRef, splitHelperRef, favRef, toggleFavRef, pageSummaryEffortOf, readerSummaryModelsOf, MODEL_TIERS, TOOL_ROUNDS_DEFAULT, TOOL_ROUNDS_MIN, TOOL_ROUNDS_BASE_MAX, TOOL_ROUNDS_MAX, toolRoundLimitOf, isToolRoundsUnlimited, GENERAL_PROMPT_TEXT, STARTUP_MODES, normStartup, PROMPT_RECALL_MODES, normPromptRecall, uid, REPLY_METRICS, DEFAULT_REPLY_STATS, HELPER_TASKS, HELPER_REQUIRED, helperAutoEffort, type HelperTask, type ReplyMetric, type ReplyModelLabel, type Kind, type FeatureId, type DocPrefs, type ModelPrice } from '../store'
import { normSkills, resolveSkill, validateCustomSkill, enabledSkills, slugifySkillId, BUILTIN_SKILLS, SKILL_TOOL_NAME, SKILL_CREATE_TOOL_NAME, type SkillState } from '../skills'
import { SKILL_SOURCES, installListing, loadSkillCatalog, searchListings, type SkillListing } from '../skillCatalog'
import { findDuplicatePairs, mergeMemory } from '../recall'
import { TOOL_REGISTRY, can, stream } from '../engine'
import { CI, TOOLS, WIDGETS, KEYS, orderTools } from '../meta'
import { SETTINGS_TABS, SETTINGS_GROUPS, SETTINGS_TAB_HINTS, visibleTabs, searchSettings, splitSettingTarget, settingDomId } from '../settingsCatalog'
import { normQualityFavs, type GlobalPrompt, type PromptQuality, type Quality } from '../flair'
import { DataTab, KeysTab, TestRow, TestAllEndpoints } from './Extra'
import { ToolAccessCard } from './ToolAccess'
import { Btn, Field, Input, Area, Sel, SearchInput, SearchSelect, Toggle, Seg, RangeSlider, Checkbox, Radio, Dialog, DialogPanel, Modal, Chip, Confirm, cx, type Ic } from './ui'
import { Anchor, Panel, Section, SettingRow, fadeDurationLabel } from './settingsPrimitives'
import { SortableList, useFlipAnimate, type SortHandleProps, type SortItemApi } from './dnd'
import { fetchModelCatalogCached, clearCatalogCache, prefetchModelCatalog, fetchModelProviders, filterCatalogByEndpoint, prioritizeProviderRows, discoverEndpointModels, clearModelDiscoveryCache, type CatalogEntry, type CatalogProvider, type CatalogSource } from '../catalog'
import { resolveProvider } from '../providerRegistry'
import { apiCompanyOf, apiUrlFor } from '../endpointUrl'
import { parseCurlCommand, type CurlProvider } from '../curlImport'
import { ENDPOINT_AUTH_OPTIONS, endpointAuthOf, headerBlockOf, type EndpointAuth } from '../endpointAuth'
import { providerFetch } from '../net'
import { WORKSPACE_TEMPLATES } from '../workspace'
import { probeMcpServer, mcpToolName, parseMcpConfig, envBlockOf, parseEnvBlock, isMcpReady, isStdioMcp, type McpServer } from '../mcp'
import { BLANK_IMAGE_GEN, IMAGE_SIZES, normImageGen } from '../imagegen'
import { BLANK_CODE_RUN, CODE_OUTPUT_MAX, CODE_TIMEOUT_MAX, CODE_TIMEOUT_MIN, normCodeRun, PYODIDE_DEFAULT_URL } from '../codesandbox'
import { SANDBOX_PROVIDERS, availableCodeLanguages, sandboxConfigured, codeLangLabelOf, E2B_DEFAULT_BASE, E2B_DEFAULT_HOST, E2B_DEFAULT_TEMPLATE, PISTON_DEFAULT_BASE, JUDGE0_DEFAULT_BASE, type SandboxProvider } from '../sandbox'
import { normVoice, VOICE_LANGS, speak, stopSpeaking, speechAvailable, dictationAvailable } from '../voice'
import { USAGE_PERIODS } from '../usageStats'
import { normCompactAt } from '../compaction'
import { ARCHIVE_RETENTION_NEVER, archiveRetentionLabel, normArchiveDays } from '../archive'
import { ErrorBoundary } from './ErrorBoundary'
import { fadeMsOf } from '../replyFade'
import { AppearanceSettings } from './AppearanceSettings'
import { VAULT_MIN_PASSPHRASE, vaultOptions } from '../storage/keyVault'
import { changeVaultSecurity, disableVault, enableVault, lockVault, unlockVault, useVaultLocked, vaultLocked, vaultStatus } from '../storage/vaultRuntime'
import { normalizeVaultOptions, vaultCostLabel, vaultOptionsSummary, vaultWorkUnits, VAULT_OPTION_LIMITS, type VaultCipher, type VaultHash, type VaultOptions } from '../storage/vaultKdf'

const TABS = SETTINGS_TABS
// The stats dashboard is a large, self-contained surface. Keep it out of the
// Settings chunk until its tab is actually opened.
const UsageStats = lazy(() => import('./UsageStats').then((m) => ({ default: m.UsageStats })))
const ArenaTab = lazy(() => import('./Arena').then((m) => ({ default: m.ArenaTab })))
/** Briefly highlight a deep-linked section after scrolling to it. */
export function flashAnchor(anchor: string) {
  try {
    const el = document.getElementById(settingDomId(anchor))
    if (!el) return
    el.scrollIntoView({ block: 'start', behavior: 'smooth' })
    el.classList.add('setting-flash')
    setTimeout(() => el.classList.remove('setting-flash'), 1600)
  } catch { /* ignore */ }
}
/** Jump to another setting from inside a tab (tabs don't receive setTab). */
export const goSetting = (t: string) => {
  try { window.dispatchEvent(new CustomEvent('byok:setting', { detail: t })) } catch { /* ignore */ }
}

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
      <div className="space-y-2 rounded-lg border border-bor/60 p-2.5">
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
    <div className="space-y-2 rounded-lg border border-bor/60 p-2.5">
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
    <div className="space-y-3 rounded-xl bg-bg p-3">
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
/** Readable label for a helper-model ref (`<epId>::<model>` or ''). */
export const helperLabel = (s: { eps: any[]; pls?: any[] }, ref: string, emptyLabel: string) => {
  if (!ref) return emptyLabel
  const [id, model] = splitHelperRef(ref)
  if (isPlaylistRef(id)) {
    const pl = (s.pls ?? []).find((p) => p.id === model)
    return pl ? `Playlist: ${pl.name}` : 'Removed playlist'
  }
  const e = s.eps.find((x) => x.id === id)
  if (!e) return 'Removed endpoint'
  const m = model && modelsOf(e).includes(model) ? model : e.model
  return `${e.name} · ${modelNameOf(e, m || model)}`
}
/** Pointer card replacing a removed duplicate helper-model picker. */
function HelperPointer({ anchor, title, current }: { anchor: string; title: string; current: string }) {
  return (
    <Anchor id={anchor}>
      <SettingRow label={<><span className="block">{title}</span><span className="mt-0.5 block text-xs text-mu">Current: <span className="text-tx">{current}</span></span></>}>
        <Btn v="soft" icon={Cpu} onClick={() => goSetting('eps#helper-models')}>Open helper models</Btn>
      </SettingRow>
    </Anchor>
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
  // size: same width, and the Menu height preference as its height.
  const pickerHeight = useS((st) => st.prefs.modelPickerHeight ?? 480)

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
  const enter = (ev: { key: string; preventDefault: () => void }) => {
    if (ev.key !== 'Enter') return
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

/* Anchors inside a collapsed card are not in the DOM, so a deep link
 * (palette → Settings) could not reach them. `Card` collects the `Anchor` ids
 * in its children and opens itself when one of them is requested. */
const collectAnchors = (node: ReactNode, out: string[] = []): string[] => {
  if (Array.isArray(node)) { for (const n of node) collectAnchors(n, out); return out }
  if (!node || typeof node !== 'object' || !('props' in (node as object))) return out
  const el = node as { type?: unknown; props?: { id?: unknown; children?: ReactNode } }
  if (el.type === Anchor && typeof el.props?.id === 'string') out.push(el.props.id)
  if (el.props?.children !== undefined) collectAnchors(el.props.children, out)
  return out
}

export function Card({ icon: I, title, sub, right, open0, open, onOpenChange, handle, children, muted }: { icon: Ic; title: ReactNode; sub?: string; right?: ReactNode; open0?: boolean; /** Controlled open state, for a tab that opens its card from a header button. */ open?: boolean; onOpenChange?: (open: boolean) => void; handle?: SortHandleProps | null; children?: ReactNode; muted?: boolean }) {
  const [inner, setInner] = useState(!!open0)
  const o = open ?? inner
  const setO = (v: boolean) => { setInner(v); onOpenChange?.(v) }
  const hasBody = children != null && children !== false
  const anchorKey = useMemo(() => collectAnchors(children).join('|'), [children])
  useEffect(() => {
    if (!anchorKey) return
    const ids = anchorKey.split('|')
    const onRequest = (e: Event) => {
      const a = (e as CustomEvent<string>).detail
      if (typeof a === 'string' && ids.includes(a)) setO(true)
    }
    window.addEventListener('byok:anchor', onRequest)
    return () => window.removeEventListener('byok:anchor', onRequest)
  }, [anchorKey])
  return (
    <div>
      <div className="flex items-center gap-3 py-3">
        {handle && <span {...handle} title="Drag to reorder" className="dnd-handle -mr-1 cursor-grab text-mu"><GripVertical size={16} /></span>}
        <div role={hasBody ? 'button' : undefined} tabIndex={hasBody ? 0 : undefined} onClick={hasBody ? () => setO(!o) : undefined} onKeyDown={hasBody ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setO(!o) } } : undefined} className={cx('flex min-w-0 flex-1 items-center gap-2.5 text-left', hasBody && 'cursor-pointer')}>
          <I size={16} className={cx('shrink-0', muted ? 'text-mu/60' : 'text-mu')} />
          <span className="min-w-0"><span className="block truncate text-sm font-medium">{title}</span>{sub && <span className="block truncate text-xs text-mu">{sub}</span>}</span>
        </div>
        {right}
        {hasBody && <Btn sm icon={ChevronRight} title={o ? 'Collapse' : 'Expand'} onClick={() => setO(!o)} className={cx('transition-transform', o && 'rotate-90')} />}
      </div>
      {hasBody && o && <div className="space-y-4 pb-4">{children}</div>}
    </div>
  )
}

/** Vertical reorder list for settings cards with continuous spatial reflow. */
function SortableCards({ k, ids, label, renderCard }: { k: Kind; ids: string[]; label: string; renderCard: (id: string, handle: SortHandleProps) => ReactNode }) {
  const reorder = useS((s) => s.reorder)
  return (
    <SortableList
      ids={ids}
      onCommit={(from, to) => { if (from !== to) reorder(k, ids[from], ids[to]) }}
      label={label}
      className="space-y-3"
      renderItem={(id, api: SortItemApi) => renderCard(id, api.handleProps(`Reorder ${label}`))}
    />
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

function Acts({ k, id }: { k: Kind; id: string }) {
  const { move, del } = useSConfig()
  return (
    <div className="flex items-center gap-1 pt-1">
      <Btn icon={ArrowUp} title="Move up" onClick={() => move(k, id, -1)} />
      <Btn icon={ArrowDown} title="Move down" onClick={() => move(k, id, 1)} />
      <span className="flex-1" />
      <Btn v="danger" icon={Trash2} onClick={() => del(k, id)}>Remove</Btn>
    </div>
  )
}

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
      <button title="Remove model" onClick={() => setModels(models.filter((_, j) => j !== i))} className="grid size-7 place-items-center rounded-md text-mu hover:bg-hov hover:text-er"><Trash2 size={14} /></button>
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
      <Btn v="soft" onClick={() => { clearModelDiscoveryCache(e.url); clearCatalogCache(e.id); void loadCatalog() }} title="Clear cached working and failed model-list URLs for this endpoint, then probe them again.">Retry model-list checks</Btn></div>
      {catalogState && <p className="text-xs text-mu">{catalogState}</p>}
      <SearchInput value={query} set={setQuery} label="Search available models" placeholder="Search available models" />
      <div className="space-y-1">{[...catalog].sort((a,b) => modelIdCompare(storedId(a.id).replace(/^~+/, ''), storedId(b.id).replace(/^~+/, ''))).filter(x => `${x.name.replace(/^~+/, '')} ${storedId(x.id).replace(/^~+/, '')}`.toLowerCase().includes(query.toLowerCase()) && !models.includes(storedId(x.id))).slice(0,250).map(x => { const id = storedId(x.id), visibleId = id.replace(/^~+/, ''), checked = selectedModels.includes(id); return <Checkbox key={x.id} checked={checked} set={() => setSelectedModels(checked ? selectedModels.filter(m => m !== id) : [...selectedModels, id])} label={visibleId} sub={(x.context || x.inputPrice !== undefined || x.outputPrice !== undefined) ? [x.context ? `${contextLabel(x.context)} context` : '', x.inputPrice !== undefined ? `$${priceText(x.inputPrice)}/M in` : '', x.outputPrice !== undefined ? `$${priceText(x.outputPrice)}/M out` : ''].filter(Boolean).join(' · ') : undefined} className="w-full px-2 py-2 hover:bg-hov" />})}
        {query.trim() && !models.includes(catalogId(query.trim())) && <Checkbox checked={searchIdea === catalogId(query.trim())} set={() => setSearchIdea(searchIdea === catalogId(query.trim()) ? null : catalogId(query.trim()))} label={`Add “${catalogId(query.trim())}” model`} className="w-full px-2 py-2 hover:bg-hov" />}
      </div>
    </Dialog>}
  </div>
}

function FeaturesTab() {
  const s = useSConfig()
  const F = s.features
  const setF = (id: FeatureId, on: boolean) => s.patch({ features: { ...F, [id]: on } })
  const [confirm, setConfirm] = useState<'stats' | 'memory' | null>(null)
  const toggle = (id: FeatureId, on: boolean) => {
    // Destructive-adjacent disables ask first: delete existing data or keep it dormant.
    if (!on && (id === 'stats' || id === 'memory')) { setConfirm(id); return }
    setF(id, on)
    if (id === 'widgets' && on === false) s.patch({ rail: false })
  }
  // Each feature row uses its own settings tab icon; features without a tab keep a fallback.
  const iconFor = (id: FeatureId): Ic => {
    if (id === 'library') return Library
    return TABS.find(([k]) => (FEATURE_TABS[id] ?? []).includes(k))?.[2] ?? SlidersHorizontal
  }
  const order = (s.featureOrder ?? []).filter((id) => FEATURES.some(([f]) => f === id))
  for (const [id] of FEATURES) if (!order.includes(id)) order.push(id)
  const move = (id: FeatureId, d: number) => {
    const next = [...order], i = next.indexOf(id), j = i + d
    if (i < 0 || j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j], next[i]]
    s.patch({ featureOrder: next })
  }
  const byId = (id: FeatureId) => FEATURES.find(([f]) => f === id)!
  return (
    <Panel id="features">
      <Section title="Feature switches">
      <Anchor id="show-disabled-features">
      <div className="flex items-center justify-between gap-3 rounded-xl bg-surf p-3">
        <div className="min-w-0">
          <div className="text-sm font-medium">Show disabled features</div>
        </div>
        <Toggle on={s.prefs.showDisabledFeatures === true} set={(showDisabledFeatures) => s.patch({ prefs: { ...s.prefs, showDisabledFeatures } })} label="Show disabled features" />
      </div>
      </Anchor>
      {order.map((id) => {
        const [, label] = byId(id)
        return (
        <Anchor key={id} id={`feature-${id}`}>
        <Card icon={iconFor(id)} title={label} muted={!F[id]} right={<span className="flex items-center gap-1"><Btn sm icon={ArrowUp} title={`Move ${label} up`} disabled={order.indexOf(id) === 0} onClick={() => move(id, -1)} /><Btn sm icon={ArrowDown} title={`Move ${label} down`} disabled={order.indexOf(id) === order.length - 1} onClick={() => move(id, 1)} /><Toggle on={!!F[id]} set={(on) => toggle(id, on)} label={`Enable ${label}`} /></span>} />
        </Anchor>
        )
      })}
      </Section>
      {confirm === 'stats' && (
        <Dialog title="Turn off stats?" icon={TrendingUp} close={() => setConfirm(null)} width="sm" footer={<div className="flex w-full flex-col gap-2">
          <Btn v="danger" onClick={() => { s.resetStats(); setF('stats', false); setConfirm(null) }}>Delete totals and turn off</Btn>
          <Btn v="soft" onClick={() => { setF('stats', false); setConfirm(null) }}>Keep totals and turn off</Btn>
          <Btn v="soft" onClick={() => setConfirm(null)}>Cancel</Btn>
        </div>} />
      )}
      {confirm === 'memory' && (
        <Dialog title="Turn off memory?" icon={Brain} close={() => setConfirm(null)} width="sm" footer={<div className="flex w-full flex-col gap-2">
          <Btn v="danger" onClick={() => { s.patch({ memories: [] }); setF('memory', false); setConfirm(null) }}>Delete all memories and turn off</Btn>
          <Btn v="soft" onClick={() => { setF('memory', false); setConfirm(null) }}>Keep memories and turn off</Btn>
          <Btn v="soft" onClick={() => setConfirm(null)}>Cancel</Btn>
        </div>} />
      )}
    </Panel>
  )
}

const HELPER_EFFORT_LABELS: Record<string, string> = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }
const HELPER_EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const helperEffortLabel = (level: string): string => HELPER_EFFORT_LABELS[level.toLowerCase()] ?? level.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase())
const helperEffortRank = (level: string): number => {
  const i = HELPER_EFFORT_ORDER.indexOf(level.toLowerCase())
  return i < 0 ? HELPER_EFFORT_ORDER.length : i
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
  const unique = new Set([refs.cls, refs.recall, refs.title, refs.page])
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
      prefs: { ...s.prefs, titleEp: ep, titleModel: model, recallEp: ep, recallModel: model, compactEp: ep, compactModel: model },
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
    else if (which === 'page') s.patch({ search: { ...search, readerSummaryEp: isPlaylistRef(ep) ? '' : ep, readerSummaryModel: isPlaylistRef(ep) ? '' : model, readerSummaryFlow: isPlaylistRef(ep), readerSummaryPl: isPlaylistRef(ep) ? model : '', readerSummary: !!ep } })
    else if (ref === 'main' || ref === 'none' || !ref) s.patch({ prefs: { ...s.prefs, compactEp: ref || 'main', compactModel: '' } })
    else s.patch({ prefs: { ...s.prefs, compactEp: ep, compactModel: model } })
  }
  const handleOpts = (ref: string): [string, string][] => [['main', 'The replying model'], ['none', 'Off (trim instead)'], ...withCurrent(singleOpts.slice(1), ref)]
  const row = (label: string, task: HelperTask, ref: string, set: (v: string) => void, list: [string, string][] = singleOpts) => {
    const error = HELPER_REQUIRED.includes(task) && !ref ? REQUIRED_HELPER_ERROR : undefined
    return (
    <div>
      <SettingRow label={label}>
        <div className="flex w-60 max-w-full flex-col items-end gap-1">
          <Sel value={ref} set={set} opts={withCurrent(list, ref)} inline />
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-mu">Reasoning</span>
            <Sel value={storedEffort(task)} set={(v) => setEffort(task, v)} opts={effortOpts(task, ref)} inline />
          </div>
        </div>
      </SettingRow>
      {error && <p className="pb-2 text-xs text-er">{error}</p>}
    </div>
  )
  }
  /* Model routing is the one required helper: a multi-model playlist cannot
   * choose a model without it, so choosing None is an error, not a fallback. */
  const REQUIRED_HELPER_ERROR = 'This helper is required: model routing picks the model for multi-model playlists, and a reply that needs it fails while it is set to None.'
  return (
    <Anchor id="helper-models">
      <div className="py-1">
        <div className="flex flex-wrap items-center justify-between gap-3 py-2">
          <div className="min-w-0">
            <div className="text-sm font-medium">Helper flows</div>
            <p className="text-xs text-mu">Each helper runs on one model, or on a whole playlist in its list order.</p>
          </div>
          <Seg label="Helper flow source" v={source} set={setSource} opts={[['ep', 'Models', Cpu], ['pl', 'Playlists', ListMusic]]} />
        </div>
        <SettingRow label="Model for all helpers"><div className="w-60 max-w-full"><Sel value={main} set={setAll} opts={withCurrent(opts, main)} inline /></div></SettingRow>
        <SettingRow label="Reasoning level for all helpers"><div className="w-60 max-w-full"><Sel value={bulkEffort} set={setAllEfforts} opts={bulkOpts} inline /></div></SettingRow>
        <p className="pb-2 text-xs text-mu">A helper whose model does not offer the level runs at its automatic level.</p>
        <details className="group" open>
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 py-3 text-sm [&::-webkit-details-marker]:hidden">
            <span>Per-task models</span>
            <ChevronRight size={16} className="text-mu transition-transform group-open:rotate-90" />
          </summary>
          <div className="space-y-4 pb-3">
            <div className="space-y-1">
              <p className="px-0 text-xs font-medium text-mu">Decision helpers</p>
              {row('Model routing', 'cls', refs.cls, (v) => setOne('cls', v))}
              {row('Memory recall', 'recall', refs.recall, (v) => setOne('recall', v))}
            </div>
            <div className="space-y-1">
              <p className="px-0 text-xs font-medium text-mu">Writing helpers</p>
              {row('Chat titles', 'title', refs.title, (v) => setOne('title', v))}
              {row('Context handoff', 'compact', refs.compact, (v) => setOne('compact', v), handleOpts(refs.compact))}
              {row('Page summaries', 'page', refs.page, (v) => setOne('page', v))}
              <p className="px-0 pb-1 text-xs text-mu">With a helper set to None: model routing stops playlists that need it with an error; memory recall ranks on this device; chat titles are left alone; context handoff trims instead (or uses the replying model); page reads send the raw page. A playlist flow tries its models in order until one answers.</p>
            </div>
          </div>
        </details>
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

function Eps() {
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
  const quickActions = <div className="space-y-2">
    <div className="flex flex-wrap gap-2">
      <Btn v="solid" icon={Plus} onClick={() => setWizard(true)}>Add endpoint</Btn>
      <Btn v="soft" icon={Terminal} onClick={() => setCurlOpen(true)}>Add provider from cURL</Btn>
    </div>
    <p className="text-xs text-mu">Most providers are listed. If yours is not, choose OpenAI-compatible — nearly every API speaks it.</p>
  </div>
  return (
    <Panel id="eps" n={eps.length}>
      <Section title="Endpoints">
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
              <Anchor id="models"><section className="space-y-3 rounded-xl bg-bg p-3">
              <Field label="Preset"><SearchSelect ariaLabel="Endpoint preset" value={e.preset ?? presetForUrl(e.url)?.[0] ?? ''} set={(v) => v ? selectPreset(e.id, v) : u({ preset: '', endpointId: '', endpointFilter: 'author' })} opts={[[ '', 'Choose a preset'], ...Object.keys(PRE).map((k) => [k, k] as [string, string])]} placeholder="Search endpoints" /></Field>
              {needsUrl && <Field label="Base URL"><BaseUrlField url={e.url} set={(v: string) => u({ url: v })} type={e.type} /></Field>}
              <Field label="Models">
                <ModelsEditor e={e} update={u} />
              </Field>
              <Anchor id="model-behavior"><Field label="Model behavior" row>
                <Seg v={e.modelsMode ?? 'separate'} set={(modelsMode) => u({ modelsMode })} opts={[["separate", "Separate models"], ["playlist", "Treat as playlist"]]} />
              </Field></Anchor>
              </section></Anchor>
              <Anchor id="credentials"><section className="space-y-3 rounded-xl bg-bg p-3"><div className="text-sm font-medium">Credentials</div>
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
              <Anchor id="advanced-connection"><details open={advanced.includes(e.id)} onToggle={(ev) => { const isOpen = ev.currentTarget.open; setAdvanced(current => isOpen ? [...new Set([...current, e.id])] : current.filter(id => id !== e.id)) }} className="rounded-xl bg-bg px-3"><summary className="flex cursor-pointer list-none items-center gap-2 py-3 text-sm font-medium text-mu"><span>Advanced connection settings</span><ChevronRight size={16} aria-hidden="true" className={cx('transition-transform', advanced.includes(e.id) && 'rotate-90')} /></summary><div className="space-y-3 pb-3">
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
            {useS.getState().prefs.showModelPricing && modelsOf(e).length > 0 && <Anchor id="model-pricing"><div className="space-y-3 rounded-xl bg-bg p-3">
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
                return <div key={model} className="rounded-lg bg-surf p-3">
                  <div className="mb-2 truncate text-sm font-medium">{model}</div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="text-xs text-mu">Input $/1M<Input type="number" min="0" step="0.01" value={price.input} set={(v) => setPrice('input', v)} size="xs" tone="bg" className="mt-1" /></label>
                    <label className="text-xs text-mu">Output $/1M<Input type="number" min="0" step="0.01" value={price.output} set={(v) => setPrice('output', v)} size="xs" tone="bg" className="mt-1" /></label>
                    <label className="text-xs text-mu">Cache read $/1M<Input type="number" min="0" step="0.01" value={price.cacheRead ?? ''} set={(v) => setCache('cacheRead', v)} placeholder={String(price.input)} size="xs" tone="bg" className="mt-1" /></label>
                    <label className="text-xs text-mu">Cache write $/1M<Input type="number" min="0" step="0.01" value={price.cacheWrite ?? ''} set={(v) => setCache('cacheWrite', v)} placeholder={String(price.input)} size="xs" tone="bg" className="mt-1" /></label>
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
      <Section title="Helper models">
        <HelperModels />
        <Anchor id="model-pricing-toggle">
          <SettingRow label="Show model pricing controls"><Toggle on={s.prefs.showModelPricing} set={(showModelPricing) => s.patch({ prefs: { ...s.prefs, showModelPricing } })} label="Show model pricing controls" /></SettingRow>
        </Anchor>
      </Section>
      {wizard && <EndpointWizard close={() => setWizard(false)} />}
      {curlOpen && <CurlImportModal close={() => setCurlOpen(false)} importProvider={importCurl} locked={locked} />}
    </Panel>
  )
}



/* The {variable} placeholders a system prompt can use, described in the
 * help tooltip instead of insert buttons. */

function QualityEditor({ initial, existingIds, close, save }: { initial?: Quality; existingIds: string[]; close: () => void; save: (q: Quality) => void }) {
  const [label, setLabel] = useState(initial?.label ?? '')
  const [desc, setDesc] = useState(initial?.desc ?? '')
  const [text, setText] = useState(initial?.text ?? '')
  const [effort, setEffort] = useState<'none' | 'lowest' | 'highest'>(initial?.effect?.effort ?? 'none')
  const [skillsOff, setSkillsOff] = useState(initial?.effect?.skillsOff === true)
  const [safetyAsk, setSafetyAsk] = useState(initial?.effect?.safety === 'ask')
  const ok = label.trim().length > 0
  const submit = () => {
    if (!ok) return
    const base = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `quality-${uid()}`
    let id = initial?.id ?? base
    if (!initial) {
      let n = 2
      while (existingIds.includes(id)) id = `${base}-${n++}`
    }
    const effect = {
      ...(effort !== 'none' ? { effort } : {}),
      ...(skillsOff ? { skillsOff: true } : {}),
      ...(safetyAsk ? { safety: 'ask' as const } : {}),
    }
    save({ id, label: label.trim().slice(0, 60), desc: desc.trim().slice(0, 200), text, ...(Object.keys(effect).length ? { effect } : {}) })
  }
  return (
    <Dialog title={initial ? 'Edit quality' : 'New quality'} icon={Sparkles} close={close} width="xl" scroll
      footer={<><Btn v="soft" onClick={close}>Cancel</Btn><Btn v="solid" disabled={!ok} onClick={submit}>{initial ? 'Save quality' : 'Add quality'}</Btn></>}>
        <Field label="Name"><Input value={label} set={setLabel} placeholder="e.g. Evidence-led" maxLength={60} /></Field>
        <Field label="Short description"><Input value={desc} set={setDesc} placeholder="What this quality changes" maxLength={200} /></Field>
        <Field label="Prompt addition"><Area rows={6} value={text} set={setText} placeholder="Write the instruction the model should always follow…" /></Field>
        <Field label="Reasoning effort"><Seg v={effort} set={setEffort} opts={[['none', 'Model default'], ['lowest', 'Lowest'], ['highest', 'Highest']]} /></Field>
        <div className="flex items-center justify-between gap-3 text-sm"><span>Turn off all skills</span><Toggle on={skillsOff} set={setSkillsOff} label="Turn off all skills" /></div>
        <div className="flex items-start justify-between gap-3 text-sm"><span className="min-w-0 flex-1">Always ask before using a tool</span><Toggle on={safetyAsk} set={setSafetyAsk} label="Always ask before using a tool" /></div>
    </Dialog>
  )
}

function QualitiesTab() {
  const { prompts, upd, patch, globalPrompt } = useSConfig()
  const prefs = useS((s) => s.prefs)
  const qualityList = useS((s) => s.qualities)
  const [editQ, setEditQ] = useState<Quality | 'new' | null>(null)
  const g = globalPrompt ?? { on: false, text: '', qualities: [] }
  const qualities = g.qualities ?? []
  const setG = (v: Partial<GlobalPrompt>) => patch({ globalPrompt: { ...g, ...v } })
  const favs = normQualityFavs(prefs.qualityFavs, qualityList.map((q) => q.id))
  const isFav = (id: string) => favs.includes(id)
  const toggleFav = (id: string) => {
    const next = isFav(id) ? favs.filter((x) => x !== id) : [...favs, id]
    patch({ prefs: { ...prefs, qualityFavs: next } })
  }
  const toggleQuality = (id: PromptQuality) => {
    const on = qualities.includes(id)
    setG({ qualities: on ? qualities.filter((x) => x !== id) : [...qualities, id] })
  }
  const moveQuality = (id: string, delta: number) => {
    const from = qualityList.findIndex((q) => q.id === id)
    const to = from + delta
    if (from < 0 || to < 0 || to >= qualityList.length) return
    const next = [...qualityList]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    patch({ qualities: next })
  }
  const saveQuality = (q: Quality) => {
    const exists = qualityList.some((x) => x.id === q.id)
    patch({ qualities: exists ? qualityList.map((x) => (x.id === q.id ? q : x)) : [...qualityList, q] })
    setEditQ(null)
  }
  return (
    <Panel id="prompts">
      <Section title="System prompt">
        <Anchor id="global-prompt">
          <div className="space-y-4 py-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1 text-sm">Global system prompt</div>
              <button type="button" aria-pressed={isFav('global')} onClick={() => toggleFav('global')} title={isFav('global') ? 'Remove from the composer' : 'Pin to the composer for quick switching'} className={cx('grid size-9 shrink-0 place-items-center rounded-lg border transition-colors', isFav('global') ? 'border-ac/50 bg-ac/10 text-ac' : 'border-bor text-mu hover:bg-hov hover:text-tx')}><Star size={16} fill={isFav('global') ? 'currentColor' : 'none'} /></button>
              <Toggle on={g.on} set={(on) => setG({ on })} label="Apply global prompt to every message" />
            </div>
            <Field label="Prompt text">
              <Area rows={8} value={g.text} set={(v) => setG({ text: v })} className="border border-bor bg-bg" />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="shrink-0 text-sm">Copy from</span>
              <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
                <div className="w-64 max-w-full">
                  <Sel value="" set={(v) => { const p = prompts.find((x) => x.id === v); if (p) setG({ text: p.text }) }} opts={[['', 'Choose a chat prompt…'], ...prompts.map((p) => [p.id, p.name] as [string, string])]} inline />
                </div>
                <Btn v="soft" icon={CornerDownRight} onClick={() => setG({ on: true, text: GENERAL_PROMPT_TEXT, qualities: [] })}>Revert to default</Btn>
              </div>
            </div>
          </div>
        </Anchor>
      </Section>

      <Section title="Qualities">
        <Anchor id="qualities">
          <div className="py-4">
            <div className="mb-3 flex justify-end">
              <Btn v="soft" icon={Plus} onClick={() => setEditQ('new')}>Add quality</Btn>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {qualityList.map((q, qi) => {
                const on = qualities.includes(q.id)
                const fav = isFav(q.id)
                const effect = q.effect
                return (
                  <div
                    key={q.id}
                    role="switch"
                    aria-checked={on}
                    tabIndex={0}
                    onClick={() => toggleQuality(q.id)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleQuality(q.id) } }}
                    className={cx('flex cursor-pointer flex-col gap-2 rounded-xl border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/40', on ? 'border-ac/50 bg-ac/[0.06]' : 'border-bor bg-surf/40 hover:bg-hov/60')}
                  >
                    <div className="flex items-center gap-2">
                      <span className={cx('grid size-4 shrink-0 place-items-center rounded border transition-colors', on ? 'border-ac bg-ac text-acx' : 'border-bor bg-bg')}>{on && <Check size={11} strokeWidth={3} />}</span>
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{q.label}</span>
                      <button type="button" aria-label={`Move ${q.label} up`} disabled={qi === 0} onClick={(e) => { e.stopPropagation(); moveQuality(q.id, -1) }} title="Move up" className="grid size-6 shrink-0 place-items-center rounded-md text-mu/70 transition-colors hover:bg-hov hover:text-tx disabled:cursor-not-allowed disabled:opacity-25"><ArrowUp size={13} /></button>
                      <button type="button" aria-label={`Move ${q.label} down`} disabled={qi === qualityList.length - 1} onClick={(e) => { e.stopPropagation(); moveQuality(q.id, 1) }} title="Move down" className="grid size-6 shrink-0 place-items-center rounded-md text-mu/70 transition-colors hover:bg-hov hover:text-tx disabled:cursor-not-allowed disabled:opacity-25"><ArrowDown size={13} /></button>
                      <button type="button" aria-pressed={fav} aria-label={fav ? `Unpin ${q.label}` : `Pin ${q.label} to the composer`} onClick={(e) => { e.stopPropagation(); toggleFav(q.id) }} title={fav ? 'Pinned to the composer' : 'Pin to the composer'} className={cx('grid size-6 shrink-0 place-items-center rounded-md transition-colors hover:bg-hov', fav ? 'text-ac' : 'text-mu/70 hover:text-tx')}><Star size={14} fill={fav ? 'currentColor' : 'none'} /></button>
                      <button type="button" aria-label={`Edit ${q.label}`} onClick={(e) => { e.stopPropagation(); setEditQ(q) }} title="Edit quality" className="grid size-6 shrink-0 place-items-center rounded-md text-mu/70 transition-colors hover:bg-hov hover:text-tx"><Pencil size={13} /></button>
                    </div>
                    <p className="text-xs leading-relaxed text-mu">{q.desc}</p>
                    {(effect?.effort || effect?.skillsOff || effect?.safety) && (
                      <div className="mt-auto flex flex-wrap gap-1.5 pt-0.5">
                        {effect.effort && <span className="rounded-md bg-bg px-1.5 py-0.5 text-[11px] text-mu">{effect.effort === 'highest' ? 'Highest reasoning' : 'Lowest reasoning'}</span>}
                        {effect.skillsOff && <span className="rounded-md bg-bg px-1.5 py-0.5 text-[11px] text-mu">Skills off</span>}
                        {effect.safety === 'ask' && <span className="rounded-md bg-bg px-1.5 py-0.5 text-[11px] text-mu">Always asks</span>}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </Anchor>
      </Section>

      {editQ && <QualityEditor key={editQ === 'new' ? 'new' : editQ.id} {...(editQ === 'new' ? {} : { initial: editQ })} existingIds={qualityList.map((q) => q.id)} close={() => setEditQ(null)} save={saveQuality} />}

      <Section>
        <Anchor id="add-prompt">
        <div className="flex items-center gap-3 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Reusable prompts</p>

          </div>
          <Btn v="soft" icon={Plus} onClick={() => useS.getState().add('prompts')}>Add prompt</Btn>
        </div>
        </Anchor>
        <SortableCards k="prompts" ids={prompts.map((x) => x.id)} label="Prompt" renderCard={(pid, handle) => {
          const p = prompts.find((x) => x.id === pid)
          if (!p) return null
          return (
            <Anchor key={pid} id={`prompt-${p.id}`}>
              <Card handle={handle} icon={ScrollText} title={p.name} sub={p.text.slice(0, 70)}>
                <Field label="Name"><Input value={p.name} set={(v) => upd('prompts', p.id, { name: v })} /></Field>
                <Field label="System prompt"><Area rows={6} value={p.text} set={(v) => upd('prompts', p.id, { text: v })} /></Field>
                <Acts k="prompts" id={p.id} />
              </Card>
            </Anchor>
          )
        }} />
      </Section>
    </Panel>
  )
}
function Pls() {
  const { pls, eps, upd } = useSConfig()
  const routingMode = useS((s) => s.prefs.routingMode ?? 'ordered')
  const routeStats = useS((s) => s.routeStats ?? {})
  const statRows = Object.entries(routeStats)
    .map(([key, st]) => {
      const [epId, ...rest] = key.split('::')
      const e = eps.find((x) => x.id === epId)
      return { key, name: e ? `${e.name} · ${rest.join('::')}` : key, ...st, avg: st.calls ? Math.round(st.ms / st.calls) : 0 }
    })
    .sort((a, b) => b.calls - a.calls)
  return (
    <Panel id="pls" k="pls" add="Add playlist" addId="add-playlist">
      <Section>
      {!pls.length && <p className="py-6 text-center text-sm text-mu">No playlists yet.</p>}
      <SortableCards k="pls" ids={pls.map((x) => x.id)} label="Playlist" renderCard={(plid, handle) => {
        const p = pls.find((x) => x.id === plid)
        if (!p) return null
        const u = (x: object) => upd('pls', p.id, x)
        return (
          <Anchor key={plid} id={`playlist-${p.id}`}>
          <Card handle={handle} icon={ListMusic} title={p.name} sub={`${p.e.length} entries${p.cls && p.cls !== 'none' ? ' · classifier' : ''}`}>
            <Field label="Name"><Input value={p.name} set={(v) => u({ name: v })} /></Field>
            <Field label="System prompt"><Area value={p.sys} set={(v) => u({ sys: v })} /></Field>
            <Field label="Models">
              <div className="space-y-1.5">
                <SortableList
                  ids={(() => { const seen = new Map<string, number>(); return p.e.map((r) => { const n = (seen.get(r) ?? 0) + 1; seen.set(r, n); return `${p.id}#${n}#${r}` }) })()}
                  onCommit={(from, to) => { if (from === to) return; const a = [...p.e]; const [x] = a.splice(from, 1); a.splice(to, 0, x); u({ e: a }) }}
                  label="Playlist entry"
                  className="space-y-1.5"
                  renderItem={(iid, entryApi) => {
                    const idsNow: string[] = (() => { const seen = new Map<string, number>(); return p.e.map((r) => { const n = (seen.get(r) ?? 0) + 1; seen.set(r, n); return `${p.id}#${n}#${r}` }) })()
                    const i = idsNow.indexOf(iid)
                    const ref = p.e[i]
                    if (i < 0 || ref == null) return null
                    const [id, model] = ref.includes('::') ? [ref.slice(0, ref.indexOf('::')), ref.slice(ref.indexOf('::') + 2)] : [ref, '']
                    const e = eps.find((x) => x.id === id)
                    return (
                      <div className="flex items-center gap-2 rounded-lg bg-bg px-2 py-1.5 text-sm">
                        <span {...entryApi.handleProps('Reorder playlist entry')} title="Drag to reorder" className="dnd-handle cursor-grab text-mu"><GripVertical size={16} /></span><span className="w-5 text-mu">{i + 1}</span><Cpu size={15} className="text-mu" />
                        <span className="flex-1 truncate">{e?.name ?? 'Removed endpoint'}<span className="ml-2 text-mu">{model || 'All models'}</span></span>
                        <Btn sm icon={X} title="Remove entry" onClick={() => u({ e: p.e.filter((x) => x !== ref) })} />
                      </div>
                    )
                  }}
                />
                <Sel value="" set={(v) => v && u({ e: [...p.e, v] })} opts={[['', 'Add model…'], ...eps.flatMap((ep) => modelsOf(ep).map((model) => [`${ep.id}::${model}`, `${ep.name} · ${model}`] as [string, string])).filter(([ref]) => !p.e.includes(ref))]} />
              </div>
            </Field>
            <div className="space-y-3 rounded-xl bg-bg p-3">
              <Anchor id="classifier-routing"><div className="flex items-center gap-2 text-sm font-medium"><Route size={16} className="text-ac" />Classifier routing</div></Anchor>
              <Field label="Classifier endpoint" row>
                <Sel value={p.cls} set={(v) => u(v === 'none' ? { cls: v, clsModel: '' } : { cls: v })} opts={[['', 'Default'], ['none', 'None'], ...eps.map((e) => [e.id, e.name] as [string, string])]} />
              </Field>
              {p.cls && p.cls !== 'none' && eps.find((e) => e.id === p.cls) && <Field label="Classifier model" row><Sel value={p.clsModel ?? ""} set={(v) => u({ clsModel: v })} opts={[["", "Default model"], ...modelsOf(eps.find((e) => e.id === p.cls)!).map((model) => [model, modelNameOf(eps.find((e) => e.id === p.cls)!, model) + " · " + model] as [string, string])]} /></Field>}
              <Field label="Routing instructions"><Area rows={3} value={p.rule} set={(v) => u({ rule: v })} /></Field>
            </div>
            <Acts k="pls" id={p.id} />
          </Card>
          </Anchor>
        )
      }} />
      </Section>
      <Section title="Routing">
      <Anchor id="routing-mode"><Card icon={Route} title="Routing mode">
        <Field label="Candidate order" row>
          <Seg v={routingMode} set={(v) => useS.getState().patch({ prefs: { ...useS.getState().prefs, routingMode: v as typeof routingMode } })} opts={[['ordered', 'Ordered'], ['fastest', 'Fastest'], ['cheapest', 'Cheapest']]} />
        </Field>
        <div className="space-y-1">
          <Anchor id="observed-performance"><div className="flex items-center justify-between"><span className="text-sm font-medium">Observed performance</span><Btn v="soft" disabled={!statRows.length} onClick={() => useS.getState().patch({ routeStats: {} })}>Reset</Btn></div></Anchor>
          {statRows.slice(0, 12).map((r) => (
            <div key={r.key} className="flex items-center gap-2 rounded-lg bg-bg px-2.5 py-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="text-mu">{r.calls} tries · {r.fails} failed · ~{r.avg} ms</span>
            </div>
          ))}
        </div>
      </Card></Anchor>
      </Section>
    </Panel>
  )
}

function Cmds() {
  const { cmds, pls, upd } = useSConfig()
  return (
    <Panel id="cmds" k="cmds" add="Add command" addId="add-command">
      <Section>
      {!cmds.length && <p className="py-6 text-center text-sm text-mu">No commands yet.</p>}
      <SortableCards k="cmds" ids={cmds.map((x) => x.id)} label="Command" renderCard={(cid, handle) => {
        const c = cmds.find((x) => x.id === cid)
        if (!c) return null
        const u = (x: object) => upd('cmds', c.id, x)
        return (
          <Anchor key={cid} id={`command-${c.id}`}>
          <Card handle={handle} icon={CI[c.in]} title={'/' + c.name} sub={c.desc || c.in} muted={!c.on} right={<Toggle on={c.on} set={(v) => u({ on: v })} label={`Enable /${c.name}`} />}>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Name"><Input value={c.name} set={(v) => u({ name: v.replace(/[^\w-]/g, '') })} /></Field>
              <Field label="Description"><Input value={c.desc} set={(v) => u({ desc: v })} /></Field>
              <Field label="Argument hint"><Input value={c.args ?? ''} set={(v) => u({ args: v })} placeholder="<topic>" /></Field>
            </div>
            <Field label="Input type" row><Seg v={c.in} set={(v) => u({ in: v })} opts={[['text', 'Text', CI.text], ['image', 'Image', CI.image], ['image+text', 'Image + text', CI['image+text']], ['doc', 'Document', CI.doc]]} /></Field>
            <Field label="System prompt"><Area value={c.sys} set={(v) => u({ sys: v })} /></Field>
            <Field label="Message template"><Area rows={3} value={c.tpl} set={(v) => u({ tpl: v })} /></Field>
            <Field label="Run on" row>
              <Sel value={c.pl} set={(v) => u({ pl: v })} opts={[['', 'Any enabled endpoint, in list order'], ...pls.map((p) => [p.id, 'Playlist: ' + p.name] as [string, string])]} />
            </Field>
            <Acts k="cmds" id={c.id} />
          </Card>
          </Anchor>
        )
      }} />
      </Section>
    </Panel>
  )
}

function ToolLimitCard() {
  const s = useSConfig()
  const p = s.params as { maxToolRounds?: unknown; highToolsUnlocked?: unknown }
  const unlocked = p?.highToolsUnlocked === true
  const unlimited = isToolRoundsUnlimited(p)
  const limit = toolRoundLimitOf(p)
  const sliderMax = unlocked ? TOOL_ROUNDS_MAX + 1 : TOOL_ROUNDS_BASE_MAX
  const sliderVal = unlimited ? TOOL_ROUNDS_MAX + 1 : Math.max(TOOL_ROUNDS_MIN, Math.min(sliderMax, limit))
  const [warn, setWarn] = useState(false)
  const set = (maxToolRounds: number) => s.patch({ params: { ...s.params, maxToolRounds } })
  const relock = () => {
    const cur = toolRoundLimitOf({ ...p, highToolsUnlocked: true })
    s.patch({ params: { ...s.params, highToolsUnlocked: false, maxToolRounds: Number.isFinite(cur) ? Math.min(cur, TOOL_ROUNDS_BASE_MAX) : TOOL_ROUNDS_DEFAULT } })
  }
  return (
    <Anchor id="tool-limit">
    <Card icon={Wrench} title="Tool execution limit" sub={unlimited ? 'Unlimited (unlocked)' : `${sliderVal} round${sliderVal === 1 ? '' : 's'}`} open0>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <RangeSlider label="Tool execution limit" min={TOOL_ROUNDS_MIN} max={sliderMax} step={1} value={sliderVal} valueText={unlimited ? 'Unlimited' : `${sliderVal} rounds`} set={(n) => set(n > TOOL_ROUNDS_MAX ? 0 : Math.round(n))} />
        </div>
        <Btn sm icon={unlocked ? LockOpen : Lock} title={unlocked ? 'Lock back to 32 rounds' : 'Unlock up to 64 rounds plus unlimited'} onClick={() => (unlocked ? relock() : setWarn(true))} />
      </div>
      {warn && (
        <Dialog title="Unlock higher tool limits?" icon={Lock} close={() => setWarn(false)} width="sm"
          footer={<><Btn v="soft" onClick={() => setWarn(false)}>Cancel</Btn><Btn v="solid" onClick={() => { s.patch({ params: { ...s.params, highToolsUnlocked: true } }); setWarn(false) }}>Unlock higher limits</Btn></>}>
          <p className="text-sm text-mu">Above {TOOL_ROUNDS_BASE_MAX} rounds (up to {TOOL_ROUNDS_MAX}, plus unlimited) a looping model can run for a long time, burn through tokens, and grow the context until requests fail. Only raise this for long tool chains you trust. You can stop any reply with Stop.</p>
        </Dialog>
      )}
    </Card>
    </Anchor>
  )
}

function DocumentsSettings() {
  const s = useSConfig()
  const d = normDocs(s.docPrefs)
  const set = (p: Partial<DocPrefs>) => s.patch({ docPrefs: { ...d, ...p } })
  const visionEps = s.eps.filter((e) => usable(e) && can(e, e.model, 'img'))
  const ocrEp = s.eps.find((e) => e.id === d.ocrEp)
  return (
    <Anchor id="documents">
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Extract PDF text</div><Toggle on={d.pdfText} set={(pdfText) => set({ pdfText })} label="Extract PDF text" /></div>
      <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Read Office documents</div><Toggle on={d.office} set={(office) => set({ office })} label="Read Office documents" /></div>
      <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Unpack archives</div><Toggle on={d.archives} set={(archives) => set({ archives })} label="Unpack archives" /></div>
      <Field label="Image text extraction (OCR)" row>
        <Seg v={d.ocr} set={(ocr) => set({ ocr })} opts={[['off', 'Off'], ['auto', 'Auto'], ['always', 'Always']]} />
      </Field>
      <Anchor id="ocr">
      {d.ocr !== 'off' && (
        <div className="space-y-3">
          <Field label="OCR vision endpoint" row><Sel value={d.ocrEp} set={(ocrEp) => set({ ocrEp, ocrModel: '' })} opts={[['', 'First vision-capable endpoint'], ...visionEps.map((e) => [e.id, e.name] as [string, string])]} /></Field>
          {ocrEp && <Field label="OCR model" row><Sel value={d.ocrModel} set={(ocrModel) => set({ ocrModel })} opts={[['', 'Endpoint default'], ...modelsOf(ocrEp).map((m) => [m, m] as [string, string])]} /></Field>}
          {!visionEps.length && <p className="text-xs text-er">No usable vision-capable endpoint yet. Add one in Settings → Endpoints for OCR to work.</p>}
        </div>
      )}
      </Anchor>
      <Anchor id="per-file-chars">
      <Field label="Text per document" row>
        <Sel value={String(d.perFileChars)} set={(v) => set({ perFileChars: Number(v) })} opts={[['15000', '15k characters'], ['30000', '30k characters'], ['60000', '60k characters'], ['100000', '100k characters'], ['200000', '200k characters (max)']]} />
      </Field>
      </Anchor>
      <Anchor id="total-file-chars">
      <Field label="Text across all files" row>
        <Sel value={String(d.totalChars)} set={(v) => set({ totalChars: Number(v) })} opts={[['100000', '100k characters'], ['250000', '250k characters'], ['500000', '500k characters (default)'], ['750000', '750k characters'], ['1000000', '1M characters']]} />
      </Field>
      </Anchor>
      <Anchor id="private-file-names">
      <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Private file names</div><Toggle on={d.privateNames} set={(privateNames) => set({ privateNames })} label="Private file names" /></div>
      </Anchor>
    </div>
    </Anchor>
  )
}

function ImageGenCard() {
  const s = useSConfig()
  const g = normImageGen(s.imageGen)
  const set = (p: Partial<typeof g>) => s.patch({ imageGen: { ...g, ...p } })
  const eps = s.eps.filter((e) => usable(e) && e.type === 'openai')
  const ep = s.eps.find((e) => e.id === g.ep && usable(e)) ?? eps[0]
  return (
    <Anchor id="image-generation">
      <Card icon={ImageIcon} title="Image generation" sub={g.on ? `@generate_image · On${ep ? ` · ${ep.name}${g.model ? ` · ${g.model}` : ''}` : ' · no OpenAI-compatible endpoint'}` : '@generate_image · Off'} muted={!g.on} open0={g.on && !eps.length} right={<Toggle on={g.on} set={(on) => set({ on })} label="Allow image generation" />}>
        {!eps.length && <p role="status" className="rounded-lg bg-er/10 px-3 py-2 text-xs text-er">No enabled OpenAI-compatible endpoint is available. Add one in Endpoints first.</p>}
        <Field label="Image endpoint" row>
          <Sel value={g.ep && s.eps.some((e) => e.id === g.ep) ? g.ep : ''} set={(id) => set({ ep: id })} opts={[['', eps[0] ? `First usable · ${eps[0].name}` : 'First usable OpenAI-compatible'], ...s.eps.filter((e) => e.type === 'openai').map((e) => [e.id, `${e.name}${e.on ? '' : ' (disabled)'}`] as [string, string])]} />
        </Field>
        <Field label="Image model">
          <Input value={g.model} set={(model) => set({ model })} placeholder={ep?.model ? `Default: ${ep.model}` : 'e.g. gpt-image-1'} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Size" row>
            <Sel value={g.size} set={(size) => set({ size })} opts={IMAGE_SIZES} />
          </Field>
          <Field label="Images per call" row>
            <Sel value={String(g.count)} set={(v) => set({ count: Number(v) })} opts={[['1', '1'], ['2', '2'], ['3', '3'], ['4', '4']]} />
          </Field>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-lg bg-bg p-2.5">
          <div className="min-w-0 text-sm font-medium">Require approval</div>
          <Toggle on={!!s.toolApproval.generate_image} set={(v) => s.patch({ toolApproval: { ...s.toolApproval, generate_image: v } })} label="Require approval for image generation" />
        </div>
        <div className="flex justify-end"><Btn v="soft" icon={RotateCcw} onClick={() => s.patch({ imageGen: { ...BLANK_IMAGE_GEN, on: g.on } })}>Reset sizes and endpoint</Btn></div>
      </Card>
    </Anchor>
  )
}

/* Runs short snippets in a disposable Web Worker. Off by default; JavaScript
 * works with no setup, Python downloads Pyodide on first use. */
function CodeRunCard() {
  const s = useSConfig()
  const locked = useVaultLocked()
  const c = normCodeRun(s.codeRun)
  const set = (p: Partial<typeof c>) => s.patch({ codeRun: { ...c, ...p } })
  const sb = c.sandbox
  const provider = sb.provider
  const setSandbox = (p: Partial<typeof sb>) => set({ sandbox: { ...sb, ...p } })
  const setE2b = (p: Partial<typeof sb.e2b>) => setSandbox({ e2b: { ...sb.e2b, ...p } })
  const setPiston = (p: Partial<typeof sb.piston>) => setSandbox({ piston: { ...sb.piston, ...p } })
  const setJudge0 = (p: Partial<typeof sb.judge0>) => setSandbox({ judge0: { ...sb.judge0, ...p } })
  const setCustom = (p: Partial<typeof sb.custom>) => setSandbox({ custom: { ...sb.custom, ...p } })
  const secs = c.timeoutMs / 1000
  const langs = availableCodeLanguages(c)
  const ready = sandboxConfigured(sb)
  const providerLabel = SANDBOX_PROVIDERS.find((p) => p.id === provider)?.label ?? 'This browser'
  const langsText = langs.length ? langs.map((l) => codeLangLabelOf(l)).join(' and ') : 'not configured'
  return (
    <Anchor id="code-execution">
      <Card icon={Code2} title="Code execution" sub={c.on ? `@run_code · ${providerLabel} · ${langsText} · ${secs}s limit` : '@run_code · Off'} muted={!c.on} right={<Toggle on={c.on} set={(on) => set({ on })} label="Allow code execution" />}>
        <Anchor id="code-sandbox">
          <Field label="Where code runs">
            <Sel
              value={provider}
              set={(id) => setSandbox({ provider: id as SandboxProvider })}
              opts={SANDBOX_PROVIDERS.map((p) => [p.id, p.label] as [string, string])}
            />
            <p className="text-xs text-mu">{SANDBOX_PROVIDERS.find((p) => p.id === provider)?.hint}</p>
          </Field>
        </Anchor>
        {!ready && <p role="alert" className="rounded-lg bg-er/10 px-3 py-2 text-xs text-er">This sandbox is not configured, so `run_code` is not offered to the model. Add {provider === 'custom' ? 'its endpoint URL' : 'its API key'} below.</p>}
        {provider === 'e2b' && (
          <>
            <Field label="E2B API key"><Input type="password" autoComplete="off" value={sb.e2b.apiKey} set={(apiKey) => setE2b({ apiKey })} placeholder="e2b_…" /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Template"><Input value={sb.e2b.template} set={(template) => setE2b({ template })} placeholder={E2B_DEFAULT_TEMPLATE} /></Field>
              <Field label="Lifetime (seconds)"><Input type="number" min={10} max={3600} value={sb.e2b.ttlSec} set={(v) => setE2b({ ttlSec: Number(v) || 120 })} /></Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Platform API"><Input value={sb.e2b.base} set={(base) => setE2b({ base })} placeholder={E2B_DEFAULT_BASE} /></Field>
              <Field label="Sandbox host"><Input value={sb.e2b.host} set={(host) => setE2b({ host })} placeholder={E2B_DEFAULT_HOST} /></Field>
            </div>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 text-sm font-medium">Sandbox internet access</div>
              <Toggle on={sb.e2b.internet} set={(internet) => setE2b({ internet })} label="Allow the E2B sandbox internet access" />
            </div>
            <p role="note" className="rounded-lg bg-bg px-3 py-2 text-xs text-mu">Each run creates a sandbox from the template and deletes it afterwards. The template's preinstalled Python packages are available; other providers start from the standard library. Attached files can be copied into the sandbox, and files the code creates are returned as download links.</p>
          </>
        )}
        {provider === 'piston' && (
          <>
            <Field label="Piston API"><Input value={sb.piston.base} set={(base) => setPiston({ base })} placeholder={PISTON_DEFAULT_BASE} /></Field>
            <Field label="API key (optional)"><Input type="password" autoComplete="off" value={sb.piston.key} set={(key) => setPiston({ key })} placeholder="Not needed for the public instance" disabled={locked} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Python runtime"><Input value={sb.piston.python} set={(python) => setPiston({ python })} placeholder="python" /></Field>
              <Field label="JavaScript runtime"><Input value={sb.piston.javascript} set={(javascript) => setPiston({ javascript })} placeholder="javascript" /></Field>
            </div>
          </>
        )}
        {provider === 'judge0' && (
          <>
            <Field label="Judge0 API"><Input value={sb.judge0.base} set={(base) => setJudge0({ base })} placeholder={JUDGE0_DEFAULT_BASE} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="API key"><Input type="password" autoComplete="off" value={sb.judge0.key} set={(key) => setJudge0({ key })} placeholder="Optional on ce.judge0.com" disabled={locked} /></Field>
              <Field label="Key header">
                <Seg v={sb.judge0.keyHeader} set={(keyHeader) => setJudge0({ keyHeader })} opts={[['x-auth-token', 'X-Auth-Token'], ['x-rapidapi-key', 'RapidAPI key']]} />
              </Field>
            </div>
            {sb.judge0.keyHeader === 'x-rapidapi-key' && (
              <Field label="RapidAPI host"><Input value={sb.judge0.rapidApiHost} set={(rapidApiHost) => setJudge0({ rapidApiHost })} placeholder="judge0-ce.p.rapidapi.com" /></Field>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Python language id"><Input type="number" min={1} max={200} value={sb.judge0.pythonId} set={(v) => setJudge0({ pythonId: Number(v) || 71 })} /></Field>
              <Field label="JavaScript language id"><Input type="number" min={1} max={200} value={sb.judge0.javascriptId} set={(v) => setJudge0({ javascriptId: Number(v) || 63 })} /></Field>
            </div>
            <p role="note" className="rounded-lg bg-bg px-3 py-2 text-xs text-mu">Language ids differ between Judge0 installs; check your instance's /languages list. The defaults are CE ids for Python 3.8 and JavaScript (Node 12).</p>
          </>
        )}
        {provider === 'custom' && (
          <>
            <Field label="Runner URL"><Input value={sb.custom.base} set={(base) => setCustom({ base })} placeholder="https://your-runner.example/run" /></Field>
            <Field label="Bearer token (optional)"><Input type="password" autoComplete="off" value={sb.custom.key} set={(key) => setCustom({ key })} placeholder="Sent as Authorization: Bearer …" disabled={locked} /></Field>
            <p role="note" className="rounded-lg bg-bg px-3 py-2 text-xs text-mu">The endpoint receives <code>{`{ language, code, timeout_ms }`}</code> and should answer with JSON containing <code>stdout</code> (or <code>output</code>), optionally <code>stderr</code>, <code>exit_code</code>, <code>result</code> and <code>error</code>. To support attached files, also accept <code>{`{ files: [{ name, content_base64 }], outputs }`}</code> and return created files as <code>{`{ files: [{ name, content_base64 }] }`}</code>. Modal, Daytona, Riza and a home server all fit.</p>
          </>
        )}
        <Anchor id="code-timeout">
          <Field label={`Time limit · ${secs}s`}>
            <RangeSlider label="Code time limit" min={CODE_TIMEOUT_MIN / 1000} max={CODE_TIMEOUT_MAX / 1000} step={1} value={secs} valueText={`${secs} second${secs === 1 ? '' : 's'}`} set={(n) => set({ timeoutMs: Math.round(n) * 1000 })} className="w-full" />
          </Field>
        </Anchor>
        <Anchor id="code-output">
          <Field label="Output limit" row>
            <Sel value={String(c.maxOutput)} set={(v) => set({ maxOutput: Number(v) })} opts={[['5000', '5k characters'], ['20000', '20k characters'], ['50000', '50k characters'], [String(CODE_OUTPUT_MAX), '100k characters (max)']]} />
          </Field>
        </Anchor>
        {provider === 'local' && <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 text-sm font-medium">Enable Python</div>
          <Toggle on={c.python} set={(python) => set({ python })} label="Allow Python code execution" />
        </div>}
        {provider === 'local' && c.python && <>
          <Anchor id="code-packages">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 text-sm font-medium">Load Python packages</div>
              <Toggle on={c.pyPackages} set={(pyPackages) => set({ pyPackages })} label="Load Python packages on demand" />
            </div>
          </Anchor>
          <Anchor id="code-pyodide-url">
            <Field label="Pyodide URL">
              <Input value={c.pyodideUrl} set={(pyodideUrl) => set({ pyodideUrl })} placeholder={PYODIDE_DEFAULT_URL} />
            </Field>
          </Anchor>
          <p role="note" className="rounded-lg bg-bg px-3 py-2 text-xs text-mu">Python runs locally, but its runtime can reach the network through its JavaScript bridge. Only keep Python enabled if you trust code the model writes. Pyodide URL changes apply to the next run.</p>
        </>}
        <div className="flex items-center justify-between gap-3 rounded-lg bg-bg p-2.5">
          <div className="min-w-0 text-sm font-medium">Require approval</div>
          <Toggle on={!!s.toolApproval.run_code} set={(v) => s.patch({ toolApproval: { ...s.toolApproval, run_code: v } })} label="Require approval for code execution" />
        </div>
        <div className="flex justify-end"><Btn v="soft" icon={RotateCcw} onClick={() => s.patch({ codeRun: { ...BLANK_CODE_RUN, on: c.on, sandbox: { ...sb, provider } } })}>Reset limits</Btn></div>
      </Card>
    </Anchor>
  )
}

/* Tools that read the device ask before they switch on. One answer silences
 * the prompt for all of them, so the user never answers it four times. */
const DEVICE_TOOLS = new Set(['location', 'clipboard', 'date', 'time'])

/** Nearest scroll container of a card, used to hold the list still while a
 *  tool is re-sorted to the top. */
const scrollBoxOf = (el: HTMLElement | null): HTMLElement | null => {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 4) return p
  }
  return null
}

function Tools() {
  const s = useSConfig()
  const locked = useVaultLocked()
  const [ask, setAsk] = useState<string | null>(null)
  const [askAlways, setAskAlways] = useState(false)
  const [askApprove, setAskApprove] = useState(true)
  const [showSearchKey, setShowSearchKey] = useState(false)
  const [showReaderKey, setShowReaderKey] = useState(false)
  const [health, setHealth] = useState<{ searchConfigured?: boolean; apiProviders?: Record<string, { label: string; configured: boolean; needsZone?: boolean; optionalKey?: boolean }> } | null>(null)
  useEffect(() => {
    fetch('/api/health').then((r) => r.json()).then((x) => setHealth(x)).catch(() => setHealth({ searchConfigured: false }))
  }, [])
  /* True once the user silenced the allow prompt for every device tool. */
  const consent = s.toolConsent === true
  const search = normSearch(s.search)
  /* Always build on the store's current search settings, never on this
   * render's snapshot: two edits in one tick (pick a provider, paste a key)
   * would otherwise write back the older object and silently erase the key
   * that was just set. Nested `keys` maps merge per provider for the same
   * reason — one provider's key must not drop another's. */
  const setSearch = (p: Partial<Omit<typeof search, 'keys'>> & { keys?: Partial<typeof search.keys> }) => {
    const cur = normSearch(useS.getState().search)
    const next = { ...cur, ...p }
    if (p.keys) next.keys = { ...cur.keys, ...p.keys }
    s.patch({ search: next as typeof cur })
  }
  const ownKey = (search.keys[search.provider] || '').trim()
  const keyless = !!health?.apiProviders?.[search.provider]?.optionalKey
  /* The page-summary picker lists every endpoint model, so the user picks
   * the exact model (not just an endpoint) that writes page summaries. */
  /* Page summaries are configured with the other helpers (Model helpers,
   * further down this tab); this block only reports what is in force and
   * links there. With no summary model the raw page is sent instead. */
  const summaryCands = readerSummaryModelsOf(s, search)
  const summaryModel = summaryCands[0]
  const summaryReasoning = summaryModel ? helperEffortLabel(pageSummaryEffortOf(summaryModel, s.prefs.helperEffort?.page) || 'provider default') : ''
  const openHelpers = () => { try { window.dispatchEvent(new CustomEvent('byok:setting', { detail: 'tools#helper-models' })) } catch { /* the tab still opens */ } }
  /* Enabling a tool re-sorts the list. Capture the scroll position first so the
   * page stays where the reader was instead of following the card that moved. */
  const cardEls = useRef(new Map<string, HTMLElement>())
  const keepScroll = useRef<{ el: HTMLElement; top: number } | null>(null)
  const rememberScroll = (k: string) => {
    const box = scrollBoxOf(cardEls.current.get(k) ?? null)
    if (box) keepScroll.current = { el: box, top: box.scrollTop }
  }
  const setTool = (k: string, on: boolean) => {
    rememberScroll(k)
    s.patch({ tools: { ...s.tools, [k]: on } })
  }
  /* Device tools ask first unless the user silenced the prompt; every other
   * tool switches on directly. */
  const toggleTool = (k: string, v: boolean) => {
    if (!v || consent || !DEVICE_TOOLS.has(k)) { setTool(k, v); return }
    rememberScroll(k)
    setAskAlways(false)
    setAskApprove(s.toolApproval[k] ?? true)
    setAsk(k)
  }
  const allowTool = (k: string, always: boolean) => {
    rememberScroll(k)
    s.patch({
      tools: { ...s.tools, [k]: true },
      toolApproval: { ...s.toolApproval, [k]: askApprove },
      ...(always ? { toolConsent: true } : {}),
    })
    setAsk(null)
    setAskAlways(false)
  }
  /* Enabled tools first, then everything else; both groups keep relevance order. */
  const listed = orderTools(s.tools)
  const asked = TOOLS.find((x) => x[0] === ask)
  const layoutKey = listed.map(([k]) => k).join(',')
  const reducedMotion = useMemo(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, [])
  /* Cards glide to their new slot instead of jumping, and the scroll position
   * captured above is restored before paint so the list never chases the card. */
  useFlipAnimate(cardEls, reducedMotion, layoutKey)
  useLayoutEffect(() => {
    const keep = keepScroll.current
    if (!keep) return
    keepScroll.current = null
    if (keep.el.scrollTop !== keep.top) keep.el.scrollTop = keep.top
  }, [layoutKey])
  return (
    <Panel id="tools">
      <Section title="Execution">
      <ToolAccessCard />
      <ToolLimitCard />
      <CodeRunCard />
      </Section>
      <Section title="Capabilities">
      <ImageGenCard />
      <Anchor id="deep-research">
      <Card icon={Brain} title="Deep research" sub="Start it from the composer's + menu" />
      </Anchor>
      </Section>
      <Section title="Tools">
      <div className="flex items-center justify-between gap-3 rounded-xl bg-surf p-3">
        <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium">Ask before enabling device tools</div>
        <Toggle on={!consent} set={(v) => s.patch({ toolConsent: !v })} label="Ask before enabling device tools" />
      </div>
      {listed.map(([k, n, I, u, d, p]) => (
        <div key={k} ref={(el) => { if (el) cardEls.current.set(k, el); else cardEls.current.delete(k) }}>
        <Anchor id={`tool-${k}`}>
        <Card icon={I} title={n} sub={u} muted={!s.tools[k]} right={
          <>
            <span className="hidden items-center gap-1.5 text-xs text-mu sm:flex">{s.tools[k] ? <ShieldCheck size={14} className="text-ac" /> : <Shield size={14} />}{s.tools[k] ? 'Allowed' : 'Off'}</span>
            <Toggle on={!!s.tools[k]} set={(v) => toggleTool(k, v)} label={`Enable ${n} tool`} />
          </>
        }>
          <div className="flex items-center justify-between gap-3 rounded-lg bg-bg p-2.5">
            <div className="flex items-center gap-1.5 text-sm font-medium">Require approval</div>
            <Toggle on={!!s.toolApproval[k]} set={(v) => s.patch({ toolApproval: { ...s.toolApproval, [k]: v } })} label={`Require approval for ${n}`} />
          </div>
          {k === 'workspace_upsert' && <Anchor id="workspace-view"><div className="space-y-3 rounded-xl bg-bg p-3">
            <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Default view for workspace tiles</div><Seg v={s.workspacePrefs?.defaultView ?? 'pinned'} set={(defaultView) => s.patch({ workspacePrefs: { ...s.workspacePrefs, defaultView } })} opts={[['pinned', 'Pinned'], ['latest', 'Latest']]} /></div>
            <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Auto-open workspace panel</div><Toggle on={s.workspacePrefs?.autoOpen ?? true} set={(autoOpen) => s.patch({ workspacePrefs: { ...s.workspacePrefs, autoOpen } })} label="Auto-open workspace panel" /></div>
            <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Auto-follow active file</div><Toggle on={s.workspacePrefs?.autoFollow ?? true} set={(autoFollow) => s.patch({ workspacePrefs: { ...s.workspacePrefs, autoFollow } })} label="Auto-follow active file" /></div>
          </div></Anchor>}
          {k === 'search' && <div className="space-y-3 rounded-xl bg-bg p-3">
            <Anchor id="search-provider">
            <Field label="API provider" row>
              <Sel value={search.provider} set={(provider) => { setShowSearchKey(false); setSearch({ provider: provider as typeof search.provider }) }} opts={SEARCH_PROVIDERS.map(([id, label]) => [id, label] as [string, string])} />
            </Field>
            </Anchor>
            {!ownKey && !keyless && <p role="status" className="rounded-lg bg-er/10 px-3 py-2 text-xs text-er">No {health?.apiProviders?.[search.provider]?.label ?? search.provider} key saved in this browser yet. Searches will fail until you paste one below.</p>}
            {keyless && !ownKey && <p className="rounded-lg bg-hov px-3 py-2 text-xs text-mu">{health?.apiProviders?.[search.provider]?.label ?? search.provider} works without a key at a lower rate limit. Add one to raise the limits.</p>}
            <Anchor id="search-key">
            <Field label={`${health?.apiProviders?.[search.provider]?.label ?? search.provider} API key`}>
              <div className="relative">
                <Input type={showSearchKey ? 'text' : 'password'} value={search.keys[search.provider] ?? ''} set={(v) => setSearch({ keys: { [search.provider]: v } })} placeholder={locked ? 'Unlock the key vault to edit' : 'Paste your search API key'} disabled={locked} />
                <button onClick={() => setShowSearchKey(!showSearchKey)} title="Show or hide key" className="absolute right-2 top-1/2 -translate-y-1/2 text-mu hover:text-tx">{showSearchKey ? <EyeOff size={16} /> : <Eye size={16} />}</button>
              </div>
            </Field>
            </Anchor>
            {search.provider === 'brightdata' && <Anchor id="search-zone"><Field label="SERP zone"><Input value={search.zone} set={(zone) => setSearch({ zone })} placeholder="e.g. serp_api1" /></Field></Anchor>}
            <Anchor id="search-max-results">
            <Field label={`Results per search · ${search.maxResults}`}>
              <RangeSlider label="Results per search" min={1} max={10} step={1} value={search.maxResults} valueText={`${search.maxResults} result${search.maxResults === 1 ? '' : 's'}`} set={(maxResults) => setSearch({ maxResults: Math.round(maxResults) })} className="w-full" />
            </Field>
            </Anchor>
            <Anchor id="search-timeout">
            <Field label={`Request timeout · ${(search.timeoutMs / 1000).toFixed(search.timeoutMs % 1000 ? 1 : 0)}s`}>
              <RangeSlider label="Request timeout" min={1000} max={30000} step={1000} value={search.timeoutMs} valueText={`${(search.timeoutMs / 1000).toFixed(search.timeoutMs % 1000 ? 1 : 0)} seconds`} set={(timeoutMs) => setSearch({ timeoutMs: Math.round(timeoutMs) })} className="w-full" />
            </Field>
            </Anchor>
            <Anchor id="search-snippet">
            <Field label={`Snippet length · ${search.maxSnippetChars} characters`}>
              <RangeSlider label="Snippet length" min={200} max={3000} step={100} value={search.maxSnippetChars} valueText={`${search.maxSnippetChars.toLocaleString()} characters`} set={(maxSnippetChars) => setSearch({ maxSnippetChars: Math.round(maxSnippetChars) })} className="w-full" />
            </Field>
            </Anchor>
            <Anchor id="search-retries">
            <Field label="Retries" row>
              <Sel value={String(search.maxRetries)} set={(v) => setSearch({ maxRetries: Number(v) })} opts={[['0', '0 · none'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4 · max']]} />
            </Field>
            </Anchor>
            <Anchor id="search-retry-delay">
            <Field label="Retry base delay" row>
              <Sel value={String(search.retryBaseMs)} set={(v) => setSearch({ retryBaseMs: Number(v) })} opts={[['50', '50ms'], ['100', '100ms'], ['300', '300ms'], ['500', '500ms'], ['1000', '1s'], ['2000', '2s · max']]} />
            </Field>
            </Anchor>
            <Anchor id="citations">
            <div className="space-y-3 rounded-xl bg-surf p-3">
              <div className="text-sm font-medium">Sources & transparency</div>
              <Field label="Inline citations" row>
                <Seg v={search.citeStyle} set={(citeStyle) => setSearch({ citeStyle })} opts={[['off', 'Off'], ['pills', 'Pills'], ['links', 'Links']]} />
              </Field>
              <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Expand Sources by default</div><Toggle on={search.sourcesOpen} set={(sourcesOpen) => setSearch({ sourcesOpen })} label="Expand Sources by default" /></div>
              <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Strict citation warnings</div><Toggle on={search.strictCitations} set={(strictCitations) => setSearch({ strictCitations })} label="Strict citation warnings" /></div>
            </div>
            </Anchor>
          </div>}
          {k === 'fetch_page' && <div className="space-y-3 rounded-xl bg-bg p-3">
            <Anchor id="page-reader">
            <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Page reader</div><Toggle on={search.reader} set={(reader) => setSearch({ reader })} label="Page reader" /></div>
            </Anchor>
            <Anchor id="reader-api">
            <Field label="Page reader API" row>
              <Sel value={search.readerProvider} set={(readerProvider) => setSearch({ readerProvider: readerProvider as typeof search.readerProvider })} opts={READER_PROVIDERS.map(([id, label]) => [id, label] as [string, string])} />
            </Field>
            </Anchor>
            {search.readerProvider !== 'direct' && <>
              <Anchor id="reader-key">
              <Field label="Reader API key">
                <div className="relative">
                  <Input type={showReaderKey ? 'text' : 'password'} value={search.readerKey} set={(v) => setSearch({ readerKey: v })} placeholder={search.readerProvider === 'custom' ? 'Optional' : 'Paste your reader API key'} disabled={locked} />
                  <button onClick={() => setShowReaderKey(!showReaderKey)} title="Show or hide key" className="absolute right-2 top-1/2 -translate-y-1/2 text-mu hover:text-tx">{showReaderKey ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                </div>
              </Field>
              </Anchor>
              {search.readerProvider === 'custom' && <Anchor id="reader-url">
              <Field label="Reader API URL">
                <Input value={search.readerUrl} set={(v) => setSearch({ readerUrl: v })} placeholder="https://example.com/read?url={url}" />
              </Field>
              </Anchor>}
              <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Fall back to direct page fetch</div><Toggle on={search.readerFallback} set={(readerFallback) => setSearch({ readerFallback })} label="Fall back to direct page fetch" /></div>
            </>}
            <Anchor id="reader-summary">
            <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Summarize pages with another model</div><Toggle on={search.readerSummary} set={(readerSummary) => setSearch({ readerSummary })} label="Summarize pages with another model" /></div>
            </Anchor>
            {search.readerSummary && (
              <Anchor id="reader-summary-model">
              <p className="text-xs text-mu">
                {summaryModel ? <>Summary model: <span className="text-tx">{summaryModel.name} · {modelNameOf(summaryModel, summaryModel.model)}</span> · reasoning {summaryReasoning}. </> : 'No summary model is set, so the raw page is sent. '}
                <button type="button" onClick={openHelpers} className="underline decoration-dotted underline-offset-2 hover:text-tx">Change in Model helpers</button>
              </p>
              </Anchor>
            )}
            <Anchor id="fetch-timeout">
            <Field label={`Page request timeout · ${(search.fetchTimeoutMs / 1000).toFixed(search.fetchTimeoutMs % 1000 ? 1 : 0)}s`}>
              <RangeSlider label="Page request timeout" min={1000} max={30000} step={1000} value={search.fetchTimeoutMs} valueText={`${(search.fetchTimeoutMs / 1000).toFixed(search.fetchTimeoutMs % 1000 ? 1 : 0)} seconds`} set={(fetchTimeoutMs) => setSearch({ fetchTimeoutMs: Math.round(fetchTimeoutMs) })} className="w-full" />
            </Field>
            </Anchor>
            <Anchor id="fetch-chars">
            <Field label={`Text kept per page · ${(search.fetchMaxChars / 1000).toFixed(search.fetchMaxChars % 1000 ? 1 : 0)}k characters`}>
              <RangeSlider label="Text kept per page" min={1000} max={50000} step={1000} value={search.fetchMaxChars} valueText={`${search.fetchMaxChars.toLocaleString()} characters`} set={(fetchMaxChars) => setSearch({ fetchMaxChars: Math.round(fetchMaxChars) })} className="w-full" />
            </Field>
            </Anchor>
            <Anchor id="fetch-retries">
            <Field label="Page retries" row>
              <Sel value={String(search.fetchMaxRetries)} set={(v) => setSearch({ fetchMaxRetries: Number(v) })} opts={[['0', '0 · none'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4 · max']]} />
            </Field>
            </Anchor>
            <Anchor id="fetch-retry-delay">
            <Field label="Page retry base delay" row>
              <Sel value={String(search.fetchRetryBaseMs)} set={(v) => setSearch({ fetchRetryBaseMs: Number(v) })} opts={[['50', '50ms'], ['100', '100ms'], ['300', '300ms'], ['500', '500ms'], ['1000', '1s'], ['2000', '2s · max']]} />
            </Field>
            </Anchor>
          </div>}
        </Card>
        </Anchor>
        </div>
      ))}
      </Section>
      {featOn(s, 'advanced') && s.advanced?.showHiddenTools && (
        <Section title="Additional capabilities">
        <Anchor id="hidden-capabilities">
        <Card icon={FlaskConical} title="Additional capabilities">
          {Object.keys(TOOL_REGISTRY)
            .filter((name) => name === 'memory' || !TOOLS.some(([t]) => t === name))
            .map((name) => {
              const spec = TOOL_REGISTRY[name]
              const live = name === SKILL_TOOL_NAME
                ? featOn(s, 'skills') && enabledSkills(normSkills(s.skills).skills).length > 0
                : name === SKILL_CREATE_TOOL_NAME
                  ? featOn(s, 'skills')
                  : name === 'memory'
                    ? featOn(s, 'memory') && s.memoryPrefs.enabled
                    : !!s.tools[name]
              const why = name === SKILL_TOOL_NAME
                ? (featOn(s, 'skills') ? (enabledSkills(normSkills(s.skills).skills).length ? 'Offered while enabled skills exist' : 'Idle: no enabled skills') : 'Idle: the Skills feature is off')
                : name === SKILL_CREATE_TOOL_NAME
                  ? (featOn(s, 'skills') ? 'Offered while the Skills feature is on: the model saves skills the user asks for' : 'Idle: the Skills feature is off')
                  : name === 'memory'
                  ? (featOn(s, 'memory') ? (s.memoryPrefs.enabled ? 'Offered while the memory tool is enabled' : 'Idle: the memory tool is disabled in Memory settings') : 'Idle: the Memory feature is off')
                  : ''
              return (
                <div key={name} className="space-y-1 rounded-xl bg-bg p-3">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <span className="font-mono">{name}</span>
                    <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-mu">{live ? <ShieldCheck size={14} className="text-ac" /> : <Shield size={14} />}{live ? 'Allowed' : 'Off'}</span>
                  </div>
                  <p className="text-sm">{spec.description}</p>
                  {why && <p className="text-xs text-mu">{why}</p>}
                </div>
              )
            })}
        </Card>
        </Anchor>
        </Section>
      )}
      {asked && (
        <Dialog title={`Enable ${asked[1]}?`} icon={ShieldCheck} close={() => { setAsk(null); setAskAlways(false) }} width="sm"
          footer={<><Btn v="soft" onClick={() => { setAsk(null); setAskAlways(false) }}>Cancel</Btn><Btn v="solid" icon={Check} onClick={() => allowTool(asked[0], askAlways)}>Enable</Btn></>}>
          <p className="text-sm text-mu">{asked[5]}</p>
          <div className="rounded-xl bg-surf p-3"><Checkbox checked={askApprove} set={setAskApprove} label="Require approval before each call" /></div>
          <div className="rounded-xl bg-surf p-3"><Checkbox checked={askAlways} set={setAskAlways} label="Do not show again" /></div>
        </Dialog>
      )}
    </Panel>
  )
}

/** One row of the online catalogue: what it is, where it comes from, and one
 *  action. Kept beside the tab because it has no other caller. */
function CatalogRow({ listing, installed, busy, onInstall }: { listing: SkillListing; installed: boolean; busy: boolean; onInstall: () => void }) {
  const label = listing.name || listing.id
  // Two lines of description, cut in JS: line-clamp would need a plugin the
  // project does not build with.
  const blurb = listing.description.length > 220 ? `${listing.description.slice(0, 217)}…` : listing.description
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-2 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-medium">{label}</span>
          {!!listing.group && <span className="rounded-md bg-hov px-1.5 py-0.5 text-[11px] text-mu">{listing.group}</span>}
        </div>
        <p className="mt-0.5 text-xs leading-relaxed text-mu">{blurb || 'No description in the skill file.'}</p>
      </div>
      {installed
        ? <Chip icon={Check}>Installed</Chip>
        : <Btn v="soft" compact icon={Download} disabled={busy} onClick={onInstall} aria-label={`Install ${label}`}>{busy ? 'Installing…' : 'Install'}</Btn>}
    </div>
  )
}

function SkillsTab() {
  const s = useSConfig()
  const { skills, warnings } = normSkills(s.skills)
  const setSkills = (next: SkillState[]) => s.patch({ skills: next })
  const upd = (id: string, p: Partial<SkillState>) => setSkills(skills.map((x) => (x.id === id ? { ...x, ...p } : x)))
  /** Custom skills leave the list; a built-in keeps a deleted marker so it stays removed after reload. */
  const remove = (id: string) => setSkills(BUILTIN_SKILLS.some((b) => b.id === id) ? skills.map((x) => (x.id === id ? { ...x, deleted: true } : x)) : skills.filter((x) => x.id !== id))
  const live = skills.filter((x) => x.deleted !== true)
  const removed = skills.filter((x) => x.deleted === true)
  const on = live.filter((x) => x.enabled && resolveSkill(x)).length
  const [note, setNote] = useState('')

  /* ---- install from the online catalogues ---- */
  const [srcId, setSrcId] = useState(SKILL_SOURCES[0].id)
  const source = SKILL_SOURCES.find((x) => x.id === srcId) ?? SKILL_SOURCES[0]
  const [catOpen, setCatOpen] = useState(false)
  const [cat, setCat] = useState<{ status: 'idle' | 'loading' | 'ready' | 'error'; listings: SkillListing[]; message: string }>({ status: 'idle', listings: [], message: '' })
  const [query, setQuery] = useState('')
  const [busyId, setBusyId] = useState('')
  const load = (force: boolean) => {
    setCat((c) => ({ ...c, status: 'loading', message: '' }))
    void loadSkillCatalog(source, { force }).then((r) => {
      setCat({ status: r.error ? 'error' : 'ready', listings: r.listings, message: r.error || r.warnings[0] || '' })
    })
  }
  // Read only once the card is open, and read the newly picked collection when
  // the source changes: this app asks the network nothing behind the reader's
  // back, and a slow reply from a source they left is dropped.
  useEffect(() => {
    if (!catOpen) return
    let live = true
    setCat((c) => ({ ...c, status: 'loading', message: '' }))
    void loadSkillCatalog(source).then((r) => {
      if (!live) return
      setCat({ status: r.error ? 'error' : 'ready', listings: r.listings, message: r.error || r.warnings[0] || '' })
    })
    return () => { live = false }
    // `source` follows `srcId`, so the id is the whole dependency.
  }, [catOpen, srcId])
  const install = async (listing: SkillListing) => {
    setBusyId(listing.id)
    setNote('')
    try {
      // Only ids that are actually in the list are taken; a name an older
      // build retired has been cleaned up and is free to install again.
      const taken = normSkills(useS.getState().skills).skills.map((x) => x.id)
      const state = await installListing(listing, taken)
      // Read the list again after the fetch: a sync pull or another tab may
      // have changed it while the skill file was loading.
      const fresh = normSkills(useS.getState().skills).skills
      setSkills([...fresh, state])
      setNote(`Installed “${state.name}”. It is in the list above, on and ready to edit.`)
      setTimeout(() => flashAnchor(`skill-${state.id}`), 60)
    } catch (x) {
      setNote((x as Error)?.message || 'That skill could not be installed.')
    } finally { setBusyId('') }
  }
  const installed = new Set(live.map((x) => x.source).filter((x): x is string => !!x))
  const shown = searchListings(cat.listings, query)

  /* ---- write a skill of your own ---- */
  const [writeOpen, setWriteOpen] = useState(false)
  const [draft, setDraft] = useState({ name: '', description: '', instructions: '' })
  const [error, setError] = useState('')
  const nameRef = useRef<HTMLInputElement>(null)
  const derivedId = slugifySkillId(draft.name)
  const missing = !draft.name.trim() ? 'a name' : !draft.description.trim() ? 'when it applies' : !draft.instructions.trim() ? 'its instructions' : ''
  const add = () => {
    try {
      const skill = validateCustomSkill({ ...draft, id: derivedId })
      if (skills.some((x) => x.id === skill.id)) throw new Error(`“${skill.id}” is already in use. Give the skill another name.`)
      setSkills([...skills, skill])
      setDraft({ name: '', description: '', instructions: '' })
      setError('')
      setNote(`Added “${skill.name}”. It is in the list above and on.`)
      setWriteOpen(false)
      setTimeout(() => flashAnchor(`skill-${skill.id}`), 60)
    } catch (x) { setError((x as Error)?.message || 'Could not add the skill.') }
  }
  const openCard = (which: 'skill-catalogue' | 'add-skill') => {
    setCatOpen(which === 'skill-catalogue')
    setWriteOpen(which === 'add-skill')
    // The fields only exist once the card is open, so scroll on the next tick.
    setTimeout(() => {
      flashAnchor(which)
      if (which === 'add-skill') nameRef.current?.focus({ preventScroll: true })
    }, 80)
  }

  return (
    <Panel id="skills">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex-1 text-sm font-medium">Skills</h2>
          <Btn v="soft" icon={Library} onClick={() => openCard('skill-catalogue')}>Catalogue</Btn>
          <Btn v="soft" icon={Plus} onClick={() => openCard('add-skill')}>Write a skill</Btn>
        </div>
        <p className="text-xs leading-relaxed text-mu">
          {live.length
            ? `${on} of ${live.length} on. Each enabled skill adds one line to the prompt; the rest of it is loaded only when the model decides that skill applies.`
            : 'A skill is a set of instructions the model loads when it applies to your request.'}
        </p>
      </div>

      {!!note && <p role="status" className="rounded-xl bg-surf px-3 py-2 text-xs leading-relaxed text-tx">{note}</p>}

      <Section title="Installed" hint="Turn one off to keep it out of the list the model chooses from.">
        {!!warnings.length && <p role="status" className="py-3 text-xs leading-relaxed text-er">{warnings[0]} Edit or remove the skill below to fix it.</p>}
        {live.map((st) => {
          const def = resolveSkill(st)
          if (!def) return <Anchor key={st.id} id={`skill-${st.id}`}><Card icon={Sparkles} title={st.id} sub="Needs instructions" muted><p className="text-sm text-er">This skill has no instructions, so it can't be used. Edit it or remove it.</p><div><Btn v="danger" icon={Trash2} onClick={() => remove(st.id)}>Remove</Btn></div></Card></Anchor>
          const builtin = BUILTIN_SKILLS.some((b) => b.id === st.id)
          const kind = builtin ? 'Built in' : def.source ? 'From the catalogue' : 'Written by you'
          return (
            <Anchor key={st.id} id={`skill-${st.id}`}>
            <Card icon={Sparkles} title={def.name} sub={st.enabled ? kind : `${kind} · off`} muted={!st.enabled} right={<Toggle on={st.enabled} set={(enabled) => upd(st.id, { enabled })} label={`Enable skill ${def.name}`} />}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-mu">
                <span className="font-mono">{st.id}</span>
                {!!def.source && <span className="min-w-0 truncate">{def.source}</span>}
              </div>
              <Field label="When to use"><Input value={st.description ?? def.description} set={(description) => upd(st.id, { description })} placeholder="When this skill applies." /></Field>
              <Field label="Instructions"><Area rows={8} value={st.instructions ?? def.instructions} set={(instructions) => upd(st.id, { instructions })} /></Field>
              <div className="flex gap-2">
                {builtin && <Btn v="soft" icon={RotateCcw} onClick={() => upd(st.id, { name: undefined, description: undefined, instructions: undefined } as Partial<SkillState>)}>Reset</Btn>}
                <Btn v="danger" icon={Trash2} onClick={() => remove(st.id)}>Remove</Btn>
              </div>
            </Card>
            </Anchor>
          )
        })}
        {!live.length && <p className="py-3 text-sm text-mu">Nothing yet. Install one from the catalogue, or write your own below.</p>}
      </Section>

      {!!removed.length && (
        <Section title="Removed" hint="A built-in skill stays here so it can be put back.">
          {removed.map((st) => (
            <div key={st.id} className="flex items-center gap-3 py-3">
              <Sparkles size={16} className="shrink-0 text-mu/60" />
              <span className="min-w-0 flex-1 truncate text-sm text-mu">{BUILTIN_SKILLS.find((b) => b.id === st.id)?.name ?? st.id}</span>
              <Btn v="soft" icon={RotateCcw} onClick={() => upd(st.id, { deleted: false })}>Restore</Btn>
            </div>
          ))}
        </Section>
      )}

      <Section title="Find a skill" hint="Skills are public instruction files. Installing one copies it into your own list, where you can edit or remove it.">
        <Card icon={Library} title="Online catalogue" sub={source.label} open={catOpen} onOpenChange={setCatOpen}>
          <Anchor id="skill-catalogue">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Sel className="w-44 shrink-0" ariaLabel="Skill catalogue source" value={srcId} set={setSrcId} opts={SKILL_SOURCES.map((x) => [x.id, x.label] as [string, string])} />
                <SearchInput size="sm" className="flex-1" value={query} set={setQuery} label="Search the skill catalogue" placeholder="Search skills" clear />
                <Btn sm icon={RotateCcw} title="Reload the catalogue" aria-label="Reload the catalogue" disabled={cat.status === 'loading'} onClick={() => load(true)} />
              </div>
              {cat.status === 'loading' && <p role="status" className="text-xs text-mu">Reading the catalogue…</p>}
              {cat.status === 'error' && <p role="alert" className="text-xs leading-relaxed text-er">{cat.message}</p>}
              {cat.status === 'ready' && (
                <div className="divide-y divide-bor">
                  {shown.map((l) => <CatalogRow key={l.url} listing={l} installed={installed.has(l.origin)} busy={busyId === l.id} onInstall={() => void install(l)} />)}
                  {!shown.length && <p className="py-3 text-sm text-mu">Nothing matches “{query}”.</p>}
                </div>
              )}
              {cat.status === 'ready' && !!cat.message && <p role="status" className="text-xs leading-relaxed text-mu">{cat.message}</p>}
              <p className="text-xs leading-relaxed text-mu">
                From <a href={source.home} target="_blank" rel="noreferrer noopener" className="underline decoration-mu/40 underline-offset-2 hover:text-tx">{source.label}</a>
                {cat.status === 'ready' ? ` · ${cat.listings.length} skills read from ${source.origin}.` : `. Only the catalogue and the skill files you install are fetched, never your chats or keys.`}
              </p>
            </div>
          </Anchor>
        </Card>

        <Card icon={Plus} title="Write your own" sub="Saved as a skill you can edit" open={writeOpen} onOpenChange={setWriteOpen}>
          <Anchor id="add-skill">
            <div className="space-y-4">
              <Field label="Name"><Input ref={nameRef} value={draft.name} set={(name) => setDraft({ ...draft, name })} placeholder="e.g. Data cleanup" /></Field>
              <Field label="When to use"><Input value={draft.description} set={(description) => setDraft({ ...draft, description })} placeholder="When this skill applies, in one line." /></Field>
              <Field label="Instructions"><Area rows={7} value={draft.instructions} set={(instructions) => setDraft({ ...draft, instructions })} placeholder="The guidance the model should follow. Markdown is fine." /></Field>
              <p className="text-xs text-mu">{derivedId ? <>Id: <span className="font-mono">{derivedId}</span>, the name the model calls.</> : 'The name becomes the id the model calls.'}</p>
              {!!error && <p role="alert" className="text-xs leading-relaxed text-er">{error}</p>}
              <div className="flex flex-wrap items-center gap-2">
                <Btn v="solid" icon={Plus} onClick={add} disabled={!!missing}>Add skill</Btn>
                {!!missing && <span className="text-xs text-mu">Still needs {missing}.</span>}
              </div>
            </div>
          </Anchor>
        </Card>
      </Section>
    </Panel>
  )
}

function VoiceTab() {
  const s = useSConfig()
  const v = normVoice(s.voicePrefs)
  const set = (p: Partial<typeof v>) => s.patch({ voicePrefs: { ...v, ...p } })
  const canDictate = dictationAvailable()
  const canSpeak = speechAvailable()
  return (
    <Panel id="voice">
      <Section title="Dictation">
        {!canDictate && <p role="status" className="py-3 text-sm text-er">This browser does not offer SpeechRecognition. Try Chrome, Edge, or Safari for dictation.</p>}
        <Anchor id="voice-dictation">
          <SettingRow label="Dictation language"><div className="w-56 max-w-full"><Sel value={v.dictLang} set={(dictLang) => set({ dictLang })} opts={VOICE_LANGS} inline /></div></SettingRow>
        </Anchor>
      </Section>
      <Section title="Read aloud">
        {!canSpeak && <p role="status" className="py-3 text-sm text-er">This browser does not offer speechSynthesis, so read-aloud is unavailable.</p>}
        <Anchor id="voice-read-aloud">
          <SettingRow label="Speaking language"><div className="w-56 max-w-full"><Sel value={v.speakLang} set={(speakLang) => set({ speakLang })} opts={VOICE_LANGS} inline /></div></SettingRow>
        </Anchor>
        <SettingRow label="Speaking rate">
          <RangeSlider label="Speaking rate" min={0.5} max={2} step={0.05} value={v.rate} valueText={`${v.rate.toFixed(2)}x`} set={(rate) => set({ rate: Math.round(rate * 100) / 100 })} className="w-40" />
          <span className="w-14 text-right text-sm tabular-nums">{v.rate.toFixed(2)}×</span>
        </SettingRow>
        <SettingRow label="Read every new reply automatically"><Toggle on={v.autoRead} set={(autoRead) => set({ autoRead })} label="Read replies automatically" /></SettingRow>
        <div className="flex gap-2 py-3">
          <Btn v="soft" icon={Play} disabled={!canSpeak} onClick={() => speak('This is how replies will sound. You can change the language and the speed here at any time.', v)}>Test voice</Btn>
          <Btn v="soft" icon={X} disabled={!canSpeak} onClick={() => stopSpeaking()}>Stop</Btn>
        </div>
      </Section>
    </Panel>
  )
}

function McpTab() {
  const s = useSConfig()
  const locked = useVaultLocked()
  const { mcps, upd, del, patch } = s
  const [busy, setBusy] = useState('')
  const [importText, setImportText] = useState('')
  const [importMsg, setImportMsg] = useState<{ bad: boolean; lines: string[] } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const toolsOn = featOn(s, 'tools')
  const test = async (m: McpServer) => {
    if (!isMcpReady(m)) { upd('mcps', m.id, { error: isStdioMcp(m) ? 'Enter the command first.' : 'Enter the server URL first.' }); return }
    setBusy(m.id)
    upd('mcps', m.id, { error: undefined })
    try {
      const { tools, serverInfo } = await probeMcpServer(m)
      upd('mcps', m.id, {
        tools,
        toolsAt: Date.now(),
        error: undefined,
        ...(m.name === 'New MCP server' && serverInfo?.name ? { name: serverInfo.name } : {}),
      })
      s.patch({ notice: { t: `Connected to ${serverInfo?.name || m.name}: ${tools.length} tool${tools.length === 1 ? '' : 's'} loaded.` } })
    } catch (x: any) {
      upd('mcps', m.id, { error: String(x?.message ?? x) })
    } finally {
      setBusy('')
    }
  }
  /** Import any of the JSON shapes other MCP clients use. */
  const importJson = (text: string) => {
    try {
      const result = parseMcpConfig(text, mcps)
      if (result.servers.length) patch({ mcps: [...mcps, ...result.servers] })
      const lines = [
        result.servers.length
          ? `Added ${result.servers.length} server${result.servers.length === 1 ? '' : 's'}: ${result.servers.map((m) => m.name).join(', ')}`
          : 'No servers were added.',
        ...result.skipped.map((skip) => `Skipped ${skip.name}: ${skip.reason}.`),
        ...result.notes,
      ]
      setImportMsg({ bad: !result.servers.length, lines })
      if (result.servers.length) setImportText('')
    } catch (e: any) {
      setImportMsg({ bad: true, lines: [String(e?.message ?? e)] })
    }
  }
  const chooseFile = async (file?: File) => {
    if (!file) return
    if (file.size > 512 * 1024) { setImportMsg({ bad: true, lines: ['That file is larger than 512 KB, which is not an MCP config.'] }); return }
    try { importJson(await file.text()) } catch { setImportMsg({ bad: true, lines: ['Could not read that file.'] }) }
  }
  return (
    <Panel id="mcp" k="mcps" add="Add server" addId="add-mcp">
      <Section title="Import from JSON">
      <Anchor id="import-mcp">
        <div className="space-y-3 py-3">
          <p className="text-sm text-mu">Paste a config from Claude Desktop, Claude Code, Cursor, VS Code or Zed. Remote servers (<code>url</code>) and local ones (<code>command</code> plus <code>args</code>) both work, and servers already in the list are skipped.</p>
          <Area rows={6} value={importText} set={setImportText} spellCheck={false} className="w-full resize-y rounded-lg bg-surf px-3 py-2 font-mono text-xs outline-none focus:ring-2 focus:ring-ac/40" placeholder={'{\n  "mcpServers": {\n    "Roblox_Studio": {\n      "command": "/home/you/.local/bin/roblox-studio-mcp.sh",\n      "args": ["--stdio"]\n    }\n  }\n}'} />
          <div className="flex flex-wrap items-center gap-2">
            <Btn v="solid" icon={Plus} disabled={!importText.trim()} onClick={() => importJson(importText)}>Import JSON</Btn>
            <Btn v="soft" icon={Upload} onClick={() => fileRef.current?.click()}>Choose file</Btn>
            <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { void chooseFile(e.target.files?.[0]); e.target.value = '' }} />
          </div>
          {importMsg && (
            <div role={importMsg.bad ? 'alert' : 'status'} className={`space-y-1 rounded-lg px-3 py-2 text-xs ${importMsg.bad ? 'bg-er/10 text-er' : 'bg-surf text-mu'}`}>
              {importMsg.lines.map((line, i) => <p key={i}>{line}</p>)}
            </div>
          )}
        </div>
      </Anchor>
      </Section>
      <Section>
      {!toolsOn && <p role="status" className="py-3 text-sm text-er">The Tools feature is off, so no MCP tool can be called. Turn on Tools in Settings → Features.</p>}
      {!mcps.length && <p className="py-6 text-center text-sm text-mu">No servers yet.</p>}
      {mcps.map((m) => {
        const tools = m.tools ?? []
        const stdio = isStdioMcp(m)
        return (
          <Anchor key={m.id} id={`mcp-${m.id}`}>
            <Card
              icon={Plug}
              title={m.name || 'MCP server'}
              sub={tools.length ? `${tools.length} tool${tools.length === 1 ? '' : 's'} loaded` : stdio ? (m.command ? `Local command · ${m.command}` : 'No command yet') : m.url ? 'No tools loaded yet' : 'No URL yet'}
              muted={!m.on}
              open0={!isMcpReady(m)}
              right={<Toggle on={m.on} set={(on) => upd('mcps', m.id, { on })} label={`Enable ${m.name}`} />}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Name"><Input value={m.name} set={(name) => upd('mcps', m.id, { name })} placeholder="e.g. Filesystem" /></Field>
                <Field label="Transport">
                  <Seg v={stdio ? 'stdio' : 'http'} set={(transport) => upd('mcps', m.id, { transport, error: undefined })} opts={[['http', 'Remote URL'], ['stdio', 'Local command']]} />
                </Field>
              </div>
              {stdio ? (
                <>
                  <Field label="Command"><Input value={m.command ?? ''} set={(command) => upd('mcps', m.id, { command, error: undefined })} placeholder="/path/to/server" /></Field>
                  <Field label="Arguments (one per line)">
                    <Area rows={3} value={(m.args ?? []).join('\n')} set={(v) => upd('mcps', m.id, { args: v.split('\n').map((x) => x.trim()).filter(Boolean) })} placeholder={'--stdio'} />
                  </Field>
                  <Field label="Environment (KEY=value per line)">
                    <Area rows={3} value={envBlockOf(m.env)} set={(v) => upd('mcps', m.id, { env: parseEnvBlock(v) })} placeholder={locked ? 'Unlock the key vault to edit' : 'API_KEY=…'} disabled={locked} />
                  </Field>
                  <Field label="Working directory (optional)"><Input value={m.cwd ?? ''} set={(cwd) => upd('mcps', m.id, { cwd: cwd.trim() || undefined })} placeholder="/home/you/project" /></Field>
                  <p className="text-xs text-mu">Local command servers start on the machine running the app’s Node host (npm start or npm run dev), and only from a localhost browser. They cannot run on a static or Cloudflare deployment. The working directory must be an absolute path to an existing project folder; filesystem roots and “..” are refused, and the server inherits only PATH, HOME, locale and temp settings from the host — never this app’s keys. A filesystem server also grants whatever directories you pass it in Arguments, so point it at a project folder rather than your home directory.</p>
                </>
              ) : (
                <>
                  <Field label="Server URL"><Input value={m.url} set={(url) => upd('mcps', m.id, { url, error: undefined })} placeholder="https://example.com/mcp" /></Field>
                  <Field label="Headers">
                    <Area rows={3} value={m.headers} set={(headers) => upd('mcps', m.id, { headers })} placeholder={locked ? 'Unlock the key vault to edit' : 'Authorization: Bearer …'} disabled={locked} />
                  </Field>
                </>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Btn v="soft" icon={Play} disabled={busy === m.id || !isMcpReady(m)} onClick={() => void test(m)}>{busy === m.id ? 'Connecting…' : tools.length ? 'Reconnect and refresh tools' : 'Test connection & load tools'}</Btn>
                {tools.length > 0 && m.toolsAt && <span className="text-xs text-mu">Loaded {new Date(m.toolsAt).toLocaleString()}</span>}
                <span className="flex-1" />
                <Btn v="danger" icon={Trash2} onClick={() => del('mcps', m.id)}>Remove</Btn>
              </div>
              {m.error && <p role="alert" className="flex items-start gap-2 rounded-lg bg-er/10 px-3 py-2 text-xs text-er"><CircleX size={14} className="mt-0.5 shrink-0" />{m.error}</p>}
              {tools.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-sm font-medium">Tools offered to the model</div>
                  {tools.map((t) => (
                    <div key={t.name} className="rounded-lg bg-surf p-2.5 text-sm">
                      <div className="font-mono text-xs text-ac">{mcpToolName(m, t.name)}</div>
                      <div className="mt-0.5 flex items-center gap-1.5">{t.title || t.name}</div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </Anchor>
        )
      })}
      </Section>
    </Panel>
  )
}

function MemoryTab() {
  const s = useSConfig(), mp = s.memoryPrefs
  const [draft, setDraft] = useState('')
  const [category, setCategory] = useState('General')
  const [dupes, setDupes] = useState<{ a: string; b: string; score: number }[] | null>(null)
  const [clearOpen, setClearOpen] = useState(false)
  const setPrefs = (p: Partial<typeof mp>) => s.patch({ memoryPrefs: { ...mp, ...p } })
  const addMemory = () => {
    const text = draft.trim(); if (!text) return
    const now = Date.now()
    const { memories, merged, id } = mergeMemory(s.memories, { id: Math.random().toString(36).slice(2, 9), text, category: category.trim() || 'General', createdAt: now, updatedAt: now })
    s.patch({ memories })
    setDraft('')
    if (merged) s.patch({ notice: { t: `Merged into an existing near-duplicate memory instead of storing a copy.` } })
    void id
  }
  const mergePair = (a: string, b: string) => {
    const A = s.memories.find((m) => m.id === a), B = s.memories.find((m) => m.id === b)
    if (!A || !B) return
    const kept = A.text.length >= B.text.length ? A : B
    const dropped = kept === A ? B : A
    s.patch({ memories: s.memories.filter((m) => m.id !== dropped.id).map((m) => m.id === kept.id ? { ...m, category: kept.category, updatedAt: Date.now() } : m) })
    setDupes((d) => (d ?? []).filter((p) => p.a !== a && p.b !== b && p.a !== b && p.b !== a))
  }
  return <Panel id="memory">
    <Section>
      <Anchor id="memory-tool"><SettingRow label="Memory tool"><Toggle on={mp.enabled} set={(enabled) => setPrefs({ enabled })} label="Memory tool" /></SettingRow></Anchor>
      <SettingRow label="Require approval"><Toggle on={!!s.toolApproval.memory} set={(v) => s.patch({ toolApproval: { ...s.toolApproval, memory: v } })} label="Require approval for memory writes" /></SettingRow>
      <Anchor id="memory-mode">
        <SettingRow label="Memory mode"><Seg v={mp.intent} set={(intent) => setPrefs({ intent })} opts={[["intentional", "Intentional"], ["balanced", "Balanced"], ["aggressive", "Aggressive"]]} /></SettingRow>
      </Anchor>
      <Anchor id="memory-temp-chats">
        <SettingRow label="Use memory in temporary chats"><Toggle on={mp.tempChats !== false} set={(tempChats) => setPrefs({ tempChats })} label="Use memory in temporary chats" /></SettingRow>
      </Anchor>
      <Anchor id="recall-method">
        <SettingRow label="Recall method"><Seg v={mp.method ?? 'local'} set={(method) => setPrefs({ method })} opts={[["local", "Local rank"], ["classifier", "Classifier call"]]} /></SettingRow>
      </Anchor>
      <Anchor id="recall-mode">
        <SettingRow label="Recall mode"><Seg v={mp.recall} set={(recall) => setPrefs({ recall })} opts={[["holistic", "Holistic"], ["contextual", "Contextual"], ["specific", "Specific"]]} /></SettingRow>
      </Anchor>
      {(mp.method ?? 'local') === 'classifier' && mp.recall !== 'holistic' && <HelperPointer anchor="recall-classifier" title="Memory recall model" current={helperLabel(s, helperRef(s.prefs.recallEp, s.prefs.recallModel) || helperRef(mp.classifierEp, mp.classifierModel), 'Classification model (fallback)')} />}
    </Section>
    <Section title="Your memories">
    <Anchor id="add-memory">
      <div className="space-y-2 py-3">
        <Area rows={2} value={draft} set={setDraft} placeholder="A short fact, preference, or reminder…" />
        <div className="flex flex-wrap gap-2">
          <div className="min-w-40 flex-1"><Input value={category} set={setCategory} placeholder="Category" /></div>
          <Btn v="solid" icon={Plus} onClick={addMemory}>Add memory</Btn>
        </div>
      </div>
    </Anchor>
    <Anchor id="stored-memories">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3 py-3">
        <span className="text-sm">Stored memories ({s.memories.length})</span>
        <div className="flex gap-2"><Btn v="soft" disabled={s.memories.length < 2} onClick={() => setDupes(findDuplicatePairs(s.memories))}>Check duplicates</Btn><Btn v="danger" icon={Trash2} disabled={!s.memories.length} onClick={() => setClearOpen(true)}>Delete all</Btn></div>
      </div>
    </Anchor>
    {clearOpen && <Confirm title="Delete all stored memories?" text="Every memory stored in this browser is removed. Chats and settings are not affected." ok="Delete all" close={() => setClearOpen(false)} run={() => s.patch({ memories: [] })} />}
    {dupes && (
      <Anchor id="check-duplicates">
      <div className="rounded-xl bg-surf p-4 space-y-2">
        <div className="text-sm font-medium">{dupes.length ? `${dupes.length} near-duplicate pair${dupes.length === 1 ? '' : 's'}` : 'No near-duplicates found.'}</div>
        {dupes.map((p) => {
          const A = s.memories.find((m) => m.id === p.a), B = s.memories.find((m) => m.id === p.b)
          if (!A || !B) return null
          return (
            <div key={`${p.a}-${p.b}`} className="space-y-1 rounded-lg bg-bg p-3 text-sm">
              <p><span className="text-mu">A · {A.category}:</span> {A.text}</p>
              <p><span className="text-mu">B · {B.category}:</span> {B.text}</p>
              <div className="flex items-center justify-between"><span className="text-xs text-mu">{Math.round(p.score * 100)}% similar</span><Btn v="soft" onClick={() => mergePair(p.a, p.b)}>Merge (keep longer)</Btn></div>
            </div>
          )
        })}
      </div>
      </Anchor>
    )}
    {s.memories.map((m) => <div key={m.id} className="rounded-xl bg-surf p-3 space-y-2"><div className="flex gap-2"><Input value={m.category} set={(category) => s.patch({ memories: s.memories.map((x) => x.id === m.id ? { ...x, category, updatedAt: Date.now() } : x) })} placeholder="Category" /><Btn v="danger" icon={Trash2} title="Delete memory" onClick={() => s.patch({ memories: s.memories.filter((x) => x.id !== m.id) })}>Delete</Btn></div><Area rows={2} value={m.text} set={(text) => s.patch({ memories: s.memories.map((x) => x.id === m.id ? { ...x, text, updatedAt: Date.now() } : x) })} /></div>)}
    {!s.memories.length && <p className="py-3 text-sm text-mu">No memories stored.</p>}
    </Section>
  </Panel>
}

function WidgetsTab() {
  const s = useSConfig()
  const wp = s.widgetPrefs
  const setWp = (p: Partial<typeof wp>) => s.patch({ widgetPrefs: { ...wp, ...p } })
  const blockedBy = (k: string): string | null => {
    for (const [f, ids] of Object.entries(FEATURE_WIDGETS)) {
      if ((ids as string[]).includes(k) && !featOn(s, f as FeatureId)) return (FEATURES.find(([id]) => id === f)?.[1] ?? f)
    }
    return null
  }
  return (
    <Panel id="widgets">
      <Section title="Context meter">
        <Anchor id="context-meter"><SettingRow label="Show context meter"><Toggle on={s.prefs.showContextMeter ?? true} set={(showContextMeter) => s.patch({ prefs: { ...s.prefs, showContextMeter } })} label="Show context meter" /></SettingRow></Anchor>
        <Anchor id="context-limit"><SettingRow label="Manual context limit"><div className="w-32"><Input type="number" min="1000" step="1000" value={s.widgetPrefs.contextLimit} set={(v) => s.patch({ widgetPrefs: { ...s.widgetPrefs, contextLimit: Math.max(1000, Number(v) || 1000) } })} /></div></SettingRow></Anchor>
        <SettingRow label="Characters per estimated token"><div className="w-32"><Input type="number" min="1" max="10" value={s.widgetPrefs.charsPerToken} set={(v) => s.patch({ widgetPrefs: { ...s.widgetPrefs, charsPerToken: Math.min(10, Math.max(1, Number(v) || 4)) } })} /></div></SettingRow>
        <SettingRow label="Compact automatically"><Toggle on={s.prefs.compactAuto !== false} set={(compactAuto) => s.patch({ prefs: { ...s.prefs, compactAuto } })} label="Compact automatically" /></SettingRow>
        <Anchor id="context-compact">
          <SettingRow label="Auto-compact threshold">
            <RangeSlider label="Auto-compact threshold" min={5} max={100} step={5} disabled={s.prefs.compactAuto === false} value={normCompactAt(s.prefs.compactAt)} valueText={`${normCompactAt(s.prefs.compactAt)} percent`} set={(compactAt) => s.patch({ prefs: { ...s.prefs, compactAt: normCompactAt(compactAt) } })} className={cx('w-40', s.prefs.compactAuto === false && 'opacity-50')} />
            <span aria-hidden="true" className="w-12 text-right text-sm tabular-nums">{normCompactAt(s.prefs.compactAt)}%</span>
          </SettingRow>
        </Anchor>
      </Section>
      <Section title="Panels">
      {/* Enabled panels first; the rest keep their relevance order. */}
      {WIDGETS.map((w, i) => ({ w, i })).sort((a, b) => (s.widgets[a.w[0]] ? 0 : 1) - (s.widgets[b.w[0]] ? 0 : 1) || a.i - b.i).map(({ w: [k, n, I, d] }) => {
        const blocked = blockedBy(k)
        return (
        <Anchor key={k} id={`widget-${k}`}>
        <Card icon={I} title={n} sub={blocked ? `Needs the ${blocked} feature` : undefined} muted={!!blocked || !s.widgets[k]} right={blocked
          ? <span className="shrink-0 rounded-md bg-hov px-2 py-1 text-xs text-mu">Off</span>
          : <Toggle on={!!s.widgets[k]} set={(v) => s.patch({ widgets: { ...s.widgets, [k]: v }, rail: v || s.rail })} label={`Enable ${n} widget`} />}>
          <div className={blocked ? 'pointer-events-none opacity-50' : ''}>
          {k === 'usage' && <Anchor id="usage-settings"><div className="space-y-3">
            <Field label="Group usage" row><Seg v={wp.usageGroup} set={(usageGroup) => setWp({ usageGroup })} opts={[["endpoint", "Endpoint totals"], ["model", "Individual models"]]} /></Field>
            <Field label="Show" row><Seg v={wp.usageMode} set={(usageMode) => setWp({ usageMode })} opts={[["success", "OK / fails"], ["tokens", "Tokens"]]} /></Field>
            {wp.usageMode === 'tokens' && <Field label="Token format" row><div className="w-48"><Input value={wp.usageFormat} set={(usageFormat) => setWp({ usageFormat })} /></div></Field>}
            <Field label="Usage period" row><div className="w-44 max-w-full"><Sel value={wp.usagePeriod} set={(usagePeriod) => setWp({ usagePeriod: usagePeriod as typeof wp.usagePeriod })} opts={USAGE_PERIODS} inline /></div></Field>
            {wp.usagePeriod === 'custom' && <div className="grid grid-cols-2 gap-3"><Field label="From"><Input type="date" value={wp.usageFrom ?? ''} set={(usageFrom) => setWp({ usageFrom })} /></Field><Field label="Through"><Input type="date" value={wp.usageTo ?? ''} set={(usageTo) => setWp({ usageTo })} /></Field></div>}
            <Checkbox checked={wp.usageTotal} set={(usageTotal) => setWp({ usageTotal })} label="Show total across models and endpoints" />
          </div></Anchor>}
          {k === 'last' && <Anchor id="last-settings"><div className="space-y-3"><Checkbox checked={wp.lastSpeed} set={(lastSpeed) => setWp({ lastSpeed })} label="Show response speed" /><Field label="Time unit" row><Seg v={wp.timeUnit} set={(timeUnit) => setWp({ timeUnit })} opts={[["auto", "Auto"], ["ms", "Milliseconds"], ["s", "Seconds"]]} /></Field></div></Anchor>}
          {k === 'keys' && <Anchor id="shortcut-list"><div className="grid gap-2 sm:grid-cols-2">{KEYS.map(([id, label]) => <Checkbox key={id} checked={wp.shortcuts.includes(id)} set={(checked) => setWp({ shortcuts: checked ? [...wp.shortcuts, id] : wp.shortcuts.filter((x) => x !== id) })} label={label} />)}</div></Anchor>}
          {k === 'eps' && <Anchor id="show-disabled"><Checkbox checked={wp.showDisabledEndpoints} set={(showDisabledEndpoints) => setWp({ showDisabledEndpoints })} label="Show disabled endpoints" /></Anchor>}
          {k === 'pad' && <Anchor id="scratch-rows"><Field label="Visible note height" row><div className="w-24"><Input type="number" min="2" max="20" value={wp.scratchRows} set={(v) => setWp({ scratchRows: Math.min(20, Math.max(2, Number(v) || 6)) })} /></div></Field></Anchor>}
          {k === 'snips' && <Anchor id="snippet-limit"><Field label="Maximum snippets shown" row><div className="w-24"><Input type="number" min="1" max="100" value={wp.snippetLimit} set={(v) => setWp({ snippetLimit: Math.min(100, Math.max(1, Number(v) || 20)) })} /></div></Field></Anchor>}
          {k === 'cost' && <Anchor id="cost-decimals"><Field label="Decimal places" row><div className="w-24"><Input type="number" min="0" max="8" value={wp.costDecimals} set={(v) => setWp({ costDecimals: Math.min(8, Math.max(0, Number(v) || 0)) })} /></div></Field></Anchor>}
          {k === 'prompts' && <Anchor id="active-prompts-only"><Checkbox checked={wp.activePromptsOnly} set={(activePromptsOnly) => setWp({ activePromptsOnly })} label="Show only the selected prompt" /></Anchor>}
          {k === 'draft' && <Anchor id="chars-per-token"><Field label="Characters per estimated token" row><div className="w-24"><Input type="number" min="1" max="10" value={wp.charsPerToken} set={(v) => setWp({ charsPerToken: Math.min(10, Math.max(1, Number(v) || 4)) })} /></div></Field></Anchor>}
          {k === 'todo' && <Anchor id="hide-done"><Checkbox checked={wp.hideDoneTodos} set={(hideDoneTodos) => setWp({ hideDoneTodos })} label="Hide completed tasks" /></Anchor>}
          </div>
        </Card>
        </Anchor>
        )
      })}
      </Section>
    </Panel>
  )
}

function AdvancedTab() {
  const s = useSConfig()
  if (!featOn(s, 'advanced')) return null
  const a = { ...DEFAULT_ADVANCED, ...s.advanced }
  const setA = (p: Partial<typeof a>) => s.patch({ advanced: { ...a, ...p } })
  const row = (anchor: string, k: 'verboseErrors' | 'showHiddenTools' | 'showSystemPrompt' | 'showToolPayloads' | 'showTokenCounts' | 'showModelParams', t: string, d: string) => (
    <Anchor id={anchor}>
    <div className="flex items-center gap-3 py-3">
      <div className="flex flex-1 items-center gap-2 text-sm">{t}</div>
      <Toggle on={a[k]} set={(v) => setA({ [k]: v })} label={t} />
    </div>
    </Anchor>
  )
  return (
    <Panel id="adv">
      <Section title="Diagnostics">
      {row('verbose-errors', 'verboseErrors', 'Verbose errors', 'Show exact provider error messages in the process log and failure replies. The endpoint key is still masked; other key-like tokens are shown verbatim.')}
      {row('show-system-prompt', 'showSystemPrompt', 'Show full system prompt', 'Save the exact system prompt sent with each reply and show it in the process log: global prompt, selected prompt, tool guidance, skill catalog, and memory context.')}
      {row('show-tool-payloads', 'showToolPayloads', 'Show tool arguments and results', 'Render the full JSON arguments and returned text of every tool call in the process log instead of one-line summaries.')}
      {row('show-token-counts', 'showTokenCounts', 'Show per-step token counts', 'List reported input/output tokens beside each process-log entry when the provider reports them.')}
      </Section>
      <Section title="Interface">
      {row('show-hidden-tools', 'showHiddenTools', 'Show additional capabilities', 'List capabilities owned by other features in Settings → Tools. They stay read-only and cannot be toggled there.')}
      {row('show-model-params', 'showModelParams', 'Model parameters', 'Show the temperature, top-p, and max-tokens controls in the chat header. Turn off to hide them even while the Advanced feature stays on.')}
      </Section>
    </Panel>
  )
}

function WorkspaceTab() {
  const locked = useVaultLocked()
  const wp = useS((s) => s.workspacePrefs ?? { defaultView: 'latest', autoOpen: true, autoFollow: true })
  const set = (p: Partial<typeof wp>) => useS.getState().patch({ workspacePrefs: { ...useS.getState().workspacePrefs, ...p } })
  const gistToken = useS((s) => s.gistToken ?? '')
  const [showToken, setShowToken] = useState(false)
  const draft = useS((s) => s.draft)
  return (
    <Panel id="workspace">
      <Section title="Panel">
        <Anchor id="default-view"><SettingRow label="Default view"><Seg v={wp.defaultView ?? 'pinned'} set={(defaultView) => set({ defaultView: defaultView as typeof wp.defaultView })} opts={[['pinned', 'Pinned'], ['latest', 'Latest']]} /></SettingRow></Anchor>
        <Anchor id="auto-open"><SettingRow label="Auto-open panel"><Toggle on={wp.autoOpen ?? true} set={(autoOpen) => set({ autoOpen })} label="Auto-open panel" /></SettingRow></Anchor>
        <Anchor id="auto-follow"><SettingRow label="Auto-follow file"><Toggle on={wp.autoFollow ?? true} set={(autoFollow) => set({ autoFollow })} label="Auto-follow file" /></SettingRow></Anchor>
      </Section>
      <Section>
      <Anchor id="templates">
      <Card icon={LayoutTemplate} title="Project templates">
        <div className="space-y-2">
          {WORKSPACE_TEMPLATES.map((t) => (
            <Anchor key={t.id} id={`template-${t.id}`}>
            <div className="rounded-xl bg-bg p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-sm font-medium">{t.id}</span>
                <span className="text-sm">{t.name}</span>
                <span className="ml-auto text-xs text-mu">{t.files.length} files</span>
                <Btn v="soft" onClick={() => {
                  const st = useS.getState()
                  st.patch({ draft: `${draft ? `${draft}\n` : ''}Scaffold a "${t.name}" project (${t.files.map((f) => f.path).join(', ')}). Call workspace_upsert once with createNew:true, a workspaceName, template:"${t.id}", and a revisionName, then refine the files.` })
                }}>Draft prompt</Btn>
              </div>
              <p className="mt-1 text-xs text-mu">{t.description}</p>
              <p className="mt-1 font-mono text-xs text-mu">{t.files.map((f) => f.path).join(' · ')}</p>
            </div>
            </Anchor>
          ))}
        </div>
      </Card>
      </Anchor>
      </Section>
      <Section title="Sharing">
      <Anchor id="gist-sharing">
      <Card icon={Share2} title="GitHub Gist sharing">
        <Field label="Gist token (classic, gist scope)">
          <div className="relative">
            <Input type={showToken ? 'text' : 'password'} value={gistToken} set={(v) => useS.getState().patch({ gistToken: v })} placeholder={locked ? 'Unlock the key vault to edit' : 'ghp_…'} disabled={locked} />
            <button onClick={() => setShowToken(!showToken)} title="Show or hide token" className="absolute right-2 top-1/2 -translate-y-1/2 text-mu hover:text-tx">{showToken ? <EyeOff size={16} /> : <Eye size={16} />}</button>
          </div>
        </Field>
      </Card>
      </Anchor>
      </Section>
    </Panel>
  )
}

function Chats() {
  const s = useSConfig()
  const { prefs } = s
  const patch = (p: Partial<typeof prefs>) => s.patch({ prefs: { ...prefs, ...p } })
  const toggle = (anchor: string, key: keyof typeof prefs, label: string) => (
    <Anchor id={anchor}><SettingRow label={label}><Toggle on={key === 'seasonal' ? prefs[key] !== false : !!prefs[key]} set={(v) => patch({ [key]: v } as Partial<typeof prefs>)} label={label} /></SettingRow></Anchor>
  )
  const footerStats = prefs.replyStats ?? DEFAULT_REPLY_STATS
  /* The slider's value in milliseconds, through the same conversion the
   * renderer applies, so the label cannot disagree with what a reply does. */
  const fadeMs = fadeMsOf(prefs.streamFade)
  /* The retention and visible-count rows speak the same words they show, so a
   * screen reader never hears a bare "3" where the row reads "3 hours". */
  const tempHoursText = prefs.tempHours === 0 ? 'Immediate' : `${prefs.tempHours} hours`
  const tempShown = prefs.tempShow ?? 2
  const tempShownText = tempShown === 0 ? 'Current only' : tempShown >= 6 ? 'All' : `${tempShown} chat${tempShown === 1 ? '' : 's'}`
  const toggleFooterStat = (id: ReplyMetric) => {
    const next = new Set(footerStats)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    patch({ replyStats: REPLY_METRICS.map((metric) => metric.id).filter((metric) => next.has(metric)) })
  }
  return (
    <Panel id="chats">
      <Section title="Replies">
        {toggle('show-by', 'showBy', 'Show which model answered')}
        <Anchor id="reply-model-label">
          <SettingRow label="Model label">
            <div className="w-60 max-w-full">
              <Sel
                value={prefs.replyModelLabel ?? 'name'}
                set={(value) => patch({ replyModelLabel: value as ReplyModelLabel })}
                opts={[['name', 'Display name'], ['slug', 'Model slug'], ['name-endpoint', 'Name + endpoint'], ['slug-endpoint', 'Slug + endpoint']]}
                inline
              />
            </div>
          </SettingRow>
        </Anchor>
        {toggle('show-log', 'showLog', 'Show model-use details')}
        <Anchor id="reply-footer">
          <SettingRow label="Reply footer">
            <div role="group" aria-label="Reply footer metrics" className="flex flex-wrap items-center gap-1.5">
              {REPLY_METRICS.map((metric) => {
                const on = footerStats.includes(metric.id)
                return (
                  <button
                    key={metric.id}
                    type="button"
                    aria-pressed={on}
                    title={`${on ? 'Hide' : 'Show'} ${metric.label.toLowerCase()} below replies`}
                    onClick={() => toggleFooterStat(metric.id)}
                    className={cx('rounded-full border px-2.5 py-1 text-xs font-medium transition-colors', on ? 'border-ac/40 bg-ac/10 text-ac' : 'border-bor text-mu hover:bg-surf hover:text-tx')}
                  >
                    {metric.label}
                  </button>
                )
              })}
            </div>
          </SettingRow>
        </Anchor>
        <Anchor id="reasoning-trace">
          <SettingRow label="Reasoning trace">
            <Seg v={prefs.reasoningTrace ?? 'raw'} set={(v) => patch({ reasoningTrace: v === 'summarized' || v === 'off' ? v : 'raw' })} opts={[['raw', 'Fullest available'], ['summarized', 'Summarized'], ['off', 'Off']]} />
          </SettingRow>
          <p className="pb-2 text-xs leading-relaxed text-mu">Fullest available asks the provider for everything it will return, from raw reasoning to its summary. Summarized asks for the summary only. Off asks for none. Some providers only ever send a summary, whatever is chosen. This does not change how much a model thinks; the reasoning level does that.</p>
        </Anchor>
        {toggle('stream-md', 'streamMd', 'Render markdown while streaming')}
        {toggle('custom-search', 'customSearch', 'Custom find in conversation (Ctrl+F)')}
        {toggle('remote-images', 'remoteImages', 'Load remote images')}
        {toggle('pinned-context', 'pinContext', 'Include the pinned reply in context')}
        <Anchor id="pinned-share">
          <SettingRow label="Pinned reply share">
            <RangeSlider label="Pinned reply share" min={5} max={50} step={5} value={prefs.pinContextPercent ?? 50} valueText={`${prefs.pinContextPercent ?? 50} percent`} set={(pinContextPercent) => patch({ pinContextPercent })} disabled={prefs.pinContext === false} className="w-40" />
            <span aria-hidden="true" className="w-12 text-right text-sm tabular-nums">{prefs.pinContextPercent ?? 50}%</span>
          </SettingRow>
        </Anchor>
        <Anchor id="stream-fade">
          <SettingRow label="Reply fade-in">
            <RangeSlider label="Reply fade-in duration" min={0} max={1} step={0.1} value={prefs.streamFade ?? 0} valueText={fadeDurationLabel(fadeMs)} set={(streamFade) => patch({ streamFade })} className="w-40" />
            {/* Through `fadeMsOf`, the same conversion the renderer uses, so a
                saved profile without the setting reads "Off" rather than
                "NaNms". `aria-hidden` because the slider announces the same
                value in words ("300 milliseconds", "Off") through valueText. */}
            <span aria-hidden="true" className="w-14 text-right text-sm tabular-nums">{fadeMs === 0 ? 'Off' : `${fadeMs}ms`}</span>
          </SettingRow>
        </Anchor>
      </Section>

      <Section title="Process to answer">
        <Anchor id="process-detail">
          <SettingRow label="Detail level">
            <Seg v={prefs.logDetail ?? 'standard'} set={(v) => patch({ logDetail: normLogDetail(v) })} opts={[['compact', 'Compact'], ['standard', 'Standard'], ['verbose', 'Detailed']]} />
          </SettingRow>
        </Anchor>
        {toggle('process-timing', 'logTiming', 'Show step timings')}
        {toggle('process-models', 'logModels', 'Show the model on each step')}
      </Section>

      <Anchor id="temporary-chats">
        <Section title="Temporary chats">
          {toggle('temporary-default', 'temporaryByDefault', 'New chats are temporary by default')}
          <Anchor id="temp-retention">
            <SettingRow label="Temporary chat retention">
              <RangeSlider label="Temporary chat retention" min={0} max={48} step={1} value={prefs.tempHours} valueText={tempHoursText} set={(tempHours) => patch({ tempHours })} className="w-40" />
              <span aria-hidden="true" className="w-20 text-right text-sm tabular-nums">{tempHoursText}</span>
            </SettingRow>
          </Anchor>
          <Anchor id="temp-visible">
            <SettingRow label="Temporary chats shown">
              <RangeSlider label="Temporary chats shown" min={0} max={6} step={1} value={tempShown} valueText={tempShownText} set={(tempShow) => patch({ tempShow })} className="w-40" />
              <span aria-hidden="true" className="w-20 text-right text-sm tabular-nums">{tempShownText}</span>
            </SettingRow>
          </Anchor>
          {toggle('temp-streaming', 'tempShowStreaming', 'Keep replying temporary chats listed')}
          {toggle('temp-finished', 'tempShowDone', 'Keep finished temporary chats listed')}
        </Section>
      </Anchor>

      <Anchor id="archived-chats">
        <Section title="Archived chats">
          <Anchor id="archive-retention">
            <SettingRow label="Archived chat retention">
              <RangeSlider label="Archived chat retention" min={1} max={ARCHIVE_RETENTION_NEVER} step={1} value={normArchiveDays(prefs.archiveDays)} valueText={archiveRetentionLabel(prefs.archiveDays)} set={(n) => patch({ archiveDays: normArchiveDays(n) })} className="w-40" />
              <span className="w-20 text-right text-sm tabular-nums">{archiveRetentionLabel(prefs.archiveDays)}</span>
            </SettingRow>
          </Anchor>
        </Section>
      </Anchor>

      <Section title="Behavior">
        {toggle('enter-sends', 'enterSends', 'Enter sends the message')}
        <Anchor id="send-while-busy">
          <SettingRow label="Sending while a reply is running">
            <Seg v={(prefs.sendWhileBusy ?? 'queue') as 'queue' | 'stop'} set={(sendWhileBusy) => patch({ sendWhileBusy })} opts={[['queue', 'Queue'], ['stop', 'Stop first']]} />
          </SettingRow>
        </Anchor>
        <Anchor id="revert-send">
          <SettingRow label="Revert send button">
            <Toggle on={prefs.revertSend === true} set={(revertSend) => patch({ revertSend })} label="Revert send button" />
          </SettingRow>
        </Anchor>
        <Anchor id="prompt-recall">
          <SettingRow label="Prompt recall (↑ / ↓)">
            <div className="w-52 max-w-full"><Sel value={normPromptRecall(prefs.promptRecall)} set={(promptRecall) => patch({ promptRecall: normPromptRecall(promptRecall) })} opts={PROMPT_RECALL_MODES as unknown as [string, string][]} inline /></div>
          </SettingRow>
        </Anchor>
        {toggle('auto-title', 'autoTitle', 'Auto-generate chat names')}
        <Anchor id="startup">
          <SettingRow label="Open on load">
            <div className="w-52 max-w-full"><Sel value={normStartup(prefs.startup)} set={(startup) => patch({ startup: normStartup(startup) })} opts={STARTUP_MODES as [string, string][]} inline /></div>
          </SettingRow>
        </Anchor>
        <Anchor id="draft-survival">
          <SettingRow label="Drafts across reloads">
            <div className="w-52 max-w-full"><Sel value={prefs.draftSurvive ?? 'both'} set={(draftSurvive) => patch({ draftSurvive: draftSurvive as typeof prefs.draftSurvive })} opts={[['off', 'Never'], ['new', 'New chat screen'], ['chats', 'Existing chats'], ['both', 'Both']]} inline /></div>
          </SettingRow>
        </Anchor>
      </Section>

      <Section title="Documents">
        <DocumentsSettings />
        <HelperPointer anchor="title-model" title="Title generation model" current={helperLabel(s, helperRef(prefs.titleEp, prefs.titleModel), 'Default (model that answered)')} />
      </Section>
    </Panel>
  )
}

/** Library choices have their own tab: the Features switch only turns the
 *  sidebar list on or off, with nothing to expand underneath it. */
function LibraryTab() {
  const s = useSConfig()
  const show = s.libraryShow ?? DEFAULT_LIBRARY_SHOW
  return (
    <Panel id="library">
      <Section title="Library">
        <p className="text-sm text-mu">Shortcut entries listed under your chats in the sidebar.</p>
        <Anchor id="library-entries">
          <Field label="Library entries">
            <div className="grid grid-cols-2 gap-2">
              {LIBRARY_ITEMS.map(([k, l]) => <Checkbox key={k} checked={show[k] ?? true} set={(v) => s.patch({ libraryShow: { ...show, [k]: v } })} label={l} />)}
            </div>
          </Field>
        </Anchor>
      </Section>
    </Panel>
  )
}

const ArenaView = () => <Suspense fallback={<div role="status" className="py-10 text-center text-sm text-mu">Loading the arena…</div>}><ArenaTab /></Suspense>
const VIEWS: Record<string, () => ReactNode> = { features: FeaturesTab, eps: Eps, prompts: QualitiesTab, skills: SkillsTab, pls: Pls, cmds: Cmds, workspace: WorkspaceTab, tools: Tools, mcp: McpTab, memory: MemoryTab, widgets: WidgetsTab, library: LibraryTab, look: AppearanceSettings, chats: Chats, voice: VoiceTab, keys: KeysTab, data: DataTab, adv: AdvancedTab, arena: ArenaView }

export function Settings({ tab, setTab }: { tab: string; setTab: (t: string) => void }) {
  const features = useS((s) => s.features)
  const showOff = useS((s) => s.prefs.showDisabledFeatures === true)
  const tabs = visibleTabs(features)
  // Disabled features disappear from the nav unless the reader asked to keep
  // them listed (then they stay, marked Off).
  const navGroups = SETTINGS_GROUPS
    .map((g) => ({ label: g.label, tabs: g.tabs.filter((id) => showOff || tabs.some(([visible]) => visible === id)) }))
    .filter((g) => g.tabs.length)
  const [query, setQuery] = useState('')
  const results = useMemo(() => searchSettings(query), [query])
  const { tab: rawTab, anchor } = splitSettingTarget(tab)
  const active = SETTINGS_TABS.some(([k]) => k === rawTab) ? rawTab : 'features'
  const disabledFeature = Object.entries(FEATURE_TABS).find(([f, ids]) => (ids as string[]).includes(active) && !featOn({ features }, f as FeatureId))?.[0] as FeatureId | undefined
  const featureLabel = FEATURES.find(([id]) => id === disabledFeature)?.[1] ?? 'This feature'
  const openResult = (target: string) => { setQuery(''); setTab(target) }
  const V = VIEWS[active] ?? FeaturesTab
  const settingsOpacity = useS((s) => s.prefs.settingsOpacity)
  const settingsWidth = useS((s) => s.prefs.settingsWidth ?? 1024)
  const settingsHeight = useS((s) => s.prefs.settingsHeight ?? 780)
  /* The pane keeps its scroll offset across a tab change unless it is reset,
     which opened every tab that follows a long one part-way down. */
  const pane = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (pane.current) pane.current.scrollTop = 0 }, [active])
  useEffect(() => {
    if (!anchor) return
    // Cards listen for this and open themselves when the anchor lives inside
    // one: the element does not exist in the DOM until they do, so dispatching
    // before the scroll is what makes deep links into collapsed cards work.
    try { window.dispatchEvent(new CustomEvent('byok:anchor', { detail: anchor })) } catch { /* scroll still runs */ }
    const t = setTimeout(() => flashAnchor(anchor), 60)
    return () => clearTimeout(t)
  }, [active, anchor, disabledFeature])
  useEffect(() => {
    const jump = (e: Event) => {
      const t = (e as CustomEvent<string>).detail
      if (typeof t === 'string' && t) setTab(t)
    }
    window.addEventListener('byok:setting', jump)
    return () => window.removeEventListener('byok:setting', jump)
  }, [setTab])
  return (
    <Modal close={() => setTab('')} blur={false} opacity={settingsOpacity} labelledBy="settings-title">
      {/* The frame's radius comes from the shared dialog panel and its tone is
       *  set inline: `rounded-xl` and `bg-side` sat beside the panel's own
       *  `rounded-2xl` and `bg-bg`, so two utilities competed for one property
       *  and the winner was decided by stylesheet order, not by intent. */}
      <DialogPanel padded={false} gap={false} style={{ width: `min(${settingsWidth}px, 100%)`, height: `min(${settingsHeight}px, 92dvh)`, background: 'var(--side)' }} className="settings-root overflow-hidden">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-bor px-4">
          <h2 id="settings-title" className="text-sm font-semibold">Settings</h2>
          <Btn sm icon={X} title="Close settings" onClick={() => setTab('')} />
        </div>
        <div className="flex min-h-0 flex-1">
        <nav aria-label="Settings sections" className="hidden w-52 shrink-0 flex-col border-r border-bor bg-bg p-2.5 sm:flex">
          <div className="mb-2"><SearchInput size="sm" value={query} set={setQuery} label="Search settings" placeholder="Search" clear /></div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {query.trim() ? (<>
              {results.map(result => <button key={result.target} onClick={() => openResult(result.target)} className="block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-surf"><span className="block">{result.title}</span><span className="block text-xs text-mu">{result.section}</span></button>)}
              {!results.length && <p className="px-2 py-2 text-sm text-mu">No settings found.</p>}
            </>) : navGroups.map((group, gi) => (
              <div
                key={group.label || `group-${gi}`}
                className={cx(group.label
                  // A heading and separator only once there is a labelled group
                  // above; the unlabelled first group is separated by margin.
                  ? (navGroups.slice(0, gi).some((g) => g.label) ? 'mt-2 border-t border-bor pt-2' : 'pt-1')
                  : 'pb-1.5')}
              >
                {group.label && <div className="px-2 pb-1 text-xs font-medium text-mu">{group.label}</div>}
                {group.tabs.map(id => {
                  const [k, l, I] = SETTINGS_TABS.find(([x]) => x === id)!
                  const off = !tabs.some(([visible]) => visible === k)
                  return <button key={k} onClick={() => setTab(k)} aria-current={active === k ? 'page' : undefined} title={SETTINGS_TAB_HINTS[k]} className={cx('flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors', active === k ? 'bg-hov text-tx' : 'text-mu hover:bg-surf hover:text-tx')}><I size={16} className="shrink-0" /><span className="min-w-0 flex-1 truncate">{l}</span>{off && <span className="text-xs">Off</span>}</button>
                })}
              </div>
            ))}
          </div>
        </nav>
        <div className="relative min-w-0 flex-1">
          <div ref={pane} className="h-full overflow-x-hidden overflow-y-auto px-4 py-4 sm:px-8 sm:py-5">
            {/* On a phone the section nav is hidden, so the way out of a long
             *  tab has to stay within reach: this bar pins the section name and
             *  the search to the top of the pane while it scrolls. */}
            <div className="sticky top-0 z-20 -mx-4 -mt-4 mb-4 space-y-2 border-b border-bor bg-side/95 px-4 pb-2.5 pt-4 backdrop-blur sm:hidden">
              <SearchInput value={query} set={setQuery} label="Search settings" placeholder="Search settings" clear />
              {query.trim() ? <div className="max-h-48 overflow-y-auto rounded-md border border-bor">{results.map(result => <button key={result.target} onClick={() => openResult(result.target)} className="block w-full px-3 py-2 text-left text-sm hover:bg-hov">{result.title}<span className="ml-2 text-xs text-mu">{result.section}</span></button>)}{!results.length && <p className="p-3 text-sm text-mu">No settings found.</p>}</div> : <SearchSelect ariaLabel="Settings section" value={active} set={setTab} opts={SETTINGS_TABS.filter(([k]) => showOff || tabs.some(([v]) => v === k)).map(([k, l]) => [k, `${l}${tabs.some(([v]) => v === k) ? '' : ' (off)'}`] as [string, string])} />}
            </div>
            {disabledFeature ? <div className="space-y-3"><h2 className="text-lg font-semibold">{featureLabel} is off</h2><p className="text-sm text-mu">Turn it on in Features to use its settings.</p><Btn v="soft" onClick={() => setTab(`features#feature-${disabledFeature}`)}>Open Features</Btn></div> : active === 'stats'
              ? <Suspense fallback={<div role="status" className="py-10 text-center text-sm text-mu">Loading stats…</div>}><UsageStats onOpenChat={(chatId, messageId) => { useS.getState().patch({ chat: chatId, flashMsg: messageId, activeProject: '' }); setTab('') }} /></Suspense>
              : <ErrorBoundary compact title="These settings could not render"><V /></ErrorBoundary>}
          </div>
        </div>
        </div>
      </DialogPanel>
    </Modal>
  )
}
