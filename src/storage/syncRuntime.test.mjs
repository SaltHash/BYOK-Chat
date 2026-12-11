import test from 'node:test'
import assert from 'node:assert/strict'
import { useS } from '../store.ts'
import { applySyncData, isMissingSlot, isPermanentSyncError, readLocalData, syncRetryDelay, SYNC_LIVE_ONLY, SYNC_PUSH_RETRY_MAX_MS } from './syncRuntime.ts'

/* Sync is intentionally opt-out: every store field is configuration/content
 * and must reach the encrypted slot, except the explicit live-only list. This
 * guards against a new setting being added without also being synced. */
test('every store setting is included in the sync snapshot except live-only fields', () => {
  useS.setState({ gistToken: 'ghp_test' })
  const state = useS.getState()
  const data = readLocalData()

  assert.equal(data.settings.gistToken, 'ghp_test')

  for (const key of Object.keys(state)) {
    if (typeof state[key] === 'function') continue
    if (key === 'chats' || key === 'workspaces' || key === 'selectedRevision') continue
    if (SYNC_LIVE_ONLY.includes(key)) {
      assert.equal(key in data.settings, false, `${key} must stay device-local`)
      continue
    }
    assert.equal(key in data.settings, true, `${key} is missing from the sync snapshot`)
  }
})

test('legacy snapshots cannot replace the local open view or draft', () => {
  const chats = [{ id: 'one', title: 'One', msgs: [{ id: 'm', r: 'user', t: 'hello' }] }, { id: 'two', title: 'Two', msgs: [{ id: 'n', r: 'user', t: 'hello' }] }]
  useS.setState({ chats, chat: 'one', draft: 'local draft', newChatPending: null, activeProject: '' })
  applySyncData({ settings: { chat: 'two', draft: 'remote draft', newChatPending: 'temporary', activeProject: 'remote-project' }, chats, workspaces: {}, selectedRevision: {} })
  assert.equal(useS.getState().chat, 'one')
  assert.equal(useS.getState().draft, 'local draft')
  assert.equal(useS.getState().newChatPending, null)
  assert.equal(useS.getState().activeProject, '')
})

test('live-only runtime state never rides a sync snapshot', () => {
  useS.setState({
    busy: true,
    draft: 'half typed',
    drafts: { c1: 'draft' },
    notice: { t: 'nope' },
    flashMsg: 'saved',
    researchPanel: { mid: 'm1' },
  })
  const { settings } = readLocalData()
  for (const key of SYNC_LIVE_ONLY) assert.equal(key in settings, false)
})

/* The undo buffer and an armed revert-send are documented as session-scoped:
 * they are not persisted, so they must not travel either. A remote `revert`
 * would arm a transcript cut on this device, and the undo buffer carries a
 * whole chat (attachments included) that the shaping rules promise never to
 * upload. */
test('the delete-undo buffer and an armed revert stay on this device', () => {
  useS.setState({
    undo: { chat: { id: 'gone', title: 'Gone', msgs: [{ id: 'm', r: 'user', t: 'text' }] }, index: 0, wasOpen: false },
    revert: { chat: 'gone', mid: 'm', text: 'hello', att: [], draft: '' },
  })
  const { settings } = readLocalData()
  assert.equal('undo' in settings, false)
  assert.equal('revert' in settings, false)
  assert.ok(SYNC_LIVE_ONLY.includes('undo'))
  assert.ok(SYNC_LIVE_ONLY.includes('revert'))
})

test('a retry backs off exponentially within a bounded, jittered window', () => {
  assert.equal(syncRetryDelay(1, () => 0), 15_000)
  assert.equal(syncRetryDelay(1, () => 1), 30_000)
  assert.equal(syncRetryDelay(2, () => 0), 30_000)
  assert.equal(syncRetryDelay(2, () => 1), 60_000)
  assert.equal(syncRetryDelay(20, () => 1), SYNC_PUSH_RETRY_MAX_MS)
  assert.equal(syncRetryDelay(20, () => 0), SYNC_PUSH_RETRY_MAX_MS / 2)
  // A bad random source must never produce a negative or unbounded wait.
  assert.ok(syncRetryDelay(3, () => Number.NaN) >= 15_000)
  assert.ok(syncRetryDelay(3, () => 4) <= SYNC_PUSH_RETRY_MAX_MS)
})

test('permanent sync failures are told apart from transient ones', () => {
  const withStatus = (status, code, message = 'x') => Object.assign(Error(message), { status, code })
  assert.equal(isPermanentSyncError(withStatus(401, 'bad_token', 'Unknown or incorrect sync token.')), true)
  assert.equal(isPermanentSyncError(withStatus(403, 'forbidden')), true)
  assert.equal(isPermanentSyncError(withStatus(413, 'too_large')), true)
  assert.equal(isPermanentSyncError(Error('That sync data uses export v9; this app reads v4.')), true)
  assert.equal(isPermanentSyncError(Error('This sync data is too large to encrypt (6.1 MB; the limit is about 5.7 MB).')), true)
  assert.equal(isPermanentSyncError(Error('This sync data is too large to prepare (6.1 MB; the limit is about 6 MB before compression). Trim chats, or export a file backup instead.')), true)
  assert.equal(isPermanentSyncError(Error('This sync data is too large to store (6.1 MB sealed; the limit is about 5.7 MB). Trim chats, or export a file backup instead.')), true)
  assert.equal(isPermanentSyncError(Error('That sync record is too large to unpack on this device.')), true)
  assert.equal(isPermanentSyncError(Error('Wrong sync token or corrupted sync data.')), true)
  // Transient: another device won the race, a rate limit, a timeout, offline.
  assert.equal(isPermanentSyncError(withStatus(409, 'sync_conflict', 'Another device changed this sync slot.')), false)
  assert.equal(isPermanentSyncError(withStatus(429, 'rate_limited')), false)
  assert.equal(isPermanentSyncError(Object.assign(Error('Sync request timed out after 20 s.'), { code: 'timeout' })), false)
  assert.equal(isPermanentSyncError(Object.assign(Error('Sync slot is empty.'), { status: 404, code: 'empty' })), false)
  assert.equal(isPermanentSyncError(TypeError('Failed to fetch')), false)
})

test('a wrong token is not mistaken for an empty slot', () => {
  assert.equal(isMissingSlot(Object.assign(Error('Unknown or incorrect sync token.'), { status: 401, code: 'bad_token' })), false)
  assert.equal(isMissingSlot(Object.assign(Error('Sync slot is empty. Push from the other device first.'), { status: 404, code: 'empty' })), true)
  assert.equal(isMissingSlot(Object.assign(Error('This sync token expired.'), { status: 410, code: 'expired' })), true)
  assert.equal(isMissingSlot(TypeError('Failed to fetch')), false)
})
