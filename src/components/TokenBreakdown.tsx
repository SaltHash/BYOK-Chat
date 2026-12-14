import { useMemo, useState } from 'react'
import { Layers } from 'lucide-react'
import { useS, featOn, pinnedContextFor, type Ep } from '../store'
import { requestOverhead } from '../chatPlan'
import { normToolMode } from '../toolApprovals'
import { tokenSplit, type PartBar } from '../tokenParts'
import { compactTokens, fmtInt, money, percentOf } from '../usageStats'
import { buildReceipt, receiptTotal, toggleReceiptSkip, type ReceiptRow } from '../contextReceipt'
import { estimateHistoryTokens } from '../engine'
import { withCompaction } from '../compaction'
import { rankMemories } from '../recall'
import { memoryEnabledFor, memoryPolicyText } from '../memory'
import { recallCatalogue } from '../toolRecall'
import { qualityPrompt } from '../flair'
import { dateContext } from '../promptVars'
import { cx, Dialog, StatTile, Surface, Toggle } from './ui'

const tokensLabel = (n: number) => `${fmtInt(n)} token${Math.round(n) === 1 ? '' : 's'}`
const repliesLabel = (n: number) => `${fmtInt(n)} repl${Math.round(n) === 1 ? 'y' : 'ies'}`
const callsLabel = (n: number) => `${fmtInt(n)} call${Math.round(n) === 1 ? '' : 's'}`

/** One thick horizontal bar for a whole group (input or output): its parts
 *  laid left to right, the bar sized against the larger group. */
function BarRow({ title, total, parts, max }: {
  title: string
  total: number
  parts: PartBar[]
  max: number
}) {
  const width = total > 0 ? Math.max(total / max * 100, 2) : 0
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium">{title}</span>
        <span className="tabular-nums text-mu" title={tokensLabel(total)}>{compactTokens(total)} tokens</span>
      </div>
      <div className="h-12 w-full overflow-hidden rounded-lg bg-hov" aria-hidden="true">
        {total > 0 && (
          <div className="flex h-full overflow-hidden rounded-lg" style={{ width: `${width}%` }}>
            {parts.filter((p) => p.tokens > 0).map((p) => (
              <div
                key={p.id}
                title={`${p.label}: ${tokensLabel(p.tokens)} (${percentOf(p.tokens, total)})`}
                className="h-full"
                style={{ width: `${p.tokens / total * 100}%`, background: p.color }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** The parts of one group with their numbers: the bars show the shape, this
 *  carries the exact tokens and shares. */
function Legend({ title, total, parts, note }: {
  title: string
  total: number
  parts: PartBar[]
  note?: string
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3 text-xs text-mu">
        <span className="font-medium text-tx">{title}</span>
        <span className="tabular-nums" title={tokensLabel(total)}>{compactTokens(total)} tokens</span>
      </div>
      {parts.map((p) => (
        <div key={p.id} className="flex items-baseline justify-between gap-3 text-xs">
          <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-sm" style={{ background: p.color }} />
            <span>{p.label}</span>
          </span>
          <span className="shrink-0 tabular-nums text-mu">
            <span className="font-medium text-tx">{compactTokens(p.tokens)}</span>
            {total > 0 && ` · ${percentOf(p.tokens, total)}`}
          </span>
        </div>
      ))}
      {note && <p className="pt-1 text-[11px] leading-4 text-mu">{note}</p>}
    </div>
  )
}

/** What the next request would carry right now, part by part, with a switch
 *  on each part the reader chose. This is the receipt that used to sit in the
 *  context meter popover; it lives here now, next to the frozen receipt for
 *  the last reply. Returns no rows when there is no chat to measure. */
function nextReceiptRows(snap: ReturnType<typeof useS.getState>, chatId: string): ReceiptRow[] {
  const chat = snap.chats.find((c) => c.id === chatId)
  if (!chat) return []
  const overhead = requestOverhead(
    { tools: snap.tools, skills: snap.skills },
    {
      charsPerToken: snap.widgetPrefs?.charsPerToken ? Math.min(10, Math.max(1, Number(snap.widgetPrefs.charsPerToken) || 4)) : 4,
      toolsOn: featOn(snap, 'tools') && normToolMode(snap.toolMode) !== 'off',
      skillsOn: featOn(snap, 'skills'),
      provider: ((snap.sel?.k === 'ep' ? snap.eps.find((e) => e.id === snap.sel!.id)?.type : undefined) ?? snap.eps.find((e) => e.on)?.type ?? 'openai') as Ep['type'],
    },
  )
  const cpt = Math.min(10, Math.max(1, Number(snap.widgetPrefs?.charsPerToken) || 4))
  const limit = Math.max(1000, Math.floor(Number(snap.widgetPrefs?.contextLimit) || 128000))
  const skip = chat.receiptSkip ?? []
  const global = snap.globalPrompt
  const qPrompt = (global?.qualities?.length ?? 0) ? qualityPrompt(global.qualities) : ''
  const sysLen = [dateContext(), (global?.on ? global.text : ''), qPrompt].filter(Boolean).join('\n\n')
  const effectiveMsgs = withCompaction(chat.msgs ?? [], skip.includes('compaction') ? undefined : chat.compact)
  const docsChars = effectiveMsgs.reduce((n, x) => n + (x.att ?? []).reduce((a, at) => a + (at.text?.length ?? 0), 0), 0)
  const histChars = effectiveMsgs.reduce((n, x) => n + (x.full || x.t || '').length, 0)
  const used = estimateHistoryTokens(withCompaction(chat.msgs ?? [], chat.compact), sysLen, cpt) + overhead.skillTokens + overhead.toolDefTokens
  const pin = pinnedContextFor(chat, snap.prefs, limit, cpt)
  const memOn = memoryEnabledFor(snap.memoryPrefs, featOn(snap, 'memory'), chat.temporary === true) && !skip.includes('memory')
  const draft = snap.draft ?? ''
  const selectedMemories = memOn && snap.memories.length
    ? (snap.memoryPrefs.recall === 'holistic' ? snap.memories : rankMemories(snap.memories, draft, snap.memoryPrefs.recall))
    : []
  const memoryChars = memOn ? memoryPolicyText(snap.memoryPrefs, { count: snap.memories.length, temporary: chat.temporary === true }).length + selectedMemories.reduce((n, m) => n + m.text.length + m.category.length + 4, 0) : 0
  const proj = chat.project ? snap.projects.find((x) => x.id === chat.project) : undefined
  const projectChars = proj ? (proj.context ?? []).reduce((n, f) => n + f.text.length, 0) : 0
  const toolsOn = featOn(snap, 'tools') && normToolMode(snap.toolMode) !== 'off'
  const recallChars = toolsOn ? recallCatalogue(effectiveMsgs, {}).length : 0
  return buildReceipt({
    charsPerToken: cpt,
    excluded: skip,
    trimmedTokens: Math.max(0, used - limit),
    segments: [
      { id: 'system', label: 'System prompt', why: 'Global prompt, qualities and date. A chat or playlist prompt can add more.', chars: sysLen.length },
      { id: 'skills', label: 'Skills', why: 'Catalogue of enabled skills.', tokens: overhead.skillTokens, excludable: true },
      { id: 'tools', label: 'Tool definitions', why: `${overhead.toolCount} tools offered every round.`, tokens: overhead.toolDefTokens, excludable: true },
      { id: 'pinned', label: 'Pinned reply', why: 'The reply you pinned in this chat.', tokens: pin?.tokens ?? 0, excludable: true },
      { id: 'memory', label: 'Memories', why: selectedMemories.length ? `${selectedMemories.length} stored memor${selectedMemories.length === 1 ? 'y' : 'ies'} matched to your draft.` : 'No stored memories matched your draft.', chars: memoryChars, excludable: true },
      { id: 'project', label: 'Project files', why: proj ? `Context files from the project ${proj.name}.` : 'Files attached to the project of this chat.', chars: projectChars, excludable: true },
      { id: 'compaction', label: 'Compaction handoff', why: 'Memo replacing the older messages it covers.', tokens: chat.compact?.tokens ?? 0, excludable: true },
      { id: 'recall', label: 'Earlier tool results list', why: 'Earlier tool calls the model can pull back.', chars: recallChars, excludable: true },
      { id: 'history', label: 'Conversation', why: 'Earlier messages, after any compaction or trim.', chars: Math.max(0, histChars - docsChars) },
      { id: 'docs', label: 'Attached files', why: 'Text from files attached in earlier messages.', chars: docsChars },
      { id: 'prompt', label: 'Your draft', why: 'The message in the composer right now.', chars: draft.length },
    ],
  })
}

/** One receipt row. `interactive` rows carry the on/off switch for the next
 *  send; frozen rows from the last reply are read only. */
function ReceiptRowView({ r, chatId, skip, interactive }: { r: ReceiptRow; chatId?: string; skip?: readonly string[]; interactive?: boolean }) {
  return (
    <li className={cx('flex items-start gap-2 text-xs', interactive && r.excluded && 'opacity-50')}>
      <span className="min-w-0 flex-1">
        <span className={cx('font-medium', interactive && r.excluded && 'line-through')}>{r.label}</span>
        <span className="block text-mu">{r.excluded ? (interactive ? 'Left out of the next send only. ' : 'Left out of that send. ') : ''}{r.why}</span>
      </span>
      <span className="shrink-0 tabular-nums text-mu" title={`${fmtInt(r.tokens)} tokens`}>{r.id === 'trimmed' ? `-${compactTokens(r.tokens)}` : compactTokens(r.tokens)}</span>
      {interactive && r.excludable && chatId && (
        <button
          type="button"
          aria-pressed={r.excluded === true}
          aria-label={`${r.excluded ? 'Include' : 'Leave out for the next send'}: ${r.label}`}
          title={r.excluded ? 'Include this part in the next send' : 'Leave this part out of the next send only'}
          onClick={() => useS.getState().setReceiptSkip(chatId, toggleReceiptSkip(skip ?? [], r.id))}
          className={cx('shrink-0 rounded-md px-1.5 py-0.5 font-medium hover:bg-hov', r.excluded ? 'text-ac' : 'text-mu hover:text-tx')}
        >
          {r.excluded ? 'Off next' : 'On'}
        </button>
      )}
    </li>
  )
}

/** Token breakdown for one chat. Numbers are snapshotted when the dialog opens
 *  (it is opened from the context meter), so a reply streaming behind it does
 *  not recompute the whole chat once per token. */
export function TokenBreakdownDialog({ chatId, close }: { chatId: string; close: () => void }) {
  const [snap] = useState(() => {
    const s = useS.getState()
    return {
      receiptSkip: s.chats.find((c) => c.id === chatId)?.receiptSkip ?? [],
      chats: s.chats,
      eps: s.eps,
      skillStates: s.skills,
      tools: s.tools,
      toolsOn: featOn(s, 'tools') && normToolMode(s.toolMode) !== 'off',
      skillsOn: featOn(s, 'skills'),
      provider: (s.sel?.k === 'ep' ? s.eps.find((e) => e.id === s.sel!.id)?.type : undefined) ?? s.eps.find((e) => e.on)?.type ?? 'openai',
      charsPerToken: Math.min(10, Math.max(1, Number(s.widgetPrefs?.charsPerToken) || 4)),
      decimals: Math.min(8, Math.max(0, Number(s.widgetPrefs?.costDecimals ?? 4))),
    }
  })
  const liveSkip = useS((s) => s.chats.find((c) => c.id === chatId)?.receiptSkip)
  const [includeResearch, setIncludeResearch] = useState(false)
  const overhead = useMemo(
    () => requestOverhead({ tools: snap.tools, skills: snap.skillStates }, {
      charsPerToken: snap.charsPerToken, toolsOn: snap.toolsOn, skillsOn: snap.skillsOn, provider: snap.provider as Ep['type'],
    }),
    [snap],
  )
  const split = useMemo(
    () => tokenSplit({
      chats: snap.chats, eps: snap.eps, chatId, charsPerToken: snap.charsPerToken, includeResearch,
      skillTokens: overhead.skillTokens, toolDefTokens: overhead.toolDefTokens,
    }),
    [snap, chatId, includeResearch, overhead],
  )
  const title = snap.chats.find((c) => c.id === chatId)?.title || 'This chat'
  const frozenReceipt = [...(snap.chats.find((c) => c.id === chatId)?.msgs ?? [])].reverse().find((m) => m.receipt?.length)?.receipt
  const nextReceipt = useMemo(() => {
    const base = nextReceiptRows(useS.getState(), chatId)
    const off = new Set(liveSkip ?? snap.receiptSkip ?? [])
    return base.map((r) => (r.excludable ? { ...r, excluded: off.has(r.id) || undefined } : r))
  }, [snap, chatId, liveSkip])
  const averages = split.averages
  const cost = averages.cost == null ? '—' : `${averages.estimatedCost ? '≈ ' : ''}${money(averages.cost, snap.decimals)}`
  const research = split.researchCalls > 0
  const inputParts = split.parts.filter((p) => p.kind === 'input')
  const outputParts = split.parts.filter((p) => p.kind === 'output')
  const max = Math.max(split.totals.input, split.totals.output, 1)
  return (
    <Dialog title="Token breakdown" icon={Layers} sub={`${title} · tokens and per-reply averages`} close={close} width="xl" scroll>
      {!split.replies ? (
        <>
          <Surface>
            <p className="text-sm text-mu">
              {split.failed
                ? `${fmtInt(split.failed)} attempt${split.failed === 1 ? '' : 's'} failed and reported no usage, so there is nothing to break down.`
                : 'No reply has reported usage yet. The breakdown appears after the first answer.'}
            </p>
          </Surface>
          {nextReceipt.length > 0 && (
            <Surface className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <h4 className="text-sm font-medium">Next request</h4>
                <span className="text-xs tabular-nums text-mu">~{fmtInt(receiptTotal(nextReceipt))} tokens</span>
              </div>
              <p className="text-xs text-mu">What the next request would carry now. Switch a part off and it stays off for one send, then comes back.</p>
              <ul className="space-y-1">
                {nextReceipt.map((r) => <ReceiptRowView key={r.id} r={r} chatId={chatId} skip={liveSkip ?? snap.receiptSkip ?? []} interactive />)}
              </ul>
            </Surface>
          )}
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <StatTile label="Total" value={compactTokens(split.totals.tokens)} sub={tokensLabel(split.totals.tokens)} />
            <StatTile label="Input" value={compactTokens(split.totals.input)} sub={tokensLabel(split.totals.input)} />
            <StatTile label="Output" value={compactTokens(split.totals.output)} sub={tokensLabel(split.totals.output)} />
            <StatTile label="Cached input" value={split.cachedKnown ? percentOf(split.totals.cached, split.totals.input) : '—'}
              sub={split.cachedKnown ? tokensLabel(split.totals.cached) : 'none reported'} />
          </div>
          <Surface className="space-y-4">
            <div className="flex items-baseline justify-between gap-2">
              <h4 className="text-sm font-medium">Input and output, part by part</h4>
              <span className="text-xs text-mu">share of each side</span>
            </div>
            <div className="space-y-4">
              <BarRow title="Input" total={split.totals.input} parts={inputParts} max={max} />
              <BarRow title="Output" total={split.totals.output} parts={outputParts} max={max} />
            </div>
            <div className="space-y-5 border-t border-bor pt-4">
              <Legend title="Input" total={split.totals.input} parts={inputParts}
                note={`Your message and the system text are prompt words; ${overhead.toolCount} tool definition${overhead.toolCount === 1 ? '' : 's'} travel with every request and are not part of it.`} />
              <Legend title="Output" total={split.totals.output} parts={outputParts}
                note="Hidden output is billed but never shown: reasoning and tool-call arguments." />
            </div>
          </Surface>
          {frozenReceipt && (
            <Surface className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <h4 className="text-sm font-medium">Receipt for the last reply</h4>
                <span className="text-xs text-mu">what that request was made of</span>
              </div>
              <ul className="space-y-1">
                {frozenReceipt.map((r) => <ReceiptRowView key={r.id} r={r} />)}
              </ul>
            </Surface>
          )}
          {nextReceipt.length > 0 && (
            <Surface className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <h4 className="text-sm font-medium">Next request</h4>
                <span className="text-xs tabular-nums text-mu">~{fmtInt(receiptTotal(nextReceipt))} tokens</span>
              </div>
              <p className="text-xs text-mu">What the next request would carry now. Switch a part off and it stays off for one send, then comes back.</p>
              <ul className="space-y-1">
                {nextReceipt.map((r) => <ReceiptRowView key={r.id} r={r} chatId={chatId} skip={liveSkip ?? snap.receiptSkip ?? []} interactive />)}
              </ul>
            </Surface>
          )}
          <Surface className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h4 className="text-sm font-medium">Average per reply</h4>
                <p className="text-xs text-mu">
                  {repliesLabel(split.replies)}
                  {research && (includeResearch
                    ? ` · includes ${callsLabel(split.researchCalls)} of deep research (${tokensLabel(split.researchTokens)})`
                    : ` · leaves out ${callsLabel(split.researchCalls)} of deep research (${tokensLabel(split.researchTokens)})`)}
                </p>
              </div>
              {research && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-mu">Include deep research</span>
                  <Toggle on={includeResearch} set={setIncludeResearch} label="Include deep-research helper calls in the averages" />
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <StatTile label="Tokens" value={compactTokens(averages.tokens)} />
              <StatTile label="Input" value={compactTokens(averages.input)} />
              <StatTile label="Output" value={compactTokens(averages.output)} />
              <StatTile label="Cached" value={averages.cachedShare == null ? '—' : percentOf(averages.cached, averages.input)}
                sub={averages.cachedShare == null ? 'none reported' : undefined} />
              <StatTile label="Cost" value={cost} />
            </div>
          </Surface>
          <p className="text-[11px] leading-4 text-mu">
            {split.estimated
              ? 'The provider reported no usage for these replies, so the split is estimated from the text that was sent.'
              : 'Provider-reported tokens, split by what each request sent and returned.'}
          </p>
        </>
      )}
    </Dialog>
  )
}
