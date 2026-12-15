import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Eye, EyeOff, ShieldCheck, Shield, Check, Wrench, Brain, RotateCcw, FlaskConical, Lock, LockOpen, Code2, Image as ImageIcon } from 'lucide-react'
import { useS, useSConfig, SEARCH_PROVIDERS, READER_PROVIDERS, featOn, normSearch, usable, modelNameOf, pageSummaryEffortOf, readerSummaryModelsOf, TOOL_ROUNDS_DEFAULT, TOOL_ROUNDS_MIN, TOOL_ROUNDS_BASE_MAX, TOOL_ROUNDS_MAX, toolRoundLimitOf, isToolRoundsUnlimited } from '../store'
import { normSkills, enabledSkills, SKILL_TOOL_NAME } from '../skills'
import { TOOL_REGISTRY } from '../engine'
import { TOOLS, orderTools } from '../meta'
import { ToolAccessCard } from './ToolAccess'
import { Btn, Field, Input, Sel, Toggle, Seg, RangeSlider, Checkbox, Dialog } from './ui'
import { Card, helperEffortLabel } from './settingsPrimitives'
import { Anchor, Panel, Section, SettingRow } from './settingsPrimitives'
import { useFlipAnimate } from './dnd'
import { BLANK_IMAGE_GEN, IMAGE_SIZES, normImageGen } from '../imagegen'
import { BLANK_CODE_RUN, CODE_OUTPUT_MAX, CODE_TIMEOUT_MAX, CODE_TIMEOUT_MIN, normCodeRun, PYODIDE_DEFAULT_URL } from '../codesandbox'
import { SANDBOX_PROVIDERS, availableCodeLanguages, sandboxConfigured, codeLangLabelOf, E2B_DEFAULT_BASE, E2B_DEFAULT_HOST, E2B_DEFAULT_TEMPLATE, PISTON_DEFAULT_BASE, JUDGE0_DEFAULT_BASE, type SandboxProvider } from '../sandbox'
import { useVaultLocked } from '../storage/vaultRuntime'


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
        <div className="flex items-center justify-between gap-3 rounded-lg border border-bor/60 bg-bg p-2.5">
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
        <div className="flex items-center justify-between gap-3 rounded-lg border border-bor/60 bg-bg p-2.5">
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

export function ToolsTab() {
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
      <Section title="Execution" hint="How freely tools may run, and where generated code executes.">
      <ToolAccessCard />
      <ToolLimitCard />
      <CodeRunCard />
      </Section>
      <Section title="Capabilities" hint="Optional tools that create media or run a deeper research pass.">
      <ImageGenCard />
      <Anchor id="deep-research">
      <Card icon={Brain} title="Deep research" sub="Start it from the composer's + menu" />
      </Anchor>
      </Section>
      <Section title="Available tools">
      <SettingRow label="Ask before enabling device tools" hint="Location, clipboard, date and time ask once before they switch on.">
        <Toggle on={!consent} set={(v) => s.patch({ toolConsent: !v })} label="Ask before enabling device tools" />
      </SettingRow>
      {listed.map(([k, n, I, u, d, p]) => (
        <div key={k} ref={(el) => { if (el) cardEls.current.set(k, el); else cardEls.current.delete(k) }}>
        <Anchor id={`tool-${k}`}>
        <Card icon={I} title={n} sub={u} muted={!s.tools[k]} right={
          <>
            <span className="hidden items-center gap-1.5 text-xs text-mu sm:flex">{s.tools[k] ? <ShieldCheck size={14} className="text-ac" /> : <Shield size={14} />}{s.tools[k] ? 'Allowed' : 'Off'}</span>
            <Toggle on={!!s.tools[k]} set={(v) => toggleTool(k, v)} label={`Enable ${n} tool`} />
          </>
        }>
          <div className="flex items-center justify-between gap-3 rounded-lg border border-bor/60 bg-bg p-2.5">
            <div className="flex items-center gap-1.5 text-sm font-medium">Require approval</div>
            <Toggle on={!!s.toolApproval[k]} set={(v) => s.patch({ toolApproval: { ...s.toolApproval, [k]: v } })} label={`Require approval for ${n}`} />
          </div>
          {k === 'workspace_upsert' && <Anchor id="workspace-view"><div className="space-y-3 rounded-xl border border-bor/60 bg-bg p-3">
            <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Default view for workspace tiles</div><Seg v={s.workspacePrefs?.defaultView ?? 'pinned'} set={(defaultView) => s.patch({ workspacePrefs: { ...s.workspacePrefs, defaultView } })} opts={[['pinned', 'Pinned'], ['latest', 'Latest']]} /></div>
            <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Auto-open workspace panel</div><Toggle on={s.workspacePrefs?.autoOpen ?? true} set={(autoOpen) => s.patch({ workspacePrefs: { ...s.workspacePrefs, autoOpen } })} label="Auto-open workspace panel" /></div>
            <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Auto-follow active file</div><Toggle on={s.workspacePrefs?.autoFollow ?? true} set={(autoFollow) => s.patch({ workspacePrefs: { ...s.workspacePrefs, autoFollow } })} label="Auto-follow active file" /></div>
          </div></Anchor>}
          {k === 'search' && <div className="space-y-3 rounded-xl border border-bor/60 bg-bg p-3">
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
            <div className="space-y-3 rounded-xl border border-bor/60 bg-surf/40 p-3">
              <div className="text-sm font-medium">Sources & transparency</div>
              <Field label="Inline citations" row>
                <Seg v={search.citeStyle} set={(citeStyle) => setSearch({ citeStyle })} opts={[['off', 'Off'], ['pills', 'Pills'], ['links', 'Links']]} />
              </Field>
              <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Expand Sources by default</div><Toggle on={search.sourcesOpen} set={(sourcesOpen) => setSearch({ sourcesOpen })} label="Expand Sources by default" /></div>
              <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-1.5 text-sm font-medium">Strict citation warnings</div><Toggle on={search.strictCitations} set={(strictCitations) => setSearch({ strictCitations })} label="Strict citation warnings" /></div>
            </div>
            </Anchor>
          </div>}
          {k === 'fetch_page' && <div className="space-y-3 rounded-xl border border-bor/60 bg-bg p-3">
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
                : name === 'memory'
                    ? featOn(s, 'memory') && s.memoryPrefs.enabled
                    : !!s.tools[name]
              const why = name === SKILL_TOOL_NAME
                ? (featOn(s, 'skills') ? (enabledSkills(normSkills(s.skills).skills).length ? 'Offered while enabled skills exist' : 'Idle: no enabled skills') : 'Idle: the Skills feature is off')
                : name === 'memory'
                  ? (featOn(s, 'memory') ? (s.memoryPrefs.enabled ? 'Offered while the memory tool is enabled' : 'Idle: the memory tool is disabled in Memory settings') : 'Idle: the Memory feature is off')
                  : ''
              return (
                <div key={name} className="space-y-1 rounded-xl border border-bor/60 bg-bg p-3">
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
