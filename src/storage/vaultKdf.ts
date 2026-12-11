/* The key-derivation half of the passphrase vault: one self-describing record
 * whose work factors the reader can raise, and no way for a typed number to
 * lock up the device.
 *
 * The vault used to seal with the backup envelope: PBKDF2-SHA256 at a fixed
 * 250,000 iterations and AES-GCM-256. That is a sound default, but it is also
 * the *only* setting, and a reader who wants more (or who has a slow phone)
 * has nowhere to say so. This module writes a new envelope that carries its own
 * KDF parameters, so a record opens exactly the way it was sealed without the
 * app having to remember anything alongside it.
 *
 * What can be chosen, and why each exists:
 *  - `hash`: PBKDF2-SHA-256 or SHA-512. SHA-512 is slower per iteration on
 *    64-bit hardware, which is the point: the same wall-clock cost buys more
 *    mixing.
 *  - `iterations`: the passphrase-stretching work. Clamped, and also capped so
 *    `iterations × lanes` never exceeds the same total budget: choosing four
 *    lanes must not silently quadruple the unlock time.
 *  - `lanes`: how many independent PBKDF2 runs are made over the passphrase,
 *    each with its own salt. WebCrypto does the work off the main thread, so
 *    lanes run concurrently; the lane outputs are combined with HKDF. This is
 *    a real parallelism knob, not a label.
 *  - `memoryMiB`: an extra memory-folding step. A bounded buffer (at most
 *    128 MiB, whatever was typed) is filled from the derived key, stamped with
 *    each block's index, and folded back into the key with SHA-256 in slices.
 *    It raises the cost of each guess and is deliberately bounded: a typo of
 *    `1024` must not try to allocate a gigabyte. It is a work factor, not a
 *    proven memory-hard function like Argon2, and it is documented as such.
 *  - `cipher`: AES-GCM at 128, 192 or 256 bits. 192 and 128 exist for older
 *    hardware profiles; 256 is the default.
 *  - `postQuantum`: a policy switch rather than new mathematics. A 256-bit
 *    symmetric key keeps roughly 128-bit security against Grover's algorithm,
 *    while PBKDF2 and HKDF lose at most a square-root factor, so the honest
 *    post-quantum move for an at-rest passphrase vault is to pin the widest
 *    symmetric parameters (SHA-512, AES-256) and say that the header did so.
 *    There is no key exchange here for Shor's algorithm to break, and adding a
 *    KEM would only encrypt a key the passphrase can already reach. The flag is
 *    authenticated with the rest of the header.
 *
 * Every header field is authenticated: the AES-GCM additional data is the
 * canonical header tag, and the HKDF info binds the same values. Editing
 * `iterations`, `cipher` or any other knob therefore cannot downgrade a record
 * — it simply fails to open.
 *
 * Legacy records (alg `AES-GCM-256+PBKDF2-SHA256-250k`) are not this module's
 * shape and are left to the existing backup decrypt path; `isVaultEnvelope`
 * answers false for them so the vault can choose which reader to use.
 */

export type VaultHash = 'SHA-256' | 'SHA-512'
export type VaultCipher = 'AES-GCM-256' | 'AES-GCM-192' | 'AES-GCM-128'

export type VaultOptions = {
  hash: VaultHash
  iterations: number
  /** Parallel PBKDF2 derivations, combined with HKDF. */
  lanes: number
  /** Extra memory-folding step in MiB; 0 turns it off. */
  memoryMiB: number
  cipher: VaultCipher
  /** Pins SHA-512 + AES-256 and records the intent in the authenticated header. */
  postQuantum: boolean
}

/** Bounds the UI offers and the reader enforces, whatever arrives. */
export const VAULT_OPTION_LIMITS = {
  iterations: { min: 100_000, max: 2_000_000, step: 50_000 },
  lanes: { min: 1, max: 4 },
  memoryMiB: { min: 0, max: 128, step: 4 },
  /** iterations × lanes may not exceed this: four lanes must not cost 4×. */
  maxTotalWork: 2_000_000,
} as const

/** The legacy settings, so an upgraded record costs what it used to. */
export const VAULT_OPTION_DEFAULTS: VaultOptions = {
  hash: 'SHA-256',
  iterations: 250_000,
  lanes: 1,
  memoryMiB: 0,
  cipher: 'AES-GCM-256',
  postQuantum: false,
}

const HASHES: VaultHash[] = ['SHA-256', 'SHA-512']
const CIPHERS: VaultCipher[] = ['AES-GCM-256', 'AES-GCM-192', 'AES-GCM-128']
const MiB = 1024 * 1024
const SLICE_BYTES = 8 * MiB

const te = () => new TextEncoder()
const td = () => new TextDecoder()

const b64e = (bytes: Uint8Array): string => {
  let out = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000) as unknown as number[])
  }
  return btoa(out)
}

const b64d = (text: string): Uint8Array => {
  const bin = atob(text)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const sha256 = async (data: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource))

const joinBytes = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** An integer in range, falling back when the value is not a finite number.
 *  Strings and NaN are treated as "nothing typed" rather than as zero: a text
 *  input that lost its parse must not silently pick the minimum. */
const clampInt = (value: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback
  return Math.max(min, Math.min(max, n))
}

/** Iterations on the UI's step, then capped by the total-work budget. Snapping
 *  before the cap and clamping after keeps `normalize(normalize(x))` equal to
 *  `normalize(x)` for every lane count, which the tests rely on. */
const normalizeIterations = (value: unknown, lanes: number): number => {
  const { min, max, step } = VAULT_OPTION_LIMITS.iterations
  const raw = typeof value === 'number' && Number.isFinite(value) ? value : VAULT_OPTION_DEFAULTS.iterations
  const budget = Math.floor(VAULT_OPTION_LIMITS.maxTotalWork / lanes)
  const capped = Math.min(raw, budget)
  const snapped = Math.floor(Math.max(0, capped) / step) * step
  return Math.max(min, Math.min(max, snapped))
}

/** Any input at all becomes a usable, bounded configuration. Never throws. */
export function normalizeVaultOptions(input: unknown): VaultOptions {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<VaultOptions>
  // Post-quantum is a pin, not a suggestion: it overrides the hash and cipher
  // it is paired with, so the header can never claim PQ while using AES-128.
  const postQuantum = raw.postQuantum === true
  const hash: VaultHash = postQuantum
    ? 'SHA-512'
    : HASHES.includes(raw.hash as VaultHash) ? raw.hash as VaultHash : VAULT_OPTION_DEFAULTS.hash
  const cipher: VaultCipher = postQuantum
    ? 'AES-GCM-256'
    : CIPHERS.includes(raw.cipher as VaultCipher) ? raw.cipher as VaultCipher : VAULT_OPTION_DEFAULTS.cipher
  const lanes = clampInt(raw.lanes, VAULT_OPTION_LIMITS.lanes.min, VAULT_OPTION_LIMITS.lanes.max, VAULT_OPTION_DEFAULTS.lanes)
  const memoryRaw = clampInt(raw.memoryMiB, VAULT_OPTION_LIMITS.memoryMiB.min, VAULT_OPTION_LIMITS.memoryMiB.max, VAULT_OPTION_DEFAULTS.memoryMiB)
  const memoryMiB = Math.round(memoryRaw / VAULT_OPTION_LIMITS.memoryMiB.step) * VAULT_OPTION_LIMITS.memoryMiB.step
  return {
    hash,
    iterations: normalizeIterations(raw.iterations, lanes),
    lanes,
    memoryMiB: Math.max(VAULT_OPTION_LIMITS.memoryMiB.min, Math.min(VAULT_OPTION_LIMITS.memoryMiB.max, memoryMiB)),
    cipher,
    postQuantum,
  }
}

/** Total PBKDF2 work; the UI shows this so the cost is a number, not a vibe. */
export const vaultWorkUnits = (options: VaultOptions): number => {
  const o = normalizeVaultOptions(options)
  return o.iterations * o.lanes
}

/** A coarse cost word for the settings row. Memory counts because folding
 *  64 MiB takes real time even when the iteration count is small. */
export function vaultCostLabel(options: VaultOptions): 'Light' | 'Balanced' | 'Heavy' | 'Very heavy' {
  const o = normalizeVaultOptions(options)
  const work = o.iterations * o.lanes + o.memoryMiB * 20_000
  if (work <= 400_000 && o.memoryMiB <= 8) return 'Light'
  if (work <= 900_000 && o.memoryMiB <= 32) return 'Balanced'
  if (work <= 1_600_000 && o.memoryMiB <= 96) return 'Heavy'
  return 'Very heavy'
}

const cipherLabel = (cipher: VaultCipher): string =>
  cipher === 'AES-GCM-128' ? 'AES-128-GCM' : cipher === 'AES-GCM-192' ? 'AES-192-GCM' : 'AES-256-GCM'

/** One line for the settings card: what is stored and what it costs. */
export function vaultOptionsSummary(options: VaultOptions): string {
  const o = normalizeVaultOptions(options)
  const lanes = `${o.lanes} lane${o.lanes === 1 ? '' : 's'}`
  const memory = o.memoryMiB > 0 ? `${o.memoryMiB} MiB memory mixing` : 'no memory mixing'
  return `${o.postQuantum ? 'Post-quantum · ' : ''}${cipherLabel(o.cipher)} · ${o.hash} · ${o.iterations.toLocaleString('en-US')} × ${lanes} · ${memory}`
}

export const VAULT_ENVELOPE_ALG = 'BYOK-VAULT-v3'

/** The canonical header: authenticated as additional data and bound into the
 *  derived key, so a record cannot be relabelled with cheaper parameters. */
const headerTag = (o: VaultOptions): string =>
  `${VAULT_ENVELOPE_ALG}|${o.hash}|${o.iterations}|${o.lanes}|${o.memoryMiB}|${o.cipher}|${o.postQuantum ? 1 : 0}`

const parseRecord = (record: string): Record<string, unknown> | null => {
  try {
    const parsed = JSON.parse(record)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
  } catch {
    return null
  }
}

/** True only for this module's envelope. Legacy records and junk are false,
 *  never an exception: the vault uses this to pick a reader. */
export function isVaultEnvelope(record: string): boolean {
  return parseRecord(record)?.alg === VAULT_ENVELOPE_ALG
}

/** The (public) KDF header of a new envelope, normalized; null when the record
 *  is not one. The UI can show what a sealed vault will cost without asking
 *  for the passphrase. */
export function vaultOptionsOf(record: string): VaultOptions | null {
  const parsed = parseRecord(record)
  if (!parsed || parsed.alg !== VAULT_ENVELOPE_ALG) return null
  return normalizeVaultOptions(parsed.kdf)
}

const cipherBits = (cipher: VaultCipher): number =>
  cipher === 'AES-GCM-128' ? 128 : cipher === 'AES-GCM-192' ? 192 : 256

/** Derive one AES-GCM key from the passphrase and the authenticated options.
 *
 *  Each lane gets its own 32-byte salt (the record salt plus the lane index),
 *  so the lanes are independent PBKDF2 instances that WebCrypto can run
 *  concurrently. Their outputs are combined — never one lane ignored — and
 *  HKDF expands the combination to the cipher's key length while binding the
 *  header tag as `info`.
 */
async function deriveVaultKey(passphrase: string, o: VaultOptions, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', te().encode(passphrase), 'PBKDF2', false, ['deriveBits'])
  const lanes = await Promise.all(Array.from({ length: o.lanes }, async (_, lane) => {
    const laneSalt = await sha256(joinBytes([salt, Uint8Array.of(0, lane)]))
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: laneSalt as BufferSource, iterations: o.iterations, hash: o.hash },
      base,
      256,
    )
    return new Uint8Array(bits)
  }))
  let material: Uint8Array = joinBytes([salt, ...lanes])
  if (o.memoryMiB > 0) material = joinBytes([material, await memoryFold(material, salt, o)])
  const hkdf = await crypto.subtle.importKey('raw', material as BufferSource, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: te().encode(headerTag(o)) as BufferSource },
    hkdf,
    { name: 'AES-GCM', length: cipherBits(o.cipher) },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** Extra work with a bounded, typed memory footprint.
 *
 *  The buffer is exactly `memoryMiB` MiB after normalization (never the typed
 *  number), is filled from a one-MiB AES-CTR keystream, is stamped with each
 *  block's index so the blocks are not identical, and is folded back with
 *  SHA-256 a slice at a time. Each slice is awaited, which lets the page paint
 *  between them instead of freezing on a 128 MiB hash. The result feeds the
 *  HKDF input; it is a cost multiplier, and the module comment says so plainly
 *  rather than pretending to be Argon2. */
async function memoryFold(seed: Uint8Array, salt: Uint8Array, o: VaultOptions): Promise<Uint8Array> {
  const mib = Math.max(0, Math.min(VAULT_OPTION_LIMITS.memoryMiB.max, Math.round(o.memoryMiB)))
  if (!mib) return new Uint8Array(0)
  const hkdf = await crypto.subtle.importKey('raw', seed as BufferSource, 'HKDF', false, ['deriveKey'])
  const streamKey = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: te().encode(`${headerTag(o)}|memory-fill`) as BufferSource },
    hkdf,
    { name: 'AES-CTR', length: 256 },
    false,
    ['encrypt'],
  )
  const fill = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-CTR', counter: new Uint8Array(16) as BufferSource, length: 64 },
    streamKey,
    new Uint8Array(MiB) as BufferSource,
  ))
  const blocksPerSlice = SLICE_BYTES / MiB
  // Holds `acc || slice`; built per slice instead of materialising all blocks.
  const work = new Uint8Array(32 + Math.min(mib, blocksPerSlice) * MiB)
  /* Yield between slices so a visible page can paint the "Applying…" state.
   * A hidden tab clamps timers to about one a second, where sixteen of these
   * yields would turn a sub-second seal into a stall; there is nothing to
   * paint there, so the fold runs straight through. */
  const canPaint = typeof document === 'undefined' || document.visibilityState !== 'hidden'
  let acc: Uint8Array = new Uint8Array(32)
  for (let first = 0; first < mib; first += blocksPerSlice) {
    const count = Math.min(blocksPerSlice, mib - first)
    work.set(acc, 0)
    for (let k = 0; k < count; k++) {
      const block = first + k
      const at = 32 + k * MiB
      work.set(fill, at)
      // Eight bytes of block index (the shift wraps for b >= 4; existing
      // records depend on it, so keep it exactly).
      for (let b = 0; b < 8; b++) work[at + b] ^= (block >>> (b * 8)) & 0xff
    }
    acc = await sha256(work.subarray(0, 32 + count * MiB))
    if (canPaint) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return acc
}

/** Seal UTF-8 text under the passphrase and the (normalized) options. */
export async function sealVaultEnvelope(plaintext: string, passphrase: string, options: VaultOptions): Promise<string> {
  if (!passphrase) throw Error('Enter a passphrase to seal the vault.')
  const o = normalizeVaultOptions(options)
  const salt = crypto.getRandomValues(new Uint8Array(32))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveVaultKey(passphrase, o, salt)
  const data = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: te().encode(headerTag(o)) as BufferSource },
    key,
    te().encode(plaintext) as BufferSource,
  ))
  return JSON.stringify({
    v: 3,
    alg: VAULT_ENVELOPE_ALG,
    kdf: { hash: o.hash, iterations: o.iterations, lanes: o.lanes, memoryMiB: o.memoryMiB, cipher: o.cipher, postQuantum: o.postQuantum },
    salt: b64e(salt),
    iv: b64e(iv),
    data: b64e(data),
  })
}

const OPEN_FAILED = 'Wrong passphrase, or the vault record is damaged.'

/** Open a record written by `sealVaultEnvelope`. Any failure — wrong
 *  passphrase, tampered header, truncated ciphertext — reads as one message:
 *  the reader gets no oracle for which part failed. */
export async function openVaultEnvelope(record: string, passphrase: string): Promise<{ plaintext: string; options: VaultOptions }> {
  const parsed = parseRecord(record)
  if (!parsed || parsed.alg !== VAULT_ENVELOPE_ALG) throw Error(OPEN_FAILED)
  const { salt: saltText, iv: ivText, data: dataText } = parsed
  if (typeof saltText !== 'string' || !saltText || typeof ivText !== 'string' || !ivText || typeof dataText !== 'string' || !dataText) {
    throw Error(OPEN_FAILED)
  }
  const options = normalizeVaultOptions(parsed.kdf)
  try {
    const salt = b64d(saltText)
    const iv = b64d(ivText)
    if (salt.length < 16 || iv.length !== 12) throw Error(OPEN_FAILED)
    const key = await deriveVaultKey(passphrase, options, salt)
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource, additionalData: te().encode(headerTag(options)) as BufferSource },
      key,
      b64d(dataText) as BufferSource,
    )
    return { plaintext: td().decode(plain), options }
  } catch {
    throw Error(OPEN_FAILED)
  }
}
