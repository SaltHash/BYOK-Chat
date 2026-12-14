import { useState } from 'react'
import { ArrowUp, Check, ListChecks, LockKeyhole, Pencil, Play, Square, Trash2, X } from 'lucide-react'
import { useS } from '../store'
import { decideToolApproval, useApprovals } from '../toolApprovals'
import { useQuestions } from '../questions'
import { toolLabel } from '../toolLabels'
import { cx } from './ui'

/* The secondary accent, used for everything that is waiting on the reader.
 * Waiting is not an error, so this section never takes the error colour:
 * the heading, its marks and its borders all carry var(--ac2). */
export const AC2 = 'var(--ac2)'
const ac2Border = { borderColor: 'color-mix(in srgb, var(--ac2) 45%, transparent)' } as const
const ac2Soft = { background: 'color-mix(in srgb, var(--ac2) 12%, transparent)' } as const

const clip = (text: string, n = 90): string => {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
  return clean.length > n ? `${clean.slice(0, n)}…` : clean || '(empty message)'
}

const openChat = (chatId: string) => useS.getState().patch({ chat: chatId, activeProject: '' })

const smallBtn =
  'inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium transition-colors hover:bg-hov focus-visible:outline-none focus-visible:ring-2'

/** Action rows for the sidebar Needs you section: decide approvals and
 *  questions without leaving the current chat, stop a background reply, and
 *  see which chats have messages queued. Chat rows themselves stay in the
 *  sidebar list above; this tray only carries the actions. */
export function NeedsYouTray() {
  const approvals = useApprovals((s) => s.queue)
  const questions = useQuestions((s) => s.queue)
  const chats = useS((s) => s.chats)
  const activeId = useS((s) => s.chat)
  const busyChats = useS((s) => s.busyChats)
  const queued = useS((s) => s.queued)
  const alwaysAllowForChat = useS((s) => s.alwaysAllowToolForChat)
  const stop = useS((s) => s.stop)
  const titleOf = (id: string) => chats.find((c) => c.id === id)?.title ?? 'Chat'
  const blockedIds = new Set([...approvals.map((a) => a.chatId), ...questions.map((q) => q.chatId)])
  const runningElsewhere = Object.keys(busyChats ?? {}).filter((id) => id !== activeId && !blockedIds.has(id) && chats.some((c) => c.id === id))
  const queuedElsewhere = Object.entries(queued ?? {}).filter(([id, q]) => q.length > 0 && id !== activeId && chats.some((c) => c.id === id))
  if (!approvals.length && !questions.length && !runningElsewhere.length && !queuedElsewhere.length) return null
  return (
    <div className="space-y-1 px-1 pb-1">
      {approvals.map((a) => (
        <div key={a.id} className="rounded-lg border bg-surf px-2.5 py-2" style={ac2Border} role="group" aria-label={`Approval needed in ${titleOf(a.chatId)}`}>
          <div className="flex items-start gap-1.5 text-xs">
            <LockKeyhole size={13} className="mt-0.5 shrink-0" style={{ color: AC2 }} aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="font-medium">{toolLabel(a.name)}</span>
              <span className="text-mu"> in {titleOf(a.chatId)}</span>
              <span className="mt-0.5 block text-mu">Paused. The tool has not run yet.</span>
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            <button type="button" className={cx(smallBtn, 'bg-hov hover:bg-hov')} style={{ color: AC2 }} onClick={() => decideToolApproval(a.id, true)}>
              <Check size={12} aria-hidden="true" />Allow once
            </button>
            <button type="button" className={smallBtn} style={{ color: AC2 }} onClick={() => { alwaysAllowForChat(a.chatId, a.name); decideToolApproval(a.id, true) }}>
              Allow for this chat
            </button>
            <button type="button" className={smallBtn + ' text-mu hover:text-tx'} onClick={() => decideToolApproval(a.id, false)}>
              <X size={12} aria-hidden="true" />Deny
            </button>
            <button type="button" className={smallBtn + ' text-mu hover:text-tx'} onClick={() => openChat(a.chatId)}>Open</button>
          </div>
        </div>
      ))}
      {questions.map((q) => (
        <div key={q.id} className="rounded-lg border bg-surf px-2.5 py-2" style={ac2Border} role="group" aria-label={`Question waiting in ${titleOf(q.chatId)}`}>
          <div className="flex items-start gap-1.5 text-xs">
            <ListChecks size={13} className="mt-0.5 shrink-0" style={{ color: AC2 }} aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="font-medium">Question</span>
              <span className="text-mu"> in {titleOf(q.chatId)}</span>
              <span className="mt-0.5 block text-mu">{clip(q.question)}</span>
            </span>
          </div>
          <div className="mt-1.5">
            <button type="button" className={smallBtn} style={{ color: AC2 }} onClick={() => openChat(q.chatId)}>Open to answer</button>
          </div>
        </div>
      ))}
      {runningElsewhere.map((id) => (
        <div key={`run-${id}`} className="flex items-center gap-1.5 rounded-lg border bg-surf px-2.5 py-1.5 text-xs" style={ac2Border}>
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium">{titleOf(id)}</span> <span className="text-mu">is replying</span>
          </span>
          <button
            type="button"
            className={smallBtn + ' text-mu hover:text-tx'}
            aria-label={`Stop the reply in ${titleOf(id)}`}
            onClick={() => { openChat(id); stop() }}
          >
            <Square size={11} aria-hidden="true" />Stop
          </button>
          <button type="button" className={smallBtn} style={{ color: AC2 }} onClick={() => openChat(id)}>Open</button>
        </div>
      ))}
      {queuedElsewhere.map(([id, q]) => (
        <div key={`queue-${id}`} className="flex items-center gap-1.5 rounded-lg border bg-surf px-2.5 py-1.5 text-xs" style={ac2Border}>
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium">{titleOf(id)}</span> <span className="text-mu">{q.length} queued</span>
          </span>
          <button type="button" className={smallBtn} style={{ color: AC2 }} onClick={() => openChat(id)}>Open</button>
        </div>
      ))}
    </div>
  )
}

const NO_QUEUE: never[] = []

/** The queued messages for the open chat, shown above the composer while a
 *  reply runs. Each one can be edited, moved, removed, or sent now by
 *  stopping the current reply. */
export function QueueEditor({ chatId }: { chatId: string }) {
  const queued = useS((s) => s.queued?.[chatId] ?? NO_QUEUE)
  const queueMove = useS((s) => s.queueMove)
  const queueRemove = useS((s) => s.queueRemove)
  const queueEdit = useS((s) => s.queueEdit)
  const queueSendNow = useS((s) => s.queueSendNow)
  const [editing, setEditing] = useState<number | null>(null)
  const [draft, setDraft] = useState('')
  if (!queued.length) return null
  const startEdit = (index: number, v: string) => { setEditing(index); setDraft(v) }
  const saveEdit = (index: number) => {
    if (draft.trim()) queueEdit(chatId, index, draft)
    setEditing(null)
  }
  return (
    <section aria-label="Queued messages" className="mb-2 rounded-xl border bg-surf p-2.5" style={ac2Border}>
      <div className="flex items-center gap-1.5 px-0.5 pb-1.5 text-xs font-medium" style={{ color: AC2 }}>
        <ListChecks size={13} aria-hidden="true" />
        <span>Queued for this reply</span>
        <span className="rounded-full px-1.5 py-0.5 tabular-nums" style={ac2Soft}>{queued.length}</span>
        <span className="ml-auto font-normal text-mu">Send now stops the current reply</span>
      </div>
      <ol className="space-y-1">
        {queued.map((item, i) => (
          <li key={i} className="rounded-lg bg-bg px-2 py-1.5 text-xs">
            {editing === i ? (
              <span className="flex items-start gap-1.5">
                <textarea
                  autoFocus
                  aria-label={`Edit queued message ${i + 1}`}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.shiftKey) { e.preventDefault(); saveEdit(i) }
                    if (e.key === 'Escape') setEditing(null)
                  }}
                  rows={2}
                  className="min-w-0 flex-1 resize-y rounded-md bg-surf px-2 py-1 text-sm outline-none ring-1 ring-bor focus:ring-ac"
                />
                <button type="button" className={smallBtn + ' bg-hov'} style={{ color: AC2 }} onClick={() => saveEdit(i)}>Save</button>
                <button type="button" className={smallBtn + ' text-mu hover:text-tx'} onClick={() => setEditing(null)}>Cancel</button>
              </span>
            ) : (
              <span className="flex items-center gap-1">
                <span className="min-w-0 flex-1">
                  <span className="mr-1 tabular-nums text-mu">{i + 1}.</span>
                  {clip(item.v, 140)}{item.att.length ? <span className="text-mu"> · {item.att.length} file{item.att.length === 1 ? '' : 's'}</span> : null}
                </span>
                <button type="button" className={smallBtn} style={{ color: AC2 }} title="Send now: stop this reply and send this message" onClick={() => queueSendNow(chatId, i)}>
                  <Play size={11} aria-hidden="true" />Send now
                </button>
                <button type="button" className={smallBtn + ' text-mu hover:text-tx'} disabled={i === 0} aria-label={`Move queued message ${i + 1} up`} title="Move up" onClick={() => queueMove(chatId, i, -1)}>
                  <ArrowUp size={12} aria-hidden="true" />
                </button>
                <button type="button" className={smallBtn + ' text-mu hover:text-tx'} disabled={i === queued.length - 1} aria-label={`Move queued message ${i + 1} down`} title="Move down" onClick={() => queueMove(chatId, i, 1)}>
                  <ArrowUp size={12} className="rotate-180" aria-hidden="true" />
                </button>
                <button type="button" className={smallBtn + ' text-mu hover:text-tx'} aria-label={`Edit queued message ${i + 1}`} title="Edit" onClick={() => startEdit(i, item.v)}>
                  <Pencil size={12} aria-hidden="true" />
                </button>
                <button type="button" className={smallBtn + ' text-mu hover:text-tx'} aria-label={`Remove queued message ${i + 1}`} title="Remove" onClick={() => queueRemove(chatId, i)}>
                  <Trash2 size={12} aria-hidden="true" />
                </button>
              </span>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}
