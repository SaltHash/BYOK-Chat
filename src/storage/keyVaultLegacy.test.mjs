import test from 'node:test'
import assert from 'node:assert/strict'

/* A vault created by a build before `vaultKdf` already sits in storage when
 * this module loads, which is the only state the real app can be in: the record
 * is read once at import and cached. So the legacy record has to exist before
 * the import, exactly as it would after upgrading. */
const values = new Map()
globalThis.localStorage = {
  getItem: (k) => values.get(k) ?? null,
  setItem: (k, v) => { values.set(k, String(v)) },
  removeItem: (k) => { values.delete(k) },
  key: (i) => [...values.keys()][i] ?? null,
  get length() { return values.size },
}

const PASS = 'correct horse battery'
const secrets = {
  v: 2,
  eps: { e1: 'sk-old-secret' },
  headers: { e1: 'Authorization: Bearer old-header' },
  search: { tavily: 'tv-old-secret' },
  reader: 'reader-old-secret',
  gist: 'gist-old-secret',
  mcps: { m1: { env: { API_KEY: 'mcp-old-secret' }, headers: 'Authorization: Bearer mcp-old' } },
  shares: { s1: 'share-old-secret' },
  sandbox: { piston: 'sandbox-old-secret' },
}
const { encryptBackup } = await import('./backupCrypto.ts')
values.set('byok.vault.v1', await encryptBackup(JSON.stringify(secrets), PASS))

const { VAULT_KEY, openVault, sealVault, vaultEnabled, vaultOptions, vaultRecord } = await import('./keyVault.ts')
const { VAULT_OPTION_DEFAULTS } = await import('./vaultKdf.ts')

test('a record written by the old envelope opens and reports the legacy cost', async () => {
  assert.equal(vaultEnabled(), true)
  assert.equal(vaultOptions(), VAULT_OPTION_DEFAULTS)
  const opened = await openVault(PASS)
  assert.deepEqual(opened.secrets, secrets)
  assert.deepEqual(opened.options, VAULT_OPTION_DEFAULTS)
})

test('resealing an old record upgrades it to the envelope with the same work factors', async () => {
  const { secrets: opened, options } = await openVault(PASS)
  await sealVault(opened, PASS, options)
  assert.match(vaultRecord(), /BYOK-VAULT-v3/)
  assert.deepEqual(JSON.parse(vaultRecord()).kdf, VAULT_OPTION_DEFAULTS)
  assert.deepEqual((await openVault(PASS)).secrets, secrets)
  assert.ok(values.get(VAULT_KEY).includes('BYOK-VAULT-v3'))
})
