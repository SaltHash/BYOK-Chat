/* Pure project logic: topic auto-filing, activity sorting and the local
 * organizer that suggests new projects when several chats share an idea.
 * The store actions and the Projects UI both call these helpers, so the same
 * rules run in tests without a DOM or a model. */
import type { Chat, Project } from './store'

export type ProjectSuggestion = { id: string; name: string; chatIds: string[]; reason: string }
export type OrganizerPlan = { assignments: { chatId: string; projectId: string }[]; suggestions: ProjectSuggestion[] }
export type OrganizerReply = { assignments: { chatId: string; projectId: string }[]; newProjects: ProjectSuggestion[] }

/** A new project needs at least this many chats that share an idea. */
export const PROJECT_SUGGESTION_MIN = 3
/** Score a project needs before an unfiled chat is placed into it. */
export const AUTO_FILE_THRESHOLD = 3

const STOP = new Set('the and for with that this from have your you are was were will can not about into over under more most some such than then them they their there these those what when where which while who whom why how all any both each few other own same too very just also only been being did does doing had has having is it its my our out off on to a an as at by be if but no do we he she his her him i me us'.split(' '))

/** Lowercased searchable words, with a light plural fold so "chats" and
 *  "chat" match. Pure. */
export function projectWords(text: string): string[] {
  const raw = String(text ?? '').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]{2,}/gu) ?? []
  return raw
    .filter((w) => !STOP.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
}

/** Weighted words a project answers to: its name counts most, then its
 *  description and context file names. */
export function projectProfile(project: Project): Map<string, number> {
  const out = new Map<string, number>()
  const add = (text: string, weight: number) => {
    for (const w of projectWords(text)) out.set(w, Math.max(out.get(w) ?? 0, weight))
  }
  add(project.name, 3)
  add(project.description ?? '', 1)
  for (const f of project.context ?? []) add(f.name, 1)
  return out
}

/** The words of a chat that decide its topic: the title and the first user
 *  message, so a long conversation does not drift into unrelated matters. */
export function chatWords(chat: Pick<Chat, 'title' | 'msgs'>): Set<string> {
  const firstUser = chat.msgs?.find((m) => m.r === 'user')?.t ?? ''
  const out = new Set<string>()
  for (const w of projectWords(`${chat.title ?? ''} ${firstUser.slice(0, 800)}`)) out.add(w)
  return out
}

export function chatExcerpt(chat: Pick<Chat, 'title' | 'msgs'>): string {
  const firstUser = chat.msgs?.find((m) => m.r === 'user')?.t ?? ''
  return firstUser.replace(/\s+/g, ' ').trim().slice(0, 240)
}

/** Bucket once in saved order. Callers choose which chats are visible. */
export function chatsByProject(chats: Chat[]) {
  const groups = new Map<string, Chat[]>()
  for (const c of chats) {
    if (!c.project) continue
    const group = groups.get(c.project)
    if (group) group.push(c)
    else groups.set(c.project, [c])
  }
  return groups
}

export function projectActivityAt(project: Project, chats: Chat[]): number {
  let latest = project.createdAt ?? 0
  for (const c of chats) {
    if (c.project !== project.id) continue
    const at = c.msgs?.reduce((m, x) => Math.max(m, x.at ?? 0), 0) ?? 0
    if (at > latest) latest = at
  }
  return latest
}

/** Projects ordered by their most recent chat activity, newest first. Ties
 *  keep their saved order. Pure; returns the input when sorting is off. */
export function sortProjectsByActivity(projects: Project[], chats: Chat[], enabled = true): Project[] {
  if (!enabled || projects.length < 2) return projects
  const groups = chatsByProject(chats)
  const ranked = projects.map((p, i) => ({ p, i, at: projectActivityAt(p, groups.get(p.id) ?? []) }))
  ranked.sort((a, b) => b.at - a.at || a.i - b.i)
  return ranked.map((x) => x.p)
}

/** Chats ordered by latest message, newest first. Ties keep their order. */
export function sortChatsByActivity(chats: Chat[], enabled = true): Chat[] {
  if (!enabled || chats.length < 2) return chats
  const ranked = chats.map((c, i) => ({ c, i, at: c.msgs?.reduce((m, x) => Math.max(m, x.at ?? 0), 0) ?? 0 }))
  ranked.sort((a, b) => b.at - a.at || a.i - b.i)
  return ranked.map((x) => x.c)
}

/** How well a chat fits a project. 0 means no fit. */
export function scoreProjectForChat(chat: Pick<Chat, 'title' | 'msgs'>, project: Project): number {
  const title = String(chat.title ?? '').toLowerCase()
  const name = project.name.trim().toLowerCase()
  let score = 0
  if (name.length >= 3 && title.includes(name)) score += 10
  const profile = projectProfile(project)
  if (!profile.size) return score
  const chatSet = chatWords(chat)
  const titleSet = new Set(projectWords(chat.title ?? ''))
  for (const [word, weight] of profile) {
    if (!chatSet.has(word)) continue
    score += weight + (titleSet.has(word) ? 1 : 0)
  }
  return score
}

/** Best matching project for a chat, or null when nothing fits clearly. */
export function bestProjectForChat(chat: Pick<Chat, 'title' | 'msgs'>, projects: Project[]): Project | null {
  let best: Project | null = null
  let bestScore = 0
  let secondScore = 0
  for (const p of projects) {
    const score = scoreProjectForChat(chat, p)
    if (score > bestScore) {
      secondScore = bestScore
      bestScore = score
      best = p
    } else if (score > secondScore) {
      secondScore = score
    }
  }
  return best && bestScore >= AUTO_FILE_THRESHOLD && bestScore > secondScore ? best : null
}

export const canAutoFile = (chat: Chat): boolean => !chat.project && !chat.projectLock && !chat.temporary && !chat.archived

/** File unfiled, unlocked chats into their best matching project. Returns the
 *  same array reference when nothing changed, so store updates stay cheap. */
export function autoFileChats(chats: Chat[], projects: Project[], enabled = true, onlyId?: string): Chat[] {
  if (!enabled || !projects.length) return chats
  let changed = false
  const next = chats.map((c) => {
    if (onlyId && c.id !== onlyId) return c
    if (!canAutoFile(c)) return c
    const match = bestProjectForChat(c, projects)
    if (!match) return c
    changed = true
    return { ...c, project: match.id }
  })
  return changed ? next : chats
}

/** The single chat after auto-filing (same object when unchanged). */
export function autoFileChat(chat: Chat, projects: Project[], enabled = true): Chat {
  const out = autoFileChats([chat], projects, enabled)[0]
  return out
}

const titleCase = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/** Group unfiled chats that share an idea; any group of `min` or more chats
 *  becomes a suggested new project. */
export function suggestNewProjects(chats: Chat[], projects: Project[], min = PROJECT_SUGGESTION_MIN): ProjectSuggestion[] {
  const pool = chats.filter((c) => !c.temporary && !c.archived && !c.project)
  if (pool.length < min) return []
  const wordsBy = new Map<string, Set<string>>()
  const chatsByWord = new Map<string, string[]>()
  for (const c of pool) {
    const words = chatWords(c)
    wordsBy.set(c.id, words)
    for (const w of words) {
      const list = chatsByWord.get(w)
      if (list) list.push(c.id)
      else chatsByWord.set(w, [c.id])
    }
  }
  const existingNames = new Set(projects.map((p) => p.name.trim().toLowerCase()))
  const existingWords = new Set(projects.flatMap((p) => [...projectProfile(p).keys()]))
  const parent = new Map<string, string>()
  const find = (id: string): string => {
    let root = id
    while (parent.get(root) && parent.get(root) !== root) root = parent.get(root)!
    let cur = id
    while (parent.get(cur) && parent.get(cur) !== root) {
      const next = parent.get(cur)!
      parent.set(cur, root)
      cur = next
    }
    return root
  }
  const union = (a: string, b: string) => {
    const ra = find(a), rb = find(b)
    if (ra !== rb) parent.set(ra, rb)
  }
  const ideaWords: string[] = []
  for (const [word, ids] of chatsByWord) {
    if (ids.length < min || (pool.length >= 8 && ids.length > pool.length * 0.85)) continue
    if (existingWords.has(word)) continue
    ideaWords.push(word)
    for (const id of ids) if (!parent.has(id)) parent.set(id, id)
    for (let i = 1; i < ids.length; i++) union(ids[0], ids[i])
  }
  if (!ideaWords.length) return []
  const groups = new Map<string, string[]>()
  for (const c of pool) {
    if (!parent.has(c.id)) continue
    const root = find(c.id)
    const list = groups.get(root)
    if (list) list.push(c.id)
    else groups.set(root, [c.id])
  }
  const out: ProjectSuggestion[] = []
  for (const ids of groups.values()) {
    if (ids.length < min) continue
    const top = ideaWords
      .filter((w) => ids.some((id) => wordsBy.get(id)?.has(w)))
      .sort((a, b) => ids.filter((id) => wordsBy.get(id)?.has(b)).length - ids.filter((id) => wordsBy.get(id)?.has(a)).length || b.length - a.length)
    if (!top.length) continue
    const name = top.slice(0, 2).map(titleCase).join(' ').slice(0, 36)
    if (existingNames.has(name.toLowerCase())) continue
    out.push({
      id: `sug-${ids.slice().sort().join('-')}`,
      name,
      chatIds: ids,
      reason: `${ids.length} chats mention “${top[0]}”`,
    })
  }
  return out.sort((a, b) => b.chatIds.length - a.chatIds.length || a.name.localeCompare(b.name)).slice(0, 4)
}

/** Local organizer: file chats into existing projects, then suggest new
 *  projects for unfiled chats that share an idea. Pure. */
export function organizeLocally(chats: Chat[], projects: Project[]): OrganizerPlan {
  const assignments: OrganizerPlan['assignments'] = []
  const next = chats.map((c) => {
    if (!canAutoFile(c)) return c
    const match = bestProjectForChat(c, projects)
    if (!match) return c
    assignments.push({ chatId: c.id, projectId: match.id })
    return { ...c, project: match.id }
  })
  return { assignments, suggestions: suggestNewProjects(next, projects) }
}

/** System prompt for the organizer helper. It only files chats and proposes
 *  new projects; it never renames or deletes anything. */
export const helperOrganizerPrompt = `You organize chats into projects. You receive JSON with existing projects (id, name, description) and unfiled chats (id, title, excerpt). Reply with only JSON: {"assign":[{"chat":"chat id","project":"existing project id"}],"projects":[{"name":"New project name","chats":["chat ids"],"reason":"short reason"}]}. Use an existing project only when the chat clearly matches its topic. Put a new project in "projects" only when at least ${PROJECT_SUGGESTION_MIN} chats share one clear idea; give it 2 to 4 plain title words. Leave chats out when no fit is clear. Never repeat a chat in two places and never use an id that was not in the input.`

/** Compact JSON input for the organizer helper. Pure. */
export function organizerPayload(chats: Chat[], projects: Project[]): string {
  const eligible = chats.filter((c) => canAutoFile(c)).slice(0, 150)
  return JSON.stringify({
    projects: projects.map((p) => ({ id: p.id, name: p.name, description: p.description ?? '' })),
    chats: eligible.map((c) => ({ id: c.id, title: c.title, excerpt: chatExcerpt(c) })),
  })
}

/** Parse a helper model reply into assignments and new-project suggestions.
 *  Tolerant of fenced code blocks and surrounding prose; null if unusable. */
export function parseOrganizerReply(text: string, chats: Chat[], projects: Project[]): OrganizerReply | null {
  const raw = String(text ?? '').trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
  const source = fenced ? fenced[1] : raw.slice(Math.max(0, raw.indexOf('{')), raw.lastIndexOf('}') + 1)
  let parsed: any
  try { parsed = JSON.parse(source) } catch { return null }
  if (!parsed || typeof parsed !== 'object') return null
  const chatIds = new Set(chats.filter((c) => canAutoFile(c)).map((c) => c.id))
  const projectIds = new Set(projects.map((p) => p.id))
  const assignments: OrganizerReply['assignments'] = []
  for (const a of Array.isArray(parsed.assign) ? parsed.assign : Array.isArray(parsed.assignments) ? parsed.assignments : []) {
    const chatId = a && typeof a === 'object' ? String((a as any).chat ?? (a as any).chatId ?? '') : ''
    const projectId = a && typeof a === 'object' ? String((a as any).project ?? (a as any).projectId ?? '') : ''
    if (chatIds.has(chatId) && projectIds.has(projectId)) assignments.push({ chatId, projectId })
  }
  const taken = new Set(assignments.map((a) => a.chatId))
  const newProjects: ProjectSuggestion[] = []
  for (const p of Array.isArray(parsed.projects) ? parsed.projects : Array.isArray(parsed.newProjects) ? parsed.newProjects : []) {
    if (!p || typeof p !== 'object') continue
    const name = String((p as any).name ?? '').trim().slice(0, 36)
    const ids = (Array.isArray((p as any).chats) ? (p as any).chats : Array.isArray((p as any).chatIds) ? (p as any).chatIds : [])
      .map((x: unknown) => String(x))
      .filter((id: string) => chatIds.has(id) && !taken.has(id))
    const unique = [...new Set(ids)] as string[]
    if (!name || unique.length < PROJECT_SUGGESTION_MIN) continue
    if (projects.some((x) => x.name.trim().toLowerCase() === name.toLowerCase())) continue
    for (const id of unique) taken.add(id)
    const reason = String((p as any).reason ?? '').trim().slice(0, 160) || `${unique.length} chats share an idea`
    newProjects.push({ id: `sug-${unique.slice().sort().join('-')}`, name, chatIds: unique, reason })
  }
  return { assignments, newProjects }
}

/** Combine the local plan with what the helper model returned: model
 *  assignments win, local suggestions fill any gaps. Pure. */
export function mergeOrganizerPlan(local: OrganizerPlan, reply: OrganizerReply | null): OrganizerPlan {
  if (!reply) return local
  const assignments = new Map(local.assignments.map((a) => [a.chatId, a.projectId]))
  for (const a of reply.assignments) assignments.set(a.chatId, a.projectId)
  const suggestedChats = new Set(reply.newProjects.flatMap((s) => s.chatIds))
  const suggestions = [...reply.newProjects, ...local.suggestions.filter((s) => !s.chatIds.some((id) => suggestedChats.has(id) || assignments.has(id)))]
  return { assignments: [...assignments].map(([chatId, projectId]) => ({ chatId, projectId })), suggestions }
}

/** Count chats and branches that belong to a project (for overview and
 *  sidebar summaries). Pure. */
export function projectChats(chats: Chat[], projectId: string): Chat[] {
  return chats.filter((c) => c.project === projectId)
}
