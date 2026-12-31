import { lazy, memo, Suspense, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { Check, Copy, GitBranch, Pencil, Trash2, Undo2 } from 'lucide-react'
import { useS, featOn, type Msg } from '../store'
import { tokenizeMentions, isPill } from '../mentions'
import { MentionChip, SentMentionBanner, SentQuoteBanner } from './Mention'
import { splitQuotedReply } from '../quote'
import { Area, Btn, cx } from './ui'
import { PathSwitch } from './PathSwitch'
import { loadChunkOr } from '../chunkLoad'
import type { CiteMap } from './Rich'

type RichProps = { t: string; bare?: boolean; cites?: CiteMap; blocks?: boolean; live?: boolean; fade?: number; fadeFrom?: number; fadeTail?: number }

/** If the renderer's chunk cannot be fetched (a deploy replaced the old
 *  hashed file while this tab stayed open, or the connection dropped twice),
 *  the reply still has to be readable. Degrading to plain text keeps the chat
 *  on screen; letting the rejected import escape would hit the nearest error
 *  boundary and replace the whole conversation with an error page. */
const PlainRich = memo(({ t }: RichProps) => <p className="whitespace-pre-wrap">{t}</p>)

// The full renderer (tables, math, highlighting) loads on first use to keep the
// first paint light. A tab left open across a deploy holds an older shell whose
// chunk names no longer exist, so the load recovers instead of 404ing.
const Rich = lazy(() => loadChunkOr<{ default: ComponentType<RichProps> }>(() => import('./Rich'), { default: PlainRich }))

export function Md({ t, bare = false, cites, blocks = false, live = false, fade = 0, fadeFrom, fadeTail }: { t: string; bare?: boolean; cites?: CiteMap; blocks?: boolean; live?: boolean; fade?: number; fadeFrom?: number; fadeTail?: number }) {
  return (
    <Suspense fallback={<p className="whitespace-pre-wrap">{t}</p>}>
      <Rich t={t} bare={bare} cites={cites} blocks={blocks} live={live} fade={fade} fadeFrom={fadeFrom} fadeTail={fadeTail} />
    </Suspense>
  )
}

export function UserText({ m, searchQuery, searchOpen }: { m: Msg; searchQuery?: string; searchOpen?: boolean }) {
  const edit = useS((s) => s.editMsg)
  const revertSend = useS((s) => s.prefs.revertSend === true)
  const alwaysShowActions = useS((s) => s.prefs.alwaysShowActions)
  const userMarkdown = useS((s) => s.prefs.userMarkdown !== false)
  const revertHere = useS((s) => s.revert?.mid === m.id)
  const branch = useS((s) => s.branch)
  const cmds = useS((s) => s.cmds)
  const features = useS((s) => s.features)
  const [ed, setEd] = useState(false)
  const [v, setV] = useState(m.t)
  const [copied, setCopied] = useState(false)
  const quoted = useMemo(() => splitQuotedReply(m.t), [m.t])
  const messageText = quoted?.body ?? m.t
  const segs = useMemo(() => tokenizeMentions(messageText, { cmds, commandsOn: featOn({ features }, 'commands') }), [messageText, cmds, features])
  // A search or deep-research turn is remembered on the message itself rather
  // than being read back out of its wording.
  const sentBanner = m.intent ?? null
  const cmdMsg = segs[0]?.kind === 'mention' && segs[0].m.kind === 'command'
  const hasMention = segs.some((s) => s.kind === 'mention')
  const contentRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = contentRef.current
    if (!el) return
    const marks = Array.from(el.querySelectorAll('.search-highlight'))
    for (const mark of marks) {
      const parent = mark.parentNode
      if (!parent) continue
      parent.insertBefore(document.createTextNode(mark.textContent ?? ''), mark)
      parent.removeChild(mark)
      parent.normalize()
    }
    const q = searchQuery?.trim()
    if (!searchOpen || !q) return
    const regex = new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi')
    const walk = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent ?? ''
        if (regex.test(text)) {
          regex.lastIndex = 0
          const parts = text.split(regex)
          const frag = document.createDocumentFragment()
          for (let i = 0; i < parts.length; i++) {
            if (i % 2 === 1) {
              const mark = document.createElement('mark')
              mark.className = 'search-highlight'
              mark.textContent = parts[i]
              frag.appendChild(mark)
            } else {
              frag.appendChild(document.createTextNode(parts[i]))
            }
          }
          node.parentNode?.replaceChild(frag, node)
        }
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const tag = (node as Element).tagName.toLowerCase()
        if (tag === 'script' || tag === 'style' || tag === 'svg') return
        const children = Array.from(node.childNodes)
        for (const child of children) walk(child)
      }
    }
    walk(el)
  }, [searchQuery, searchOpen, m.t, messageText, segs, sentBanner])
  if (ed)
    return (
      <div className="space-y-2">
        <Area autoFocus rows={3} value={v} set={setV} aria-label="Edit this message" />
        <p className="text-xs text-mu">Saving resends this message. The wording and replies you have now stay reachable as another path.</p>
        <div className="flex justify-end gap-2">
          <Btn v="soft" onClick={() => { setV(m.t); setEd(false) }}>Cancel</Btn>
          <Btn v="solid" icon={Check} onClick={() => { if (edit(m.id, v)) setEd(false) }}>Save and resend</Btn>
        </div>
      </div>
    )
  return (
    <div className="user-msg-wrap group/u flex flex-col items-end gap-1">
      <div className={cx('user-msg-card max-w-full overflow-clip rounded-[1.25rem] rounded-br-md border shadow-sm', cmdMsg ? 'min-w-40 border-ac/40 bg-ac/5' : 'border-bor/60 bg-[color-mix(in_srgb,var(--surf)_90%,var(--ac))]')}>
        {quoted && <SentQuoteBanner text={quoted.quote} />}
        {sentBanner && <SentMentionBanner kind={sentBanner} />}
        {(messageText || sentBanner) && (
          <div ref={contentRef} className={cx('user-msg-body', (!userMarkdown || (hasMention && !sentBanner)) && 'whitespace-pre-wrap')} style={{ padding: 'calc(var(--ui-composer-pad) - 2px) calc(var(--ui-composer-pad) + 4px)' }}>
            {sentBanner
              ? userMarkdown ? <Md t={messageText} /> : messageText
              : hasMention
                ? segs.map((sg, i) => sg.kind === 'text'
                  ? <span key={i}>{sg.text}</span>
                  : isPill(sg.m)
                    ? <MentionChip key={i} m={sg.m} cmds={cmds} />
                    : <span key={i}>{sg.m.label}</span>)
                : userMarkdown ? <Md t={messageText} /> : messageText}
          </div>
        )}
      </div>
      <span role="group" aria-label="Message actions" className={cx('user-msg-actions message-actions flex shrink-0 flex-wrap gap-0.5 transition-opacity', !alwaysShowActions && 'auto-hide')}>
        <Btn sm icon={copied ? Check : Copy} title="Copy" onClick={() => { void navigator.clipboard?.writeText(m.t).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200) }).catch(() => {}) }} />
        <PathSwitch anchor={m.id} />
        <Btn sm icon={GitBranch} title="Start a new path from here — this thread stays reachable from the path arrows" onClick={() => branch(m.id)} />
        {revertSend
          ? <Btn sm icon={Undo2} className={cx(revertHere && 'text-ac')} title={revertHere ? 'Cancel revert' : 'Revert to this message — send it again to remove everything after it'} onClick={() => (revertHere ? useS.getState().cancelRevert() : useS.getState().armRevert(m.id))} />
          : <Btn sm icon={Pencil} title="Edit message" onClick={() => setEd(true)} />}
        <Btn sm icon={Trash2} title="Delete message" onClick={() => useS.getState().delMsg(m.id)} />
      </span>
    </div>
  )
}
