import test from 'node:test'
import assert from 'node:assert/strict'

const {
  VAULT_ENVELOPE_ALG, VAULT_OPTION_DEFAULTS, VAULT_OPTION_LIMITS,
  isVaultEnvelope, normalizeVaultOptions, openVaultEnvelope, sealVaultEnvelope,
  vaultCostLabel, vaultOptionsOf, vaultOptionsSummary, vaultWorkUnits,
} = await import('./vaultKdf.ts')

/* 100,000 is the floor the module enforces, and it is the only affordable
 * choice for a test suite: every round trip below derives with real WebCrypto.
 * The KDF is exercised for real, not mocked. */
const FAST = { iterations: VAULT_OPTION_LIMITS.iterations.min }

test('junk becomes the default configuration, and nothing throws', () => {
  for (const junk of [undefined, null, {}, 'text', 42, [], NaN, Infinity, { hash: 'MD5' }, { lanes: 'many' }]) {
    assert.doesNotThrow(() => normalizeVaultOptions(junk))
  }
  assert.deepEqual(normalizeVaultOptions(undefined), VAULT_OPTION_DEFAULTS)
  assert.deepEqual(normalizeVaultOptions(null), VAULT_OPTION_DEFAULTS)
  assert.deepEqual(normalizeVaultOptions('SHA-512'), VAULT_OPTION_DEFAULTS)
})

test('absurd numbers clamp instead of allocating or looping forever', () => {
  const wild = normalizeVaultOptions({ iterations: 1e12, lanes: 10_000, memoryMiB: 10_000, hash: 'md5', cipher: 'rc4' })
  assert.equal(wild.lanes, VAULT_OPTION_LIMITS.lanes.max)
  assert.equal(wild.memoryMiB, VAULT_OPTION_LIMITS.memoryMiB.max)
  assert.match(wild.hash, /^SHA-/)
  assert.match(wild.cipher, /^AES-GCM-/)
  assert.ok(wild.iterations >= VAULT_OPTION_LIMITS.iterations.min)
  assert.ok(wild.iterations <= VAULT_OPTION_LIMITS.iterations.max)
  assert.equal(normalizeVaultOptions({ memoryMiB: -5 }).memoryMiB, 0)
  assert.equal(normalizeVaultOptions({ lanes: 0 }).lanes, 1)
  assert.equal(normalizeVaultOptions({ lanes: -3 }).lanes, 1)
  assert.equal(normalizeVaultOptions({ iterations: NaN }).iterations, VAULT_OPTION_DEFAULTS.iterations)
  assert.equal(normalizeVaultOptions({ iterations: '200000' }).iterations, VAULT_OPTION_DEFAULTS.iterations, 'a string is not a number')
  assert.equal(normalizeVaultOptions({ memoryMiB: 6 }).memoryMiB, 8, 'memory sits on the UI step')
})

test('the total work budget caps iterations for every lane count, and normalizing is idempotent', () => {
  for (const lanes of [1, 2, 3, 4]) {
    const once = normalizeVaultOptions({ lanes, iterations: 1e12 })
    assert.ok(once.iterations * once.lanes <= VAULT_OPTION_LIMITS.maxTotalWork, `${lanes} lanes stay inside the budget`)
    assert.ok(once.iterations >= VAULT_OPTION_LIMITS.iterations.min)
    assert.deepEqual(normalizeVaultOptions(once), once, 'normalizing twice changes nothing')
  }
  // A value between steps snaps down rather than up, so it never overshoots.
  assert.equal(normalizeVaultOptions({ iterations: 120_000 }).iterations, 100_000)
})

test('post-quantum pins the widest symmetric parameters and is recorded', () => {
  const pq = normalizeVaultOptions({ postQuantum: true, hash: 'SHA-256', cipher: 'AES-GCM-128' })
  assert.equal(pq.postQuantum, true)
  assert.equal(pq.hash, 'SHA-512')
  assert.equal(pq.cipher, 'AES-GCM-256')
  const plain = normalizeVaultOptions({ postQuantum: false, hash: 'SHA-256', cipher: 'AES-GCM-128' })
  assert.equal(plain.postQuantum, false)
  assert.equal(plain.cipher, 'AES-GCM-128', 'without the pin the chosen cipher stands')
  assert.match(vaultOptionsSummary(pq), /Post-quantum/)
  assert.match(vaultOptionsSummary(pq), /AES-256-GCM/)
  assert.match(vaultOptionsSummary(pq), /SHA-512/)
})

test('work units, cost label and summary describe the configuration', () => {
  const defaults = normalizeVaultOptions(undefined)
  assert.equal(vaultWorkUnits(defaults), 250_000)
  assert.equal(vaultCostLabel(defaults), 'Light')
  assert.equal(vaultCostLabel(normalizeVaultOptions({ lanes: 4, iterations: 2_000_000, memoryMiB: 128 })), 'Very heavy')
  assert.match(vaultOptionsSummary(defaults), /AES-256-GCM · SHA-256 · 250,000 × 1 lane · no memory mixing$/)
  assert.match(vaultOptionsSummary(normalizeVaultOptions({ lanes: 2, memoryMiB: 8 })), /2 lanes · 8 MiB memory mixing/)
})

test('a default round trip opens, and the record holds no plaintext', async () => {
  const plaintext = JSON.stringify({ v: 2, eps: { e1: 'sk-live-secret' }, search: {} })
  const record = await sealVaultEnvelope(plaintext, 'correct horse battery', { ...VAULT_OPTION_DEFAULTS, ...FAST })
  assert.ok(isVaultEnvelope(record))
  assert.ok(!record.includes('sk-live-secret'))
  assert.equal(JSON.parse(record).alg, VAULT_ENVELOPE_ALG)
  const opened = await openVaultEnvelope(record, 'correct horse battery')
  assert.equal(opened.plaintext, plaintext)
  assert.equal(opened.options.hash, 'SHA-256')
  assert.equal(opened.options.iterations, 100_000)
  assert.deepEqual(vaultOptionsOf(record), opened.options)
})

test('SHA-512 with a 192-bit key round trips', async () => {
  const options = { hash: 'SHA-512', cipher: 'AES-GCM-192', ...FAST }
  const record = await sealVaultEnvelope('sha512 payload', 'correct horse battery', options)
  const opened = await openVaultEnvelope(record, 'correct horse battery')
  assert.equal(opened.plaintext, 'sha512 payload')
  assert.equal(opened.options.hash, 'SHA-512')
  assert.equal(opened.options.cipher, 'AES-GCM-192')
})

test('two lanes and memory mixing round trip, and the header says so', async () => {
  const options = { lanes: 2, memoryMiB: 4, cipher: 'AES-GCM-128', ...FAST }
  const record = await sealVaultEnvelope('lanes and memory', 'correct horse battery', options)
  const header = vaultOptionsOf(record)
  assert.equal(header?.lanes, 2)
  assert.equal(header?.memoryMiB, 4)
  assert.equal(header?.cipher, 'AES-GCM-128')
  const opened = await openVaultEnvelope(record, 'correct horse battery')
  assert.equal(opened.plaintext, 'lanes and memory')
  assert.equal(opened.options.lanes, 2)
})

test('a wrong passphrase reports one message', async () => {
  const record = await sealVaultEnvelope('secret text', 'correct horse battery', { ...VAULT_OPTION_DEFAULTS, ...FAST })
  await assert.rejects(openVaultEnvelope(record, 'wrong horse battery'), { message: 'Wrong passphrase, or the vault record is damaged.' })
})

test('a tampered header cannot open, even when the change looks harmless', async () => {
  const record = await sealVaultEnvelope('header tamper', 'correct horse battery', { ...VAULT_OPTION_DEFAULTS, ...FAST })
  for (const edit of [
    (j) => { j.kdf.iterations = 150_000 },
    (j) => { j.kdf.cipher = 'AES-GCM-128' },
    (j) => { j.kdf.lanes = 2 },
    (j) => { j.kdf.postQuantum = true },
    (j) => { j.kdf.memoryMiB = 4 },
  ]) {
    const j = JSON.parse(record)
    edit(j)
    await assert.rejects(openVaultEnvelope(JSON.stringify(j), 'correct horse battery'), { message: 'Wrong passphrase, or the vault record is damaged.' })
  }
})

test('tampered ciphertext and junk records fail the same way', async () => {
  const record = await sealVaultEnvelope('ciphertext tamper', 'correct horse battery', { ...VAULT_OPTION_DEFAULTS, ...FAST })
  const j = JSON.parse(record)
  const bytes = Buffer.from(j.data, 'base64')
  bytes[0] ^= 0xff
  j.data = bytes.toString('base64')
  await assert.rejects(openVaultEnvelope(JSON.stringify(j), 'correct horse battery'), { message: 'Wrong passphrase, or the vault record is damaged.' })
  await assert.rejects(openVaultEnvelope('not a vault record', 'correct horse battery'), { message: 'Wrong passphrase, or the vault record is damaged.' })
  await assert.rejects(openVaultEnvelope(JSON.stringify({ alg: VAULT_ENVELOPE_ALG }), 'correct horse battery'), { message: 'Wrong passphrase, or the vault record is damaged.' })
})

test('legacy records are not this envelope, and their header reads as null', () => {
  const legacy = JSON.stringify({ alg: 'AES-GCM-256+PBKDF2-SHA256-250k', salt: 'c2FsdA==', iv: 'aXY=', data: 'ZGF0YQ==' })
  assert.equal(isVaultEnvelope(legacy), false)
  assert.equal(vaultOptionsOf(legacy), null)
  assert.equal(isVaultEnvelope(''), false)
  assert.equal(isVaultEnvelope('{'), false)
  assert.equal(isVaultEnvelope('null'), false)
  assert.equal(vaultOptionsOf('not json'), null)
})

test('a crafted header cannot ask for an unbounded configuration', async () => {
  const record = await sealVaultEnvelope('crafted', 'correct horse battery', { ...VAULT_OPTION_DEFAULTS, ...FAST })
  const j = JSON.parse(record)
  j.kdf = { hash: 'SHA-512', iterations: 1e12, lanes: 999, memoryMiB: 999_999, cipher: 'AES-GCM-256', postQuantum: true }
  const options = vaultOptionsOf(JSON.stringify(j))
  assert.ok(options)
  assert.equal(options.lanes, VAULT_OPTION_LIMITS.lanes.max)
  assert.equal(options.memoryMiB, VAULT_OPTION_LIMITS.memoryMiB.max)
  assert.ok(options.iterations * options.lanes <= VAULT_OPTION_LIMITS.maxTotalWork)
  // It must still refuse to open rather than trying that much work.
  await assert.rejects(openVaultEnvelope(JSON.stringify(j), 'correct horse battery'), { message: 'Wrong passphrase, or the vault record is damaged.' })
})
