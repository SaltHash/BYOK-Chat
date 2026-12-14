import { useMemo, useState } from 'react'
import { Layers } from 'lucide-react'
import { useS, featOn, type Ep } from '../store'
import { requestOverhead } from '../chatPlan'
import { normToolMode } from '../toolApprovals'
import { tokenSplit, type PartBar } from '../tokenParts'
import { compactTokens, fmtInt, money, percentOf } from '../usageStats'
import { Dialog, StatTile, Surface, Toggle } from './ui'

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

/** Token breakdown for one chat. Numbers are snapshotted when the dialog opens
 *  (it is opened from the context meter), so a reply streaming behind it does
 *  not recompute the whole chat once per token. */
export function TokenBreakdownDialog({ chatId, close }: { chatId: string; close: () => void }) {
  const [snap] = useState(() => {
    const s = useS.getState()
    return {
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
  const averages = split.averages
  const cost = averages.cost == null ? '—' : `${averages.estimatedCost ? '≈ ' : ''}${money(averages.cost, snap.decimals)}`
  const research = split.researchCalls > 0
  const inputParts = split.parts.filter((p) => p.kind === 'input')
  const outputParts = split.parts.filter((p) => p.kind === 'output')
  const max = Math.max(split.totals.input, split.totals.output, 1)
  return (
    <Dialog title="Token breakdown" icon={Layers} sub={`${title} · tokens and per-reply averages`} close={close} width="xl" scroll>
      {!split.replies ? (
        <Surface>
          <p className="text-sm text-mu">
            {split.failed
              ? `${fmtInt(split.failed)} attempt${split.failed === 1 ? '' : 's'} failed and reported no usage, so there is nothing to break down.`
              : 'No reply has reported usage yet. The breakdown appears after the first answer.'}
          </p>
        </Surface>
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
                {frozenReceipt.map((r) => (
                  <li key={r.id} className="flex items-start gap-2 text-xs">
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{r.label}</span>
                      <span className="block text-mu">{r.excluded ? 'Left out of that send. ' : ''}{r.why}</span>
                    </span>
                    <span className="shrink-0 tabular-nums text-mu" title={`${fmtInt(r.tokens)} tokens`}>{r.id === 'trimmed' ? `-${compactTokens(r.tokens)}` : compactTokens(r.tokens)}</span>
                  </li>
                ))}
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
