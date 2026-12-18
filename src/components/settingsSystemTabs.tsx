import { useRef, useState } from 'react'
import { X, Plus, Trash2, Eye, EyeOff, Play, Upload, CircleX, LayoutTemplate, Share2, Plug } from 'lucide-react'

import { useS, useSConfig, FEATURES, LIBRARY_ITEMS, FEATURE_WIDGETS, DEFAULT_LIBRARY_SHOW, DEFAULT_ADVANCED, featOn, normDocs, usable, normLogDetail, modelsOf, helperRef, STARTUP_MODES, normStartup, PROMPT_RECALL_MODES, normPromptRecall, REPLY_METRICS, DEFAULT_REPLY_STATS, type ReplyMetric, type ReplyModelLabel, type FeatureId, type DocPrefs } from '../store'
import { can } from '../engine'
import { findDuplicatePairs, mergeMemory } from '../recall'

import { WIDGETS, KEYS } from '../meta'

import { Btn, Field, Input, Area, Sel, Toggle, Seg, RangeSlider, Checkbox, Confirm, cx } from './ui'
import { Anchor, Panel, Section, SettingRow, fadeDurationLabel, helperLabel, Card } from './settingsPrimitives'
import { HelperPointer } from './settingsTabs'






import { WORKSPACE_TEMPLATES } from '../workspace'
import { probeMcpServer, mcpToolName, parseMcpConfig, envBlockOf, parseEnvBlock, isMcpReady, isStdioMcp, type McpServer } from '../mcp'



import { normVoice, VOICE_LANGS, speak, stopSpeaking, speechAvailable, dictationAvailable } from '../voice'
import { USAGE_PERIODS } from '../usageStats'
import { normCompactAt } from '../compaction'
import { ARCHIVE_RETENTION_NEVER, archiveRetentionLabel, normArchiveDays } from '../archive'
import { fadeMsOf } from '../replyFade'

import { useVaultLocked } from '../storage/vaultRuntime'


export function VoiceTab() {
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

export function McpTab() {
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

export function MemoryTab() {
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
      <div className="space-y-2 border-t border-bor/55 pt-3">
        <div className="text-sm font-medium">{dupes.length ? `${dupes.length} near-duplicate pair${dupes.length === 1 ? '' : 's'}` : 'No near-duplicates found.'}</div>
        {dupes.map((p) => {
          const A = s.memories.find((m) => m.id === p.a), B = s.memories.find((m) => m.id === p.b)
          if (!A || !B) return null
          return (
            <div key={`${p.a}-${p.b}`} className="space-y-1 border-l border-bor/70 pl-3 text-sm">
              <p><span className="text-mu">A · {A.category}:</span> {A.text}</p>
              <p><span className="text-mu">B · {B.category}:</span> {B.text}</p>
              <div className="flex items-center justify-between"><span className="text-xs text-mu">{Math.round(p.score * 100)}% similar</span><Btn v="soft" onClick={() => mergePair(p.a, p.b)}>Merge (keep longer)</Btn></div>
            </div>
          )
        })}
      </div>
      </Anchor>
    )}
    {s.memories.length ? <div className="divide-y divide-bor/45 py-1">
      {s.memories.map((m) => <div key={m.id} className="space-y-2 py-3"><div className="flex gap-2"><Input value={m.category} set={(category) => s.patch({ memories: s.memories.map((x) => x.id === m.id ? { ...x, category, updatedAt: Date.now() } : x) })} placeholder="Category" /><Btn v="danger" icon={Trash2} title="Delete memory" onClick={() => s.patch({ memories: s.memories.filter((x) => x.id !== m.id) })}>Delete</Btn></div><Area rows={2} value={m.text} set={(text) => s.patch({ memories: s.memories.map((x) => x.id === m.id ? { ...x, text, updatedAt: Date.now() } : x) })} /></div>)}
    </div> : <p className="py-5 text-sm text-mu">No memories stored.</p>}
    </Section>
  </Panel>
}

export function WidgetsTab() {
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
          {k !== 'draft' && <div className={blocked ? 'pointer-events-none opacity-50' : ''}>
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
          {k === 'todo' && <Anchor id="hide-done"><Checkbox checked={wp.hideDoneTodos} set={(hideDoneTodos) => setWp({ hideDoneTodos })} label="Hide completed tasks" /></Anchor>}
          </div>}
        </Card>
        </Anchor>
        )
      })}
      </Section>
    </Panel>
  )
}

export function AdvancedTab() {
  const s = useSConfig()
  if (!featOn(s, 'advanced')) return null
  const a = { ...DEFAULT_ADVANCED, ...s.advanced }
  const setA = (p: Partial<typeof a>) => s.patch({ advanced: { ...a, ...p } })
  const row = (anchor: string, k: 'verboseErrors' | 'showHiddenTools' | 'showSystemPrompt' | 'showToolPayloads' | 'showTokenCounts' | 'showModelParams', t: string, d: string) => (
    <Anchor id={anchor}>
    <SettingRow label={t} hint={d}>
      <Toggle on={a[k]} set={(v) => setA({ [k]: v })} label={t} />
    </SettingRow>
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

export function WorkspaceTab() {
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
            <div className="border-l border-bor/70 pl-3">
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

function DocumentsSettings() {
  const s = useSConfig()
  const d = normDocs(s.docPrefs)
  const set = (p: Partial<DocPrefs>) => s.patch({ docPrefs: { ...d, ...p } })
  const visionEps = s.eps.filter((e) => usable(e) && can(e, e.model, 'img'))
  const ocrEp = s.eps.find((e) => e.id === d.ocrEp)
  return (
    <Anchor id="documents">
    <div className="divide-y divide-bor/60">
      <SettingRow label="Extract PDF text"><Toggle on={d.pdfText} set={(pdfText) => set({ pdfText })} label="Extract PDF text" /></SettingRow>
      <SettingRow label="Read Office documents"><Toggle on={d.office} set={(office) => set({ office })} label="Read Office documents" /></SettingRow>
      <SettingRow label="Unpack archives"><Toggle on={d.archives} set={(archives) => set({ archives })} label="Unpack archives" /></SettingRow>
      <Field label="Image text extraction (OCR)" row>
        <Seg v={d.ocr} set={(ocr) => set({ ocr })} opts={[['off', 'Off'], ['auto', 'Auto'], ['always', 'Always']]} />
      </Field>
      <Anchor id="ocr">
      {d.ocr !== 'off' && (
        <div className="space-y-3 py-3">
          <Field label="OCR vision endpoint" row><Sel value={d.ocrEp} set={(ocrEp) => set({ ocrEp, ocrModel: '' })} opts={[['', 'First vision-capable endpoint'], ...visionEps.map((e) => [e.id, e.name] as [string, string])]} /></Field>
          {ocrEp && <Field label="OCR model" row><Sel value={d.ocrModel} set={(ocrModel) => set({ ocrModel })} opts={[['', 'Endpoint default'], ...modelsOf(ocrEp).map((m) => [m, m] as [string, string])]} /></Field>}
          {!visionEps.length && <p className="text-xs text-er">No usable vision-capable endpoint yet. Add one in Settings → Endpoints for OCR to work.</p>}
        </div>
      )}
      </Anchor>
    </div>
    </Anchor>
  )
}

export function Chats() {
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
      <Section title="Replies" hint="How replies are labelled, rendered and paced.">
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
        {toggle('stream-md', 'streamMd', 'Render markdown while streaming')}
        {toggle('remote-images', 'remoteImages', 'Load remote images')}
        {toggle('pinned-context', 'pinContext', 'Include the pinned reply in context')}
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

      <Section title="Process to answer" hint="The step-by-step log shown beneath a reply while it runs.">
        <Anchor id="process-detail">
          <SettingRow label="Detail level">
            <Seg v={prefs.logDetail ?? 'standard'} set={(v) => patch({ logDetail: normLogDetail(v) })} opts={[['compact', 'Compact'], ['standard', 'Standard'], ['verbose', 'Detailed']]} />
          </SettingRow>
        </Anchor>
        {toggle('process-timing', 'logTiming', 'Show step timings')}
        {toggle('process-models', 'logModels', 'Show the model on each step')}
      </Section>

      <Anchor id="temporary-chats">
        <Section title="Temporary chats" hint="Temporary conversations stay out of saved history and disappear when their time runs out.">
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
        <Section title="Archived chats" hint="Archived conversations are removed after this many days.">
          <Anchor id="archive-retention">
            <SettingRow label="Archived chat retention">
              <RangeSlider label="Archived chat retention" min={1} max={ARCHIVE_RETENTION_NEVER} step={1} value={normArchiveDays(prefs.archiveDays)} valueText={archiveRetentionLabel(prefs.archiveDays)} set={(n) => patch({ archiveDays: normArchiveDays(n) })} className="w-40" />
              <span className="w-20 text-right text-sm tabular-nums">{archiveRetentionLabel(prefs.archiveDays)}</span>
            </SettingRow>
          </Anchor>
        </Section>
      </Anchor>

      <Section title="Behavior" hint="How the composer, new chats and drafts behave.">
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

      <Section title="Documents" hint="Which attachments are read and whether images are transcribed.">
        <DocumentsSettings />
        <HelperPointer anchor="title-model" title="Title generation model" current={helperLabel(s, helperRef(prefs.titleEp, prefs.titleModel), 'Default (model that answered)')} />
      </Section>
    </Panel>
  )
}

/** Library choices have their own tab: the Features switch only turns the
 *  sidebar list on or off, with nothing to expand underneath it. */
export function LibraryTab() {
  const s = useSConfig()
  const show = s.libraryShow ?? DEFAULT_LIBRARY_SHOW
  return (
    <Panel id="library">
      <Section title="Sidebar entries" hint="Shortcut entries listed under your chats in the sidebar.">
        <Anchor id="library-entries">
          <div className="py-3.5">
          <Field label="Library entries">
            <div className="grid grid-cols-2 gap-2">
              {LIBRARY_ITEMS.map(([k, l]) => <Checkbox key={k} checked={show[k] ?? true} set={(v) => s.patch({ libraryShow: { ...show, [k]: v } })} label={l} />)}
            </div>
          </Field>
          </div>
        </Anchor>
      </Section>
    </Panel>
  )
}

