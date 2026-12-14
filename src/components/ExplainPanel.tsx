import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Lightbulb, RotateCcw, Square, X } from 'lucide-react'
import { useS, type ExplainState } from '../store'
import { Btn, cx } from './ui'
import { Md } from './Md'

/* The explanation for one selection, in the right-side panel slot the
 * workspace and research panels use. The text streams in from
 * `explainSelection` in the store; this panel only reads. It keeps
 * itself scrolled to the newest line while text arrives and stops the
 * moment the reader scrolls away, the same rule the research panel
 * follows while its report streams. */
export function ExplainPanel({ state, onClose }: { state: ExplainState; onClose: () => void }) {
  const explainSelection = useS((s) => s.explainSelection)
  const stopExplain = useS((s) => s.stopExplain)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const pinned = useRef(true)
  const onScroll = () => {
    const el = scrollRef.current
    if (!el) return
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
  }
  useEffect(() => {
    if (!pinned.current) return
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [state.text])
  const [copied, setCopied] = useState(false)
  const copyText = () => {
    void navigator.clipboard?.writeText(state.text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200) }).catch(() => {})
  }
  const running = state.status === 'running'
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-bor px-3 py-2">
        <Lightbulb size={15} className="shrink-0 text-ac" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium" title={state.selected}>Explain</span>
        {state.model && <span className="max-w-32 truncate text-xs text-mu" title={state.model}>{state.model}</span>}
        {!running && state.selected && (
          <Btn sm icon={RotateCcw} title="Explain again" onClick={() => explainSelection(state.selected, state.fullText)} />
        )}
        {running && (
          <Btn sm icon={Square} title="Stop the explanation" onClick={() => stopExplain()} />
        )}
        {!!state.text && (
          <Btn sm icon={copied ? Check : Copy} title="Copy the explanation" onClick={copyText} />
        )}
        <Btn sm icon={X} title="Close explain panel" onClick={onClose} />
      </div>
      <div className="border-b border-bor px-3 py-2">
        <p className="text-[11px] font-medium uppercase tracking-wide text-mu">Selected text</p>
        <p className={cx('mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-tx')}>{state.selected}</p>
      </div>
      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-4 py-3" aria-live="polite">
        {state.status === 'error' ? (
          <div className="space-y-3 rounded-xl border border-er/30 bg-er/10 p-4">
            <p className="text-sm text-er">{state.error || 'The explanation failed.'}</p>
            <Btn icon={RotateCcw} onClick={() => explainSelection(state.selected, state.fullText)}>Try again</Btn>
          </div>
        ) : state.text ? (
          <article className="leading-7"><Md t={state.text} live={running} /></article>
        ) : (
          <p className="text-sm text-mu" role="status">Writing the explanation…</p>
        )}
      </div>
    </div>
  )
}
