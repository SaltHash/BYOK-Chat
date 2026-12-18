import { useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Check, ChevronLeft, ChevronRight, Sparkles } from 'lucide-react'
import { useS, THEMES, THEME_COLORS, THEME_FAMILIES, familyThemeKey, themeKeyOf, featOn, DEFAULT_REPLY_STATS, type DarkTheme, type LightTheme } from '../store'
import { FAMILY_FONTS } from '../theme'
import { useResolvedMode } from '../hooks'
import { TOOL_MODES } from '../toolApprovals'
import { CHAT_LAYOUTS, CHAT_LAYOUT_IDS, DENSITIES, DENSITY_IDS, normChatLayout } from '../style'
import { TOOLS, WIDGETS } from '../meta'
import { Btn, Modal, Seg, Toggle, cx } from './ui'
import { LayoutPreview, ThemePreview, TreeHelperPicker } from './ThemePreview'

const RECOMMENDED = ['search', 'fetch_page', 'calc']

export function Welcome({ addEndpoint, close }: { addEndpoint: () => void; close: () => void }) {
  const s = useS(useShallow((st) => ({
    tools: st.tools, prefs: st.prefs, features: st.features, toolMode: st.toolMode,
    themeMode: st.themeMode, themeLight: st.themeLight, themeDark: st.themeDark, patch: st.patch,
  })))
  const resolvedMode = useResolvedMode(s.themeMode)
  const [step, setStep] = useState(-1)
  const [toolSel, setToolSel] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {}
    for (const k of Object.keys(s.tools)) init[k] = RECOMMENDED.includes(k)
    return init
  })
  const [responseInfo, setResponseInfo] = useState(false)
  const apply = () => {
    const toolsPatch = featOn(s, 'tools') ? { tools: Object.fromEntries(Object.keys(s.tools).map(k => [k, !!toolSel[k]])) } : {}
    // Widgets stay off by default; enable them later in Settings → Widgets.
    const widgetsPatch = featOn(s, 'widgets') ? { widgets: Object.fromEntries(WIDGETS.map(([k]) => [k, false])), rail: false } : { rail: false }
    s.patch({ ...toolsPatch, ...widgetsPatch, setupDone: true, prefs: { ...s.prefs, showBy: false, showLog: responseInfo, showTps: responseInfo, replyStats: responseInfo ? [...DEFAULT_REPLY_STATS] : [] } })
  }
  const finish = (add: boolean) => { apply(); if (add) addEndpoint(); else close() }
  // The fast path keeps the store defaults; the optional setup flow below still
  // offers all the appearance and tool choices without blocking a first chat.
  const start = (add: boolean) => { s.patch({ setupDone: true }); if (add) addEndpoint(); else close() }
  const titles = ['Make it yours', 'Choose your chat interface', 'Choose your tools', 'How you chat']
  const subtitles = [
    'Start with a look that feels right. You can change everything later in Settings → Appearance.',
    'Pick how the chat workspace behaves — from a classic flow or quiet reading canvas to a two-pane workbench or an AI-organized thought tree.',
    'Pick the tools the model can use and how much freedom it has to run them. You can change this later in Settings → Tools.',
    'Set the reading and privacy defaults for a conversation. Everything here lives in Settings → Appearance and Settings → Chats.',
  ]
  const enabledCount = Object.values(toolSel).filter(Boolean).length
  const byId = new Map(TOOLS.map(t => [t[0], t] as const))
  const recommendedTools = RECOMMENDED.filter(id => byId.has(id)).map(id => byId.get(id)!)
  const moreTools = TOOLS.filter(([id]) => !RECOMMENDED.includes(id))
  const row = ([id, name, , , desc]: (typeof TOOLS)[number]) => (
    <label key={id} className="flex items-center justify-between gap-4 rounded-xl border border-bor bg-surf px-4 py-3">
      <span className="min-w-0"><span className="block truncate text-sm font-medium">{name}</span><span className="mt-0.5 block text-xs text-mu">{desc}</span></span>
      <Toggle on={!!toolSel[id]} set={(v) => setToolSel(prev => ({ ...prev, [id]: v }))} label={name} />
    </label>
  )
  const detail = (label: string, hint: string, control: ReactNode) => (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm"><span>{label}</span>{control}</div>
      <p className="text-xs text-mu">{hint}</p>
    </div>
  )
  return <Modal close={() => {}} keyboard={false} labelledBy="welcome-title">
    <section className="w-full max-w-2xl self-center overflow-hidden rounded-3xl border border-bor bg-bg shadow-2xl">
      <header className="flex items-center justify-between border-b border-bor px-4 py-4 sm:px-6"><div className="flex items-center gap-2 text-sm text-mu"><Sparkles size={16} className="text-ac"/> A more personal chat space</div>{step >= 0 && <span className="text-xs text-mu">{step + 1} / 5</span>}</header>
      <div className="max-h-[70dvh] overflow-y-auto px-4 py-6 sm:px-9 sm:py-7">
        {step === -1 && <div className="space-y-5"><div><h1 id="welcome-title" className="font-display text-[1.75rem] font-semibold tracking-[-0.02em]">Connect a model to begin</h1><p className="mt-2 text-sm text-mu">Add an endpoint for your model provider, then choose a model and enter your key.</p></div><div className="flex flex-wrap gap-2"><Btn v="solid" onClick={() => start(true)}>Add an endpoint</Btn><Btn v="soft" onClick={() => setStep(0)}>Customize first</Btn><Btn onClick={() => start(false)}>Skip setup</Btn></div></div>}
        {step >= 0 && step !== 4 && <><h1 id="welcome-title" className="text-2xl font-semibold tracking-tight">{titles[step]}</h1><p className="mt-2 text-sm text-mu">{subtitles[step]}</p></>}
        {step === 0 && <div className="mt-6 space-y-6"><div><div className="mb-3 text-sm font-medium">Theme</div><div className="mb-3"><Seg label="Appearance mode" v={s.themeMode} set={(themeMode) => s.patch({ themeMode })} opts={[['system', 'System'], ['dark', 'Dark'], ['light', 'Light']]} /></div><div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">{[...THEME_FAMILIES].map((family) => { const key = familyThemeKey(family, resolvedMode) as keyof typeof THEMES; const label = THEMES[key]; const active = (resolvedMode === 'light' ? s.themeLight : s.themeDark) === key; return <button key={family} onClick={() => s.patch({ themeDark: familyThemeKey(family, 'dark') as DarkTheme, themeLight: familyThemeKey(family, 'light') as LightTheme, prefs: { ...s.prefs, fontOverrides: {} } })} className={cx('rounded-xl border p-2 text-left transition hover:-translate-y-0.5', active ? 'border-ac ring-2 ring-ac/30' : 'border-bor hover:border-mu/50')}><ThemePreview colors={THEME_COLORS[key]} font={FAMILY_FONTS[family].display} /><span className="mt-2 flex items-center justify-between gap-2 text-sm font-medium">{label}{active && <Check size={15} className="shrink-0 text-ac" />}</span><span className="mt-0.5 block truncate text-[11px] text-mu" style={{ fontFamily: FAMILY_FONTS[family].body }}>{FAMILY_FONTS[family].body}</span></button> })}</div></div><div className="rounded-2xl bg-surf p-4"><div className="mb-3 text-sm font-medium">Reading and spacing</div><div className="grid gap-4 sm:grid-cols-2"><label className="text-sm">Chat width<div className="mt-2"><Seg label="Chat width" v={s.prefs.chatWidth} set={v=>s.patch({prefs:{...s.prefs,chatWidth:v as any}})} opts={[["narrow","Narrow"],["standard","Standard"],["wide","Wide"]]}/></div></label><label className="text-sm">Density<div className="mt-2"><Seg label="Density" v={s.prefs.density} set={(density) => s.patch({ prefs: { ...s.prefs, density, uiSpacing: {} } })} opts={DENSITY_IDS.map((id) => [id, DENSITIES[id].label] as [typeof id, string])} /></div></label></div><div className="mt-4"><label className="flex items-center justify-between gap-4 text-sm">Show response information<Toggle on={responseInfo} set={setResponseInfo} label="Show response information"/></label><p className="text-xs text-mu">Show which model answered, model-use details, and generation speed.</p></div></div><div className="flex items-center justify-end gap-2"><button onClick={()=>finish(false)} className="mr-auto text-sm text-mu hover:text-tx">Skip setup</button><Btn v="solid" icon={ChevronRight} onClick={()=>setStep(1)}>Continue</Btn></div></div>}
        {step === 1 && <div className="mt-6 space-y-5"><div className="grid gap-3 sm:grid-cols-2">{CHAT_LAYOUT_IDS.map((id) => { const active = normChatLayout(s.prefs.chatLayout) === id; const meta = CHAT_LAYOUTS[id]; return <button key={id} type="button" aria-pressed={active} onClick={() => s.patch({ prefs: { ...s.prefs, chatLayout: id } })} className={cx('space-y-2 rounded-xl border p-2.5 text-left transition hover:-translate-y-0.5', active ? 'border-ac bg-surf/60 ring-2 ring-ac/30' : 'border-bor bg-surf/30 hover:border-mu/50 hover:bg-hov/50')}><LayoutPreview layout={id} /><span className="flex items-center justify-between gap-2"><span className="font-display text-sm font-semibold">{meta.label}</span><span className="flex items-center gap-1.5"><span className="rounded-full border border-bor/80 bg-bg/70 px-1.5 py-0.5 text-[10px] font-medium text-mu">{meta.category}</span>{active && <Check size={14} className="shrink-0 text-ac" />}</span></span><span className="block text-xs leading-4 text-mu">{meta.description}</span></button> })}</div>{normChatLayout(s.prefs.chatLayout) === 'tree' && <TreeHelperPicker />}<div className="flex items-center justify-end gap-2"><button onClick={()=>finish(false)} className="mr-auto text-sm text-mu hover:text-tx">Skip setup</button><Btn v="solid" icon={ChevronRight} onClick={()=>setStep(2)}>Continue</Btn></div></div>}
        {step === 2 && <div className="mt-6 space-y-5"><div className="rounded-2xl bg-surf p-4">{detail('Tool access', 'Standard asks before tools that change files, run code or read private data. Full lets enabled tools run unprompted; Restricted asks every time; Disabled offers no tools.', <Seg label="Tool access" v={s.toolMode} set={(toolMode) => s.patch({ toolMode: toolMode as typeof s.toolMode })} opts={TOOL_MODES.map((m) => [m.id, m.short] as [typeof m.id, string])} />)}</div><div><div className="mb-2 text-sm font-medium">Recommended</div><div className="grid gap-2">{recommendedTools.map(row)}</div></div><div><div className="mb-2 text-sm font-medium">More tools</div><div className="grid gap-2">{moreTools.map(row)}</div></div><div className="flex items-center justify-end gap-2"><button onClick={()=>finish(false)} className="mr-auto text-sm text-mu hover:text-tx">Skip setup</button><Btn v="solid" icon={ChevronRight} onClick={()=>setStep(3)}>Continue</Btn></div></div>}
        {step === 3 && <div className="mt-6 space-y-4"><div className="space-y-4 rounded-2xl bg-surf p-4">{detail('Enter to send', 'Press Enter to send and Shift+Enter for a new line. Turn this off to send with Ctrl/Cmd+Enter instead.', <Toggle on={s.prefs.enterSends} set={(enterSends) => s.patch({ prefs: { ...s.prefs, enterSends } })} label="Enter sends" />)}{detail('Send while replying', 'Queue holds the next message until the reply finishes. Stop cuts the reply off before sending.', <Seg label="Send while replying" v={s.prefs.sendWhileBusy ?? 'queue'} set={(sendWhileBusy) => s.patch({ prefs: { ...s.prefs, sendWhileBusy: sendWhileBusy as 'queue' | 'stop' } })} opts={[['queue', 'Queue'], ['stop', 'Stop first']]} />)}{detail('Markdown in your messages', 'Render formatting such as lists, code and tables in the prompts you send.', <Toggle on={s.prefs.userMarkdown !== false} set={(userMarkdown) => s.patch({ prefs: { ...s.prefs, userMarkdown } })} label="Markdown in your messages" />)}</div><div className="space-y-4 rounded-2xl bg-surf p-4">{detail('Name chats automatically', 'Generate a short title from the first reply instead of using the opening words.', <Toggle on={s.prefs.autoTitle} set={(autoTitle) => s.patch({ prefs: { ...s.prefs, autoTitle } })} label="Name chats automatically" />)}{detail('Temporary chats by default', 'New chats stay out of history unless you keep them. Change this per chat from the header.', <Toggle on={s.prefs.temporaryByDefault === true} set={(temporaryByDefault) => s.patch({ prefs: { ...s.prefs, temporaryByDefault } })} label="Temporary chats by default" />)}</div><div className="flex items-center justify-end gap-2"><button onClick={()=>finish(false)} className="mr-auto text-sm text-mu hover:text-tx">Skip setup</button><Btn v="solid" icon={ChevronRight} onClick={()=>setStep(4)}>Continue</Btn></div></div>}
        {step === 4 && <div className="mx-auto mt-8 flex max-w-md flex-col items-center text-center"><span className="grid size-14 place-items-center rounded-2xl bg-ac/10 text-ac"><Check size={25}/></span><h2 id="welcome-title" className="mt-4 text-lg font-semibold">Look at you, all set.</h2><p className="mt-2 text-sm leading-6 text-mu">{THEMES[themeKeyOf(s)]} theme · {CHAT_LAYOUTS[normChatLayout(s.prefs.chatLayout)].label} layout · {enabledCount} tool{enabledCount === 1 ? '' : 's'} · {s.prefs.enterSends ? 'Enter sends' : 'Ctrl+Enter sends'} · widgets off</p><div className="mt-7 flex w-full flex-col items-center gap-3"><Btn v="solid" className="h-12 w-full px-5" onClick={()=>finish(true)}>Add an endpoint</Btn><button onClick={()=>finish(false)} className="h-12 w-full rounded-lg px-5 text-sm font-medium text-mu transition-colors hover:bg-hov hover:text-tx">Just looking, thanks</button></div></div>}
      </div>
      <footer className="flex justify-start border-t border-bor bg-side/40 px-4 py-4 sm:px-6">{step>=0&&<Btn v="soft" icon={ChevronLeft} onClick={()=>setStep(step-1)}>Back</Btn>}</footer>
    </section>
  </Modal>
}
