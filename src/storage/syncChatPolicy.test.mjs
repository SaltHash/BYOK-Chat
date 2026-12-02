import test from 'node:test'
import assert from 'node:assert/strict'
import { handleSyncPush, handleSyncPull, parseToken } from '../../server/sync.mjs'
import { memStore, sha256Hex } from '../../server/syncStore.mjs'
import { encryptChatPart, encryptSyncPayload } from './sync.ts'
import { useS } from '../store.ts'
import {
  chatStoreForPush,
  getSyncChats,
  getSyncToken,
  pullAndMerge,
  pushNow,
  resetSyncBaseline,
  setSyncChats,
  setSyncToken,
} from './syncRuntime.ts'

/* The conversation flag is shared slot state, not a local preference: the
 * server treats `chatStore: false` on a push as "erase the stored rows". A
 * device that only has the default (off) must therefore say nothing, adopt the
 * slot's policy when it links, and speak only when its user actually toggles. */

const TOKEN = `byok1-${'mnopqrstuvwxyz01'}-${'R'.repeat(43)}`

const request = (url, init = {}) => ({
  method: init.method ?? 'GET',
  url: String(url),
  headers: init.headers ?? {},
  text: async () => String(init.body ?? ''),
})

function installFetch(backend) {
  const real = globalThis.fetch
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input), 'https://app.test')
    const req = request(url.toString(), init)
    let body
    let status = 200
    try {
      if (url.pathname === '/api/sync/push') body = await handleSyncPush(req, backend)
      else if (url.pathname === '/api/sync/pull') body = await handleSyncPull(req, backend)
      else throw Object.assign(Error(`unexpected ${url.pathname}`), { status: 500 })
    } catch (error) {
      status = typeof error.status === 'number' ? error.status : 500
      body = { error: error.message, code: error.code, ...(error.seq != null ? { seq: error.seq } : {}) }
    }
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }
  return () => { globalThis.fetch = real }
}

test('a device with no chat policy neither erases nor strips a slot that stores chats', async () => {
  const backend = memStore()
  const restore = installFetch(backend)
  const previousToken = getSyncToken()
  try {
    setSyncToken(TOKEN)
    resetSyncBaseline()
    useS.setState({ chats: [], workspaces: {}, selectedRevision: {}, chat: null })

    // A fresh device has not chosen a policy, so its pushes must say nothing:
    // `false` would be an instruction to delete another device's rows.
    assert.equal(getSyncChats(), false)
    assert.equal(chatStoreForPush(), undefined)

    // Another device already filled the slot with one conversation.
    const { id, secret } = parseToken(TOKEN)
    const snapshot = { v: 4, storeVersion: 18, settings: {}, chats: [], workspaces: {}, selectedRevision: {} }
    await backend.putFull({
      id, secretHash: sha256Hex(secret), payload: await encryptSyncPayload(snapshot, TOKEN),
      storeVersion: 18, exportVersion: 4, seq: 1, baseSeq: 1, keepChats: true, chatStore: true,
    })
    await backend.putChats(id, [{
      chatId: 'c1',
      meta: await encryptChatPart({ id: 'c1', title: 'Kept' }, TOKEN, 'chat'),
      order: ['m1'], at: 1, seq: 1,
    }], 1)
    await backend.putMessages(id, [{
      chatId: 'c1', id: 'm1', ord: 0, at: 1,
      body: await encryptChatPart({ id: 'm1', r: 'user', t: 'hello' }, TOKEN, 'message'),
    }], 1)

    // Linking adopts the slot's policy instead of stripping its conversations.
    const pulled = await pullAndMerge(TOKEN)
    assert.equal(getSyncChats(), true)
    assert.equal(chatStoreForPush(), true)
    assert.equal(pulled.data.chats.length, 1)
    assert.equal(useS.getState().chats.length, 1)

    // A deliberate turn-off is still an instruction to erase, and a user
    // toggle is the only thing that may be one.
    setSyncChats(false)
    assert.equal(chatStoreForPush(), false)
    await pushNow(TOKEN)
    const page = await handleSyncPull(request(`/api/sync/pull?since=0`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ token: TOKEN }),
    }), backend)
    assert.equal(page.chatStore, false)
    assert.equal((page.messages ?? []).length, 0, 'turning chats off must delete the slot rows')
  } finally {
    restore()
    setSyncToken(previousToken)
    resetSyncBaseline()
  }
})

/* The slot's policy is learned state, not a local preference: it must not
 * survive a switch to a different slot, or a turn-off aimed at one slot would
 * erase the next one. */
test('a different slot does not inherit the previous slot chat policy', () => {
  const previous = getSyncToken()
  try {
    setSyncToken(TOKEN)
    setSyncChats(true)
    setSyncChats(false)
    assert.equal(chatStoreForPush(), false, 'an explicit turn-off is an instruction for this slot')
    setSyncToken(`byok1-${'nopqrstuvwxyz012'}-${'S'.repeat(43)}`)
    assert.equal(getSyncChats(), false, 'the local option itself is unchanged')
    assert.equal(chatStoreForPush(), undefined, 'the turn-off must not follow the user to a new slot')
  } finally {
    setSyncToken(previous)
  }
})
