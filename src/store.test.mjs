import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_PREFS, useS } from './store.ts'

const mk = (id) => ({ id, title: id, msgs: [] })
const { pruneChatForPersist } = await import('./persistence.ts')
const { restoreAttachmentBytes } = await import('./storage/boot.ts')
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

test('switching chats while setting a draft stores it on the chat being opened', () => {
  const s = () => useS.getState()
  seed()
  s().patch({ draft: 'outgoing' })
  s().patch({ chat: 'b', draft: 'incoming' })
  assert.equal(s().draft, 'incoming')
  assert.equal(s().drafts.b, 'incoming')
  assert.equal(s().drafts.a, 'outgoing')
  s().patch({ chat: 'a' })
  assert.equal(s().draft, 'outgoing')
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

test('model choice is global: picking a model sets the one selection and leaves chats clean', () => {
  const s = () => useS.getState()
  useS.setState({
    chats: [{ id: 'a', title: 'A', msgs: [{ id: 'm1', r: 'user', t: 'hi' }] }],
    chat: 'a', sel: { k: 'ep', id: 'e0', model: 'm0' }, queued: {},
  })
  s().patch({ sel: { k: 'ep', id: 'e1', model: 'm1' } })
  assert.deepEqual(s().sel, { k: 'ep', id: 'e1', model: 'm1' })
  assert.equal(s().chats[0].chatSel, undefined)
})

test('saved per-chat model fields are stripped on persist and never written back', async () => {
  const { pruneChatForPersist } = await import('./persistence.ts')
  const dirty = { id: 'a', title: 'A', chatSel: { k: 'ep', id: 'e1', model: 'm1' }, chatParams: { def: false }, chatEffort: { m1: 'low' }, chatToolMode: 'off', chatToolAllow: { x: false }, msgs: [{ id: 'm1', r: 'user', t: 'hi' }] }
  const lean = pruneChatForPersist(dirty)
  assert.equal(lean.chatSel, undefined)
  assert.equal(lean.chatParams, undefined)
  assert.equal(lean.chatEffort, undefined)
  assert.equal(lean.chatToolMode, undefined)
  assert.equal(lean.chatToolAllow, undefined)
  assert.equal(lean.msgs.length, 1)
})

test('stopping a research card dispatches the message queued behind it', async () => {
  const s = () => useS.getState()
  useS.setState({
    chats: [{ id: 'a', title: 'A', msgs: [
      { id: 'u1', r: 'user', t: 'deep research on fusion' },
      { id: 'r1', r: 'assistant', t: '', research: { id: 'rs', query: 'fusion', tier: 'standard', status: 'running', steps: [], startedAt: 0 } },
    ] }],
    chat: 'a',
    eps: [],
    busy: true,
    busyChats: { a: true },
    queued: { a: [{ v: 'queued message', att: [] }] },
    notice: null,
    runJournal: {},
  })
  s().stopResearch('r1')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(s().chats[0].msgs[1].research.status, 'stopped')
  assert.equal(s().queued.a.length, 0, 'the queued message is dispatched, not stranded')
})

test('chatOp clear wipes messages, compaction, bookmarks, forks, queued turns and revert state', () => {
  const s = () => useS.getState()
  useS.setState({
    chats: [{
      id: 'a', title: 'A',
      msgs: [{ id: 'u1', r: 'user', t: 'hi' }, { id: 'a1', r: 'assistant', t: 'hello' }],
      compact: { through: 'a1', summary: 'handoff', at: 1 },
      bookmarks: ['a1'],
      fork: { id: 'f1', at: 'u1', branches: [] },
    }],
    chat: 'a',
    busy: true,
    busyChats: { a: true },
    queued: { a: [{ v: 'next', att: [] }] },
    revert: { chat: 'a', mid: 'u1', att: [] },
  })
  s().chatOp('a', 'clear')
  assert.deepEqual(s().chats[0].msgs, [])
  assert.equal(s().chats[0].compact, undefined)
  assert.equal(s().chats[0].bookmarks, undefined)
  assert.equal(s().chats[0].fork, undefined)
  assert.equal(s().busy, false)
  assert.equal(s().queued.a, undefined)
  assert.equal(s().revert, null)
})

/* Attachment bytes live in durable storage keyed by message id. Clearing,
 * deleting, reverting or compacting a chat must drop the bytes of every
 * message that leaves, including inactive branch paths. */
test('clearing a chat drops attachment bytes from live and fork paths', async () => {
  const s = () => useS.getState()
  const { persistAttachmentBytes, blobIdFor } = await import('./storage/boot.ts')
  const { blobGet } = await import('./storage/durable.ts')
  const live = { name: 'live.txt', kind: 'txt', size: '1 KB', text: 'LIVE' }
  const old = { name: 'old.txt', kind: 'txt', size: '1 KB', text: 'OLD' }
  useS.setState({
    chats: [{ id: 'a', title: 'A', msgs: [
      { id: 'qm1', r: 'user', t: 'hi', att: [live], fork: { ai: 0, paths: [[{ id: 'qm2', r: 'user', t: 'old', att: [old] }]] } },
    ] }],
    chat: 'a', busy: false, busyChats: {}, queued: {}, undo: null, notice: null,
  })
  await persistAttachmentBytes('qm1', [live])
  await persistAttachmentBytes('qm2', [old])
  assert.ok(await blobGet(blobIdFor('qm1', 0, 'live.txt')))
  assert.ok(await blobGet(blobIdFor('qm2', 0, 'old.txt')))
  s().chatOp('a', 'clear')
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(await blobGet(blobIdFor('qm1', 0, 'live.txt')), null)
  assert.equal(await blobGet(blobIdFor('qm2', 0, 'old.txt')), null)
})

test('compacting and committing a delete drop the attachment bytes they remove', async () => {
  const s = () => useS.getState()
  const { persistAttachmentBytes, blobIdFor } = await import('./storage/boot.ts')
  const { blobGet } = await import('./storage/durable.ts')
  const tempAtt = { name: 'temp.txt', kind: 'txt', size: '1 KB', text: 'TEMP' }
  const keptAtt = { name: 'kept.txt', kind: 'txt', size: '1 KB', text: 'KEPT' }
  useS.setState({
    chats: [
      { id: 'ct1', title: 'T', temporary: true, expiresAt: Date.now() - 1000, msgs: [{ id: 'cm1', r: 'user', t: 'x', att: [tempAtt] }] },
      { id: 'ck1', title: 'K', msgs: [{ id: 'cm2', r: 'user', t: 'y', att: [keptAtt] }] },
    ],
    chat: 'ck1', busy: false, busyChats: {}, queued: {}, undo: null, notice: null,
  })
  await persistAttachmentBytes('cm1', [tempAtt])
  await persistAttachmentBytes('cm2', [keptAtt])
  s().compactStorage()
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(await blobGet(blobIdFor('cm1', 0, 'temp.txt')), null)
  assert.ok(await blobGet(blobIdFor('cm2', 0, 'kept.txt')))
  s().chatOp('ck1', 'del')
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.ok(await blobGet(blobIdFor('cm2', 0, 'kept.txt')), 'undo window keeps the bytes')
  useS.setState({ chats: [{ id: 'cz1', title: 'Z', msgs: [] }], chat: 'cz1' })
  s().chatOp('cz1', 'del')
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(await blobGet(blobIdFor('cm2', 0, 'kept.txt')), null)
})

/* Editing a message gives it a fresh id; its uploaded file bytes must be
 * stored under that new id too, or the next reload has metadata only. */
test('editing a message with an attachment keeps its bytes for the new message id', async () => {
  const s = () => useS.getState()
  useS.setState({
    chats: [{ id: 'a', title: 'a', msgs: [{ id: 'old-msg', r: 'user', t: 'look', att: [{ name: 'scan.pdf', kind: 'pdf', size: '1 KB', data: 'PDFBYTES' }] }] }],
    chat: 'a', draft: '', drafts: {}, busy: false, busyChats: {}, queued: {}, revert: null, undo: null,
    eps: [{ id: 'e1', name: 'Test', type: 'openai', url: 'https://api.example.com', key: '', model: 'm', models: ['m', 'm1'], on: true }],
  })
  assert.equal(s().editMsg('old-msg', 'edited'), true)
  s().stopAll()
  await new Promise((resolve) => setTimeout(resolve, 25))
  const edited = s().chats[0].msgs.find((m) => m.t === 'edited')
  assert.ok(edited && edited.id !== 'old-msg')
  const saved = pruneChatForPersist({ id: 'a', msgs: [edited] })
  assert.equal('data' in saved.msgs[0].att[0], false)
  assert.equal(await restoreAttachmentBytes([saved]), 1)
  assert.equal(saved.msgs[0].att[0].data, 'PDFBYTES')
})
