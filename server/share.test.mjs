import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { sanitizeSharedChat, handleShareCreate, handleShareGet, handleShareUpdate } from './share.mjs'
import { memStore } from './shareStore.mjs'

const req = (body) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
})
const seedId = () => 'abcDEF123_-x'

test('a snapshot keeps only title, text, and byline; private fields never enter a share', () => {
  const snap = sanitizeSharedChat({
    title: '  My   chat ',
    msgs: [
      { r: 'user', t: 'hello', att: [{ name: 'secret.png' }], ctx: ['x'] },
      { r: 'assistant', t: 'hi there', by: 'OpenAI · gpt-4o', toolRounds: [{ calls: [{ result: 'TOKEN' }] }], reasoning: 'hidden', sys: 'system prompt' },
      { r: 'assistant', t: '   ' },
      { r: 'system', t: 'never shared' },
      { r: 'assistant', t: 42 },
    ],
  })
  assert.equal(snap.title, 'My chat')
  assert.equal(snap.v, 1)
  assert.deepEqual(snap.msgs.map((m) => m.r), ['user', 'assistant'])
  assert.equal(snap.msgs[1].by, 'OpenAI · gpt-4o')
  const json = JSON.stringify(snap)
  for (const leak of ['secret.png', 'hidden', 'system prompt', 'TOKEN']) assert.ok(!json.includes(leak), leak)
  assert.equal(sanitizeSharedChat(null), null)
  assert.equal(sanitizeSharedChat({ msgs: [] }), null)
})

test('create then get round-trips; empty and oversized bodies are rejected with stable codes', async () => {
  const backend = memStore()
  const created = await handleShareCreate(req({ chat: { title: 'Round trip', msgs: [{ r: 'user', t: 'q' }, { r: 'assistant', t: 'a', by: 'model' }] } }), backend, seedId)
  assert.equal(created.ok, true)
  assert.equal(created.messages, 2)
  assert.equal(created.url, '/api/share/abcDEF123_-x')
  assert.ok(created.token.length >= 20)
  const got = await handleShareGet(created.id, backend)
  assert.equal(got.title, 'Round trip')
  assert.equal(got.msgs[1].t, 'a')
  await assert.rejects(() => handleShareGet('missing12345', backend), /was not found/)
  await assert.rejects(() => handleShareCreate(req({ chat: { msgs: [] } }), backend, seedId), (e) => e.code === 'empty' && e.status === 400)
  await assert.rejects(() => handleShareCreate(req('not json'), backend, seedId), (e) => e.code === 'bad_json' && e.status === 400)
  const huge = { method: 'POST', headers: { 'content-length': String(9_000_000) }, text: async () => '' }
  await assert.rejects(() => handleShareCreate(huge, backend, seedId), (e) => e.code === 'too_large' && e.status === 413)
})

test('a private share refuses reads without the owner token and never echoes the token hash', async () => {
  const backend = memStore()
  const created = await handleShareCreate(req({ chat: { msgs: [{ r: 'user', t: 'secret' }] }, private: true }), backend, seedId)
  assert.equal(created.private, true)
  await assert.rejects(() => handleShareGet(created.id, backend), (e) => e.code === 'private' && e.status === 403)
  await assert.rejects(() => handleShareGet(created.id, backend, 'wrong-token'), (e) => e.code === 'private')
  const got = await handleShareGet(created.id, backend, created.token)
  assert.equal(got.msgs[0].t, 'secret')
  assert.equal(got.private, true)
  assert.equal('token' in got, false)
  assert.equal('tokenHash' in got, false)
})

test('updates require the owner token, can flip privacy and content, and omitting privacy keeps it private', async () => {
  const backend = memStore()
  const created = await handleShareCreate(req({ chat: { title: 'v1', msgs: [{ r: 'user', t: 'one' }] } }), backend, seedId)
  await assert.rejects(
    () => handleShareUpdate(created.id, req({ chat: { msgs: [{ r: 'user', t: 'two' }] } }), backend),
    (e) => e.code === 'forbidden' && e.status === 403,
  )
  const updated = await handleShareUpdate(created.id, req({ token: created.token, chat: { title: 'v2', msgs: [{ r: 'user', t: 'two' }] }, private: true }), backend)
  assert.equal(updated.private, true)
  await assert.rejects(() => handleShareGet(created.id, backend), (e) => e.code === 'private')
  const got = await handleShareGet(created.id, backend, created.token)
  assert.equal(got.title, 'v2')
  assert.equal(got.msgs[0].t, 'two')
  // An update that omits chat keeps the snapshot; omitting privacy keeps it private.
  await handleShareUpdate(created.id, req({ token: created.token, chat: { msgs: [{ r: 'user', t: 'secret v2' }] } }), backend)
  await assert.rejects(() => handleShareGet(created.id, backend), (e) => e.code === 'private')
  assert.equal((await handleShareGet(created.id, backend, created.token)).msgs[0].t, 'secret v2')
  // The owner can also make it public again.
  await handleShareUpdate(created.id, req({ token: created.token, private: false }), backend)
  const publicAgain = await handleShareGet(created.id, backend)
  assert.equal(publicAgain.msgs[0].t, 'secret v2')
  assert.equal(publicAgain.private, false)
})

test('an existing share cannot grow the in-memory store past its byte cap', () => {
  const script = `
    const { memStore } = await import('./server/shareStore.mjs')
    const store = memStore({ maxRows: 4, maxBytes: 900 })
    await store.put('existing', { title: 'small', msgs: [{ r: 'user', t: 'x'.repeat(100) }] })
    let refused = null
    try { await store.put('existing', { title: 'big', msgs: [{ r: 'user', t: 'x'.repeat(2000) }] }) }
    catch (e) { refused = { code: e.code, status: e.status } }
    const kept = await store.get('existing')
    await store.put('existing', { title: 'smaller', msgs: [{ r: 'user', t: 'ok' }] })
    const after = await store.get('existing')
    for (let i = 0; i < 3; i++) await store.put('row' + i, { n: i })
    let rowRefused = null
    try { await store.put('extra', { n: 99 }) }
    catch (e) { rowRefused = e.code }
    console.log(JSON.stringify({ refused, kept: kept?.payload?.title, after: after?.payload?.title, rowRefused }))
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  const out = JSON.parse(result.stdout.trim())
  assert.deepEqual(out.refused, { code: 'store_full', status: 503 })
  assert.equal(out.kept, 'small')
  assert.equal(out.after, 'smaller')
  assert.equal(out.rowRefused, 'store_full')
})
