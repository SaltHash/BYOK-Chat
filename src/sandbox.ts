/* Remote code sandboxes (bring your own key).
 *
 * The local sandbox in codesandbox.ts runs in the browser. Some work needs a
 * real machine (packages preinstalled in a template, a Linux shell, more
 * memory), so the user can point `run_code` at a hosted runner instead. Every
 * provider here is BYOK: the key is stored in this browser with the rest of the
 * endpoint settings and is sent per request only, never to this app's server
 * (requests go direct, or through /api/proxy when the browser blocks CORS).
 *
 * Providers:
 *   e2b     - create a sandbox from a template, POST /execute to the code
 *             interpreter port, delete the sandbox afterwards.
 *   piston  - Piston's /execute API, public or self-hosted.
 *   judge0  - Judge0's submissions API (CE or RapidAPI), with configurable
 *             language ids because they differ between installs.
 *   custom  - any endpoint that accepts `{ language, code }` and answers with
 *             stdout/stderr-shaped JSON (Modal, Daytona, Riza, a home server).
 *
 * Everything is normalised and capped: a pasted config or an old store cannot
 * turn a key into an oversized header, a TTL into an immortal sandbox, or a
 * URL into a non-http scheme.
 */

import { providerFetch } from './net'

export type SandboxLang = 'javascript' | 'python'

export type SandboxProvider = 'local' | 'e2b' | 'piston' | 'judge0' | 'custom'

export const SANDBOX_PROVIDERS: { id: SandboxProvider; label: string; hint: string }[] = [
  { id: 'local', label: 'This browser', hint: 'A throwaway Web Worker for JavaScript and Pyodide for Python. Nothing leaves the device.' },
  { id: 'e2b', label: 'E2B', hint: 'A fresh E2B sandbox from your template for each run, deleted when the run ends.' },
  { id: 'piston', label: 'Piston', hint: 'Piston /execute, on the public instance or your own.' },
  { id: 'judge0', label: 'Judge0', hint: 'Judge0 submissions (CE or RapidAPI). Language ids are configurable.' },
  { id: 'custom', label: 'Custom endpoint', hint: 'Any HTTPS runner that accepts {language, code} and returns stdout/stderr.' },
]

export type SandboxPrefs = {
  provider: SandboxProvider
  e2b: { apiKey: string; base: string; host: string; template: string; ttlSec: number; internet: boolean }
  piston: { base: string; key: string; python: string; javascript: string }
  judge0: {
    base: string
    key: string
    keyHeader: Judge0KeyHeader
    rapidApiHost: string
    pythonId: number
    javascriptId: number
  }
  custom: { base: string; key: string }
}

export type Judge0KeyHeader = 'x-auth-token' | 'x-rapidapi-key'

/** A file the model asked to place in the sandbox: an attachment from the
 *  conversation, already base64 as it is stored in the chat. */
export type SandboxInputFile = { name: string; b64: string; mime?: string }
/** A file the sandbox produced and the app hands back to the user. */
export type SandboxOutputFile = { name: string; b64: string; mime?: string }

/** A PDF, spreadsheet or scan is often a few megabytes, so the old text-only
 *  limits would refuse exactly the files this feature exists for. Every cap is
 *  checked before a request leaves the browser. */
export const SANDBOX_FILE_MAX_BYTES = 15 * 1024 * 1024
export const SANDBOX_FILES_MAX_BYTES = 25 * 1024 * 1024
export const SANDBOX_FILES_MAX_COUNT = 8
export const SANDBOX_OUTPUT_MAX_BYTES = 25 * 1024 * 1024

export const E2B_DEFAULT_BASE = 'https://api.e2b.app'
export const E2B_DEFAULT_HOST = 'https://sandbox.e2b.app'
export const E2B_DEFAULT_TEMPLATE = 'code-interpreter-v1'
export const E2B_DEFAULT_TTL = 120
export const E2B_TTL_MIN = 10
export const E2B_TTL_MAX = 3_600
export const PISTON_DEFAULT_BASE = 'https://emkc.org/api/v2/piston'
export const PISTON_DEFAULT_PYTHON = 'python'
export const PISTON_DEFAULT_JAVASCRIPT = 'javascript'
export const JUDGE0_DEFAULT_BASE = 'https://ce.judge0.com'
export const JUDGE0_DEFAULT_PYTHON_ID = 71
export const JUDGE0_DEFAULT_JAVASCRIPT_ID = 63

const MAX_KEY = 500
const MAX_URL = 500
const MAX_NAME = 80

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** An http(s) base URL, stripped of trailing slashes; the fallback otherwise. */
const httpBase = (v: unknown, fallback: string): string => {
  const raw = text(v, MAX_URL)
  if (!/^https?:\/\/[^\s/]+/i.test(raw)) return fallback
  return raw.replace(/\/+$/, '')
}

const intIn = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback
}

const providerOf = (v: unknown): SandboxProvider =>
  SANDBOX_PROVIDERS.some((p) => p.id === v) ? v as SandboxProvider : 'local'

export const BLANK_SANDBOX: SandboxPrefs = {
  provider: 'local',
  e2b: { apiKey: '', base: E2B_DEFAULT_BASE, host: E2B_DEFAULT_HOST, template: E2B_DEFAULT_TEMPLATE, ttlSec: E2B_DEFAULT_TTL, internet: false },
  piston: { base: PISTON_DEFAULT_BASE, key: '', python: PISTON_DEFAULT_PYTHON, javascript: PISTON_DEFAULT_JAVASCRIPT },
  judge0: { base: JUDGE0_DEFAULT_BASE, key: '', keyHeader: 'x-auth-token', rapidApiHost: '', pythonId: JUDGE0_DEFAULT_PYTHON_ID, javascriptId: JUDGE0_DEFAULT_JAVASCRIPT_ID },
  custom: { base: '', key: '' },
}

/** Sanitize stored/imported sandbox settings. Unknown providers fall back to
 *  local rather than leaving `run_code` pointing at a half-configured runner. */
export function normSandbox(v: any): SandboxPrefs {
  const o = v && typeof v === 'object' ? v : {}
  const e2b = o.e2b && typeof o.e2b === 'object' ? o.e2b : {}
  const piston = o.piston && typeof o.piston === 'object' ? o.piston : {}
  const judge0 = o.judge0 && typeof o.judge0 === 'object' ? o.judge0 : {}
  const custom = o.custom && typeof o.custom === 'object' ? o.custom : {}
  return {
    provider: providerOf(o.provider),
    e2b: {
      apiKey: text(e2b.apiKey, MAX_KEY),
      base: httpBase(e2b.base, E2B_DEFAULT_BASE),
      host: httpBase(e2b.host, E2B_DEFAULT_HOST),
      template: text(e2b.template, MAX_NAME) || E2B_DEFAULT_TEMPLATE,
      ttlSec: intIn(e2b.ttlSec, E2B_TTL_MIN, E2B_TTL_MAX, E2B_DEFAULT_TTL),
      internet: e2b.internet === true,
    },
    piston: {
      base: httpBase(piston.base, PISTON_DEFAULT_BASE),
      key: text(piston.key, MAX_KEY),
      python: text(piston.python, MAX_NAME) || PISTON_DEFAULT_PYTHON,
      javascript: text(piston.javascript, MAX_NAME) || PISTON_DEFAULT_JAVASCRIPT,
    },
    judge0: {
      base: httpBase(judge0.base, JUDGE0_DEFAULT_BASE),
      key: text(judge0.key, MAX_KEY),
      keyHeader: judge0.keyHeader === 'x-rapidapi-key' ? 'x-rapidapi-key' : 'x-auth-token',
      rapidApiHost: text(judge0.rapidApiHost, MAX_NAME),
      pythonId: intIn(judge0.pythonId, 1, 200, JUDGE0_DEFAULT_PYTHON_ID),
      javascriptId: intIn(judge0.javascriptId, 1, 200, JUDGE0_DEFAULT_JAVASCRIPT_ID),
    },
    custom: { base: httpBase(custom.base, ''), key: text(custom.key, MAX_KEY) },
  }
}

export const sandboxProviderLabel = (id: SandboxProvider): string =>
  SANDBOX_PROVIDERS.find((p) => p.id === id)?.label ?? 'This browser'

/** Whether the selected remote runner has what it needs to answer. Local is
 *  always available (JavaScript needs nothing). */
export function sandboxConfigured(sandbox: unknown): boolean {
  const s = normSandbox(sandbox)
  switch (s.provider) {
    case 'local': return true
    case 'e2b': return !!s.e2b.apiKey
    case 'piston': return !!s.piston.base
    case 'judge0': return !!s.judge0.base
    case 'custom': return !!s.custom.base
    default: return false
  }
}

/** Languages `run_code` can actually run with these settings. */
export function availableCodeLanguages(prefs: { python?: boolean; sandbox?: unknown }): SandboxLang[] {
  const sandbox = normSandbox((prefs as { sandbox?: unknown })?.sandbox)
  if (sandbox.provider === 'local') return prefs?.python === true ? ['javascript', 'python'] : ['javascript']
  return sandboxConfigured(sandbox) ? ['javascript', 'python'] : []
}

export const codeLangLabelOf = (lang: SandboxLang): string => (lang === 'python' ? 'Python' : 'JavaScript')

/* ---- files in and out -------------------------------------------------- */

/** A bare file name, safe to join to a working directory. */
export function safeSandboxName(raw: unknown): string {
  const base = String(raw ?? '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || 'file'
  const clean = base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 80)
  return clean || 'file.bin'
}

/** A relative path inside the working directory. Parent traversal is refused
 *  rather than silently rewritten, so a file cannot land outside the sandbox. */
export function safeSandboxPath(raw: unknown): string {
  const path = String(raw ?? '').trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/{2,}/g, '/')
  if (!path || path.split('/').some((seg) => seg === '..' || seg === '')) {
    throw new SandboxError(`Use a relative file path inside the sandbox, like report.pdf; got "${String(raw ?? '')}".`)
  }
  return path
}

const B64_ALPHABET = /^[A-Za-z0-9+/]*={0,2}$/

/** Decode base64 to bytes without Node-only APIs. */
export function base64ToBytes(b64: string): Uint8Array {
  const raw = String(b64 ?? '').replace(/\s+/g, '')
  if (!B64_ALPHABET.test(raw)) throw new SandboxError('That file is not valid base64, so it could not be sent to the sandbox.')
  if (typeof atob !== 'function') throw new SandboxError('This browser cannot decode files for the sandbox.')
  const bin = atob(raw)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Encode bytes as base64 in chunks, so a large PDF does not overflow the
 *  argument list of String.fromCharCode. */
export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa !== 'function') throw new SandboxError('This browser cannot read files from the sandbox.')
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(bin)
}

/** A reasonable content type from the extension, for download links and the
 *  upload request. */
export function mimeOfFileName(name: string): string {
  const ext = String(name ?? '').toLowerCase().split('.').pop() ?? ''
  switch (ext) {
    case 'pdf': return 'application/pdf'
    case 'png': return 'image/png'
    case 'jpg': case 'jpeg': return 'image/jpeg'
    case 'gif': return 'image/gif'
    case 'webp': return 'image/webp'
    case 'svg': return 'image/svg+xml'
    case 'csv': return 'text/csv'
    case 'txt': case 'md': return 'text/plain'
    case 'json': return 'application/json'
    case 'xlsx': return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    case 'docx': return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    case 'pptx': return 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    case 'zip': return 'application/zip'
    default: return 'application/octet-stream'
  }
}

/** Bytes of a base64 file, refusing anything over the per-file cap. */
export function fileBytes(file: { name: string; b64: string }): Uint8Array {
  if (file.b64.length > Math.ceil(SANDBOX_FILE_MAX_BYTES / 3) * 4 + 4) {
    throw new SandboxError(`${file.name} is larger than ${Math.round(SANDBOX_FILE_MAX_BYTES / (1024 * 1024))} MB, which is the limit for files sent to the sandbox.`)
  }
  return base64ToBytes(file.b64)
}

/** Refuse a set of input files that would exceed the sandbox limits. */
export function checkSandboxFiles(files: SandboxInputFile[] = []): void {
  if (files.length > SANDBOX_FILES_MAX_COUNT) {
    throw new SandboxError(`Send at most ${SANDBOX_FILES_MAX_COUNT} files to the sandbox in one run.`)
  }
  const names = new Set<string>()
  let total = 0
  for (const file of files) {
    const name = safeSandboxName(file.name)
    if (names.has(name.toLowerCase())) throw new SandboxError(`Two files would both be named ${name} in the sandbox; use different files.`)
    names.add(name.toLowerCase())
    total += fileBytes({ name, b64: file.b64 }).length
  }
  if (total > SANDBOX_FILES_MAX_BYTES) {
    throw new SandboxError(`Those files add up to more than ${Math.round(SANDBOX_FILES_MAX_BYTES / (1024 * 1024))} MB, which is the limit for one run.`)
  }
}

/** Text that identifies a generated file in a tool result, so the reply can
 *  render a download link beside it. The bytes live in local blob storage. */
export const FILE_REF_RE = /\[file:(file-[a-zA-Z0-9_-]{1,80})\]/g

export function fileRefsFrom(text: string): string[] {
  const out: string[] = []
  for (const m of String(text ?? '').matchAll(FILE_REF_RE)) {
    if (!out.includes(m[1])) out.push(m[1])
  }
  return out
}

export function fileRefsFromRounds(rounds?: { calls: { result?: string; refs?: string[] }[] }[] | null): string[] {
  const out: string[] = []
  for (const round of rounds ?? []) for (const call of round.calls ?? []) {
    const text = `${call?.result ?? ''}${call?.refs?.length ? ` ${call.refs.join(' ')}` : ''}`
    for (const id of fileRefsFrom(text)) if (!out.includes(id)) out.push(id)
  }
  return out
}

/** A system-prompt paragraph that tells the model exactly what it can run,
 *  and what the sandbox cannot do. Empty when `run_code` is not offered. */
export function codeRunNote(prefs: {
  on?: boolean
  python?: boolean
  pyPackages?: boolean
  sandbox?: unknown
}): string {
  if (prefs?.on !== true) return ''
  const sandbox = normSandbox((prefs as { sandbox?: unknown }).sandbox)
  const langs = availableCodeLanguages(prefs)
  if (!langs.length) {
    return '## Code execution\n- `run_code` is switched on, but its sandbox is not configured, so you cannot execute code. Do not claim that you ran anything; say the sandbox needs a key or an endpoint in Settings → Tools → Code execution.'
  }
  const both = langs.length > 1
  const only = both ? `${codeLangLabelOf(langs[0])} and ${codeLangLabelOf(langs[1])}` : codeLangLabelOf(langs[0])
  const local = sandbox.provider === 'local'
  const place = local
    ? 'a throwaway Web Worker on the user’s device'
    : `a remote ${sandboxProviderLabel(sandbox.provider)} sandbox`
  const libraries = local
    ? (prefs.pyPackages === true && langs.includes('python')
      ? 'No third-party JavaScript libraries are available, and Python gets only the packages Pyodide can fetch on demand. Do not assume any other package is installed.'
      : 'No third-party libraries are available. Use only the language’s standard library; a package install command cannot run.')
    // A hosted template ships real packages — the E2B code interpreter template
    // includes pypdf, pdfplumber, reportlab and friends. Saying otherwise would
    // make the model refuse work its sandbox can do, and guessing would make it
    // write code against a package that is not there.
    : 'The sandbox template may ship Python packages (the E2B code interpreter template usually includes pypdf, pdfplumber and reportlab). Check with an import before relying on one, never run a package install, and if a package is missing say so plainly rather than pretending it worked.'
  const fileLine = local
    ? '- Pass files already attached to the conversation with `files` (the names shown in the attachments list), and name files the snippet creates in `outputs` so the user gets them back. Both work in the Python sandbox, which has a working directory; the JavaScript sandbox has no filesystem.'
    : '- Pass files already attached to the conversation with `files` (the names shown in the attachments list) to place them in the working directory, and name files the snippet creates in `outputs` so they are saved in the workspace beside the reply for preview and download. Read and write them by their bare names, like document-1.pdf.'
  return [
    '## Code execution',
    `- \`run_code\` runs in ${place}. You can run ${only}${both ? ' — pick the language per call' : ' only; do not offer the other one'}.`,
    `- ${libraries} The sandbox has no access to the user’s device and each run starts fresh, so print everything the answer needs.`,
    fileLine,
    '- Results are text: stdout, the final value, and any error. Numbers, dates and transformations are better verified with a snippet than guessed.',
  ].join('\n')
}

/* ---- request builders -------------------------------------------------- */

export type RemoteRequest = { url: string; init: RequestInit }

const jsonInit = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
})

/** E2B platform call that creates the sandbox. `secure` turns on the tokens the
 *  code interpreter port then requires: envd wants `X-Access-Token`, and the
 *  shared sandbox host also wants the traffic token from the create response. */
export function e2bCreateRequest(p: SandboxPrefs['e2b']): RemoteRequest {
  return {
    url: `${p.base}/sandboxes`,
    init: jsonInit({
      templateID: p.template,
      timeout: p.ttlSec,
      secure: true,
      allow_internet_access: p.internet,
      metadata: { source: 'byok-chat' },
    }, { 'x-api-key': p.apiKey }),
  }
}

export type E2bAccess = { id: string; token?: string; trafficToken?: string }

export function e2bExecuteRequest(
  p: SandboxPrefs['e2b'],
  sandbox: E2bAccess,
  lang: SandboxLang,
  code: string,
): RemoteRequest {
  const headers: Record<string, string> = {
    'E2b-Sandbox-Id': sandbox.id,
    'E2b-Sandbox-Port': '49999',
  }
  // A secure sandbox answers 403 without these: envd checks X-Access-Token,
  // and the shared sandbox host checks the traffic token as well.
  if (sandbox.token) headers['X-Access-Token'] = sandbox.token
  if (sandbox.trafficToken) headers['e2b-traffic-access-token'] = sandbox.trafficToken
  return {
    url: `${p.host}/execute`,
    /* The code-interpreter `/execute` body is exactly code, language and the
     * optional context/env; the run's time limit comes from the sandbox's own
     * lifetime set at creation. */
    init: jsonInit({
      code,
      language: lang === 'python' ? 'python' : 'javascript',
    }, headers),
  }
}

export function e2bDeleteRequest(p: SandboxPrefs['e2b'], id: string): RemoteRequest {
  return {
    url: `${p.base}/sandboxes/${encodeURIComponent(id)}`,
    init: { method: 'DELETE', headers: { 'x-api-key': p.apiKey } },
  }
}

/** envd's filesystem endpoints live on their own port behind the same sandbox
 *  host, and need the same access tokens a secure sandbox's `/execute` does. */
const E2B_FILES_PORT = '49983'

function e2bFileHeaders(p: SandboxPrefs['e2b'], sandbox: E2bAccess, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'E2b-Sandbox-Id': sandbox.id,
    'E2b-Sandbox-Port': E2B_FILES_PORT,
    ...extra,
  }
  if (sandbox.token) headers['X-Access-Token'] = sandbox.token
  if (sandbox.trafficToken) headers['e2b-traffic-access-token'] = sandbox.trafficToken
  return headers
}

/** Write one file into the sandbox before `/execute` runs. */
export function e2bUploadRequest(p: SandboxPrefs['e2b'], sandbox: E2bAccess, name: string, bytes: Uint8Array): RemoteRequest {
  return {
    url: `${p.host}/files?path=${encodeURIComponent(name)}`,
    init: {
      method: 'POST',
      // The documented raw-body upload is application/octet-stream; the file's
      // extension carries its type into the sandbox.
      headers: e2bFileHeaders(p, sandbox, { 'content-type': 'application/octet-stream' }),
      // A plain ArrayBuffer is a valid BodyInit everywhere; a Uint8Array is not
      // in every TypeScript DOM lib version.
      body: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    },
  }
}

/** Read one file the snippet created, so it can be handed back to the user. */
export function e2bDownloadRequest(p: SandboxPrefs['e2b'], sandbox: E2bAccess, path: string): RemoteRequest {
  return {
    url: `${p.host}/files?path=${encodeURIComponent(path)}`,
    init: { method: 'GET', headers: e2bFileHeaders(p, sandbox) },
  }
}

/** Piston: `/execute` takes the runtime name and a single file. The timeout is
 *  sent in milliseconds and covers compile plus run. */
export function pistonRequest(p: SandboxPrefs['piston'], lang: SandboxLang, code: string, timeoutMs: number): RemoteRequest {
  const runtime = lang === 'python' ? p.python : p.javascript
  return {
    url: `${p.base}/execute`,
    init: jsonInit({
      language: runtime,
      version: '*',
      files: [{ name: lang === 'python' ? 'main.py' : 'main.js', content: code }],
      stdin: '',
      run_timeout: Math.max(1000, Math.round(timeoutMs)),
      compile_timeout: Math.max(1000, Math.round(timeoutMs)),
    }, p.key ? { authorization: `Bearer ${p.key}` } : {}),
  }
}

export function judge0Request(p: SandboxPrefs['judge0'], lang: SandboxLang, code: string, timeoutMs: number): RemoteRequest {
  const headers: Record<string, string> = {}
  if (p.key) headers[p.keyHeader] = p.key
  if (p.keyHeader === 'x-rapidapi-key' && p.rapidApiHost) headers['x-rapidapi-host'] = p.rapidApiHost
  return {
    url: `${p.base}/submissions?base64_encoded=false&wait=true`,
    init: jsonInit({
      source_code: code,
      language_id: lang === 'python' ? p.pythonId : p.javascriptId,
      stdin: '',
      // Judge0's own ceiling is per submission; keep the request short so a
      // queued run cannot hold the reply loop open.
      cpu_time_limit: Math.max(1, Math.min(20, Math.ceil(timeoutMs / 1000))),
    }, headers),
  }
}

export function customRequest(
  p: SandboxPrefs['custom'],
  lang: SandboxLang,
  code: string,
  timeoutMs: number,
  files: SandboxInputFile[] = [],
  outputs: string[] = [],
): RemoteRequest {
  return {
    url: p.base,
    init: jsonInit({
      language: lang,
      code,
      timeout_ms: Math.max(1000, Math.round(timeoutMs)),
      // Only sent when present, so an older runner that knows the original
      // three fields keeps working unchanged.
      ...(files.length ? { files: files.map((f) => ({ name: safeSandboxName(f.name), content_base64: f.b64, mime: f.mime || mimeOfFileName(f.name) })) } : {}),
      ...(outputs.length ? { outputs: outputs.map(safeSandboxPath) } : {}),
    }, p.key ? { authorization: `Bearer ${p.key}` } : {}),
  }
}

/* ---- response parsing -------------------------------------------------- */

const lineText = (v: unknown): string => (typeof v === 'string' ? v : '')

export type SandboxRun = { ok: boolean; logs: string; value: string | null; error?: string }

const lines = (v: unknown): string => {
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : String(x ?? ''))).join('')
  return typeof v === 'string' ? v : ''
}

/** E2B code interpreter result: `{ logs: { stdout, stderr }, results, error }`. */
export function parseE2bRun(data: any): SandboxRun {
  const stdout = lines(data?.logs?.stdout)
  const stderr = lines(data?.logs?.stderr)
  const values: string[] = []
  for (const item of Array.isArray(data?.results) ? data.results : []) {
    if (!item || typeof item !== 'object') continue
    for (const key of ['text', 'json', 'markdown']) {
      const v = (item as Record<string, unknown>)[key]
      if (typeof v === 'string' && v.trim()) values.push(v)
      else if (v != null && key === 'json') values.push(JSON.stringify(v))
    }
    if ((item as { png?: unknown }).png) values.push('[image output omitted]')
  }
  const err = data?.error
  const error = err && typeof err === 'object'
    ? [err.name, err.value].filter((x) => typeof x === 'string' && x.trim()).join(': ') || 'the snippet failed'
    : ''
  const logs = [stdout, stderr].filter(Boolean).join('\n')
  const ok = !error && !(typeof data?.error === 'string' && data.error.trim())
  return {
    ok,
    logs,
    value: values.length ? values.join('\n') : null,
    ...(ok ? {} : { error: error || String(data?.error) }),
  }
}

/** Every complete JSON object in a response body, whatever framing it arrived
 *  in: bare NDJSON lines, SSE `data:` lines, one concatenated blob, or a mix
 *  with keep-alive noise. A strict per-line parse found nothing in the last
 *  two, which is how a working run still looked unreadable. */
function jsonObjectsIn(raw: string): any[] {
  const out: any[] = []
  let from = 0
  while (from < raw.length) {
    const start = raw.indexOf('{', from)
    if (start < 0) break
    let depth = 0
    let inString = false
    let escaped = false
    let end = -1
    for (let i = start; i < raw.length; i++) {
      const c = raw[i]
      if (inString) {
        if (escaped) escaped = false
        else if (c === '\\') escaped = true
        else if (c === '"') inString = false
        continue
      }
      if (c === '"') inString = true
      else if (c === '{') depth++
      else if (c === '}' && --depth === 0) { end = i; break }
    }
    if (end < 0) break
    try {
      const value = JSON.parse(raw.slice(start, end + 1))
      if (Array.isArray(value)) out.push(...value.filter((x) => x && typeof x === 'object' && !Array.isArray(x)))
      else if (value && typeof value === 'object') out.push(value)
    } catch { /* not JSON after all */ }
    from = end + 1
  }
  return out
}

/** The code-interpreter `/execute` endpoint streams events: `{ type: 'stdout',
 *  text }`, `{ type: 'stderr', text }`, `{ type: 'result', text, json,
 *  markdown, png, … }`, `{ type: 'error', name, value, traceback }` and
 *  `{ type: 'end_of_execution' }`. Reading the whole body as one JSON document
 *  is what made every run look unreadable. Returns null when no event was
 *  found. */
export function parseE2bStream(raw: string): SandboxRun | null {
  return runFromEvents(jsonObjectsIn(raw))
}

/** Fold a list of E2B events into one run result. */
function runFromEvents(events: any[]): SandboxRun | null {
  const stdout: string[] = []
  const stderr: string[] = []
  const values: string[] = []
  let error = ''
  let seen = false
  for (const event of events) {
    if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event.type !== 'string') continue
    seen = true
    switch (event.type) {
      case 'stdout':
        stdout.push(lineText(event.text))
        break
      case 'stderr':
        stderr.push(lineText(event.text))
        break
      case 'result': {
        const value = lineText(event.text).trim() ? lineText(event.text)
          : typeof event.json === 'string' ? event.json
          : event.json != null ? JSON.stringify(event.json)
          : lineText(event.markdown).trim() ? lineText(event.markdown)
          : ''
        if (value) values.push(value)
        if (event.png || event.jpeg || event.pdf) values.push('[image output omitted]')
        break
      }
      case 'error':
        error = [event.name, event.value].filter((x) => typeof x === 'string' && x.trim()).join(': ') || 'the snippet failed'
        break
      case 'unexpected_end_of_execution':
        if (!error) error = 'The sandbox stopped before the snippet finished.'
        break
      default:
        // number_of_executions, end_of_execution and any future event type.
        break
    }
  }
  if (!seen) return null
  // stderr follows stdout on its own line, without inventing a blank line when
  // stdout already ended with one.
  const out = stdout.join('')
  const err = stderr.join('')
  const logs = !out ? err : !err ? out : out.endsWith('\n') ? out + err : `${out}\n${err}`
  return { ok: !error, logs, value: values.length ? values.join('\n') : null, ...(error ? { error } : {}) }
}

/** Accept either shape E2B can answer with: the NDJSON event stream, or the
 *  single `{ logs, results, error }` document the SDK serialises. */
export function parseE2bResponse(raw: string): SandboxRun | null {
  let single: any = null
  try { single = raw.trim() ? JSON.parse(raw) : null } catch { /* an event stream */ }
  if (Array.isArray(single)) return runFromEvents(single)
  if (single && typeof single === 'object' && (single.logs || single.results || 'error' in single)) {
    return parseE2bRun(single)
  }
  return parseE2bStream(raw)
}

/** Piston: `{ run: { stdout, stderr, output, code }, compile? }`. */
export function parsePistonRun(data: any): SandboxRun {
  const compile = typeof data?.compile?.output === 'string' ? data.compile.output : ''
  const stdout = typeof data?.run?.stdout === 'string' ? data.run.stdout : ''
  const stderr = typeof data?.run?.stderr === 'string' ? data.run.stderr : ''
  const code = Number(data?.run?.code)
  const failed = (Number.isFinite(code) && code !== 0) || !!data?.message
  const logs = [compile, stdout, stderr].filter(Boolean).join('\n')
  return {
    ok: !failed,
    logs,
    value: null,
    ...(failed ? { error: stderr.trim() || compile.trim() || String(data?.message || `the process exited with code ${data?.run?.code}`) } : {}),
  }
}

/** Judge0: `{ stdout, stderr, compile_output, message, status }`. */
export function parseJudge0Run(data: any): SandboxRun {
  const status = data?.status && typeof data.status === 'object' ? data.status : {}
  const id = Number(status.id)
  const description = typeof status.description === 'string' ? status.description : ''
  const accepted = Number.isFinite(id) ? id === 3 : !data?.message
  const stdout = typeof data?.stdout === 'string' ? data.stdout : ''
  const stderr = typeof data?.stderr === 'string' ? data.stderr : ''
  const compile = typeof data?.compile_output === 'string' ? data.compile_output : ''
  const logs = [stdout, stderr, compile].filter(Boolean).join('\n')
  const note = typeof data?.message === 'string' ? data.message : ''
  return {
    ok: accepted,
    logs,
    value: null,
    ...(accepted ? {} : { error: [compile, stderr, note, description].map((x) => (x ?? '').trim()).filter(Boolean).join('\n') || 'the runner reported a failure' }),
  }
}

/** Custom runner: accept the common shapes instead of one invented schema. */
export function parseCustomRun(data: any): SandboxRun {
  if (data && typeof data === 'object' && data.logs && typeof data.logs === 'object' && !Array.isArray(data.logs)) {
    return parseE2bRun(data)
  }
  const stdout = typeof data?.stdout === 'string' ? data.stdout : typeof data?.output === 'string' ? data.output : lines(data?.logs)
  const stderr = typeof data?.stderr === 'string' ? data.stderr : ''
  const value = typeof data?.result === 'string' ? data.result : typeof data?.value === 'string' ? data.value : null
  const error = typeof data?.error === 'string' ? data.error : ''
  const exit = Number(data?.exit_code ?? data?.code)
  const failed = !!error || (Number.isFinite(exit) && exit !== 0)
  return {
    ok: !failed,
    logs: [stdout, stderr].filter(Boolean).join('\n'),
    value,
    ...(failed ? { error: error || stderr || `the runner exited with code ${data?.exit_code ?? data?.code}` } : {}),
  }
}

/* ---- transport --------------------------------------------------------- */

export class SandboxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SandboxError'
  }
}

type FetchLike = typeof fetch

type RawBody = { raw: string; status: number; contentType: string }

/** One transport for every runner: the same timeout handling and error
 *  wording, whether the body is a single JSON document or an event stream. */
async function callRaw(req: RemoteRequest, timeoutMs: number, fetchFn: FetchLike, what: string): Promise<RawBody> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const res = await fetchFn(req.url, { ...req.init, signal: ac.signal })
    let raw: string
    try { raw = await res.text() } catch (error: any) {
      // A decode failure is not an empty answer: name it instead of letting
      // the caller report "unreadable" with nothing to go on.
      throw new SandboxError(`${what} sent a body that could not be read (${String(error?.message ?? error)}).`)
    }
    if (!res.ok) {
      let detail = raw
      try {
        const body = raw ? JSON.parse(raw) : null
        detail = String(body?.message || body?.error || raw)
      } catch { /* a non-JSON error body is reported as written */ }
      detail = detail.replace(/\s+/g, ' ').slice(0, 300)
      throw new SandboxError(`${what} returned HTTP ${res.status}${detail ? `: ${detail}` : ''}.`)
    }
    return { raw, status: res.status, contentType: res.headers.get('content-type') ?? '' }
  } catch (error: any) {
    if (error instanceof SandboxError) throw error
    const reason = error?.name === 'AbortError' ? `timed out after ${Math.round(timeoutMs / 1000)}s` : String(error?.message ?? error)
    throw new SandboxError(`${what} could not be reached (${reason}). Check the endpoint, the key and the network.`)
  } finally {
    clearTimeout(timer)
  }
}

async function callJson(req: RemoteRequest, timeoutMs: number, fetchFn: FetchLike, what: string): Promise<any> {
  const { raw } = await callRaw(req, timeoutMs, fetchFn, what)
  let data: any = null
  try { data = raw ? JSON.parse(raw) : null } catch { /* reported below */ }
  if (!data || typeof data !== 'object') throw new SandboxError(`${what} sent an unreadable response.`)
  return data
}

/** The filesystem endpoints send and receive raw bytes; reading them as text
 *  would corrupt every PDF before it was stored. */
async function callBytes(req: RemoteRequest, timeoutMs: number, fetchFn: FetchLike, what: string): Promise<Uint8Array> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const res = await fetchFn(req.url, { ...req.init, signal: ac.signal })
    if (!res.ok) {
      let detail = ''
      try { detail = (await res.text()).replace(/\s+/g, ' ').slice(0, 300) } catch { /* no body */ }
      throw new SandboxError(`${what} returned HTTP ${res.status}${detail ? `: ${detail}` : ''}.`)
    }
    return new Uint8Array(await res.arrayBuffer())
  } catch (error: any) {
    if (error instanceof SandboxError) throw error
    const reason = error?.name === 'AbortError' ? `timed out after ${Math.round(timeoutMs / 1000)}s` : String(error?.message ?? error)
    throw new SandboxError(`${what} could not be reached (${reason}). Check the endpoint, the key and the network.`)
  } finally {
    clearTimeout(timer)
  }
}

export type RemoteCodeResult = {
  ok: boolean
  logs: string
  value?: string | null
  error?: string
  ms: number
  truncated: boolean
  /** Files the snippet created that the app could read back. */
  files?: SandboxOutputFile[]
  /** Output files the model asked for that could not be read back. */
  outputErrors?: string[]
}

/** Run one snippet on the configured remote runner. Configuration problems
 *  throw (the model reads the message and stops), execution failures come back
 *  as `ok: false` so it can fix the code and try again. */
export async function runRemoteCode(
  sandbox: SandboxPrefs,
  lang: SandboxLang,
  code: string,
  opts: { timeoutMs: number; fetchFn?: FetchLike; files?: SandboxInputFile[]; outputs?: string[] } = { timeoutMs: 20_000 },
): Promise<RemoteCodeResult> {
  const s = normSandbox(sandbox)
  const fetchFn = opts.fetchFn ?? ((input, init) => providerFetch(input, init))
  const timeoutMs = Math.max(1000, Math.round(opts.timeoutMs || 20_000))
  const started = Date.now()
  const files = opts.files ?? []
  const outputs = (opts.outputs ?? []).map(safeSandboxPath)
  checkSandboxFiles(files)
  if ((files.length || outputs.length) && (s.provider === 'piston' || s.provider === 'judge0')) {
    throw new SandboxError(`${sandboxProviderLabel(s.provider)} runs a single snippet and has no filesystem, so it cannot receive attached files or return generated ones. Use E2B, a custom runner, or the local Python sandbox for that.`)
  }
  const done = (r: SandboxRun, extra: Pick<RemoteCodeResult, 'files' | 'outputErrors'> = {}): RemoteCodeResult => ({
    ok: r.ok,
    logs: r.logs,
    value: r.value,
    ...(r.error ? { error: r.error } : {}),
    ms: Date.now() - started,
    truncated: false,
    ...extra,
  })

  if (s.provider === 'local') throw new SandboxError('Local execution is handled by the browser sandbox.')

  if (s.provider === 'e2b') {
    if (!s.e2b.apiKey) throw new SandboxError('Add an E2B API key in Settings → Tools → Code execution.')
    const created = await callJson(e2bCreateRequest(s.e2b), Math.max(timeoutMs, 30_000), fetchFn, 'E2B')
    const id = typeof created.sandboxID === 'string' ? created.sandboxID : ''
    if (!id) throw new SandboxError('E2B did not return a sandbox id, so the run was stopped.')
    const token = typeof created.envdAccessToken === 'string' ? created.envdAccessToken : ''
    // Secure sandboxes are reached through the shared host, which refuses a
    // request that carries only the envd token.
    const trafficToken = typeof created.trafficAccessToken === 'string' ? created.trafficAccessToken : ''
    const access = { id, token, trafficToken }
    try {
      // The files must be in place before the snippet runs, so an upload
      // failure stops the run with the upload's own message.
      for (const file of files) {
        const name = safeSandboxName(file.name)
        await callBytes(e2bUploadRequest(s.e2b, access, name, fileBytes({ name, b64: file.b64 })), 45_000, fetchFn, 'The E2B sandbox')
      }
      /* `/execute` streams its output, so it is the one runner whose body is
       * not a single JSON document. */
      const body = await callRaw(e2bExecuteRequest(s.e2b, access, lang, code), timeoutMs + 15_000, fetchFn, 'The E2B sandbox')
      const run = parseE2bResponse(body.raw)
      if (!run) {
        // Say what actually came back: a proxy page, an empty body and an
        // unknown event shape need different fixes, and "unreadable" alone
        // gave nothing to act on.
        const type = body.contentType || 'no content type'
        const sample = body.raw.replace(/\s+/g, ' ').trim().slice(0, 160)
        throw new SandboxError(`The E2B sandbox answered with something this app could not read (HTTP ${body.status}, ${type}, ${body.raw.length} characters)${sample ? `: ${sample}` : '.'}`)
      }
      const extra = outputs.length ? await readE2bOutputs(s.e2b, access, outputs, fetchFn) : {}
      return done(run, extra)
    } catch (error: any) {
      // The usual cause is an older platform API that did not return the
      // traffic token this build expected; say so instead of leaving the raw
      // 403 to be read as a bad key.
      if (!trafficToken && /traffic[- ]access[- ]token/i.test(String(error?.message ?? ''))) {
        throw new SandboxError('E2B created a secure sandbox but returned no traffic access token, so the run could not be authorised. Check the Platform API URL in Settings → Tools → Code execution (it should be https://api.e2b.app).')
      }
      throw error
    } finally {
      // Leaving sandboxes behind costs the user money, so clean up even when
      // the run timed out. A failed delete must not mask the run's own result.
      void callJson(e2bDeleteRequest(s.e2b, id), 8000, fetchFn, 'E2B cleanup').catch(() => {})
    }
  }

  if (s.provider === 'piston') {
    const data = await callJson(pistonRequest(s.piston, lang, code, timeoutMs), timeoutMs + 15_000, fetchFn, 'Piston')
    return done(parsePistonRun(data))
  }

  if (s.provider === 'judge0') {
    const data = await callJson(judge0Request(s.judge0, lang, code, timeoutMs), timeoutMs + 15_000, fetchFn, 'Judge0')
    return done(parseJudge0Run(data))
  }

  if (s.provider === 'custom') {
    if (!s.custom.base) throw new SandboxError('Add the endpoint URL for your code runner in Settings → Tools → Code execution.')
    const data = await callJson(customRequest(s.custom, lang, code, timeoutMs, files, outputs), timeoutMs + 15_000, fetchFn, 'The code runner')
    return done(parseCustomRun(data), parseCustomFiles(data))
  }

  throw new SandboxError('That code sandbox is not supported.')
}

/** Read the files a run asked for from an E2B sandbox, naming every one that
 *  could not be brought back instead of dropping it silently. */
async function readE2bOutputs(
  p: SandboxPrefs['e2b'],
  access: E2bAccess,
  outputs: string[],
  fetchFn: FetchLike,
): Promise<Pick<RemoteCodeResult, 'files' | 'outputErrors'>> {
  const files: SandboxOutputFile[] = []
  const errors: string[] = []
  let total = 0
  for (const path of outputs) {
    try {
      const bytes = await callBytes(e2bDownloadRequest(p, access, path), 45_000, fetchFn, 'The E2B sandbox')
      if (bytes.length > SANDBOX_OUTPUT_MAX_BYTES) { errors.push(`${path} is too large to return.`); continue }
      total += bytes.length
      if (total > SANDBOX_OUTPUT_MAX_BYTES) { errors.push('The generated files are too large to return together.'); break }
      files.push({ name: safeSandboxName(path), b64: bytesToBase64(bytes), mime: mimeOfFileName(path) })
    } catch (error: any) {
      errors.push(`${path} could not be read back: ${String(error?.message ?? error)}`)
    }
  }
  return { ...(files.length ? { files } : {}), ...(errors.length ? { outputErrors: errors } : {}) }
}

/** Files a custom runner returned in its JSON answer. Both common field names
 *  are accepted, and oversized entries are dropped with a reason. */
export function parseCustomFiles(data: any): Pick<RemoteCodeResult, 'files' | 'outputErrors'> {
  const rows = Array.isArray(data?.files) ? data.files : []
  const files: SandboxOutputFile[] = []
  const errors: string[] = []
  let total = 0
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const name = safeSandboxName((row as Record<string, unknown>).name || 'file.bin')
    const b64 = lineText((row as Record<string, unknown>).content_base64) || lineText((row as Record<string, unknown>).base64) || lineText((row as Record<string, unknown>).b64)
    if (!b64) { errors.push(`${name} was returned without its content.`); continue }
    let bytes: Uint8Array
    try { bytes = base64ToBytes(b64) } catch { errors.push(`${name} was returned with invalid base64.`); continue }
    if (bytes.length > SANDBOX_OUTPUT_MAX_BYTES) { errors.push(`${name} is too large to return.`); continue }
    total += bytes.length
    if (total > SANDBOX_OUTPUT_MAX_BYTES) { errors.push('The generated files are too large to return together.'); break }
    const mime = lineText((row as Record<string, unknown>).mime) || mimeOfFileName(name)
    files.push({ name, b64, mime })
  }
  return { ...(files.length ? { files } : {}), ...(errors.length ? { outputErrors: errors } : {}) }
}
