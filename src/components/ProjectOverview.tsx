import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Folder, Pencil, FileText, MessageSquare, Archive, Trash2, X, CalendarDays, Files, Sparkles, GitBranch, Check } from 'lucide-react'
import { useS, type Chat, type Project, type ProjectFile } from '../store'
import { useShiftHeld } from '../hooks'
import { branchPoints } from '../conversationTree'
import { sortChatsByActivity } from '../projects'
import { Btn, Confirm, cx } from './ui'
import { Composer } from './Composer'
import { NewChatButton } from './NewChatButton'
import { ProjectModal } from './ProjectModal'

function ContextRow({ f, onRemove }: { f: ProjectFile; onRemove: () => void }) {
  return (
    <li className="group flex items-center gap-2 rounded-lg bg-surf px-2.5 py-1.5 text-xs">
      <FileText size={14} className="shrink-0 text-mu" />
      <span className="min-w-0 flex-1 truncate">{f.name}</span>
      <span className="shrink-0 text-mu">{f.size}{f.text ? '' : ' · name only'}</span>
      <button title="Remove file" aria-label={`Remove ${f.name} from project context`} onClick={onRemove} className="grid size-6 shrink-0 place-items-center rounded-md text-mu hover:text-er"><X size={13} /></button>
    </li>
  )
}

const dayOf = (at: number) => (at ? new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '')

/** One chat in the project tree, with its branch paths nested underneath.
 *  Opening a branch also opens the chat and switches it to that path. */
function ChatTreeRow({ c, shift }: { c: Chat; shift: boolean }) {
  const points = useMemo(() => branchPoints(c), [c])
  const branches = points.reduce((n, bp) => n + bp.paths.length - 1, 0)
  const lastAt = c.msgs.reduce((m, x) => Math.max(m, x.at ?? 0), 0)
  const open = () => useS.getState().patch({ chat: c.id, activeProject: '' })
  return (
    <div className="rounded-lg">
      <div className="flex items-center rounded-lg text-sm hover:bg-surf">
        <button onClick={open} className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left">
          <MessageSquare size={15} className="shrink-0 text-mu" />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{c.title}</span>
            <span className="block text-xs text-mu">
              {c.msgs.length} msg{c.msgs.length === 1 ? '' : 's'}{c.pin ? ' · pinned' : ''}{lastAt ? ` · ${dayOf(lastAt)}` : ''}
            </span>
          </span>
          {branches > 0 && (
            <span title={`${branches} other branch${branches === 1 ? '' : 'es'}`} className="inline-flex shrink-0 items-center gap-1 rounded-full border border-bor px-1.5 py-0.5 text-[11px] text-mu">
              <GitBranch size={11} aria-hidden="true" />{branches}
            </span>
          )}
        </button>
        <button aria-label={shift ? `Permanently delete ${c.title}` : `Archive ${c.title}`} title={shift ? 'Delete chat permanently' : 'Archive chat (hold Shift to delete permanently)'} onClick={(e) => useS.getState().chatOp(c.id, e.shiftKey ? 'del' : 'archive')} className={cx('mr-1 grid size-7 shrink-0 place-items-center rounded-md text-mu', shift ? 'hover:text-er' : 'hover:text-tx')}>{shift ? <Trash2 size={14} /> : <Archive size={14} />}</button>
      </div>
      {points.length > 0 && (
        <div className="ml-5 border-l border-bor/70 pb-1.5 pl-3">
          {points.map((bp) => (
            <div key={bp.anchor || 'opening'} className="py-1">
              <div className="text-[11px] font-medium uppercase tracking-wider text-mu/85">{bp.anchor ? 'Branch paths' : 'Opening paths'}</div>
              <div className="mt-1 space-y-0.5">
                {bp.paths.map((p) => (
                  <button
                    key={p.ordinal}
                    type="button"
                    onClick={() => useS.getState().openBranch(c.id, bp.anchor, p.ordinal)}
                    disabled={p.active}
                    title={p.active ? 'This is the path the chat shows now' : 'Open this branch'}
                    className={cx('flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors', p.active ? 'bg-surf text-tx' : 'text-mu hover:bg-surf hover:text-tx')}
                  >
                    <span aria-hidden="true" className={cx('mt-[5px] size-1.5 shrink-0 rounded-full', p.active ? 'bg-ac' : 'bg-mu/50')} />
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-1">{p.head}</span>
                      <span className="mt-0.5 block text-[11px] text-mu">{p.count} message{p.count === 1 ? '' : 's'}{p.active ? ' · current path' : ''}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Project overview: fills the main area when a project is opened from the
 *  sidebar. The new chat composer sends into this project, chats and their
 *  branch paths read as one tree, organizer suggestions can be accepted in
 *  place, and context files stay one click away. */
export function ProjectOverview({ project, cfg }: { project: Project; cfg: (t: string) => void }) {
  const chats = useS(useShallow((st) => st.chats.filter((c) => c.project === project.id)))
  const suggestions = useS((st) => st.projectSuggestions)
  const organizeBusy = useS((st) => st.organizeBusy)
  const activitySort = useS((st) => st.prefs.projectActivitySort !== false)
  const shareOn = project.shareWorkspaces !== false
  const [editModal, setEditModal] = useState(false)
  const [confirmFile, setConfirmFile] = useState<ProjectFile | null>(null)
  const shift = useShiftHeld()
  const active = useMemo(() => sortChatsByActivity(chats.filter((c) => !c.archived), activitySort), [chats, activitySort])
  const pinned = active.filter((c) => c.pin)
  const recent = active.filter((c) => !c.pin && !c.temporary)
  const msgs = chats.reduce((n, c) => n + c.msgs.length, 0)
  const branches = active.reduce((n, c) => n + branchPoints(c).reduce((m, bp) => m + bp.paths.length - 1, 0), 0)
  const created = project.createdAt ? new Date(project.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : null
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl space-y-6 px-4 pb-8 pt-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-surf text-mu"><Folder size={22} /></span>
              <div className="min-w-0">
                <h2 className="truncate text-xl font-semibold">{project.name}</h2>
                <p className="text-sm text-mu">{chats.length} chat{chats.length === 1 ? '' : 's'} · {msgs} message{msgs === 1 ? '' : 's'}{branches > 0 ? ` · ${branches} branch${branches === 1 ? '' : 'es'}` : ''}{created ? <> · <CalendarDays size={12} className="inline" /> {created}</> : null}</p>
                {project.description
                  ? <p className="mt-1 max-w-prose text-sm leading-relaxed text-mu">{project.description}</p>
                  : <p className="mt-1 max-w-prose text-xs leading-relaxed text-mu">Add a description so new chats about this topic file here automatically.</p>}
                {/* Workspace-sharing indicator: the live state is always visible here, and the badge doubles as a shortcut to the control in the project editor. */}
                <button onClick={() => setEditModal(true)} className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-dashed border-bor px-2 py-0.5 text-xs text-mu transition-colors hover:bg-surf hover:text-tx" title={shareOn ? 'Workspace sharing is on: chats in this project share one workspace. Open the project editor to change it.' : 'Workspace sharing is off: each chat in this project keeps its own workspace files. Open the project editor to change it.'}>
                  <Files size={12} className={cx('shrink-0', shareOn && 'text-ac')} />
                  {shareOn ? 'Workspace shared across chats' : 'Workspace kept per chat'}
                </button>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap justify-end gap-2">
              <NewChatButton start={useS.getState().newChat} />
              <Btn icon={Pencil} title="Edit project (name, description and context files)" onClick={() => setEditModal(true)} />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-bor bg-surf/40 px-3 py-2.5">
            <Sparkles size={15} className={cx('shrink-0 text-ac', organizeBusy && 'animate-pulse')} aria-hidden="true" />
            <div className="min-w-0 flex-1 text-sm">
              <span className="font-medium">Auto sorting is on.</span>
              <span className="text-mu"> New chats file here by topic, and the organizer can group chats that share an idea.</span>
            </div>
            <Btn v="soft" disabled={organizeBusy} onClick={() => void useS.getState().organizeChats()}>{organizeBusy ? 'Organizing…' : 'Organize chats'}</Btn>
          </div>

          {suggestions.length > 0 && (
            <section>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-medium text-mu"><Sparkles size={13} className="text-ac" aria-hidden="true" />Project ideas</h3>
                <span className="text-xs text-mu">{suggestions.length} suggestion{suggestions.length === 1 ? '' : 's'}</span>
              </div>
              <div className="space-y-2">
                {suggestions.map((s) => (
                  <div key={s.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-bor bg-surf/50 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{s.name}</div>
                      <div className="text-xs text-mu">{s.chatIds.length} chats · {s.reason}</div>
                    </div>
                    <Btn v="soft" icon={Check} onClick={() => useS.getState().acceptProjectSuggestion(s.id)}>Create project</Btn>
                    <Btn icon={X} title="Dismiss suggestion" onClick={() => useS.getState().dismissProjectSuggestion(s.id)} />
                  </div>
                ))}
              </div>
            </section>
          )}

          <section>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-xs font-medium text-mu">Chats and branches</h3>
              <span className="text-xs text-mu">{activitySort ? 'Sorted by recent activity' : 'Saved order'}</span>
            </div>
            <div className="space-y-0.5 rounded-xl border border-bor p-1.5">
              {pinned.map((c) => <ChatTreeRow key={c.id} c={c} shift={shift} />)}
              {recent.map((c) => <ChatTreeRow key={c.id} c={c} shift={shift} />)}
              {!active.length && <p className="px-2.5 py-2 text-sm text-mu">No chats in this project yet. Send a message below to start one. New chats file here automatically when their topic matches.</p>}
            </div>
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-medium text-mu">Project context <span className="font-normal">· optional reference the AI may read in every chat here</span></h3>
              <Btn v="soft" icon={Files} onClick={() => setEditModal(true)}>{project.context?.length ? 'Edit files' : 'Add files'}</Btn>
            </div>
            {project.context?.length ? (
              <ul className="space-y-1 rounded-xl border border-bor p-1.5">
                {project.context.map((f) => <ContextRow key={f.id} f={f} onRemove={() => setConfirmFile(f)} />)}
              </ul>
            ) : (
              <p className="rounded-xl border border-dashed border-bor px-3 py-3 text-sm text-mu">No context files. Add reference material (notes, specs, exports) that the AI may consult when relevant — it is never treated as standing instructions.</p>
            )}
          </section>
        </div>
      </div>
      {/* Composer pinned to the bottom, like a chat: sending from here starts
          a new chat inside this project (the project id rides in the store). */}
      <div className="shrink-0 border-t border-bor/60 bg-bg/85 px-4 py-3 backdrop-blur">
        <div className="mx-auto max-w-2xl"><Composer cfg={cfg} /></div>
      </div>
      {editModal && <ProjectModal close={() => setEditModal(false)} project={project} />}
      {confirmFile && (
        <Confirm title={`Remove ${confirmFile.name}?`} text="The file is removed from this project's context. Chats are not affected." ok="Remove" close={() => setConfirmFile(null)} run={() => useS.getState().setProjectContext(project.id, (project.context ?? []).filter((x) => x.id !== confirmFile.id))} />
      )}
    </div>
  )
}
