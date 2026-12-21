import test from 'node:test'
import assert from 'node:assert/strict'

/* Integration test: the real store, the real persist middleware and the real
 * coalesced storage against a `localStorage` stub. The unit tests prove the
 * sealing; this proves what actually reaches disk, which is the property the
 * vault exists for — and the write-back that removal depends on.
 *
 * The stub has to exist before the store is imported: zustand hydrates and
 * migrates on import. */
const values = new Map()
globalThis.localStorage = {
  getItem: (k) => values.get(k) ?? null,
  setItem: (k, v) => { values.set(k, String(v)) },
  removeItem: (k) => { values.delete(k) },
  key: (i) => [...values.keys()][i] ?? null,
  get length() { return values.size },
}

const { useS } = await import('../store.ts')
const { persistStorage } = await import('../persistence.ts')
const { VAULT_KEY, openVault } = await import('./keyVault.ts')
const { VAULT_OPTION_DEFAULTS } = await import('./vaultKdf.ts')
const { changeVaultSecurity, disableVault, enableVault, lockVault, unlockVault } = await import('./vaultRuntime.ts')

const PASS = 'correct horse battery'
const SECRETS = [
  'sk-live-key', 'Bearer hdr-secret', 'tv-live-key', 'reader-live-key', 'ghp_live',
  'Bearer mcp-hdr-live', 'mcp-env-live', 'share-owner-live', 'sandbox-live-key',
]

const disk = () => values.get('byok.v1') ?? ''
const settle = () => persistStorage.flush()

/** Seed every credential field through the store, exactly as the UI would. */
function seed() {
  const s = useS.getState()
  s.patch({
    eps: [{
      id: 'e1', name: 'OpenAI', type: 'openai', url: 'https://api.example.com', key: 'sk-live-key',
      headers: 'Authorization: Bearer hdr-secret', model: 'm', models: ['m'], modelsAt: 1, prices: {}, on: true,
    }],
    search: { ...s.search, keys: { ...s.search.keys, tavily: 'tv-live-key' }, readerKey: 'reader-live-key' },
    gistToken: 'ghp_live',
    mcps: [{
      id: 'm1', name: 'Local MCP', transport: 'stdio', command: 'node', args: [], on: true,
      headers: 'Authorization: Bearer mcp-hdr-live', env: { API_KEY: 'mcp-env-live' },
    }],
    shares: [{ id: 's1', chatId: 'c1', url: 'https://example.com/s/1', token: 'share-owner-live', hash: 'h', at: 1, auto: false, private: true }],
    codeRun: {
      ...s.codeRun,
      sandbox: { ...s.codeRun.sandbox, piston: { ...s.codeRun.sandbox.piston, key: 'sandbox-live-key' } },
    },
  })
  settle()
}

test('enabling the vault leaves no credential on disk', async () => {
  seed()
  assert.ok(disk().includes('sk-live-key'), 'the fixture must start with a plain copy')
  await enableVault(PASS, VAULT_OPTION_DEFAULTS)
  settle()
  for (const secret of SECRETS) assert.ok(!disk().includes(secret), `${secret} must not remain in storage`)
  assert.ok(values.has(VAULT_KEY))
})

test('locking clears memory and disk without losing the sealed values', async () => {
  lockVault()
  settle()
  const s = useS.getState()
  assert.equal(s.eps[0].key, '')
  assert.equal(s.eps[0].headers, '')
  assert.equal(s.gistToken, '')
  assert.equal(s.codeRun.sandbox.piston.key, '')
  for (const secret of SECRETS) assert.ok(!disk().includes(secret))
  const { secrets: sealed } = await openVault(PASS)
  assert.equal(sealed.eps.e1, 'sk-live-key')
  assert.equal(sealed.headers.e1, 'Authorization: Bearer hdr-secret')
  assert.equal(sealed.mcps.m1.env.API_KEY, 'mcp-env-live')
  assert.equal(sealed.shares.s1, 'share-owner-live')
  assert.equal(sealed.sandbox.piston, 'sandbox-live-key')
})

test('a credential that arrives while locked is kept and sealed at unlock', async () => {
  // The UI disables these fields while locked; this is the non-UI path (a
  // config import, a console call) that must not silently vanish.
  useS.getState().patch({ eps: useS.getState().eps.map((ep) => ({ ...ep, key: 'sk-typed-while-locked' })) })
  settle()
  assert.ok(!disk().includes('sk-typed-while-locked'), 'it must not be written in plain text')

  await unlockVault(PASS)
  assert.equal(useS.getState().eps[0].key, 'sk-typed-while-locked', 'the newer value wins over the sealed one')
  assert.equal(useS.getState().eps[0].headers, 'Authorization: Bearer hdr-secret', 'the rest is restored')
  const { secrets: sealed } = await openVault(PASS)
  assert.equal(sealed.eps.e1, 'sk-typed-while-locked', 'and it is in the sealed record, not just in memory')
})

test('a credential edited after enabling is resealed, not lost on reload', async () => {
  const s = useS.getState()
  s.patch({ codeRun: { ...s.codeRun, sandbox: { ...s.codeRun.sandbox, judge0: { ...s.codeRun.sandbox.judge0, key: 'judge-after-enable' } } } })
  settle()
  // The runtime watcher subscribes inside enableVault; the debounce is 600ms.
  await new Promise((r) => setTimeout(r, 1200))
  const { secrets } = await openVault(PASS)
  assert.equal(secrets.sandbox.judge0, 'judge-after-enable', 'the edit reached the sealed record')
})

test('changing security re-encrypts the record without locking', async () => {
  const before = values.get(VAULT_KEY)
  const options = { hash: 'SHA-512', iterations: 100_000, lanes: 2, memoryMiB: 0, cipher: 'AES-GCM-256', postQuantum: true }
  await changeVaultSecurity(options)
  const after = values.get(VAULT_KEY)
  assert.notEqual(after, before, 'the record is actually replaced')
  assert.deepEqual(JSON.parse(after).kdf, options)
  const { secrets, options: stored } = await openVault(PASS)
  assert.deepEqual(stored, options)
  assert.equal(secrets.eps.e1, 'sk-typed-while-locked')
  assert.equal(useS.getState().eps[0].key, 'sk-typed-while-locked', 'the vault stays unlocked')
})

test('removing the vault writes the credentials back to disk', () => {
  const live = useS.getState()
  assert.equal(live.eps[0].key, 'sk-typed-while-locked')

  disableVault()
  const text = disk()
  assert.ok(!values.has(VAULT_KEY), 'the sealed record is gone')
  assert.ok(text.includes('sk-typed-while-locked'), 'endpoint key')
  assert.ok(text.includes('Bearer hdr-secret'), 'endpoint headers')
  assert.ok(text.includes('tv-live-key'), 'search key')
  assert.ok(text.includes('reader-live-key'), 'reader key')
  assert.ok(text.includes('ghp_live'), 'gist token')
  assert.ok(text.includes('mcp-env-live'), 'MCP env value')
  assert.ok(text.includes('Bearer mcp-hdr-live'), 'MCP headers')
  assert.ok(text.includes('share-owner-live'), 'share token')
  assert.ok(text.includes('sandbox-live-key'), 'sandbox key')
})

/* A vault must survive a reload with the default sandbox state (`sandbox.provider`
 * is a string next to the provider configs). Enabling, unlocking, locking and
 * unlocking again must never turn the selector into an object or throw. Run in
 * a child process so the store and vault modules start clean. */
test('the vault keeps the sandbox provider selector through enable, unlock and lock', async () => {
  const { spawnSync } = await import('node:child_process')
  const script = `
    const values = new Map();
    globalThis.localStorage = {
      getItem: (k) => values.get(k) ?? null,
      setItem: (k, v) => { values.set(k, String(v)) },
      removeItem: (k) => { values.delete(k) },
      key: (i) => [...values.keys()][i] ?? null,
      get length() { return values.size },
    };
    const { useS } = await import('./src/store.ts');
    const { vaultSecretsFrom } = await import('./src/storage/keyVault.ts');
    const { disableVault, enableVault, lockVault, unlockVault } = await import('./src/storage/vaultRuntime.ts');
    const { VAULT_OPTION_DEFAULTS } = await import('./src/storage/vaultKdf.ts');
    const { persistStorage } = await import('./src/persistence.ts');
    const PASS = 'correct horse battery';
    const s = () => useS.getState();
    if (typeof s().codeRun.sandbox.provider !== 'string') throw Error('default provider is not a string');
    s().patch({ codeRun: { ...s().codeRun, sandbox: { ...s().codeRun.sandbox, provider: 'piston', piston: { ...s().codeRun.sandbox.piston, key: 'sbx-secret' } } } });
    persistStorage.flush();
    await enableVault(PASS, VAULT_OPTION_DEFAULTS);
    const disk = JSON.parse(values.get('byok.v1')).state.codeRun.sandbox;
    if (disk.provider !== 'piston') throw Error('strip changed provider: ' + JSON.stringify(disk.provider));
    if (disk.piston.key !== '') throw Error('piston key was not blanked');
    await unlockVault(PASS);
    if (s().codeRun.sandbox.provider !== 'piston') throw Error('unlock changed provider');
    lockVault();
    if (s().codeRun.sandbox.provider !== 'piston') throw Error('lock changed provider: ' + JSON.stringify(s().codeRun.sandbox.provider));
    await unlockVault(PASS);
    if (s().codeRun.sandbox.provider !== 'piston') throw Error('unlock after lock changed provider');
    if (s().codeRun.sandbox.piston.key !== 'sbx-secret') throw Error('piston key was not restored');
    disableVault();
    if (vaultSecretsFrom(s()).sandbox.piston !== 'sbx-secret') throw Error('disable lost the key');
  `
  const result = spawnSync(process.execPath, ['--import', './tests/register-loader.mjs', '--input-type=module', '-e', script], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
})
