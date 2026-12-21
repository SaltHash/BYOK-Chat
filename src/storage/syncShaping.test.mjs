import test from 'node:test'
import assert from 'node:assert/strict'
import { shapeChatForSync, shapeSyncData, WORKSPACE_FILE_MAX_CHARS } from './syncShaping.ts'

test('share edit tokens never travel unless credentials are opted in', () => {
  const data = {
    settings: { shares: [{ id: 's1', chatId: 'c1', url: 'https://x/s/1', token: 'owner-secret', at: 1 }] },
    chats: [], workspaces: {}, selectedRevision: {},
  }
  assert.equal(shapeSyncData(data).settings.shares[0].token, '')
  assert.equal(shapeSyncData(data).settings.shares[0].url, 'https://x/s/1')
  assert.equal(shapeSyncData(data, { includeKeys: true }).settings.shares[0].token, 'owner-secret')
})

test('credentials stay on the device unless explicitly included', () => {
  const data = {
    settings: {
      eps: [{ id: 'e', name: 'E', key: 'SECRET', headers: 'Authorization: Bearer EP' }],
      search: { keys: { exa: 'SEARCHSECRET' }, readerKey: 'READERSECRET' },
      mcps: [{ id: 'm', headers: 'Authorization: Bearer x', env: { TOKEN: 'SECRET' } }],
      gistToken: 'GISTSECRET',
      codeRun: { on: true, sandbox: { piston: { key: 'SANDBOXSECRET', endpoint: '' }, e2b: { apiKey: 'E2BSECRET' } } },
      prefs: { showBy: true },
    },
    chats: [], workspaces: {}, selectedRevision: {},
  }
  const stripped = shapeSyncData(data)
  assert.equal(stripped.settings.eps[0].key, '')
  assert.equal(stripped.settings.eps[0].headers, '')
  assert.equal(stripped.settings.gistToken, '')
  assert.equal(stripped.settings.codeRun.sandbox.piston.key, '')
  assert.equal(stripped.settings.codeRun.sandbox.e2b.apiKey, '')
  assert.equal(stripped.settings.codeRun.on, true)
  assert.deepEqual(stripped.settings.search.keys, {})
  assert.equal(stripped.settings.search.readerKey, '')
  assert.equal(stripped.settings.mcps[0].headers, '')
  // A local MCP server's env block is a credential store, like the headers.
  assert.deepEqual(stripped.settings.mcps[0].env, { TOKEN: '' })
  assert.equal(stripped.settings.prefs.showBy, true)

  const kept = shapeSyncData(data, { includeKeys: true })
  assert.equal(kept.settings.eps[0].key, 'SECRET')
  assert.equal(kept.settings.eps[0].headers, 'Authorization: Bearer EP')
  assert.equal(kept.settings.gistToken, 'GISTSECRET')
  assert.equal(kept.settings.codeRun.sandbox.piston.key, 'SANDBOXSECRET')
  assert.equal(kept.settings.codeRun.sandbox.e2b.apiKey, 'E2BSECRET')
  assert.deepEqual(kept.settings.search.keys, { exa: 'SEARCHSECRET' })
  assert.equal(kept.settings.mcps[0].headers, 'Authorization: Bearer x')
  assert.deepEqual(kept.settings.mcps[0].env, { TOKEN: 'SECRET' })
})

test('only the newest workspace revision travels, and a huge file says it was cut', () => {
  const data = {
    settings: {},
    chats: [],
    workspaces: {
      w: {
        name: 'W',
        revisions: [
          { id: 'r1', files: [{ path: 'old', content: 'x' }] },
          { id: 'r2', files: [{ path: 'huge', content: 'x'.repeat(WORKSPACE_FILE_MAX_CHARS + 500) }, { path: 'new', content: 'ok' }] },
        ],
      },
    },
    selectedRevision: { w: 'r2' },
  }
  const shaped = shapeSyncData(data, { chats: true })
  assert.equal(shaped.workspaces.w.revisions.length, 1)
  assert.equal(shaped.workspaces.w.revisions[0].id, 'r2')
  const huge = shaped.workspaces.w.revisions[0].files[0]
  assert.equal(huge.truncated, true)
  assert.ok(huge.content.length <= WORKSPACE_FILE_MAX_CHARS + 1)
})
