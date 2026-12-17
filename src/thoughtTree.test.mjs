import test from 'node:test'
import assert from 'node:assert/strict'
import {
  EMPTY_THOUGHT_TREE,
  applyTreeDecision,
  mergeThoughtGroups,
  moveTurnToGroup,
  normThoughtTree,
  parseTreeDecision,
  reconcileTreeWithTurns,
  renameThoughtGroup,
  subtreeTurnIds,
} from './thoughtTree.ts'

test('parseTreeDecision extracts assign, create, and merge decisions from plain or fenced JSON', () => {
  const fenced = 'Here is the classification:\n```json\n{"merges":[{"sourceIds":["a","b"],"title":"Backend Auth"}],"placement":{"action":"assign","groupId":"a"}}\n```'
  const parsed = parseTreeDecision(fenced)
  assert.ok(parsed)
  assert.equal(parsed.merges?.length, 1)
  assert.deepEqual(parsed.merges?.[0].sourceIds, ['a', 'b'])
  assert.equal(parsed.placement.action, 'assign')

  const created = parseTreeDecision('{"merges":[],"placement":{"action":"create","title":"Caching Strategy","parentId":"perf","summary":"Redis and TTL choices"}}')
  assert.ok(created)
  assert.equal(created.placement.action, 'create')
  if (created.placement.action === 'create') {
    assert.equal(created.placement.parentId, 'perf')
  }

  assert.equal(parseTreeDecision('not json at all'), null)
})

test('applyTreeDecision creates nested branches, assigns turns, and merges groups while reparenting children', () => {
  let tree = applyTreeDecision(
    EMPTY_THOUGHT_TREE,
    'u1',
    { placement: { action: 'create', title: 'API Design', summary: 'REST endpoints' } },
    100,
  )
  assert.equal(tree.groups.length, 1)
  const apiId = tree.groups[0].id

  tree = applyTreeDecision(
    tree,
    'u2',
    { placement: { action: 'create', title: 'Auth Tokens', parentId: apiId } },
    200,
  )
  assert.equal(tree.groups.length, 2)
  const authId = tree.groups[1].id
  assert.equal(tree.groups[1].parentId, apiId)

  tree = applyTreeDecision(
    tree,
    'u3',
    { placement: { action: 'create', title: 'OAuth Scopes', parentId: authId } },
    300,
  )
  const oauthId = tree.groups[2].id

  // Merge API Design and Auth Tokens, then assign u4 to the merged group (referenced by old authId!)
  tree = applyTreeDecision(
    tree,
    'u4',
    {
      merges: [{ sourceIds: [apiId, authId], title: 'Backend & Auth' }],
      placement: { action: 'assign', groupId: authId },
    },
    400,
  )
  assert.equal(tree.groups.length, 2)
  const merged = tree.groups.find((g) => g.title === 'Backend & Auth')
  assert.ok(merged)
  assert.deepEqual(merged.turnIds, ['u1', 'u2', 'u4'])
  const oauth = tree.groups.find((g) => g.id === oauthId)
  assert.equal(oauth?.parentId, merged.id)

  // Subtree turn collection includes children
  const allUnderRoot = subtreeTurnIds(tree.groups, merged.id)
  assert.deepEqual([...allUnderRoot].sort(), ['u1', 'u2', 'u3', 'u4'])
})

test('normThoughtTree breaks parent cycles and deduplicates turn ids', () => {
  const normalized = normThoughtTree({
    groups: [
      { id: 'a', title: 'Alpha', parentId: 'b', turnIds: ['t1', 't2'] },
      { id: 'b', title: 'Beta', parentId: 'a', turnIds: ['t2', 't3'] },
    ],
    organizedTurnIds: ['t1'],
  })
  assert.ok(normalized)
  assert.equal(normalized.groups[0].parentId, null)
  assert.deepEqual(normalized.groups[0].turnIds, ['t1', 't2'])
  assert.deepEqual(normalized.groups[1].turnIds, ['t3'])
})

test('reconcileTreeWithTurns prunes deleted turns and reports unorganized turns, and manual helpers work', () => {
  let tree = applyTreeDecision(EMPTY_THOUGHT_TREE, 't1', { placement: { action: 'create', title: 'Ideas' } }, 1)
  tree = applyTreeDecision(tree, 't2', { placement: { action: 'create', title: 'Bugs' } }, 2)
  const ideasId = tree.groups[0].id
  const bugsId = tree.groups[1].id

  tree = renameThoughtGroup(tree, ideasId, 'Product Ideas', 3)
  assert.equal(tree.groups[0].title, 'Product Ideas')

  tree = moveTurnToGroup(tree, 't2', ideasId, 4)
  assert.deepEqual(tree.groups[0].turnIds, ['t1', 't2'])
  assert.deepEqual(tree.groups[1].turnIds, [])

  tree = mergeThoughtGroups(tree, bugsId, ideasId, 5)
  assert.equal(tree.groups.length, 1)

  const rec = reconcileTreeWithTurns(tree, ['t2', 't3'])
  assert.deepEqual(rec.tree.groups[0].turnIds, ['t2'])
  assert.deepEqual(rec.unorganized, ['t3'])
})
