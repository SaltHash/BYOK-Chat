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
  VAULT_KEY, removeVault, openVault, sealVault, stripVaultSecrets, vaultArmed,
  vaultEnabled, vaultSecretsFrom, stripStoredSecrets, vaultRecord,
} = await import('./keyVault.ts')

const payload = (state) => JSON.stringify({ version: 1, state })

test('the stripped copy keeps the credential fields but not their values', () => {
  const raw = payload({
    eps: [{ id: 'e1', name: 'OpenAI', key: 'sk-secret-one' }, { id: 'e2', name: 'Local', key: '' }],
    search: { provider: 'tavily', keys: { tavily: 'tv-secret', brave: '' }, readerKey: 'jr-secret' },
    gistToken: 'gh-secret',
    prefs: { fontBody: 'system' },
    chats: [{ id: 'c1', msgs: [] }],
  })
  const out = JSON.parse(stripVaultSecrets(raw))
  assert.equal(out.state.eps[0].key, '', 'endpoint key blanked')
  assert.equal(out.state.eps[0].name, 'OpenAI', 'the endpoint itself survives')
  assert.equal(out.state.eps[1].key, '')
  assert.equal(out.state.search.keys.tavily, '')
  assert.equal(out.state.search.keys.brave, '')
  assert.equal(out.state.search.readerKey, '')
  assert.equal(out.state.search.provider, 'tavily', 'provider choice is not a secret')
  assert.equal(out.state.gistToken, '')
  assert.equal(out.state.prefs.fontBody, 'system')
  assert.equal(out.state.chats[0].id, 'c1')
  for (const secret of ['sk-secret-one', 'tv-secret', 'jr-secret', 'gh-secret']) {
    assert.ok(!stripVaultSecrets(raw).includes(secret), `${secret} must not survive in the stored copy`)
  }
})

test('stripping leaves anything that is not a persist payload alone', () => {
  assert.equal(stripVaultSecrets('not json'), 'not json')
  assert.deepEqual(JSON.parse(stripVaultSecrets(JSON.stringify({ a: 1 }))), { a: 1 })
})

test('seal then open gives the credentials back, and the record holds no plaintext', async () => {
  const secrets = { eps: { e1: 'sk-real-key' }, search: { tavily: 'tv-real' }, reader: 'jr-real', gist: 'ghp_real' }
  await sealVault(secrets, 'correct horse battery')
  assert.ok(vaultEnabled())
  assert.ok(vaultArmed(), 'a device with a vault always writes a stripped copy')
  const raw = vaultRecord()
  assert.ok(raw && raw.length > 100)
  for (const secret of Object.values(secrets.eps).concat(Object.values(secrets.search), [secrets.reader, secrets.gist])) {
    assert.ok(!raw.includes(secret), 'the sealed record must not contain the key')
  }
  assert.deepEqual(await openVault('correct horse battery'), secrets)
})

test('a wrong passphrase opens nothing', async () => {
  await assert.rejects(openVault('wrong passphrase'), /Wrong passphrase/)
})

test('the live store is read into the vault payload by endpoint id', () => {
  assert.deepEqual(vaultSecretsFrom({
    eps: [{ id: 'e1', key: ' a ' }, { id: 'e2', key: '' }, { key: 'no id' }],
    search: { keys: { tavily: 'tv', brave: '' }, readerKey: 'rd' },
    gistToken: 'g',
  }), { eps: { e1: 'a' }, search: { tavily: 'tv' }, reader: 'rd', gist: 'g' })
})

test('enabling the vault blanks the copy already on disk', () => {
  values.set('byok.v1', payload({ eps: [{ id: 'e1', key: 'sk-old' }], gistToken: 'ghp_old' }))
  stripStoredSecrets()
  const stored = values.get('byok.v1')
  assert.ok(!stored.includes('sk-old'))
  assert.ok(!stored.includes('ghp_old'))
  assert.equal(JSON.parse(stored).state.eps[0].key, '')
})

test('removing the vault stops stripping', () => {
  removeVault()
  assert.equal(vaultEnabled(), false)
  assert.equal(vaultArmed(), false)
  assert.equal(values.has(VAULT_KEY), false)
})
