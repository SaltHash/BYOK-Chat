import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Plus, FileUp, FileText, ArrowUp, Square, ChevronRight, ListMusic, ListPlus, Cpu, ScrollText, Settings, Search, BookOpen, X, TriangleAlert, Wrench, Link as LinkIcon, ScanText, Loader2, Mic, Star, GripVertical, Check, Globe, Pencil, Undo2, Eye, Feather } from 'lucide-react'
import { useS, usable, modelsOf, modelNameOf, featOn, normDocs, normSearch, fetchOptsOf, helperRef, splitHelperRef, toggleFavRef, type Att, type Ep } from '../store'
import { stripLabPrefix } from '../models'
import { DEFAULT_QUALITY_FAVS, normQualities, normQualityFavs, type PromptQuality } from '../flair'
import { CI } from '../meta'
import { composerWidth } from '../layout'
import { can, readAtts, ocrImage, fetchPage, pdfAttAsText } from '../engine'
import { fitDoc } from '../docs'
import { isPill, mentionsOf, tokenizeMentions, type Mention, type Seg as MentionSeg } from '../mentions'
import { Btn, Input, Item, Menu, Pop, Seg, SearchInput, RangeSlider, ImageLightbox, PdfLightbox, TextLightbox, cx, type Ic } from './ui'
import { SortableList } from './dnd'
import { MentionBanner, MentionInfo, QuoteBanner } from './Mention'
import { ToolAccessButton, ToolApprovalPrompt, QuestionPrompt } from './ToolAccess'
import { QueueEditor } from './NeedsYou'
import { effectiveEffortFor, effectiveSel, hasChatPin } from '../chatSettings'
import { dictationAvailable, startDictation, stopSpeaking, normVoice, type Dictation } from '../voice'
import { getPromptHistory, pushPromptHistory } from '../promptHistory'
import { quoteForSend } from '../quote'
import { isLargePaste } from '../paste'
import { sentPasteCount } from '../attachments'

const chip = 'flex h-9 min-w-0 items-center gap-2 rounded-lg px-2.5 text-sm text-mu hover:bg-hov hover:text-tx'
const IDLE_PLACEHOLDERS = [
  'What would you like to explore?',
  'How can I help you today?',
  'Where would you like to start?',
]

/* The Stop glyph is a solid square. Lucide's Square is stroke-only, so it read
 * as an outlined control next to the filled Send arrow. */
const StopIcon = (({ size = 16 }: { size?: number }) => <Square size={size} fill="currentColor" strokeWidth={0} />) as Ic

/* The composer is a contenteditable surface, so the DOM is the source of truth
 * while the user types. These helpers keep the DOM and the plain-text draft in
 * lockstep without fighting the native caret. */

/** Plain-text value of a composer node. Pills contribute their label once. */
function textOf(node: Node): string {
  let out = ''
  const walk = (n: Node) => {
    if (n.nodeType === 3) { out += n.nodeValue ?? ''; return }
    if (n.nodeType !== 1 && n.nodeType !== 11) return
    if (n.nodeType === 1) {
      const el = n as HTMLElement
      if (el.dataset.pill != null) { out += el.dataset.label ?? el.textContent ?? ''; return }
      if (el.tagName === 'BR') { if (el.dataset.sentinel == null) out += '\n'; return }
      // Browser-generated blocks (undo, some paste paths) represent lines.
      if ((el.tagName === 'DIV' || el.tagName === 'P') && out && !out.endsWith('\n')) out += '\n'
    }
    for (const child of Array.from(n.childNodes)) walk(child)
  }
  walk(node)
  return out
}

/** Structural signature of the pills currently in the DOM. */
function pillSignature(root: HTMLElement): string {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-pill]'))
    .map((el) => `${el.dataset.label ?? ''}:${el.dataset.off ?? ''}`)
    .join('|')
}

function appendText(frag: DocumentFragment, text: string) {
  text.replace(/\r\n?/g, '\n').split('\n').forEach((part, i) => {
    if (i) frag.appendChild(document.createElement('br'))
    if (part) frag.appendChild(document.createTextNode(part))
  })
}

/** A trailing line break needs a second, non-semantic br to keep the empty line
 * visible. It is ignored when serializing back to the draft. */
function ensureTrailingBreak(root: HTMLElement) {
  root.querySelectorAll('br[data-sentinel]').forEach((br) => br.remove())
  while (root.lastChild && root.lastChild.nodeType === 3 && !(root.lastChild.nodeValue ?? '')) root.lastChild.remove()
  const last = root.lastChild as HTMLElement | null
  if (last && last.nodeType === 1 && last.tagName === 'BR') {
    const sentinel = document.createElement('br')
    sentinel.dataset.sentinel = '1'
    root.appendChild(sentinel)
  }
}

/** Rebuild the visual composer content from the tokenized draft. */
function renderComposer(root: HTMLElement, segs: MentionSeg[]) {
  const frag = document.createDocumentFragment()
  let index = 0
  for (const sg of segs) {
    if (sg.kind === 'text') { appendText(frag, sg.text); continue }
    if (isPill(sg.m)) {
      const pill = document.createElement('span')
      pill.className = 'mention-pill' + (sg.m.enabled ? '' : ' mention-pill-off')
      pill.contentEditable = 'false'
      pill.dataset.pill = String(index++)
      pill.dataset.label = sg.m.label
      if (!sg.m.enabled) pill.dataset.off = '1'
      pill.textContent = sg.m.label
      frag.appendChild(pill)
    } else {
      const label = document.createElement('span')
      label.textContent = sg.m.label
      frag.appendChild(label)
    }
  }
  root.replaceChildren(frag)
  ensureTrailingBreak(root)
}

/** Caret offset in plain-text units, or null when the selection is elsewhere. */
function caretOffset(root: HTMLElement): number | null {
  const sel = window.getSelection()
  if (!sel || !sel.rangeCount) return null
  const range = sel.getRangeAt(0)
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null
  const before = document.createRange()
  before.selectNodeContents(root)
  before.setEnd(range.startContainer, range.startOffset)
  return textOf(before.cloneContents()).length
}

/** Put the caret back at a plain-text offset, skipping over atomic pills. */
function setCaret(root: HTMLElement, offset: number) {
  const sel = window.getSelection()
  if (!sel) return
  const range = document.createRange()
  let rest = Math.max(0, offset)
  let found = false
  const visit = (node: Node): boolean => {
    for (const n of Array.from(node.childNodes)) {
      if (n.nodeType === 3) {
        const len = (n.nodeValue ?? '').length
        if (rest <= len) { range.setStart(n, rest); found = true; return true }
        rest -= len
      } else if (n.nodeType === 1) {
        const el = n as HTMLElement
        if (el.tagName === 'BR') {
          if (el.dataset.sentinel != null) {
            if (rest <= 0) { range.setStartBefore(el); found = true; return true }
            continue
          }
          if (rest <= 0) { range.setStartBefore(el); found = true; return true }
          rest -= 1
        } else if (el.dataset.pill != null) {
          const len = (el.dataset.label ?? el.textContent ?? '').length
          if (rest <= 0) { range.setStartBefore(el); found = true; return true }
          if (rest <= len) { range.setStartAfter(el); found = true; return true }
          rest -= len
        } else if (visit(el)) return true
      }
    }
    return false
  }
  visit(root)
  if (!found) { range.selectNodeContents(root); range.collapse(false) }
  else range.collapse(true)
  sel.removeAllRanges()
  sel.addRange(range)
}

/** Insert plain text (including newlines) at the native selection. */
function insertText(root: HTMLElement, text: string) {
  const sel = window.getSelection()
  if (!sel || !sel.rangeCount) return
  const range = sel.getRangeAt(0)
  const before = document.createRange()
  before.selectNodeContents(root)
  before.setEnd(range.startContainer, range.startOffset)
  const start = textOf(before.cloneContents()).length
  range.deleteContents()
  const frag = document.createDocumentFragment()
  const plain = text.replace(/\r\n?/g, '\n')
  appendText(frag, plain)
  range.insertNode(frag)
  root.querySelectorAll('br[data-sentinel]').forEach((br) => br.remove())
  ensureTrailingBreak(root)
  setCaret(root, start + plain.length)
}

function ModelMenu({ close, cfg }: { close: () => void; cfg: (t: string) => void }) {
  const s = useS(useShallow((st) => { const { chats, ...rest } = st; void chats; return rest }))
  const activeChat = useS((st) => st.chats.find((c) => c.id === st.chat))
  const effSel = effectiveSel(activeChat, s.sel)
  const pinned = hasChatPin(activeChat)
  const plsOn = featOn(s, 'playlists')
  const [t, setT] = useState<'pl' | 'ep'>(plsOn ? effSel?.k ?? 'ep' : 'ep')
  const [q, setQ] = useState('')
  const query = q.trim().toLowerCase()
  const favs = Array.isArray(s.favs) ? s.favs : []
  const favSet = new Set(favs)
  const favsOn = s.prefs.favoritesSection !== false
  const hideFavs = favsOn && s.prefs.hideFavoritesInProviders !== false
  const collapsed = s.prefs.collapsedProviders ?? []
  const labelOf = (x: Ep, model: string) => {
    const primary = s.prefs.modelPrimary ?? 'name'
    const secondary = s.prefs.modelSecondary ?? 'none'
    const alias = modelNameOf(x, model)
    // The picker groups rows under the provider heading, so a lab name that
    // opens the model name is noise here. `full` keeps it for the tooltip.
    const owners = [x.name, x.endpointId, model.split('/')[0]]
    const full = (primary === 'name' ? alias : model).replace(/^~+/, '')
    const title = stripLabPrefix(full, owners)
    const rawSub = secondary === 'provider' ? x.name : secondary === 'none' || secondary === primary ? '' : (secondary === 'name' ? alias : model).replace(/^~+/, '')
    const sub = secondary === 'provider' ? rawSub : stripLabPrefix(rawSub, owners)
    return { title, sub, full }
  }
  /* Favorites are addressed by endpoint, so the provider is shown beside a
   * starred model by default. Some people star models precisely to stop
   * thinking about which provider serves them, hence the setting. */
  const favSub = (x: Ep) => (s.prefs.hideFavoriteProvider ? '' : x.name)
  const matches = (x: Ep, model: string) => !query || x.name.toLowerCase().includes(query) || model.toLowerCase().includes(query) || modelNameOf(x, model).toLowerCase().includes(query)
  // A model row gets a star so it can be favorited without leaving the menu.
  const modelRow = (x: Ep, model: string, keyPrefix = '') => {
    const { title, sub, full } = labelOf(x, model)
    const favorite = favSet.has(helperRef(x.id, model))
    return <Item key={`${keyPrefix}${x.id}:${model}`} icon={Cpu} off={x.on === false} on={effSel?.id === x.id && effSel?.model === model} sub={keyPrefix ? favSub(x) : sub} title={title !== full ? full : undefined} star={{ on: favorite, set: () => s.patch({ favs: toggleFavRef(s.favs, helperRef(x.id, model)) }) }} onClick={() => { s.setChatSel({ k: 'ep', id: x.id, model }); close() }}>{title}</Item>
  }
  const L: any[] = (t === 'pl' && plsOn ? s.pls : s.eps).filter((x) => x.name.toLowerCase().includes(query) || (t === 'ep' && modelsOf(x as Ep).some((model) => matches(x as Ep, model))))
  // Favorites are addressed by endpoint + model, so a starred model keeps its
  // identity when it also appears in a provider group.
  const favModels = (t === 'ep' ? favs : []).flatMap((ref) => {
    const [id, model] = splitHelperRef(ref)
    const x = s.eps.find((e) => e.id === id)
    return x && model && modelsOf(x).includes(model) ? [{ x, model }] : []
  }).filter(({ x, model }) => matches(x, model))
  const activeEp = t === 'ep' && effSel?.k === 'ep' && effSel.model ? s.eps.find((x) => x.id === effSel?.id) : undefined
  const activeModel = activeEp && s.sel?.model
  const efforts: string[] = activeModel ? activeEp?.modelEfforts?.[activeModel] ?? [] : []
  const effortRank: Record<string, number> = { none: 0, minimal: 1, low: 2, medium: 3, high: 4, xhigh: 5, max: 6 }
  // Dedupe case-insensitively: a provider list that already contains "none"
  // must not produce a second, synthetic one.
  const effortLevels = [...new Map(efforts.filter(Boolean).map((x) => [x.toLowerCase(), x])).values()]
    .sort((a, b) => (effortRank[a.toLowerCase()] ?? 50) - (effortRank[b.toLowerCase()] ?? 50))
  // The level is always the reader's own choice: there is no automatic
  // selection, so the slider only exists for models that report levels.
  const effortChoices = effortLevels
  const storedEffort = activeModel ? effectiveEffortFor(activeChat, s.effort, activeModel) : undefined
  const effortValue = storedEffort && effortChoices.includes(storedEffort) ? storedEffort : (effortLevels[0] ?? '')
  const effortIndex = Math.max(0, effortChoices.indexOf(effortValue))
  const activeEffort = effortChoices[effortIndex] ?? ''
  const toggleProvider = (id: string) => s.patch({ prefs: { ...s.prefs, collapsedProviders: collapsed.includes(id) ? collapsed.filter((x) => x !== id) : [...collapsed, id] } })
  return (
    /* A fixed height, not a max: switching to Playlists, typing a search or
     * opening the effort slider must not resize the picker under the pointer. */
    <div className="flex flex-col" style={{ height: `min(${s.prefs.modelPickerHeight ?? 480}px, 85dvh)` }}>
      {plsOn && <Seg label="Model source" v={t} set={setT} opts={[['ep', 'Models', Cpu], ['pl', 'Playlists', ListMusic]]} />}
      <div className="my-2"><SearchInput value={q} set={setQ} label="Search models and playlists" placeholder="Search" /></div>
      {/* One reported level is not a choice, so the slider stays hidden. */}
      {activeModel && effortChoices.length > 1 && <div className="shrink-0 border-b border-bor px-2.5 py-3" onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 flex items-center justify-between text-xs"><span className="truncate pr-2 font-medium text-tx">Effort · {stripLabPrefix(modelNameOf(activeEp!, activeModel), [activeEp!.name, activeEp!.endpointId, activeModel.split('/')[0]])}</span><span className="text-ac capitalize">{activeEffort}</span></div>
        <RangeSlider label={`${stripLabPrefix(modelNameOf(activeEp!, activeModel), [activeEp!.name, activeEp!.endpointId, activeModel.split('/')[0]])} reasoning effort`} min={0} max={effortChoices.length - 1} step={1} value={effortIndex} valueText={effortChoices[effortIndex]} set={(n) => s.setChatEffort(activeModel, effortChoices[n])} className="mt-1 w-full" />
        <div className="mt-1 flex justify-between text-xs capitalize text-mu"><span>{effortChoices[0]}</span><span>{effortChoices.at(-1)}</span></div>
      </div>}
      <div className="min-h-0 flex-1 overflow-y-auto">
      {t === 'ep' && favsOn && favModels.length > 0 && <>
        <div className="flex items-center gap-1.5 px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-ac"><Star size={12} fill="currentColor" />Favorites<span className="ml-auto font-normal normal-case opacity-70">{favModels.length}</span></div>
        {favModels.map(({ x, model }) => modelRow(x, model, 'fav:'))}
        <div className="mx-2 my-1 border-t border-bor" />
      </>}
      {L.map((x) => {
        if (t === 'pl' || (plsOn && x.modelsMode === 'playlist')) return <Item key={x.id} icon={t === 'pl' ? ListMusic : Cpu} off={x.on === false} on={effSel?.id === x.id && !effSel?.model} sub={t === 'pl' ? `${x.e.length} models` : `${modelsOf(x).length} model playlist`} onClick={() => { s.setChatSel({ k: t, id: x.id }); close() }}>{x.name}</Item>
        const models = modelsOf(x).filter((model) => {
          if (hideFavs && favSet.has(helperRef(x.id, model))) return false
          return !query || x.name.toLowerCase().includes(query) || matches(x, model)
        })
        if (!models.length) return null
        const isCollapsed = collapsed.includes(x.id)
        return <div key={x.id}>
          <button type="button" aria-expanded={!isCollapsed} onClick={() => toggleProvider(x.id)} className="group flex w-full items-center gap-1.5 rounded-md px-3 pb-1 pt-2 text-left text-xs font-semibold uppercase tracking-wide text-mu hover:text-tx">
            <ChevronRight size={12} className={cx('shrink-0 transition-transform', !isCollapsed && 'rotate-90')} />
            <span className="min-w-0 flex-1 truncate">{x.name}</span>
            <span className="font-normal normal-case opacity-70">{models.length}</span>
          </button>
          {!isCollapsed && models.map((model) => modelRow(x, model))}
        </div>
      })}
      {!L.length && <p className="px-2.5 py-3 text-sm text-mu">{query ? 'No matches. Try another search.' : 'No models available. Add an endpoint in Settings.'}</p>}
      </div>
      {activeChat && (
        <div className="shrink-0 border-t border-bor px-3 py-2 text-xs text-mu">
          {pinned ? (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="flex-1">This chat keeps its own model and settings.</span>
              <button type="button" className="font-medium text-ac hover:underline" onClick={() => { s.useChatSettingsForNewChats() }}>Use for new chats</button>
              <button type="button" className="font-medium text-ac hover:underline" onClick={() => { s.clearChatSettings() }}>Use global settings again</button>
            </span>
          ) : (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="flex-1">This chat inherits the global model. It keeps a snapshot after its first message.</span>
              <button type="button" className="font-medium text-ac hover:underline" onClick={() => { s.pinChatSettings() }}>Pin settings to this chat</button>
            </span>
          )}
        </div>
      )}
      <div className="shrink-0 border-t border-bor px-1 pt-2">
        <Item icon={Settings} className="bg-hov/70 hover:bg-hov" onClick={() => { close(); cfg(t === 'pl' && plsOn ? 'pls' : 'eps') }}>Manage…</Item>
      </div>
    </div>
  )
}

export function Composer({ cfg, quote, onClearQuote }: { cfg: (t: string) => void; quote?: string; onClearQuote?: () => void }) {
  const s = useS(useShallow((st) => { const { chats, ...rest } = st; void chats; return rest }))
  const [att, setAtt] = useState<Att[]>([])
  const ta = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const pending = useRef<number | 'end' | null>(null)
  const composing = useRef(false)
  const fi = useRef<HTMLInputElement>(null)
  /* Prompt-recall navigation state: while non-null, ArrowUp/ArrowDown step
   * through the messages sent this session and `histDraft` holds the unsent
   * draft the user was typing before the walk started. */
  const histIdx = useRef<number | null>(null)
  const histDraft = useRef('')
  const v = s.draft
  // Revert-send: while this chat has an armed revert, the draft came from one
  // of its messages and sending will drop everything after that message.
  const revert = useS((st) => st.revert)
  const revertCount = useS((st) => {
    if (!st.revert || st.revert.chat !== st.chat) return 0
    const chat = st.chats.find((x) => x.id === st.chat)
    const at = chat ? chat.msgs.findIndex((m) => m.id === st.revert!.mid) : -1
    return at < 0 ? 0 : chat!.msgs.length - at
  })
  // A revert brings the message's attachments back with its text. What was in
  // the box before it was armed comes back when the revert is cancelled, and
  // stays gone once the reverted prompt is actually sent.
  const preRevert = useRef<Att[] | null>(null)
  const revertHere = !!revert && revert.chat === s.chat
  useEffect(() => {
    if (revertHere) {
      if (preRevert.current === null) preRevert.current = att
      setAtt(revert?.att ?? [])
      return
    }
    if (preRevert.current !== null) {
      setAtt(preRevert.current)
      preRevert.current = null
    }
    // `att` is only read at the moment a revert is armed; watching it would
    // restore the stash on every attachment change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revertHere, revert?.mid])
  // Streaming is per chat: a reply running in another chat leaves this
  // composer free to send, and Stop here cancels only this chat's reply.
  const streaming = !!s.busyChats?.[s.chat]
  const queueMode = streaming && (s.prefs.sendWhileBusy ?? 'queue') === 'queue'
  const [hi, setHi] = useState(0)
  // Focus the composer on load so typing starts here straight away. Skip when
  // a dialog (welcome, settings, palette) owns focus, and never scroll the chat.
  useEffect(() => {
    const t = ta.current
    if (!t) return
    const id = requestAnimationFrame(() => {
      if (document.activeElement !== document.body || document.querySelector('[role="dialog"]')) return
      t.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(id)
  }, [])
  const [menuOff, setMenuOff] = useState(false)
  // Escape hides the slash/@ popup until the draft changes again.
  useEffect(() => { setMenuOff(false) }, [v])
  const [ime, setIme] = useState(false)
  const [armed, setArmed] = useState<'search' | 'research' | null>(null)
  const [active, setActive] = useState<{ i: number; m: Mention; left: number; top: number } | null>(null)
  const menu: { k: string; icon: Ic; label: string; hint: string; pick: () => void }[] | null = /^\/\S*$/.test(v) && featOn(s, 'commands')
    ? s.cmds.filter((c) => c.on && c.name.startsWith(v.slice(1))).map((c) => ({ k: c.id, icon: CI[c.in], label: '/' + c.name, hint: `${c.desc || c.in}${c.args ? ` · /${c.name} ${c.args}` : ''}`, pick: () => s.patch({ draft: '/' + c.name + ' ' }) }))
    : null
  const hl = Math.min(hi, Math.max((menu?.length ?? 1) - 1, 0))
  const segs = useMemo(() => tokenizeMentions(v, { cmds: s.cmds, commandsOn: featOn(s, 'commands') }), [v, s.cmds, s.features])
  const pills = useMemo(() => mentionsOf(segs).filter(isPill), [segs])
  // The banner is the request itself, held in the composer until the message
  // is sent, and stored on the message after that — never typed as text. A
  // research run keeps its banner in the chat bubble (picker/progress card),
  // not in the composer. The AI using search internally never shows a banner.
  const banner: 'search' | 'research' | null = armed
  // A search banner must say so when the tool is disabled: otherwise the
  // message is sent with no search tool attached and the model answers from
  // memory.
  const searchEnabled = featOn(s, 'tools') && s.tools.search === true
  // Keep the contenteditable DOM in sync with the draft. While the user types,
  // the serialized DOM already equals the draft, so this is a no-op and the
  // native caret keeps blinking. A rebuild only happens when the pill structure
  // changes (a mention just completed or was broken) or the draft was changed
  // programmatically; in that case the caret offset is restored.
  useLayoutEffect(() => {
    const el = ta.current
    if (!el) return
    const want = pills.map((m) => `${m.label}:${m.enabled ? '' : '1'}`).join('|')
    if (!v && el.childNodes.length) {
      el.replaceChildren()
      pending.current = null
      if (document.activeElement === el) setCaret(el, 0)
      return
    }
    if (textOf(el) === v && pillSignature(el) === want) return
    const focused = document.activeElement === el
    const prev = pending.current === 'end'
      ? v.length
      : typeof pending.current === 'number' ? pending.current : caretOffset(el)
    renderComposer(el, segs)
    pending.current = null
    if (focused) setCaret(el, Math.max(0, Math.min(v.length, prev ?? v.length)))
  }, [v, segs, pills])
  // Keep the pill info selection highlight in step with `active`.
  useEffect(() => {
    const el = ta.current
    if (!el) return
    el.querySelectorAll<HTMLElement>('[data-pill]').forEach((pill) => {
      pill.classList.toggle('mention-pill-sel', active != null && Number(pill.dataset.pill) === active.i)
    })
  }, [active, v])
  // A file dropped outside the composer box must not navigate the tab away
  // (the browser default replaces the SPA with the file). Drops on the box are
  // handled by its own onDrop above.
  useEffect(() => {
    const stop = (e: DragEvent) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault() }
    window.addEventListener('dragover', stop)
    window.addEventListener('drop', stop)
    return () => { window.removeEventListener('dragover', stop); window.removeEventListener('drop', stop) }
  }, [])
  const activeChat = useS((st) => st.chats.find((c) => c.id === st.chat))
  const effSel = effectiveSel(activeChat, s.sel)
  const sel = effSel ? (effSel.k === 'pl' ? s.pls : s.eps).find((x) => x.id === effSel!.id) : undefined
  const ep = effSel?.k === 'ep' ? s.eps.find((e) => e.id === effSel!.id) : undefined
  // The model a send would use: the picked model when the endpoint is selected
  // with one, otherwise the endpoint's default. Capability is per model.
  const activeModel = ep ? (effSel?.k === 'ep' && effSel.model ? effSel.model : ep.model) : ''
  const bad = (a: Att) => !!ep && !a.text && (a.kind === 'media' || ((a.kind === 'img' || a.kind === 'pdf') && !can(ep, activeModel, a.kind)))
  const pick = (accept: string) => { if (fi.current) { fi.current.accept = accept; fi.current.click() } }
  const add = async (l: FileList | File[] | null) => {
    if (!l) return
    const dp = normDocs(s.docPrefs)
    const txtChars = att.reduce((a, x) => a + (x.text?.length ?? 0), 0)
    const { atts, notices } = await readAtts(l, txtChars, dp)
    if (notices.length) s.patch({ notice: { t: notices.join('\n') } })
    if (atts.length) { setOcrStatus(''); setAtt((a) => [...a, ...atts]) }
  }
  /* Pasting an image attaches it directly, like dropping a file on the box. */
  /* Pending attachments are reordered with the shared drag system. Each one
   * keeps a stable identity while it moves, so the list never duplicates an
   * entry or follows a stale index. */
  const attIds = useRef(new WeakMap<Att, string>())
  const attSeq = useRef(0)
  const attId = (a: Att): string => {
    let id = attIds.current.get(a)
    if (!id) { id = `att-${++attSeq.current}`; attIds.current.set(a, id) }
    return id
  }
  const byAttId = new Map(att.map((a) => [attId(a), a] as const))
  const [ocrStatus, setOcrStatus] = useState('')
  const [zoomed, setZoomed] = useState<{ src: string; alt: string } | null>(null)
  const [textPreview, setTextPreview] = useState<{ title: string; text: string } | null>(null)
  const [pdfPreview, setPdfPreview] = useState<{ title: string; data: string } | null>(null)
  const [urlOpen, setUrlOpen] = useState(false)
  const [urlVal, setUrlVal] = useState('')
  const [urlBusy, setUrlBusy] = useState(false)
  const addUrl = async () => {
    const u = urlVal.trim()
    if (!u || urlBusy) return
    setUrlBusy(true)
    try {
      const page = await fetchPage(u, fetchOptsOf(normSearch(s.search)))
      const txtChars = att.reduce((a, x) => a + (x.text?.length ?? 0), 0)
      const dp = normDocs(s.docPrefs)
      const { text } = fitDoc(page.text, Math.min(dp.perFileChars, 200000))
      if (txtChars + text.length > dp.totalChars) { s.patch({ notice: { t: 'That page did not fit, because this message is already at its text limit. Shorten the message or remove an attachment, then try again.' } }); return }
      setAtt((a) => [...a, { name: (page.title || u).slice(0, 80), kind: 'txt', size: `${Math.round(text.length / 1024)} KB`, source: 'url', text: `[from URL: ${page.url}]\n${text}` }])
      setUrlVal(''); setUrlOpen(false)
    } catch (x: any) { s.patch({ notice: { t: `That page could not be attached (${String(x?.message ?? x)}). Check the link is reachable, or paste the text instead.` } }) }
    finally { setUrlBusy(false) }
  }
  // Dictation: one-shot recognition that mirrors the live transcript into the
  // draft. `base` is captured when recording starts so interim results replace
  // the spoken tail instead of appending over and over.
  const [listening, setListening] = useState(false)
  const dict = useRef<Dictation | null>(null)
  const stopDict = () => { dict.current?.stop(); dict.current = null; setListening(false) }
  useEffect(() => () => { dict.current?.stop() }, [])
  const toggleDict = () => {
    if (listening) { stopDict(); return }
    const base = v
    try {
      dict.current = startDictation({
        lang: normVoice(s.voicePrefs).dictLang,
        onText: (text) => { pending.current = 'end'; s.patch({ draft: base && !/\s$/.test(base) ? `${base} ${text}` : `${base}${text}` }) },
        onEnd: () => { dict.current = null; setListening(false) },
        onError: (message) => s.patch({ notice: { t: message } }),
      })
      setListening(true)
    } catch (x: any) {
      s.patch({ notice: { t: String(x?.message ?? x) } })
    }
  }
  const [ocrBusy, setOcrBusy] = useState<Att | null>(null)
  const ocrOne = async (a: Att) => {
    if (!a || a.kind !== 'img' || !a.data || a.text || ocrBusy != null) return
    const dp = normDocs(s.docPrefs)
    const vex = s.eps.find((e) => e.id === dp.ocrEp && usable(e) && can(e, e.model, 'img'))
      ?? s.eps.find((e) => usable(e) && can(e, e.model, 'img'))
      ?? (ep && can(ep, ep.model, 'img') ? ep : undefined)
    if (!vex) { s.patch({ notice: { t: 'Transcription needs a vision-capable endpoint, and none is set up yet. Add one in Settings → Endpoints, then try again.', tab: 'eps', label: 'Open endpoints' } }); return }
    const model = vex.id === dp.ocrEp && dp.ocrModel ? dp.ocrModel : vex.model
    setOcrBusy(a)
    setOcrStatus(`Transcribing ${a.name} with ${modelNameOf(vex, model)}…`)
    try {
      const text = await ocrImage(vex, model, a)
      // Match by identity, not by index: the list may have changed while the
      // request was in flight.
      setAtt((list) => list.map((x) => x === a ? { ...x, text: `[ocr: transcribed text from an attached image]\n${text}`, source: 'ocr' } : x))
      setOcrStatus(`Transcribed ${a.name} · ${text.trim().length.toLocaleString()} characters added to this message, ready to send.`)
    } catch (x: any) { setOcrStatus(''); s.patch({ notice: { t: `Transcription did not finish (${String(x?.message ?? x)}). Try again, or pick a different endpoint in Settings.` } }) }
    finally { setOcrBusy(null) }
  }
  /* "Send as text" escape hatch for a PDF the selected model cannot take
   * natively: extract its text layer on demand and attach it, so the message
   * sends as text instead of being blocked. A scan has no text layer, so the
   * notice points at the routes that do work. */
  const [textBusy, setTextBusy] = useState<Att | null>(null)
  const sendAsText = async (a: Att) => {
    if (textBusy != null) return
    setTextBusy(a)
    try {
      const next = await pdfAttAsText(a, normDocs(s.docPrefs))
      if (next) {
        setAtt((list) => list.map((x) => x === a ? next : x))
        const kb = Math.max(1, Math.round((next.text?.length ?? 0) / 1024))
        s.patch({ notice: { t: `${a.name}: extracted ${kb} KB of text. It will be sent as text, so any model can read it.` } })
      } else {
        s.patch({ notice: { t: `${a.name} has no readable text layer (it looks like a scan). Use the PDF skill in a code sandbox to read pages, or paste the text into the message.` } })
      }
    } catch (x: any) {
      s.patch({ notice: { t: `Could not extract text from ${a.name} (${String(x?.message ?? x)}). Try another endpoint, or paste the text.` } })
    } finally { setTextBusy(null) }
  }
  /** Turn a pasted-text attachment back into editable composer text. */
  const editPasted = (a: Att) => {
    if (!a.text) return
    const text = a.text
    setAtt((list) => list.filter((x) => x !== a))
    pending.current = 'end'
    const base = useS.getState().draft
    s.patch({ draft: base ? `${base}${base.endsWith('\n') ? '' : '\n'}${text}` : text })
    requestAnimationFrame(() => ta.current?.focus())
  }
  const ready = !!v.trim() || att.length > 0 || !!quote
  /* `bareOnce` is true only from Alt+Enter: this one message is sent in bare
   * bones mode whatever the composer's switch says. The send button passes a
   * click event, hence the strict comparison. */
  const submit = async (bareOnce?: boolean) => {
    const bare = bareOnce === true
    if (streaming && !queueMode) return
    if (!s.eps.length) {
      s.add('eps')
      s.patch({ notice: { t: 'No endpoint is ready yet. Choose a provider preset, add a model and key, test the connection, then send again.', tab: 'eps', label: 'Add endpoint' } })
      cfg('eps')
      return
    }
    if (!ready) return
    stopDict()
    stopSpeaking()
    // The armed banner travels with the message as its request, so the tool
    // loop and the deep research planner receive exactly what they expect
    // without any @call in the text. A quote is kept as the leading Markdown
    // blockquote so it survives reload and copy.
    const quoted = quote ? quoteForSend(quote) : ''
    const raw = `${quoted}${v}`, files = att
    if (await s.send(raw, files, armed ?? undefined, bare ? { bare: true } : undefined)) {
      // The history records what the user composed (the visible draft), not
      // the armed `@tool(…)` wrapper, so recall reproduces the typing. With
      // recall off nothing is recorded at all.
      if ((s.prefs.promptRecall ?? 'edges') !== 'off' && (v.trim() || quote)) pushPromptHistory(v)
      histIdx.current = null
      if (useS.getState().draft === v) { pending.current = 'end'; s.patch({ draft: '' }) }
      setArmed(null)
      // The reverted prompt (and its files) replaced what was in the box, so
      // there is nothing pre-revert left to restore.
      preRevert.current = null
      setAtt([])
      setActive(null)
      onClearQuote?.()
    }
  }
  /* The contenteditable DOM owns typing, so its plain-text serialization is the
     draft. Pills are non-editable elements: arrow keys step over them and a
     backspace/delete adjacent to one removes it as a whole. */
  const commitInput = () => {
    const el = ta.current
    if (!el) return
    const next = textOf(el)
    // After Ctrl+A + Backspace the browser often leaves structural leftovers
    // (<div><br></div> or a lone <br>) that serialize into newline-only text
    // and would keep a phantom blank line alive. Newline-only text is never a
    // meaningful draft, so collapse it back to an empty composer.
    if (/^\n*$/.test(next)) {
      el.replaceChildren()
      pending.current = null
      if (document.activeElement === el) setCaret(el, 0)
      if (s.draft === '') return
      setActive(null)
      histIdx.current = null
      s.patch({ draft: '' })
      setHi(0)
      return
    }
    ensureTrailingBreak(el)
    if (next === s.draft) return
    setActive(null)
    // Typing ends a prompt-recall walk; the recalled snapshot is stale now.
    histIdx.current = null
    s.patch({ draft: next })
    setHi(0)
  }
  const moveCaret = (pos: number) => {
    const el = ta.current
    if (el) setCaret(el, pos)
  }
  const pillKeys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = ta.current
    if (!el) return false
    const sel = window.getSelection()
    if (!sel || !sel.isCollapsed || !sel.rangeCount) return false
    const pos = caretOffset(el)
    if (pos == null) return false
    if (e.key === 'ArrowLeft') {
      const hit = pills.find((m) => pos > m.start && pos <= m.end)
      if (!hit) return false
      e.preventDefault()
      moveCaret(hit.start)
      return true
    }
    if (e.key === 'ArrowRight') {
      const hit = pills.find((m) => pos >= m.start && pos < m.end)
      if (!hit) return false
      e.preventDefault()
      moveCaret(hit.end)
      return true
    }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      const hit = e.key === 'Backspace'
        ? pills.find((m) => pos > m.start && pos <= m.end)
        : pills.find((m) => pos >= m.start && pos < m.end)
      if (!hit) return false
      e.preventDefault()
      pending.current = hit.start
      setActive(null)
      s.patch({ draft: v.slice(0, hit.start) + v.slice(hit.end) })
      return true
    }
    return false
  }
  const clickPill = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-pill]')
    if (!el) { setActive(null); return }
    const i = Number(el.dataset.pill)
    const m = pills[i]
    const host = box.current
    if (!m || !host) return
    const r = el.getBoundingClientRect(), c = host.getBoundingClientRect()
    setActive({ i, m, left: r.left - c.left + r.width / 2, top: r.top - c.top })
  }
  const dismissBanner = () => {
    if (!armed) return
    setArmed(null)
    pending.current = 'end'
    ta.current?.focus()
  }
  // Three idle greetings, picked per chat so the box feels alive without the
  // text flickering on every render or keystroke.
  const idle = IDLE_PLACEHOLDERS[[...s.chat].reduce((h, ch) => h + ch.charCodeAt(0), 0) % IDLE_PLACEHOLDERS.length]
  const placeholder = quote ? 'Write a reply to the quoted text…' : armed === 'search' ? 'What should I search for?' : armed === 'research' ? 'What should I research?' : s.eps.some(usable) ? idle : 'Add a model endpoint to start (press Send for a walkthrough)'
  return (
    <div className="w-full self-center">
      <div className="mx-auto w-full" style={{ maxWidth: composerWidth(s.prefs.chatWidth), paddingLeft: 'var(--ui-chat-pad-x)', paddingRight: 'var(--ui-chat-pad-x)' }}>
      {revert && revert.chat === s.chat && (
        <div className="mb-2 flex items-center gap-2 rounded-xl border border-bor bg-surf px-3 py-2 text-xs text-mu">
          <Undo2 size={13} className="shrink-0 text-ac" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            Sending replaces this prompt{revertCount > 1 ? ` and removes the ${revertCount - 1} message${revertCount === 2 ? '' : 's'} after it` : ''}.
          </span>
          <button
            type="button"
            onClick={() => s.cancelRevert()}
            className="shrink-0 rounded-md px-1.5 py-0.5 font-medium text-tx transition-colors hover:bg-hov focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/40"
          >
            Cancel
          </button>
        </div>
      )}
      <ToolApprovalPrompt chatId={s.chat} />
      <QuestionPrompt chatId={s.chat} />
      <QueueEditor chatId={s.chat} />
      <div ref={box} style={{ padding: 'var(--ui-composer-pad)', '--glass-blur': `${s.prefs.glassBlur ?? 10}px`, '--glass-opacity': `${s.prefs.glassOpacity ?? 88}%` } as CSSProperties} className={cx('composer-shell relative rounded-[1.375rem] transition-[border-color,box-shadow]', s.prefs.glassComposer !== false ? 'glass-composer border border-bor/60 shadow-sm' : 'border bg-surf')} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); add(e.dataTransfer.files) }}>
        {quote && <QuoteBanner text={quote} onDismiss={() => { onClearQuote?.(); ta.current?.focus() }} />}
        {banner && <MentionBanner kind={banner} onDismiss={dismissBanner} warning={banner === 'search' && !searchEnabled ? 'Web search is off.' : undefined} onEnable={banner === 'search' && !searchEnabled ? () => { s.patch({ features: { ...s.features, tools: true }, tools: { ...s.tools, search: true }, toolMode: 'full' }) } : undefined} />}
        {menu && !menuOff && (
          <Menu className="absolute inset-x-0 bottom-full mb-2">
            {menu.length ? menu.map((o, i) => (
              <Item key={o.k} icon={o.icon} on={i === hl} sub={o.hint} onClick={() => { pending.current = 'end'; o.pick(); ta.current?.focus() }}>{o.label}</Item>
            )) : <p className="px-2.5 py-3 text-sm text-mu">No enabled command matches. Manage commands in Settings.</p>}
          </Menu>
        )}
        {att.length > 0 && (
          <div className="mb-2" role="group" aria-label="Attachments">
            <SortableList
              ids={att.map((a) => attId(a))}
              onCommit={(from, to) => setAtt((list) => {
                // Resolve the dragged item by identity, not by the index the
                // drag started from: an OCR result can replace the list while
                // the pointer is down, and a stale index would move the wrong
                // file (or duplicate one).
                const id = list.map(attId)[from]
                const at = list.findIndex((x) => attId(x) === id)
                if (at < 0) return list
                const next = [...list]
                const [item] = next.splice(at, 1)
                next.splice(Math.max(0, Math.min(to, next.length)), 0, item)
                return next
              })}
              label="Attachment"
              axis="x"
              describe={(id) => byAttId.get(id)?.name ?? 'attachment'}
              className="flex items-center gap-2 overflow-x-auto pb-1"
              itemClassName="shrink-0"
              renderItem={(id, api) => {
                const a = byAttId.get(id)
                if (!a) return null
                const hp = api.handleProps(`Reorder ${a.name}`)
                const remove = () => setAtt((list) => list.filter((x) => x !== a))
                const handle = (extra: string) => (
                  <button
                    type="button"
                    {...hp}
                    title={`Drag to reorder ${a.name}`}
                    className={cx('dnd-handle grid size-7 shrink-0 place-items-center rounded-full bg-black/60 text-white', extra)}
                  >
                    <GripVertical size={12} />
                  </button>
                )
                if (a.source === 'paste' && a.text) {
                  return (
                    <div onPointerDown={hp.onPointerDown} title={`${a.name} · click to preview`} className="group/preview relative flex h-[6.5rem] w-64 cursor-grab flex-col overflow-hidden rounded-lg bg-hov p-2 ring-1 ring-hov">
                      <button type="button" aria-label={`Preview ${a.name} full screen`} onClick={() => setTextPreview({ title: a.name, text: a.text ?? '' })} className="min-h-0 flex-1 overflow-hidden rounded-sm bg-bg/55 px-2 py-1 text-left">
                        <span className="line-clamp-3 whitespace-pre-wrap break-words font-mono text-[11px] leading-4 text-mu">{a.text}</span>
                      </button>
                      <div className="mt-1 flex min-w-0 items-center gap-1 text-[11px] text-mu">
                        {handle('!bg-transparent !text-mu hover:!text-tx')}
                        <span className="min-w-0 flex-1 truncate text-tx" title={a.name}>{a.name}</span>
                        <span className="shrink-0">{a.size}</span>
                        <Btn sm icon={Pencil} title="Edit pasted text in the composer" onClick={(e) => { e.stopPropagation(); editPasted(a) }} onPointerDown={(e) => e.stopPropagation()} />
                        <Btn sm icon={X} title={`Remove ${a.name}`} onClick={remove} />
                      </div>
                    </div>
                  )
                }
                if (a.kind === 'img' && a.data) {
                  const src = `data:${a.mime || 'image/*'};base64,${a.data}`
                  return (
                    <div onPointerDown={hp.onPointerDown} className={cx('group/preview relative flex h-24 w-28 cursor-grab flex-col overflow-hidden rounded-lg bg-hov p-1.5 ring-1 ring-hov', bad(a) && 'ring-er')} title={a.text ? `${a.name} · transcribed text attached` : a.name}>
                      <button type="button" aria-label={`View ${a.name} full screen`} title="Click to enlarge" onClick={() => setZoomed({ src, alt: a.name })} className="min-h-0 flex-1 overflow-hidden rounded-sm">
                        <img src={src} alt={a.name} draggable={false} className="h-full w-full object-contain p-1" />
                      </button>
                      <span className="flex items-center gap-0.5 truncate px-1 text-xs text-mu" title={a.name}>{a.text && <Check size={11} className="shrink-0 text-ac" aria-hidden="true" />}{a.name}</span>
                      {handle('absolute left-1 top-1')}
                      {!a.text ? (
                        <button aria-label={`Transcribe text from ${a.name}`} title="Transcribe image text with a vision model" onClick={() => { void ocrOne(a) }} disabled={ocrBusy != null} className="absolute bottom-6 left-1 grid size-7 place-items-center rounded-full bg-black/70 text-white opacity-100 transition-opacity md:opacity-0 md:group-hover/preview:opacity-100 md:focus:opacity-100 disabled:opacity-40">
                          {ocrBusy === a ? <Loader2 size={12} className="animate-spin" /> : <ScanText size={12} />}
                        </button>
                      ) : (
                        <span title="Transcribed text is attached" className="absolute bottom-6 left-1 grid size-5 place-items-center rounded-full bg-ac text-acx"><Check size={12} /></span>
                      )}
                      <button aria-label={`Remove ${a.name}`} title={`Remove ${a.name}`} onClick={remove} className="absolute right-1 top-1 grid size-7 place-items-center rounded-full bg-black/70 text-white opacity-100 transition-opacity md:opacity-0 md:group-hover/preview:opacity-100 md:focus:opacity-100"><X size={12} /></button>
                      {ocrBusy === a && <span className="absolute inset-0 grid place-items-center bg-black/55 text-center text-[10px] font-medium text-white"><Loader2 size={14} className="mb-1 animate-spin" />Transcribing…</span>}
                      {bad(a) && <span className="absolute left-1 right-1 top-7 rounded-sm bg-er/90 px-1 py-0.5 text-center text-xs text-white"><TriangleAlert size={11} className="inline" /> Unsupported</span>}
                    </div>
                  )
                }
                // Files with extracted text open the same viewer as pasted
                // text, so an uploaded PDF can be checked before it is sent.
                const info = <>
                  {bad(a) ? <TriangleAlert size={13} /> : <FileText size={13} />}
                  {a.text && a.kind !== 'txt' && <Check size={12} className="shrink-0 text-ac" aria-hidden="true" />}
                  <span className={a.text ? 'min-w-0 truncate' : undefined}>{a.name}</span>
                  <span className="shrink-0 text-mu">{a.size}</span>
                </>
                return (
                  <div onPointerDown={hp.onPointerDown} title={bad(a) ? 'The selected model cannot process this file' : `${a.name}${a.source ? ` · ${a.source}` : ''}${a.pages ? ` · ${a.pages} pages` : ''}${a.text ? ` · ${Math.round(a.text.length / 1024)} KB text` : ''}`} className={cx('inline-flex min-w-0 items-center gap-1.5 rounded-lg bg-hov py-1 pl-2 pr-1 text-xs', bad(a) && 'text-er')}>
                    {handle('!bg-transparent !text-mu hover:!text-tx')}
                    {a.text ? (
                      <button
                        type="button"
                        onClick={() => setTextPreview({ title: a.name, text: a.text ?? '' })}
                        aria-label={`Preview ${a.name} full screen`}
                        title={`${a.name} · click to preview`}
                        className="inline-flex min-w-0 items-center gap-1.5 rounded-md py-0.5 pr-0.5 transition-colors hover:bg-bor/30 hover:text-tx focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/40"
                      >{info}</button>
                    ) : info}
                    {!a.text && a.kind === 'pdf' && a.data && (
                      <Btn sm icon={textBusy === a ? Loader2 : ScanText} className={textBusy === a ? 'animate-spin' : undefined} disabled={textBusy != null} title="Extract this PDF's text so it can be read without sending the file" onClick={(e) => { e.stopPropagation(); void sendAsText(a) }} onPointerDown={(e) => e.stopPropagation()} />
                    )}
                    {a.kind === 'pdf' && a.data && (
                      <Btn sm icon={Eye} title={`Preview ${a.name} as pages`} aria-label={`Preview ${a.name} as pages`} onClick={(e) => { e.stopPropagation(); setPdfPreview({ title: a.name, data: a.data! }) }} onPointerDown={(e) => e.stopPropagation()} />
                    )}
                    {a.source === 'paste' && <Btn sm icon={Pencil} title="Edit pasted text in the composer" onClick={(e) => { e.stopPropagation(); editPasted(a) }} onPointerDown={(e) => e.stopPropagation()} />}
                    <Btn sm icon={X} title={`Remove ${a.name}`} onClick={remove} />
                  </div>
                )
              }}
            />
            {ocrStatus && (
              <p role="status" className={cx('flex items-center gap-1.5 px-1 pt-1 text-xs', ocrBusy ? 'text-mu' : 'text-ac')}>
                {ocrBusy ? <Loader2 size={12} className="shrink-0 animate-spin" /> : <Check size={12} className="shrink-0" />}
                <span className="min-w-0 flex-1 truncate">{ocrStatus}</span>
              </p>
            )}
            {zoomed && <ImageLightbox src={zoomed.src} alt={zoomed.alt} close={() => setZoomed(null)} />}
            {textPreview && <TextLightbox text={textPreview.text} title={textPreview.title} close={() => setTextPreview(null)} />}
            {pdfPreview && <PdfLightbox data={pdfPreview.data} title={pdfPreview.title} close={() => setPdfPreview(null)} />}
          </div>
        )}
        {urlOpen && (
          <div className="mb-2 flex gap-2">
            <Input autoFocus value={urlVal} set={setUrlVal} onKeyDown={(e) => { if (e.key === 'Enter') addUrl(); if (e.key === 'Escape') setUrlOpen(false) }} placeholder="https://… — attach the page text as a document" aria-label="Page URL" tone="soft" className="flex-1" />
            <Btn v="solid" disabled={!urlVal.trim() || urlBusy} onClick={addUrl}>{urlBusy ? 'Reading…' : 'Attach'}</Btn>
            <Btn v="soft" onClick={() => setUrlOpen(false)}>Cancel</Btn>
          </div>
        )}
        <div className="relative">
          <div
            id="composer"
            ref={ta}
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            aria-label="Message"
            aria-placeholder={placeholder}
            spellCheck
            data-placeholder={placeholder}
            onInput={() => { if (!composing.current) commitInput() }}
            onKeyDown={(e) => {
              // Never handle Enter/arrows while an IME candidate window is open.
              if (e.nativeEvent.isComposing || composing.current || ime) return
              if (menu && !menuOff && menu.length && !e.shiftKey && ['ArrowDown', 'ArrowUp', 'Tab', 'Enter'].includes(e.key)) {
                e.preventDefault()
                if (e.key === 'ArrowDown') setHi((hl + 1) % menu.length)
                else if (e.key === 'ArrowUp') setHi((hl - 1 + menu.length) % menu.length)
                else { pending.current = 'end'; menu[hl].pick() }
                return
              }
              if (menu && !menuOff && e.key === 'Escape') { e.preventDefault(); setMenuOff(true); return }
              if (pillKeys(e)) return
            // Prompt recall: walk the messages sent this session. Entering
            // the walk is gated by the recall mode — at the composer's edges
            // (caret at the start for ↑, the end for ↓), at any caret
            // position, only when the composer is empty, or never. Once
            // inside, both keys step regardless of the caret, like a terminal
            // history. Plain text only — with a modifier held the keys keep
            // their native selection meaning.
            if (!e.altKey && !e.ctrlKey && !e.metaKey && !(menu && menu.length) && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
              const el = ta.current
              const pos = el ? caretOffset(el) : null
              const hist = getPromptHistory()
              const walking = histIdx.current != null
              const mode = s.prefs.promptRecall ?? 'edges'
              const atStart = pos === 0
              const atEnd = pos != null && pos >= v.length
              const canEnter = mode === 'anytime' ? true : mode === 'empty' ? v === '' : e.key === 'ArrowUp' ? atStart : atEnd
              if (mode !== 'off' && hist.length && (walking ? true : canEnter)) {
                  e.preventDefault()
                  if (histIdx.current == null) histDraft.current = v
                  const end = e.key === 'ArrowUp'
                    ? histIdx.current == null ? hist.length - 1 : Math.max(0, histIdx.current - 1)
                    : histIdx.current == null ? null : histIdx.current + 1 >= hist.length ? null : histIdx.current + 1
                  if (end == null) {
                    // Stepped past the newest entry: the draft that was being
                    // typed comes back and the walk ends.
                    histIdx.current = null
                    s.patch({ draft: histDraft.current })
                    pending.current = 'end'
                  } else {
                    histIdx.current = end
                    s.patch({ draft: hist[end] })
                    pending.current = 'end'
                  }
                  return
                }
              }
              // Alt+Enter sends this one message in bare bones mode, whether
              // or not the composer's switch is on.
              if (e.key === 'Enter' && e.altKey && !e.shiftKey && (!streaming || queueMode)) {
                e.preventDefault()
                if (ready) void submit(true)
                return
              }
              if (e.key === 'Enter') {
                if (!e.shiftKey && s.prefs.enterSends && (!streaming || queueMode)) { e.preventDefault(); if (ready) void submit(); return }
                // Shift+Enter (or Enter when send-on-enter is off) inserts a
                // real line break instead of letting the browser invent divs.
                e.preventDefault()
                const el = ta.current
                if (el) { insertText(el, '\n'); commitInput() }
              }
            }}
            onClick={clickPill}
            onCompositionStart={() => { composing.current = true; setIme(true) }}
            onCompositionEnd={() => { composing.current = false; setIme(false); commitInput() }}
            onBlur={() => setActive(null)}
            onPaste={(e) => {
              if (e.clipboardData.files.length) { e.preventDefault(); void add(e.clipboardData.files); return }
              const text = e.clipboardData.getData('text/plain')
              if (!text) return
              e.preventDefault()
              // A long paste is reference material, not the message. Attach it
              // so the model sees a clear file boundary instead of treating the
              // pasted document as an instruction.
              if (isLargePaste(text)) {
                const dp = normDocs(s.docPrefs)
                const used = att.reduce((n, a) => n + (a.text?.length ?? 0), 0)
                if (used + text.length > dp.totalChars) {
                  s.patch({ notice: { t: 'That paste is too large to attach because this message is already at its text limit. Send it in a file instead, or remove an attachment first.' } })
                  return
                }
                // The label matches the name the prompt and the reply pills
                // use ("Paste 2" ↔ `paste-2`), so one file has one name
                // everywhere. Numbering continues past the pastes already sent
                // in this chat, exactly like the neutral prompt names do.
                // Read the store at paste time: this component keeps `chats`
                // out of its selector so streaming chunks never re-render the
                // composer, and a paste is a one-off user action.
                const live = useS.getState()
                const sentPastes = sentPasteCount(live.chats, live.chat)
                const n = sentPastes + att.filter((a) => a.source === 'paste').length + 1
                setAtt((list) => [...list, { name: `Paste ${n}`, kind: 'txt', size: `${Math.max(1, Math.round(text.length / 1024))} KB`, source: 'paste', text }])
                return
              }
              const el = ta.current
              if (el) { insertText(el, text); commitInput() }
            }}
            className="composer-input mention-input relative max-h-52 min-h-7 w-full overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-transparent px-1 py-1 text-tx caret-ac outline-none"
          />
        </div>
        {active && !ime && (
          <MentionInfo m={active.m} cmds={s.cmds} className="absolute" style={{ left: `clamp(8.5rem, ${active.left}px, calc(100% - 8.5rem))`, top: Math.max(active.top - 10, 4), transform: 'translate(-50%, -100%)' }} />
        )}
        <input ref={fi} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = '' }} />
        <div className="mt-2 flex items-center gap-1">
          <Pop up w="w-64" trigger={() => <Btn icon={Plus} title="Attach files or manage tools" className="rounded-full" />}>
            {(close) => (
              <>
                <Item
                  icon={Feather}
                  toggle={{ on: s.bareBones, set: (v) => s.patch({ bareBones: v }), label: 'Bare bones mode' }}
                  onClick={() => { s.patch({ bareBones: !s.bareBones }) }}
                  title={s.bareBones ? 'Bare bones is on. Click to send with your full setup again.' : 'Send messages with no tools, skills, system prompt or history. Alt+Enter does it for one message.'}
                  sub={s.bareBones ? 'On' : undefined}
                >Bare bones mode</Item>
                <div className="mx-2 my-1 border-t border-bor" />
                <Item icon={FileUp} onClick={() => { pick(''); close() }}
                  action={<Btn sm icon={Settings} title="Document settings" onClick={() => { close(); cfg('chats#documents') }} />}>Upload a file</Item>
                <Item icon={LinkIcon} onClick={() => { setUrlOpen(true); close() }}
                  action={<Btn sm icon={Settings} title="Page reader settings" onClick={() => { close(); cfg('tools#citations') }} />}>Attach page from URL</Item>
                <Item icon={BookOpen} onClick={() => { setArmed('research'); close(); ta.current?.focus() }}
                  action={<Btn sm icon={Settings} title="Deep research settings" onClick={() => { close(); cfg('tools') }} />}>Deep research…</Item>
                {searchEnabled && (
                  <Item icon={Search} onClick={() => { setArmed('search'); close(); ta.current?.focus() }}
                    action={<Btn sm icon={Settings} title="Search settings" onClick={() => { close(); cfg('tools') }} />}>Search the web…</Item>
                )}
                <Item icon={Wrench} onClick={() => { close(); cfg('tools') }}>Manage tools…</Item>
              </>
            )}
          </Pop>
          {s.bareBones && (
            <button
              type="button"
              onClick={() => s.patch({ bareBones: false })}
              aria-pressed
              title="Bare bones is on: messages are sent without tools, skills, the system prompt or earlier messages. Click to turn it off."
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-hov px-2.5 text-xs font-medium text-ac transition-colors hover:text-tx"
            >
              <Feather size={13} />Bare bones<X size={11} />
            </button>
          )}
          <Pop up w="w-[26rem]" scroll={false} trigger={(o) => {
            const activeEp = effSel?.k === 'ep' && effSel?.id ? s.eps.find((e) => e.id === effSel!.id) : undefined
            const activeModel = effSel?.k === 'ep' && effSel.model ? effSel.model : undefined
            const effortsArr = activeModel ? activeEp?.modelEfforts?.[activeModel] ?? [] : []
            const effortRank: Record<string, number> = { none: 0, minimal: 1, low: 2, medium: 3, high: 4, xhigh: 5, max: 6 }
            const effortLevels = [...new Map(effortsArr.filter(Boolean).map((x) => [x.toLowerCase(), x])).values()]
              .sort((a, b) => (effortRank[a.toLowerCase()] ?? 50) - (effortRank[b.toLowerCase()] ?? 50))
            // Without reported levels there is no effort to label.
            const allChoices = effortLevels
            const stored = activeModel ? effectiveEffortFor(activeChat, s.effort, activeModel) : undefined
            const currentEffort = stored && allChoices.includes(stored) ? stored : (effortLevels[0] ?? '')
            // The closed chip drops the lab name too. The full name stays on
            // the tooltip, so nothing is lost that the picker row dropped.
            const fullName = sel ? (activeModel ? modelNameOf(sel as any, activeModel) : sel.name) : 'Choose a model'
            const shortName = activeModel ? stripLabPrefix(fullName, [(sel as any)?.name, (sel as any)?.endpointId, activeModel.split('/')[0]]) : fullName
            return (
            <button className={chip} title={shortName !== fullName ? fullName : undefined}>
              {effSel?.k === 'pl' && featOn(s, 'playlists') ? <ListMusic size={16} /> : <Cpu size={16} />}
              <span className="max-w-24 truncate sm:max-w-40">{shortName}</span>
              {activeModel && currentEffort ? <span className="ml-1 shrink-0 text-sm text-mu capitalize leading-none opacity-60">{currentEffort}</span> : null}
              <ChevronRight size={14} className={cx('transition-transform', o && 'rotate-90')} />
            </button>
            )
          }}>{(close) => <ModelMenu close={close} cfg={cfg} />}</Pop>
          {featOn(s, 'prompts') && <Pop up trigger={(o) => {
            const qualityCount = normQualities(s.globalPrompt?.qualities, s.qualities.map((q) => q.id)).length
            return (
            <button className={chip} title={qualityCount ? `${qualityCount} qualities on` : s.globalPrompt?.on ? 'Global prompt on' : 'Prompt and qualities'} aria-label="Prompt and qualities">
              <ScrollText size={16} />
              {(qualityCount > 0 || s.globalPrompt?.on) && (
                <span className="max-w-20 truncate sm:max-w-32">{qualityCount ? `${qualityCount} ${qualityCount === 1 ? 'quality' : 'qualities'} on` : 'Main prompt'}</span>
              )}
            </button>
            )
          }}>
            {(close) => {
              const g = s.globalPrompt ?? { on: false, text: '', qualities: [] }
              const activeQualities = normQualities(g.qualities, s.qualities.map((q) => q.id))
              const favQualities = normQualityFavs(s.prefs.qualityFavs ?? DEFAULT_QUALITY_FAVS, s.qualities.map((q) => q.id))
                .filter((id) => id !== 'global')
                .map((id) => s.qualities.find((q) => q.id === id))
                .filter((q): q is (typeof s.qualities)[number] => !!q)
              const toggleQuality = (id: PromptQuality) => {
                const next = activeQualities.includes(id) ? activeQualities.filter((x) => x !== id) : [...activeQualities, id]
                s.patch({ globalPrompt: { ...g, qualities: next } })
              }
              return (
                <>
                  {/* One row rather than a separate card: the row itself
                      switches the global prompt on and off. */}
                  <Item
                    icon={Globe}
                    on={g.on}
                    toggle={{ on: g.on, set: (v) => s.patch({ globalPrompt: { ...g, on: v } }), label: 'Global system prompt' }}
                    onClick={() => s.patch({ globalPrompt: { ...g, on: !g.on } })}
                    title={g.on ? 'Turn the global system prompt off for every chat' : 'Add the global system prompt to every chat'}
                  >Global system prompt</Item>
                  {/* Qualities the user pinned in Settings, as compact pills, so
                      changing the reply's behaviour never needs a trip to
                      Settings. The base prompt row above stays separate. */}
                  {favQualities.length > 0 && (
                    <>
                      <div className="px-2.5 pb-1.5 pt-2 text-xs font-medium text-mu">Qualities</div>
                      <div className="flex flex-wrap gap-1.5 px-1 pb-1">
                        {favQualities.map((q) => {
                          const on = activeQualities.includes(q.id)
                          return (
                            <button
                              key={q.id}
                              type="button"
                              aria-pressed={on}
                              onClick={() => toggleQuality(q.id)}
                              title={q.desc}
                              className={cx('rounded-full px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/40', on ? 'bg-ac text-acx' : 'bg-hov text-mu hover:bg-mu/20 hover:text-tx')}
                            >
                              {q.label}
                            </button>
                          )
                        })}
                      </div>
                    </>
                  )}
                  <Item icon={Settings} onClick={() => { close(); cfg('prompts#qualities') }}>Manage qualities…</Item>
                </>
              )
            }}
          </Pop>}
          <span className="flex-1" />
          {featOn(s, 'voice') && dictationAvailable() && (
            <button
              type="button"
              onClick={toggleDict}
              aria-pressed={listening}
              title={listening ? 'Stop dictation' : 'Dictate a message'}
              aria-label={listening ? 'Stop dictation' : 'Dictate a message'}
              className={cx('grid size-9 place-items-center rounded-full transition-colors opacity-70 hover:opacity-100 focus-visible:opacity-100', listening ? 'bg-er text-white' : 'text-mu hover:bg-hov hover:text-tx')}
            >
              <Mic size={18} />
            </button>
          )}
          <ToolAccessButton cfg={cfg} />
          {queueMode && <Btn icon={StopIcon} v="soft" onClick={s.stop} title="Stop this reply" className="rounded-full" />}
          {/* While a reply streams, an empty composer has nothing to queue:
              showing a disabled queue button next to Stop only adds noise. */}
          {(!queueMode || ready) && (
            <Btn
              icon={streaming && !queueMode ? StopIcon : queueMode ? ListPlus : ArrowUp}
              v={streaming || ready ? 'solid' : 'soft'}
              onClick={streaming && !queueMode ? s.stop : () => { void submit() }}
              title={streaming && !queueMode ? 'Stop' : queueMode ? 'Queue this message' : 'Send'}
              className={cx('rounded-full transition-[transform,box-shadow] duration-200', ready && !streaming && 'shadow-[0_6px_18px_-6px_var(--ac)] hover:scale-105')}
            />
          )}
        </div>
      </div>
      </div>
      {/* The strip keeps the composer clear of the viewport edge. */}
      <div className="composer-bottom-fill bg-bg px-4 pb-4" />
    </div>
  )
}
