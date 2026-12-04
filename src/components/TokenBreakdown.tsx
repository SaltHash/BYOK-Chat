import { useMemo, useState } from 'react'
import { Layers } from 'lucide-react'
import { useS } from '../store'
import { tokenSplit, type PartBar } from '../tokenParts'
import { compactTokens, fmtInt, money, percentOf } from '../usageStats'
import { Dialog, StatTile, Surface, Toggle } from './ui'

const tokensLabel = (n: number) => `${fmtInt(n)} token${Math.round(n) === 1 ? '' : 's'}`
const repliesLabel = (n: number) => `${fmtInt(n)} repl${Math.round(n) === 1 ? 'y' : 'ies'}`
const callsLabel = (n: number) => `${fmtInt(n)} call${Math.round(n) === 1 ? '' : 's'}`

/** One group of bars (input or output), each bar sized against the largest
 *  part in its group. The bright stretch of an input bar is the part of that
 *  category the provider reported as cached, drawn over the dim full bar. */
function PartSection({ title, total, parts, cachedKnown, note }: {
  title: string
  total: number
  parts: PartBar[]
  cachedKnown: boolean
  note?: string
}) {
  const max = Math.max(...parts.map((p) => p.tokens), 1)
  return (
    <Surface className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-sm font-medium">{title}</h4>
        <span className="text-xs tabular-nums text-mu" title={tokensLabel(total)}>{compactTokens(total)} tokens</span>
      </div>
      <div className="space-y-2">
        {parts.map((p) => {
          const cached = p.tokens > 0 ? p.cached / p.tokens * 100 : 0
          return (
            <div key={p.id} className="space-y-1" title={p.cached > 0 ? `${p.note} ${fmtInt(p.cached)} of these tokens were cached.` : p.note}>
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="min-w-0 truncate">{p.label}</span>
                <span className="shrink-0 tabular-nums text-mu">
                  <span className="font-medium text-tx">{compactTokens(p.tokens)}</span>
                  {p.tokens > 0 && ` · ${percentOf(p.tokens, total)}`}
                  {p.cached > 0 && ` · ${percentOf(p.cached, p.tokens)} cached`}
                </span>
              </div>
              <div className="relative h-2 overflow-hidden rounded-full bg-hov" aria-hidden="true">
                <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${p.tokens / max * 100}%`, background: p.color }} />
                {cached > 0 && <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${p.cached / max * 100}%`, background: 'var(--tx)', opacity: 0.3 }} />}
              </div>
            </div>
          )
        })}
      </div>
      {cachedKnown && (
        <p className="flex items-center gap-1.5 text-[11px] text-mu">
          <span aria-hidden="true" className="size-1.5 rounded-sm bg-tx" />
          Bright part: cached input
        </p>
      )}
      {note && <p className="text-[11px] leading-4 text-mu">{note}</p>}
    </Surface>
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
      charsPerToken: Math.min(10, Math.max(1, Number(s.widgetPrefs?.charsPerToken) || 4)),
      decimals: Math.min(8, Math.max(0, Number(s.widgetPrefs?.costDecimals ?? 4))),
    }
  })
  const [includeResearch, setIncludeResearch] = useState(false)
  const split = useMemo(
    () => tokenSplit({ chats: snap.chats, eps: snap.eps, chatId, charsPerToken: snap.charsPerToken, includeResearch }),
    [snap, chatId, includeResearch],
  )
  const title = snap.chats.find((c) => c.id === chatId)?.title || 'This chat'
  const averages = split.averages
  const cost = averages.cost == null ? '—' : `${averages.estimatedCost ? '≈ ' : ''}${money(averages.cost, snap.decimals)}`
  const research = split.researchCalls > 0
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
          <PartSection title="Input" total={split.totals.input} parts={split.parts.filter((p) => p.kind === 'input')} cachedKnown={split.cachedKnown} />
          <PartSection title="Output" total={split.totals.output} parts={split.parts.filter((p) => p.kind === 'output')} cachedKnown={false}
            note="Hidden output is billed but never shown: reasoning and tool-call arguments." />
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
