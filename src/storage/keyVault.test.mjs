import test from 'node:test'
import assert from 'node:assert/strict'

/* `keyVault` reads `localStorage` when it loads, so the stub has to exist
 * before the import. Node has WebCrypto (PBKDF2 + AES-GCM) built in, so the
 * real sealing path is exercised, not a mock. */
const values = new Map()
globalThis.localStorage = {
  getItem: (k) => values.get(k) ?? null,
  setItem: (k, v) => { values.set(k, String(v)) },
  removeItem: (k) => { values.delete(k) },
  key: (i) => [...values.keys()][i] ?? null,
  get length() { return values.size },
}

const {
  VAULT_KEY, hasCredentials, removeVault, openVault, sealVault, storedHasCredentials,
  stripVaultSecrets, stripStoredSecrets, vaultArmed, vaultEnabled, vaultRecord,
  vaultSecretsFrom, canonicalSecrets, vaultOptions,
} = await import('./keyVault.ts')
const { VAULT_OPTION_DEFAULTS } = await import('./vaultKdf.ts')

const payload = (state) => JSON.stringify({ version: 1, state })

/** Every credential field this device can hold, in one store-shaped object. */
const liveState = () => ({
  eps: [
    { id: 'e1', name: 'OpenAI', key: 'sk-secret-one', headers: 'Authorization: Bearer hdr-secret' },
    { id: 'e2', name: 'Local', key: '', headers: '' },
  ],
  search: { provider: 'tavily', keys: { tavily: 'tv-secret', brave: '' }, readerKey: 'jr-secret' },
  gistToken: 'gh-secret',
  mcps: [
    { id: 'm1', name: 'local', headers: 'Authorization: Bearer mcp-hdr-secret', env: { API_KEY: 'mcp-env-secret', OTHER: '' } },
    { id: 'm2', name: 'empty', headers: '', env: {} },
  ],
  shares: [{ id: 's1', token: 'share-token-secret' }, { id: 's2', token: '' }],
  codeRun: { sandbox: { piston: { key: 'sandbox-secret' }, judge0: { key: '' } } },
  prefs: { fontBody: 'system' },
  chats: [{ id: 'c1', msgs: [] }],
})

const SECRETS = [
  'sk-secret-one', 'hdr-secret', 'tv-secret', 'jr-secret', 'gh-secret',
  'mcp-hdr-secret', 'mcp-env-secret', 'share-token-secret', 'sandbox-secret',
]

test('the stripped copy keeps every credential field but none of its values', () => {
  const raw = payload(liveState())
  const out = JSON.parse(stripVaultSecrets(raw))
  assert.equal(out.state.eps[0].key, '')
  assert.equal(out.state.eps[0].headers, '', 'an endpoint header block is a credential too')
  assert.equal(out.state.eps[0].name, 'OpenAI', 'the endpoint itself survives')
  assert.equal(out.state.search.keys.tavily, '')
  assert.equal(out.state.search.provider, 'tavily', 'provider choice is not a secret')
  assert.equal(out.state.search.readerKey, '')
  assert.equal(out.state.gistToken, '')
  assert.deepEqual(out.state.mcps[0].env, { API_KEY: '', OTHER: '' }, 'env names stay, values go')
  assert.equal(out.state.mcps[0].headers, '')
  assert.equal(out.state.mcps[0].name, 'local')
  assert.equal(out.state.shares[0].token, '')
  assert.equal(out.state.shares[0].id, 's1')
  assert.equal(out.state.codeRun.sandbox.piston.key, '')
  assert.equal(out.state.prefs.fontBody, 'system')
  assert.equal(out.state.chats[0].id, 'c1')
  const stripped = stripVaultSecrets(raw)
  for (const secret of SECRETS) assert.ok(!stripped.includes(secret), `${secret} must not survive in the stored copy`)
})

test('stripping leaves anything that is not a persist payload alone', () => {
  assert.equal(stripVaultSecrets('not json'), 'not json')
  assert.deepEqual(JSON.parse(stripVaultSecrets(JSON.stringify({ a: 1 }))), { a: 1 })
})

test('the live store is read into the vault payload by id', () => {
  assert.deepEqual(vaultSecretsFrom(liveState()), {
    v: 2,
    eps: { e1: 'sk-secret-one' },
    headers: { e1: 'Authorization: Bearer hdr-secret' },
    search: { tavily: 'tv-secret' },
    reader: 'jr-secret',
    gist: 'gh-secret',
    mcps: { m1: { env: { API_KEY: 'mcp-env-secret' }, headers: 'Authorization: Bearer mcp-hdr-secret' } },
    shares: { s1: 'share-token-secret' },
    sandbox: { piston: 'sandbox-secret' },
  })
  assert.equal(hasCredentials(liveState()), true)
  assert.equal(hasCredentials({ eps: [{ id: 'e1', key: '' }], search: { keys: {} }, mcps: [], shares: [], codeRun: { sandbox: {} } }), false)
})

test('seal then open gives every credential back, and the record holds no plaintext', async () => {
  const secrets = vaultSecretsFrom(liveState())
  await sealVault(secrets, 'correct horse battery')
  assert.ok(vaultEnabled())
  assert.ok(vaultArmed(), 'a device with a vault always writes a stripped copy')
  const raw = vaultRecord()
  assert.ok(raw && raw.length > 100)
  assert.match(raw, /BYOK-VAULT-v3/, 'new records use the self-describing envelope')
  for (const secret of SECRETS) assert.ok(!raw.includes(secret), 'the sealed record must not contain the credential')
  const opened = await openVault('correct horse battery')
  assert.deepEqual(opened.secrets, secrets)
  assert.deepEqual(opened.options, VAULT_OPTION_DEFAULTS, 'the default vault keeps the legacy cost')
})

test('the chosen work factors are authenticated in the record and come back on open', async () => {
  const secrets = vaultSecretsFrom(liveState())
  const options = { hash: 'SHA-512', iterations: 100_000, lanes: 2, memoryMiB: 4, cipher: 'AES-GCM-192', postQuantum: false }
  await sealVault(secrets, 'correct horse battery', options)
  assert.deepEqual(JSON.parse(vaultRecord()).kdf, options)
  assert.deepEqual(vaultOptions(), options)
  const opened = await openVault('correct horse battery')
  assert.deepEqual(opened.secrets, secrets)
  assert.deepEqual(opened.options, options)
})

test('post-quantum pins SHA-512 and AES-256 in the header', async () => {
  const secrets = vaultSecretsFrom(liveState())
  await sealVault(secrets, 'correct horse battery', { ...VAULT_OPTION_DEFAULTS, hash: 'SHA-256', cipher: 'AES-GCM-128', postQuantum: true })
  const opened = await openVault('correct horse battery')
  assert.equal(opened.options.postQuantum, true)
  assert.equal(opened.options.hash, 'SHA-512')
  assert.equal(opened.options.cipher, 'AES-GCM-256')
  assert.deepEqual(opened.secrets, secrets)
})

test('absurd options are clamped before any work starts', async () => {
  const secrets = vaultSecretsFrom(liveState())
  await sealVault(secrets, 'correct horse battery', {
    hash: 'SHA-256', iterations: 1e12, lanes: 99, memoryMiB: -1e9, cipher: 'AES-GCM-128', postQuantum: false,
  })
  const opened = await openVault('correct horse battery')
  // Four lanes are allowed, but the total budget is not: 2,000,000 / 4.
  assert.deepEqual(opened.options, { hash: 'SHA-256', iterations: 500_000, lanes: 4, memoryMiB: 0, cipher: 'AES-GCM-128', postQuantum: false })
  assert.deepEqual(opened.secrets, secrets)
})

test('a record sealed by the first build still opens, with the new sections empty', async () => {
  // v1 payload: no headers, MCP, share or sandbox sections.
  await sealVault({ eps: { e1: 'sk-old' }, search: { tavily: 'tv-old' }, reader: 'r-old', gist: 'g-old' }, 'correct horse battery')
  const { secrets: opened } = await openVault('correct horse battery')
  assert.equal(opened.eps.e1, 'sk-old')
  assert.deepEqual(opened.headers, {})
  assert.deepEqual(opened.mcps, {})
  assert.deepEqual(opened.shares, {})
  assert.deepEqual(opened.sandbox, {})
})

test('a wrong passphrase opens nothing', async () => {
  await assert.rejects(openVault('wrong passphrase'), /Wrong passphrase/)
})

test('the canonical form ignores ordering, so an unchanged payload is not resealed', () => {
  const a = vaultSecretsFrom(liveState())
  const b = vaultSecretsFrom({ ...liveState(), eps: [...liveState().eps].reverse(), mcps: [...liveState().mcps].reverse() })
  assert.equal(canonicalSecrets(a), canonicalSecrets(b))
})

test('enabling the vault blanks the copy already on disk', () => {
  values.set('byok.v1', payload(liveState()))
  assert.equal(storedHasCredentials(), true)
  stripStoredSecrets()
  const stored = values.get('byok.v1')
  for (const secret of SECRETS) assert.ok(!stored.includes(secret))
  assert.equal(storedHasCredentials(), false, 'the read-back the removal path relies on')
})

test('removing the vault stops stripping', () => {
  removeVault()
  assert.equal(vaultEnabled(), false)
  assert.equal(vaultArmed(), false)
  assert.equal(values.has(VAULT_KEY), false)
})
