import test from 'node:test'
import assert from 'node:assert/strict'
import {
  autoFileChats, bestProjectForChat, organizeLocally, parseOrganizerReply, mergeOrganizerPlan,
  chatsByProject, sortProjectsByActivity, sortChatsByActivity, suggestNewProjects, canAutoFile,
} from './projects.ts'

const msg = (id, t, at = 1) => ({ id, r: 'user', t, at })
const chat = (id, title, t = title, at = 1, extra = {}) => ({ id, title, msgs: [msg(`${id}-m`, t, at)], ...extra })
const project = (id, name, extra = {}) => ({ id, name, open: true, createdAt: 0, ...extra })

test('project groups retain saved order without uncategorized chats', () => {
  const a = chat('a', 'A', '', 1, { project: 'p' })
  const b = chat('b', 'B', '', 2, { project: 'p' })
  const groups = chatsByProject([a, chat('c', 'C'), b])
  assert.equal(groups.size, 1)
  assert.deepEqual(groups.get('p'), [a, b])
})

test('a new chat files into the project whose topic it matches', () => {
  const projects = [
    project('p1', 'React hooks', { description: 'state effects components' }),
    project('p2', 'Tax filing', { description: 'receipts deductions forms' }),
  ]
  assert.equal(bestProjectForChat(chat('c1', 'React hook cleanup'), projects)?.id, 'p1')
  assert.equal(bestProjectForChat(chat('c2', 'Tax deduction receipts'), projects)?.id, 'p2')
  assert.equal(bestProjectForChat(chat('c3', 'Weekend hiking plan'), projects), null)
})

test('auto filing respects manual overrides, temporary chats and the off switch', () => {
  const projects = [project('p1', 'React hooks')]
  const chats = [
    chat('a', 'React hooks intro'),
    chat('b', 'React hooks notes', 'React hooks notes', 1, { projectLock: true }),
    chat('c', 'React hooks draft', 'React hooks draft', 1, { temporary: true }),
    chat('d', 'Tax deadline'),
  ]
  const filed = autoFileChats(chats, projects)
  assert.equal(filed[0].project, 'p1')
  assert.equal(filed[1].project, undefined, 'a manual override stays put')
  assert.equal(filed[2].project, undefined, 'temporary chats stay unfiled')
  assert.equal(filed[3].project, undefined)
  assert.equal(autoFileChats(chats, projects, false), chats, 'off switch returns the same list')
  assert.equal(canAutoFile(chats[1]), false)
})

test('the organizer suggests a new project only when three or more chats share an idea', () => {
  const two = [chat('a', 'Deploy docker compose'), chat('b', 'Deploy docker swarm')]
  assert.deepEqual(suggestNewProjects(two, []), [])
  const three = [
    chat('a', 'Deploy docker compose'),
    chat('b', 'Deploy docker swarm'),
    chat('c', 'Deploy docker secrets'),
    chat('d', 'Weekend hiking plan'),
  ]
  const out = suggestNewProjects(three, [])
  assert.equal(out.length, 1)
  assert.equal(out[0].chatIds.length, 3)
  assert.ok(out[0].name.toLowerCase().includes('docker'))
  // An existing project that already covers the idea suppresses the suggestion.
  assert.deepEqual(suggestNewProjects(three, [project('p', 'Docker deploy')]), [])
})

test('local organizer files matching chats and suggests new ideas', () => {
  const projects = [project('p1', 'React hooks')]
  const chats = [
    chat('a', 'React hooks cleanup'),
    chat('b', 'Docker compose deploy'),
    chat('c', 'Docker compose volumes'),
    chat('d', 'Docker compose secrets'),
  ]
  const plan = organizeLocally(chats, projects)
  assert.deepEqual(plan.assignments, [{ chatId: 'a', projectId: 'p1' }])
  assert.equal(plan.suggestions.length, 1)
  assert.deepEqual(plan.suggestions[0].chatIds.sort(), ['b', 'c', 'd'])
})

test('projects and chats sort by recent activity, and sorting can be turned off', () => {
  const projects = [project('old', 'Old', { createdAt: 5 }), project('new', 'New', { createdAt: 1 })]
  const chats = [
    chat('c1', 'One', 'One', 10, { project: 'old' }),
    chat('c2', 'Two', 'Two', 200, { project: 'new' }),
    chat('c3', 'Three', 'Three', 50, { project: 'new' }),
  ]
  assert.deepEqual(sortProjectsByActivity(projects, chats).map((p) => p.id), ['new', 'old'])
  assert.deepEqual(sortProjectsByActivity(projects, chats, false).map((p) => p.id), ['old', 'new'])
  const inNew = chats.filter((c) => c.project === 'new')
  assert.deepEqual(sortChatsByActivity(inNew).map((c) => c.id), ['c2', 'c3'])
  assert.deepEqual(sortChatsByActivity(inNew, false).map((c) => c.id), ['c2', 'c3'])
})

test('organizer replies are validated before they are applied', () => {
  const projects = [project('p1', 'React hooks')]
  const chats = [
    chat('a', 'React hooks question'),
    chat('b', 'Docker compose one'),
    chat('c', 'Docker compose two'),
    chat('d', 'Docker compose three'),
  ]
  const reply = parseOrganizerReply('```json\n' + JSON.stringify({
    assign: [{ chat: 'a', project: 'p1' }, { chat: 'zz', project: 'p1' }, { chat: 'b', project: 'nope' }],
    projects: [
      { name: 'Docker compose', chats: ['b', 'c', 'd'], reason: 'three compose chats' },
      { name: 'Too small', chats: ['c'] },
    ],
  }) + '\n```', chats, projects)
  assert.deepEqual(reply.assignments, [{ chatId: 'a', projectId: 'p1' }])
  assert.equal(reply.newProjects.length, 1)
  assert.deepEqual(reply.newProjects[0].chatIds, ['b', 'c', 'd'])
  assert.equal(parseOrganizerReply('not json', chats, projects), null)
})

test('merging keeps model results and fills in local suggestions', () => {
  const local = {
    assignments: [{ chatId: 'a', projectId: 'p1' }],
    suggestions: [{ id: 'sug-local', name: 'Docker', chatIds: ['b', 'c', 'd'], reason: 'local' }],
  }
  const merged = mergeOrganizerPlan(local, {
    assignments: [{ chatId: 'e', projectId: 'p1' }],
    newProjects: [{ id: 'sug-model', name: 'Compose', chatIds: ['b', 'c', 'd'], reason: 'model' }],
  })
  assert.deepEqual(merged.assignments.map((a) => a.chatId), ['a', 'e'])
  assert.deepEqual(merged.suggestions.map((s) => s.id), ['sug-model'])
  assert.deepEqual(mergeOrganizerPlan(local, null), local)
})
