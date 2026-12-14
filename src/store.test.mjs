import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_PREFS, useS } from './store.ts'

const mk = (id) => ({ id, title: id, msgs: [] })
const seed = () => useS.setState({ chats: [mk('a'), mk('b')], chat: 'a', draft: '', drafts: {} })

/* A half-typed message belongs to the chat it was typed in: switching chats
 * must stash it, restore the other chat's draft, and never blend the two. */
test('drafts are remembered per chat and never leak across chats', () => {
  const s = () => useS.getState()
  seed()
  s().patch({ draft: 'half-typed a' })
  assert.equal(s().drafts.a, 'half-typed a')
  s().patch({ chat: 'b' })
  assert.equal(s().draft, '')
  s().patch({ draft: 'b draft' })
  s().patch({ chat: 'a' })
  assert.equal(s().draft, 'half-typed a')
  s().patch({ chat: 'b' })
  assert.equal(s().draft, 'b draft')
})

/* "Never" must not keep a draft anywhere: the in-memory stash is dropped too,
 * so a chat switch cannot resurrect text typed in a previous chat (a reload
 * used to be the only thing that cleared it). */
/* Project workspace sharing: a chat with no workspace of its own picks up the
 * latest workspace from the project's other chats when sharing is on, and
 * stays untouched when it is off. Projects never read each other's work. */
test('project workspace sharing resolves across chats and can be turned off', async () => {
  const { activeWorkspaceForChat } = await import('./store.ts')
  const base = {
    chats: [
      { id: 'a', title: 'A', project: 'p1', msgs: [] },
      { id: 'b', title: 'B', project: 'p1', msgs: [{ id: 'm1', r: 'assistant', t: 'x', workspaceIds: ['ws1'] }] },
      { id: 'c', title: 'C', project: 'p2', msgs: [{ id: 'm2', r: 'assistant', t: 'x', workspaceIds: ['ws2'] }] },
    ],
    projects: [{ id: 'p1', name: 'One', open: true }, { id: 'p2', name: 'Two', open: true }],
  }
  // No workspace in chat a yet, sharing on by default -> the project's other chat lends its workspace.
  assert.deepEqual({ id: activeWorkspaceForChat(base, 'a').id, shared: activeWorkspaceForChat(base, 'a').shared }, { id: 'ws1', shared: true })
  // Sharing off falls back to nothing.
  const off = { ...base, projects: [{ id: 'p1', name: 'One', open: true, shareWorkspaces: false }, base.projects[1]] }
  assert.deepEqual(activeWorkspaceForChat(off, 'a'), {})
  // A chat with its own workspace never borrows.
  const own = { ...base, chats: [...base.chats, { id: 'd', title: 'D', project: 'p1', msgs: [{ id: 'm3', r: 'assistant', t: 'x', workspaceIds: ['ws9'] }] }] }
  assert.deepEqual(activeWorkspaceForChat(own, 'd'), { id: 'ws9' })
  // Workspaces stay separate between projects.
  assert.notEqual(activeWorkspaceForChat(base, 'c').id, 'ws1')
})

/* Retrying a failed reply is deliberately narrow: it resends the request
 * behind a trailing failure and never rewrites history that follows it. */
test('retrying refuses to touch a failure older than the last message', () => {
  const s = () => useS.getState()
  const msgs = [
    { id: 'u1', r: 'user', t: 'hi' },
    { id: 'e1', r: 'assistant', t: 'boom', err: true },
    { id: 'u2', r: 'user', t: 'again' },
  ]
  useS.setState({ chats: [{ id: 'a', title: 'A', msgs }], chat: 'a', busy: false, notice: null })
  s().retryMsg('e1')
  assert.match(s().notice?.t ?? '', /most recent reply/)
  assert.deepEqual(s().chats[0].msgs.map((m) => m.id), ['u1', 'e1', 'u2'])
})

test('retrying a reply that did not fail is a no-op', () => {
  const s = () => useS.getState()
  const msgs = [
    { id: 'u1', r: 'user', t: 'hi' },
    { id: 'a1', r: 'assistant', t: 'fine' },
  ]
  useS.setState({ chats: [{ id: 'a', title: 'A', msgs }], chat: 'a', busy: false, notice: null })
  s().retryMsg('a1')
  assert.equal(s().notice, null)
  assert.deepEqual(s().chats[0].msgs.map((m) => m.id), ['u1', 'a1'])
})

test('permanent deletion can be undone with its position, draft and selection', () => {
  const s = () => useS.getState()
  useS.setState({ chats: [mk('a'), mk('b'), mk('c')], chat: 'b', drafts: {}, draft: '', notice: null, undo: null })
  s().patch({ draft: 'half-typed b' })
  s().chatOp('b', 'del')
  assert.deepEqual(s().chats.map((c) => c.id), ['a', 'c'])
  assert.equal(s().chat, 'a')
  assert.equal(s().notice?.undo, true)
  s().undoDelete()
  assert.deepEqual(s().chats.map((c) => c.id), ['a', 'b', 'c'])
  assert.equal(s().chat, 'b')
  assert.equal(s().drafts.b, 'half-typed b')
  assert.equal(s().draft, 'half-typed b')
  assert.equal(s().notice, null)
  assert.equal(s().undo, null)
})

/* Revert-send loads a message back into the composer. Arming alone never
 * touches the transcript, and cancelling restores the draft and every message. */
test('revert send arms the composer and cancel restores the thread', async () => {
  const s = () => useS.getState()
  useS.setState({
    chats: [{ id: 'a', title: 'A', msgs: [
      { id: 'u1', r: 'user', t: 'first', att: [{ name: 'notes.txt', kind: 'txt', size: '1 KB', text: 'hello' }] },
      { id: 'a1', r: 'assistant', t: 'reply' },
      { id: 'u2', r: 'user', t: 'second' },
    ] }],
    chat: 'a', draft: '', drafts: {}, busy: false, busyChats: {}, notice: null, revert: null, eps: [],
  })
  s().patch({ draft: 'unsent' })
  assert.equal(s().armRevert('u1'), true)
  assert.equal(s().draft, 'first')
  assert.equal(s().revert?.mid, 'u1')
  assert.deepEqual(s().revert?.att.map((a) => a.name), ['notes.txt'], 'the message attachments ride along for the composer')
  assert.equal(s().chats[0].msgs.length, 3, 'arming does not delete anything')
  // A refused send must not drop the messages either.
  assert.equal(await s().send('first', []), false)
  assert.equal(s().chats[0].msgs.length, 3)
  assert.equal(s().revert?.mid, 'u1')
  s().cancelRevert()
  assert.equal(s().draft, 'unsent')
  assert.equal(s().revert, null)
  assert.equal(s().chats[0].msgs.length, 3)
})

/* Reply actions are opt-in only where they clutter the footer: pin, bookmark
 * and new path start hidden, while the everyday picker, copy, retry and
 * delete stay visible. */
/* F22: stopping from the composer must settle the research card, not leave
 * it pulsing "Researching" until a reload repairs the status. */

/* Per-chat model settings: picking a model while a chat is open pins that
 * choice to the chat. The global selection is untouched, so the next send
 * in another chat is unaffected. */
test('picking a model pins it to the open chat only', () => {
  const s = () => useS.getState()
  useS.setState({
    chats: [{ id: 'a', title: 'A', msgs: [] }, { id: 'b', title: 'B', msgs: [] }],
    chat: 'a', sel: { k: 'ep', id: 'e0', model: 'm0' }, queued: {},
  })
  s().setChatSel({ k: 'ep', id: 'e1', model: 'm1' })
  assert.deepEqual(s().chats.find((c) => c.id === 'a').chatSel, { k: 'ep', id: 'e1', model: 'm1' })
  assert.deepEqual(s().sel, { k: 'ep', id: 'e0', model: 'm0' })
  assert.equal(s().chats.find((c) => c.id === 'b').chatSel, undefined)
})

test('per-chat params and effort pin on change and inherit again when cleared', () => {
  const s = () => useS.getState()
  useS.setState({
    chats: [{ id: 'a', title: 'A', msgs: [] }],
    chat: 'a',
    sel: null,
    params: { def: true, temp: 0.7, topp: 1, max: 4096, maxToolRounds: 8, highToolsUnlocked: false },
    effort: { m1: 'high' },
    queued: {},
  })
  s().setChatParams({ def: false, temp: 0.2 })
  assert.equal(s().chats[0].chatParams.temp, 0.2)
  assert.equal(s().params.temp, 0.7)
  s().setChatEffort('m1', 'low')
  assert.equal(s().chats[0].chatEffort.m1, 'low')
  assert.equal(s().effort.m1, 'high')
  s().clearChatSettings()
  assert.equal(s().chats[0].chatSel, undefined)
  assert.equal(s().chats[0].chatParams, undefined)
  assert.equal(s().chats[0].chatEffort, undefined)
})

test('pinning snapshots the globals, and a pinned chat can set the defaults for new chats', () => {
  const s = () => useS.getState()
  useS.setState({
    chats: [{ id: 'a', title: 'A', msgs: [] }],
    chat: 'a',
    sel: { k: 'ep', id: 'e1', model: 'm1' },
    params: { def: false, temp: 0.3, topp: 0.8, max: 2048, maxToolRounds: 3, highToolsUnlocked: false },
    effort: { m1: 'medium' },
    queued: {},
  })
  s().pinChatSettings()
  assert.deepEqual(s().chats[0].chatSel, { k: 'ep', id: 'e1', model: 'm1' })
  // A later global change leaves the pinned chat alone.
  s().patch({ sel: { k: 'ep', id: 'e2', model: 'm2' }, effort: { m1: 'max' } })
  assert.deepEqual(s().chats[0].chatSel, { k: 'ep', id: 'e1', model: 'm1' })
  assert.equal(s().chats[0].chatEffort.m1, 'medium')
  s().useChatSettingsForNewChats()
  assert.deepEqual(s().sel, { k: 'ep', id: 'e1', model: 'm1' })
  assert.equal(s().effort.m1, 'medium')
})

test('tool mode and per-chat allowances stay on their own chat', () => {
  const s = () => useS.getState()
  useS.setState({
    chats: [{ id: 'a', title: 'A', msgs: [] }, { id: 'b', title: 'B', msgs: [] }],
    chat: 'a', toolMode: 'standard', toolApproval: { memory: true }, queued: {},
  })
  s().setChatToolMode('restricted')
  assert.equal(s().chats[0].chatToolMode, 'restricted')
  assert.equal(s().toolMode, 'standard')
  s().alwaysAllowToolForChat('b', 'memory')
  assert.deepEqual(s().chats[1].chatToolAllow, { memory: false })
  assert.equal(s().toolApproval.memory, true)
})

test('queued messages can be moved, edited and removed per chat', () => {
  const s = () => useS.getState()
  useS.setState({
    chats: [{ id: 'a', title: 'A', msgs: [] }],
    chat: 'a',
    queued: { a: [{ v: 'one', att: [] }, { v: 'two', att: [] }, { v: 'three', att: [] }] },
  })
  s().queueMove('a', 2, -1)
  assert.deepEqual(s().queued.a.map((q) => q.v), ['one', 'three', 'two'])
  s().queueEdit('a', 0, 'ONE')
  assert.equal(s().queued.a[0].v, 'ONE')
  s().queueRemove('a', 1)
  assert.deepEqual(s().queued.a.map((q) => q.v), ['ONE', 'two'])
  s().queueMove('a', 0, -1)
  assert.deepEqual(s().queued.a.map((q) => q.v), ['ONE', 'two'])
})
