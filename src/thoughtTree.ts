export type ThoughtGroup = {
  id: string
  title: string
  summary?: string
  parentId: string | null
  turnIds: string[]
  updatedAt: number
}

export type ThoughtTree = {
  groups: ThoughtGroup[]
  organizedTurnIds: string[]
  updatedAt: number
  lastAction?: string
}

export type TreeMergeOp = {
  sourceIds: string[]
  title: string
  parentId?: string | null
  summary?: string
}

export type TreePlacementOp =
  | { action: 'assign'; groupId: string; summary?: string }
  | { action: 'create'; title: string; parentId?: string | null; summary?: string }

export type TreeDecision = {
  merges?: TreeMergeOp[]
  placement: TreePlacementOp
}

export type TurnSummaryInput = {
  id: string
  userText: string
  replyText: string
}

export const EMPTY_THOUGHT_TREE: ThoughtTree = {
  groups: [],
  organizedTurnIds: [],
  updatedAt: 0,
}

const cleanTitle = (v: unknown, fallback = 'General'): string => {
  const s = typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() : ''
  return s ? s.slice(0, 24) : fallback
}

const cleanSummary = (v: unknown): string | undefined => {
  const s = typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() : ''
  return s ? s.slice(0, 140) : undefined
}

const makeGroupId = (groups: ThoughtGroup[], title: string): string => {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'branch'
  const used = new Set(groups.map((g) => g.id))
  if (!used.has(slug)) return slug
  for (let i = 2; i < 1000; i++) {
    const candidate = `${slug}-${i}`
    if (!used.has(candidate)) return candidate
  }
  return `${slug}-${Date.now().toString(36)}`
}

/** Break any parentId cycles or dangling references in-place on a copy. */
function breakCycles(groups: ThoughtGroup[]): ThoughtGroup[] {
  const byId = new Map(groups.map((g) => [g.id, g]))
  return groups.map((g) => {
    let cur = g.parentId
    const seen = new Set([g.id])
    while (cur) {
      if (seen.has(cur) || !byId.has(cur)) return { ...g, parentId: null }
      seen.add(cur)
      cur = byId.get(cur)!.parentId
    }
    return g
  })
}

export function normThoughtTree(raw: unknown): ThoughtTree | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const src = raw as Record<string, unknown>
  const rawGroups = Array.isArray(src.groups) ? src.groups : []
  const seenGroupIds = new Set<string>()
  const assignedTurns = new Set<string>()
  const groups: ThoughtGroup[] = []

  for (const item of rawGroups) {
    if (!item || typeof item !== 'object') continue
    const g = item as Record<string, unknown>
    const id = typeof g.id === 'string' && g.id.trim() ? g.id.trim().slice(0, 48) : ''
    if (!id || seenGroupIds.has(id)) continue
    seenGroupIds.add(id)
    const turnIds: string[] = []
    if (Array.isArray(g.turnIds)) {
      for (const tid of g.turnIds) {
        if (typeof tid === 'string' && tid && !assignedTurns.has(tid)) {
          assignedTurns.add(tid)
          turnIds.push(tid)
        }
      }
    }
    groups.push({
      id,
      title: cleanTitle(g.title),
      summary: cleanSummary(g.summary),
      parentId: typeof g.parentId === 'string' && g.parentId.trim() ? g.parentId.trim() : null,
      turnIds,
      updatedAt: typeof g.updatedAt === 'number' && Number.isFinite(g.updatedAt) ? g.updatedAt : 0,
    })
  }

  const organizedSet = new Set<string>()
  if (Array.isArray(src.organizedTurnIds)) {
    for (const tid of src.organizedTurnIds) {
      if (typeof tid === 'string' && tid) organizedSet.add(tid)
    }
  }
  for (const tid of assignedTurns) organizedSet.add(tid)

  return {
    groups: breakCycles(groups),
    organizedTurnIds: [...organizedSet],
    updatedAt: typeof src.updatedAt === 'number' && Number.isFinite(src.updatedAt) ? src.updatedAt : 0,
    lastAction: typeof src.lastAction === 'string' && src.lastAction.trim() ? src.lastAction.trim().slice(0, 140) : undefined,
  }
}

export function reconcileTreeWithTurns(tree: ThoughtTree | undefined, liveTurnIds: string[]): { tree: ThoughtTree; unorganized: string[] } {
  const base = tree ?? EMPTY_THOUGHT_TREE
  const liveSet = new Set(liveTurnIds)
  const groups = base.groups.map((g) => ({
    ...g,
    turnIds: g.turnIds.filter((id) => liveSet.has(id)),
  }))
  const assigned = new Set(groups.flatMap((g) => g.turnIds))
  const organizedTurnIds = base.organizedTurnIds.filter((id) => liveSet.has(id) && assigned.has(id))
  const organizedSet = new Set(organizedTurnIds)
  const unorganized = liveTurnIds.filter((id) => !organizedSet.has(id))
  return {
    tree: { ...base, groups, organizedTurnIds },
    unorganized,
  }
}

export const TREE_SYSTEM_PROMPT = [
  'You organize a conversation into a clean branching tree of thought categories.',
  'Given the existing groups and a new exchange, do two things:',
  '1) Optionally merge existing groups ONLY when two or more clearly belong to the same unifying topic (avoid over-merging distinct threads).',
  '2) Place the new exchange into an existing group ("assign") OR create a new group ("create", optionally nested under a parentId).',
  'Keep every group title to 1-2 short words (title case, max 18 characters).',
  'Make each new or merged title clearly distinct from its parent and sibling titles; never reuse or near-duplicate a title next to the same node.',
  'Reply with ONLY valid JSON matching:',
  '{"merges":[{"sourceIds":["id1","id2"],"title":"Unified Topic","parentId":null,"summary":"Short note"}],"placement":{"action":"assign","groupId":"existing-id"}}',
  'or {"merges":[],"placement":{"action":"create","title":"New Branch","parentId":null,"summary":"Short note"}}.',
].join('\n')

export function buildTreePrompt(tree: ThoughtTree, turn: TurnSummaryInput): string {
  const groups = tree.groups.map((g) => ({
    id: g.id,
    title: g.title,
    parentId: g.parentId,
    turns: g.turnIds.length,
    ...(g.summary ? { summary: g.summary } : {}),
  }))
  return JSON.stringify({
    existingGroups: groups,
    newExchange: {
      user: turn.userText.replace(/\s+/g, ' ').trim().slice(0, 700),
      assistant: turn.replyText.replace(/\s+/g, ' ').trim().slice(0, 700),
    },
  })
}

export function parseTreeDecision(raw: string): TreeDecision | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fence ? fence[1].trim() : trimmed
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const obj = parsed as Record<string, unknown>

  const merges: TreeMergeOp[] = []
  if (Array.isArray(obj.merges)) {
    for (const m of obj.merges) {
      if (!m || typeof m !== 'object') continue
      const mr = m as Record<string, unknown>
      const sourceIds = Array.isArray(mr.sourceIds)
        ? [...new Set(mr.sourceIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0))]
        : []
      if (sourceIds.length < 2) continue
      merges.push({
        sourceIds,
        title: cleanTitle(mr.title, 'Merged Topic'),
        parentId: typeof mr.parentId === 'string' && mr.parentId.trim() ? mr.parentId.trim() : null,
        summary: cleanSummary(mr.summary),
      })
    }
  }

  const pl = (obj.placement && typeof obj.placement === 'object' ? obj.placement : obj) as Record<string, unknown>
  if (pl.action === 'assign' && typeof pl.groupId === 'string' && pl.groupId.trim()) {
    return {
      merges,
      placement: { action: 'assign', groupId: pl.groupId.trim(), summary: cleanSummary(pl.summary) },
    }
  }
  if (pl.action === 'create' && typeof pl.title === 'string' && pl.title.trim()) {
    return {
      merges,
      placement: {
        action: 'create',
        title: cleanTitle(pl.title),
        parentId: typeof pl.parentId === 'string' && pl.parentId.trim() ? pl.parentId.trim() : null,
        summary: cleanSummary(pl.summary),
      },
    }
  }
  return null
}

export function applyTreeDecision(tree: ThoughtTree, turnId: string, decision: TreeDecision, now = Date.now()): ThoughtTree {
  let groups: ThoughtGroup[] = tree.groups.map((g) => ({ ...g, turnIds: g.turnIds.filter((id) => id !== turnId) }))
  const notes: string[] = []
  const mergedAlias = new Map<string, string>()

  for (const m of decision.merges ?? []) {
    const resolvedIds = [...new Set(m.sourceIds.map((id) => mergedAlias.get(id) ?? id))]
    const existing = resolvedIds.map((id) => groups.find((g) => g.id === id)).filter((g): g is ThoughtGroup => !!g)
    if (existing.length < 2) continue
    const keep = existing[0]
    const dropIds = new Set(existing.slice(1).map((g) => g.id))
    const combinedTurns = [...new Set(existing.flatMap((g) => g.turnIds))]
    const nextParent = m.parentId && !dropIds.has(m.parentId) && m.parentId !== keep.id && groups.some((g) => g.id === m.parentId)
      ? m.parentId
      : (keep.parentId && !dropIds.has(keep.parentId) ? keep.parentId : null)

    groups = groups
      .filter((g) => !dropIds.has(g.id))
      .map((g) => {
        if (g.id === keep.id) {
          return {
            ...g,
            title: cleanTitle(m.title, g.title),
            summary: m.summary ?? g.summary,
            parentId: nextParent,
            turnIds: combinedTurns,
            updatedAt: now,
          }
        }
        if (g.parentId && dropIds.has(g.parentId)) {
          return { ...g, parentId: keep.id }
        }
        return g
      })

    for (const old of existing) mergedAlias.set(old.id, keep.id)
    notes.push(`Merged into "${cleanTitle(m.title, keep.title)}"`)
  }

  const pl = decision.placement
  if (pl.action === 'assign') {
    const targetId = mergedAlias.get(pl.groupId) ?? pl.groupId
    const target = groups.find((g) => g.id === targetId)
    if (target) {
      groups = groups.map((g) => g.id === target.id
        ? { ...g, turnIds: [...g.turnIds, turnId], summary: pl.summary ?? g.summary, updatedAt: now }
        : g)
      notes.push(`Filed in "${target.title}"`)
    } else {
      const id = makeGroupId(groups, 'General')
      groups.push({ id, title: 'General', parentId: null, turnIds: [turnId], updatedAt: now })
      notes.push('Created "General"')
    }
  } else {
    const title = cleanTitle(pl.title)
    const parentCandidate = pl.parentId ? (mergedAlias.get(pl.parentId) ?? pl.parentId) : null
    const parentId = parentCandidate && groups.some((g) => g.id === parentCandidate) ? parentCandidate : null
    const existingSame = groups.find((g) => g.title.toLowerCase() === title.toLowerCase() && g.parentId === parentId)
    if (existingSame) {
      groups = groups.map((g) => g.id === existingSame.id
        ? { ...g, turnIds: [...g.turnIds, turnId], summary: pl.summary ?? g.summary, updatedAt: now }
        : g)
      notes.push(`Filed in "${existingSame.title}"`)
    } else {
      const id = makeGroupId(groups, title)
      groups.push({ id, title, summary: pl.summary, parentId, turnIds: [turnId], updatedAt: now })
      notes.push(`New branch "${title}"`)
    }
  }

  const organizedTurnIds = [...new Set([...tree.organizedTurnIds, turnId])]
  return {
    groups: breakCycles(groups),
    organizedTurnIds,
    updatedAt: now,
    lastAction: notes.join(' · '),
  }
}

export function renameThoughtGroup(tree: ThoughtTree, groupId: string, title: string, now = Date.now()): ThoughtTree {
  const nextTitle = cleanTitle(title)
  return {
    ...tree,
    groups: tree.groups.map((g) => (g.id === groupId ? { ...g, title: nextTitle, updatedAt: now } : g)),
    updatedAt: now,
    lastAction: `Renamed to "${nextTitle}"`,
  }
}

export function moveTurnToGroup(tree: ThoughtTree, turnId: string, targetGroupId: string, now = Date.now()): ThoughtTree {
  if (!tree.groups.some((g) => g.id === targetGroupId)) return tree
  const target = tree.groups.find((g) => g.id === targetGroupId)!
  return {
    ...tree,
    groups: tree.groups.map((g) => {
      const without = g.turnIds.filter((id) => id !== turnId)
      return g.id === targetGroupId ? { ...g, turnIds: [...without, turnId], updatedAt: now } : { ...g, turnIds: without }
    }),
    organizedTurnIds: [...new Set([...tree.organizedTurnIds, turnId])],
    updatedAt: now,
    lastAction: `Moved to "${target.title}"`,
  }
}

export function mergeThoughtGroups(tree: ThoughtTree, sourceId: string, targetId: string, now = Date.now()): ThoughtTree {
  if (sourceId === targetId) return tree
  const src = tree.groups.find((g) => g.id === sourceId)
  const dst = tree.groups.find((g) => g.id === targetId)
  if (!src || !dst) return tree
  const groups = tree.groups
    .filter((g) => g.id !== sourceId)
    .map((g) => {
      if (g.id === targetId) {
        return { ...g, turnIds: [...new Set([...g.turnIds, ...src.turnIds])], updatedAt: now }
      }
      if (g.parentId === sourceId) return { ...g, parentId: targetId }
      return g
    })
  return {
    ...tree,
    groups: breakCycles(groups),
    updatedAt: now,
    lastAction: `Merged "${src.title}" into "${dst.title}"`,
  }
}

/** Fixed geometry for the 2D thought-tree node map. */
export const TREE_MAP_GEOMETRY = { width: 94, height: 34, gapX: 22, gapY: 10, pad: 6 } as const

export type TreeMapNode = {
  id: string
  parentId: string | null
  depth: number
  x: number
  y: number
  width: number
  height: number
}

export type TreeMapLayout = {
  nodes: TreeMapNode[]
  edges: { from: string; to: string }[]
  width: number
  height: number
}

/** Place groups in a tidy 2D map: depth sets the column, leaf order sets the
 *  row, and a parent sits centred on its children. Pure and deterministic so
 *  the node map can be tested without a DOM. */
export function layoutTreeMap(groups: readonly ThoughtGroup[]): TreeMapLayout {
  const { width: w, height: h, gapX, gapY, pad } = TREE_MAP_GEOMETRY
  const byId = new Map(groups.map((g) => [g.id, g]))
  const children = new Map<string | null, ThoughtGroup[]>()
  for (const g of groups) {
    const parent = g.parentId && g.parentId !== g.id && byId.has(g.parentId) ? g.parentId : null
    const list = children.get(parent) ?? []
    list.push(g)
    children.set(parent, list)
  }
  const pos = new Map<string, { x: number; y: number; depth: number }>()
  const visiting = new Set<string>()
  let lane = 0
  const visit = (g: ThoughtGroup, depth: number): number => {
    if (visiting.has(g.id)) return lane
    visiting.add(g.id)
    const kids = (children.get(g.id) ?? []).filter((k) => !visiting.has(k.id))
    let row: number
    if (!kids.length) {
      row = lane++
    } else {
      const rows = kids.map((k) => visit(k, depth + 1))
      row = (rows[0] + rows[rows.length - 1]) / 2
    }
    pos.set(g.id, { x: pad + depth * (w + gapX), y: pad + row * (h + gapY), depth })
    return row
  }
  for (const root of children.get(null) ?? []) visit(root, 0)

  let maxX = 0
  let maxY = 0
  const nodes: TreeMapNode[] = []
  for (const g of groups) {
    const p = pos.get(g.id)
    if (!p) continue
    const parentId = g.parentId && byId.has(g.parentId) && pos.has(g.parentId) ? g.parentId : null
    nodes.push({ id: g.id, parentId, depth: p.depth, x: p.x, y: p.y, width: w, height: h })
    maxX = Math.max(maxX, p.x + w)
    maxY = Math.max(maxY, p.y + h)
  }
  return {
    nodes,
    edges: nodes.filter((n) => n.parentId).map((n) => ({ from: n.parentId!, to: n.id })),
    width: maxX ? maxX + pad : 0,
    height: maxY ? maxY + pad : 0,
  }
}

export function subtreeTurnIds(groups: ThoughtGroup[], rootId: string): Set<string> {
  const byParent = new Map<string | null, ThoughtGroup[]>()
  for (const g of groups) {
    const list = byParent.get(g.parentId) ?? []
    list.push(g)
    byParent.set(g.parentId, list)
  }
  const out = new Set<string>()
  const visited = new Set<string>()
  const walk = (id: string) => {
    if (visited.has(id)) return
    visited.add(id)
    const node = groups.find((g) => g.id === id)
    if (!node) return
    for (const tid of node.turnIds) out.add(tid)
    for (const child of byParent.get(id) ?? []) walk(child.id)
  }
  walk(rootId)
  return out
}
