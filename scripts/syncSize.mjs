#!/usr/bin/env node
/* Measure the canonical cloud-sync fixture. Every size claim in the sync
 * audit is made with this script, on this fixture, before and after a change.
 *
 *   node --import ./tests/register-loader.mjs scripts/syncSize.mjs
 *   node --import ./tests/register-loader.mjs scripts/syncSize.mjs --json
 *
 * It imports the real client modules (sync, syncDelta, syncShaping, chatSync,
 * backupCrypto), so it measures what actually ships rather than a model of it.
 * The payload is sealed with a fake token: no network, no server, no key.
 *
 * Fixture (the canonical one from the audit note): 1 workspace, 20 chats of 6
 * messages, ~1 KB of prose per message, realistic settings. Changes to the
 * fixture are changes to the metric: say so in the PR.
 */
import { gzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { shapeSyncData } from '../src/storage/syncShaping.ts'
import { buildSyncPayload, encryptSyncPayload, encryptSyncDelta } from '../src/storage/sync.ts'
import { baselineFromData, computeSyncDelta, emptyBaseline, settingsOnlyDelta } from '../src/storage/syncDelta.ts'
import { encryptChatPushChunks } from '../src/storage/chatSync.ts'

const TOKEN = 'byok1-abcdefghijklmnop-' + 'Q'.repeat(43)
const STORE_VERSION = 18
const AS_JSON = process.argv.includes('--json')
/* `--baseline=previous.json` (written with `--json > previous.json`) turns the
 * harness into a gate: it exits 1 when any size metric grew. Two agents can then
 * disagree about "smaller" with numbers instead of prose. */
const BASELINE = process.argv.find((arg) => arg.startsWith('--baseline='))?.slice('--baseline='.length) ?? ''

const bytes = (value) => Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value), 'utf8')
const gz = (value) => gzipSync(Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8')).length

/* Deterministic pseudo-random prose: a seeded LCG over a word list, so every
 * run and every agent measures the same bytes. English-like text is the honest
 * case for chat: it compresses about as well as real messages do. */
const WORDS = ('the a to and of in is that for on with as by at from be this it an or if then not you we they ' +
  'sync chat store message device token merge delta payload snapshot workspace revision client server ' +
  'request response error retry local remote cached durable storage index schema record envelope ' +
  'key slot link pull push edit delete order build test suite runtime stream chunk size limit').split(' ')
function rng(seed) {
  let s = seed >>> 0
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32)
}
function prose(seed, chars) {
  const r = rng(seed)
  let out = ''
  while (out.length < chars) {
    const word = WORDS[Math.floor(r() * WORDS.length)]
    out += (out ? ' ' : '') + word
    if (out.length > 40 && r() < 0.08) out += '.'
  }
  return out.slice(0, chars)
}

const message = (chatIndex, msgIndex, role) => ({
  id: `m${chatIndex}-${msgIndex}`,
  r: role,
  t: prose(chatIndex * 100 + msgIndex + 1, 1024),
  at: 1_760_000_000_000 + chatIndex * 60_000 + msgIndex * 1_000,
  ...(role === 'assistant' ? { model: 'mock-demo', tin: 812, tout: 240, ms: 3200 } : {}),
  // Fields the sync shaping must strip: the harness proves it by measuring the
  // difference between the local object and the shaped one.
  full: { role, content: prose(chatIndex * 100 + msgIndex + 7, 4096) },
  log: [{ n: 1, detail: prose(chatIndex + 3, 600) }],
  att: [{ name: 'notes.pdf', size: 40_000, mime: 'application/pdf', data: 'A'.repeat(3000), text: 'B'.repeat(3000) }],
})

const CHAT_COUNT = 20
const MESSAGES_PER_CHAT = 6
const chats = Array.from({ length: CHAT_COUNT }, (_, c) => ({
  id: `c${String(c).padStart(2, '0')}`,
  title: `Conversation ${c + 1} about distributed sync`,
  at: 1_760_000_000_000 + c * 60_000,
  updatedAt: 1_760_000_000_000 + c * 60_000 + 5_000,
  archived: false,
  msgs: Array.from({ length: MESSAGES_PER_CHAT }, (_, m) => message(c, m, m % 2 === 0 ? 'user' : 'assistant')),
}))
const MESSAGE_COUNT = CHAT_COUNT * MESSAGES_PER_CHAT

const settings = {
  themeMode: 'dark',
  themeId: 'midnight',
  styleId: 'soft',
  fontId: 'inter',
  fontSize: 15,
  density: 'comfortable',
  fade: 0.35,
  sendKey: 'enter',
  language: 'en',
  censored: false,
  autoTitle: true,
  autoMemory: true,
  contextCaps: { chat: 32000, tool: 8000 },
  eps: [
    { id: 'ep1', name: 'OpenRouter', url: 'https://openrouter.ai/api/v1', key: 'sk-or-secret', models: ['a/b', 'c/d'] },
    { id: 'ep2', name: 'Local', url: 'http://localhost:11434/v1', key: '', models: ['llama3'] },
  ],
  search: { provider: 'brave', keys: { brave: 'brave-secret', tavily: 'tvly-secret' }, readerKey: 'reader-secret', count: 5 },
  mcps: [{ id: 'm1', name: 'files', command: 'npx', args: ['-y', 'server-files'], headers: 'Authorization: Bearer xyz', env: { TOKEN: 'env-secret' } }],
  shares: [{ id: 's1', url: 'https://example.test/s/abc', token: 'share-secret', at: 1 }],
  projects: [{
    id: 'p1', name: 'Sync', color: 'blue',
    context: [{ id: 'f1', name: 'spec.md', size: 1200, mime: 'text/markdown', text: prose(9, 2000) }],
  }],
  memories: Array.from({ length: 12 }, (_, i) => ({ id: `mem${i}`, text: prose(i + 20, 180), at: i })),
}
const workspaces = {
  w1: {
    id: 'w1', name: 'notes', createdAt: 1_760_000_000_000, updatedAt: 1_760_000_100_000,
    revisions: [{ id: 'r1', createdAt: 1_760_000_100_000, files: [{ name: 'README.md', content: prose(31, 8000) }, { name: 'main.js', content: prose(32, 2000) }] }],
  },
}
const selectedRevision = { w1: 'r1' }
const local = { settings, chats, workspaces, selectedRevision }

const shaped = shapeSyncData(local, { chats: true, includeKeys: false })

/* ---- snapshot: what a first link downloads ---- */
const payload = buildSyncPayload({ storeVersion: STORE_VERSION, settings: shaped.settings, chats: [], workspaces: shaped.workspaces, selectedRevision: shaped.selectedRevision })
// Freeze the one wall-clock field in the fixture: deflate length shifts by a
// byte or two with the timestamp, and `--baseline` compares with no tolerance.
payload.updatedAt = 1_760_000_000_000
const payloadJson = JSON.stringify(payload)
const payloadEnv = await encryptSyncPayload(payload, TOKEN)
const snapshotBody = JSON.stringify({ token: TOKEN, payload: payloadEnv, baseSeq: 0, storeVersion: STORE_VERSION, exportVersion: payload.v, chatStore: true, at: 0 })

/* ---- chat rows: the rest of a first link ---- */
const firstDelta = computeSyncDelta(emptyBaseline('abcdefghijklmnop', 0), shaped, 1_760_000_100_000)
const chatChunks = await encryptChatPushChunks(firstDelta?.chats, TOKEN)
let chatBytes = 0
for (const chunk of chatChunks) chatBytes += bytes({ chats: chunk, baseSeq: 1, storeVersion: STORE_VERSION, chatStore: true })

/* ---- one message edit: what a normal sync costs ---- */
const base = baselineFromData(shaped, 'abcdefghijklmnop', 1)
const edited = { ...local, chats: local.chats.map((c) => c.id !== 'c07' ? c : { ...c, msgs: c.msgs.map((m) => m.id !== 'm7-3' ? m : { ...m, t: `${m.t} (edited)`, at: m.at + 1000 }) }) }
const editShaped = shapeSyncData(edited, { chats: true, includeKeys: false })
const editDelta = computeSyncDelta(base, editShaped, 1_760_000_200_000)
const editSettings = settingsOnlyDelta(editDelta)
const editRows = await encryptChatPushChunks(editDelta?.chats, TOKEN)
let editBytes = 0
for (const chunk of editRows) editBytes += bytes({ chats: chunk, baseSeq: 2, storeVersion: STORE_VERSION, chatStore: true })

/* ---- one settings edit: the other normal sync ---- */
const themeDelta = computeSyncDelta(base, shapeSyncData({ ...edited, chats: [], settings: { ...settings, themeId: 'paper' } }, { chats: true, includeKeys: false }), 1_760_000_300_000)
const themeSettings = settingsOnlyDelta(themeDelta)
const themeEnv = themeSettings ? await encryptSyncDelta(themeSettings, TOKEN) : null
const themeBody = themeEnv ? JSON.stringify({ delta: themeEnv, baseSeq: 2, storeVersion: STORE_VERSION, chatStore: true }) : ''

/* ---- what the shaping is worth, in the same units ---- */
const rawLocal = JSON.stringify(local)
const shapedAll = JSON.stringify(shaped)

const report = {
  fixture: { chats: CHAT_COUNT, messages: MESSAGE_COUNT, messageChars: 1024 },
  localJsonBytes: bytes(rawLocal),
  shapedJsonBytes: bytes(shapedAll),
  snapshot: {
    plaintextBytes: bytes(payloadJson),
    envelopeBytes: bytes(payloadEnv),
    wireBodyBytes: bytes(snapshotBody),
    // Reference only: sync requests are sent as plain JSON, so gzip is not the
    // transfer size. It is here to show what a compressing proxy could save.
    wireBodyGzipBytes: gz(snapshotBody),
  },
  chatRows: {
    chunks: chatChunks.length,
    plaintextOpsBytes: bytes(firstDelta?.chats ?? {}),
    wireBytes: chatBytes,
    perMessageWireBytes: Math.round(chatBytes / MESSAGE_COUNT),
  },
  messageEdit: {
    ops: editDelta?.chats?.ops?.length ?? 0,
    bodyBytes: editBytes,
    bodies: editRows.length,
  },
  settingsEdit: {
    plaintextBytes: themeSettings ? bytes(themeSettings) : 0,
    wireBodyBytes: bytes(themeBody),
  },
}

const flatMetrics = (r) => ({
  localJsonBytes: r.localJsonBytes,
  shapedJsonBytes: r.shapedJsonBytes,
  snapshotPlaintextBytes: r.snapshot.plaintextBytes,
  snapshotEnvelopeBytes: r.snapshot.envelopeBytes,
  snapshotWireBytes: r.snapshot.wireBodyBytes,
  chatRowsWireBytes: r.chatRows.wireBytes,
  perMessageWireBytes: r.chatRows.perMessageWireBytes,
  messageEditBytes: r.messageEdit.bodyBytes,
  settingsEditBytes: r.settingsEdit.wireBodyBytes,
})

if (BASELINE) {
  const before = flatMetrics(JSON.parse(readFileSync(BASELINE, 'utf8')))
  const after = flatMetrics(report)
  let grew = false
  console.log('\n-- baseline diff (after − before) --')
  for (const key of Object.keys(after)) {
    const delta = after[key] - before[key]
    if (delta > 0) grew = true
    console.log(`${key.padEnd(24)} ${String(before[key]).padStart(9)} → ${String(after[key]).padStart(9)} ${delta === 0 ? '' : delta > 0 ? `+${delta} BIGGER` : `${delta}`}`)
  }
  if (grew) {
    process.exitCode = 1
    console.error('\nFAIL: at least one size metric grew')
  } else {
    console.log('\nOK: no metric grew')
  }
}

if (AS_JSON) {
  console.log(JSON.stringify(report, null, 2))
} else {
  const row = (label, value) => console.log(`${label.padEnd(34)} ${String(value).padStart(10)}`)
  console.log(`fixture: ${report.fixture.chats} chats / ${report.fixture.messages} messages / ${report.fixture.messageChars} chars each\n`)
  row('local JSON (unshaped)', report.localJsonBytes)
  row('shaped JSON', report.shapedJsonBytes)
  console.log('\n-- first link: snapshot --')
  row('payload plaintext', report.snapshot.plaintextBytes)
  row('encrypted envelope', report.snapshot.envelopeBytes)
  row('HTTP body (uncompressed)', report.snapshot.wireBodyBytes)
  row('HTTP body (gzip, reference)', report.snapshot.wireBodyGzipBytes)
  console.log('\n-- first link: chat rows --')
  row('requests', report.chatRows.chunks)
  row('chat ops plaintext', report.chatRows.plaintextOpsBytes)
  row('wire bytes', report.chatRows.wireBytes)
  row('wire bytes per message', report.chatRows.perMessageWireBytes)
  console.log('\n-- one message edit --')
  row('ops', report.messageEdit.ops)
  row('wire bytes', report.messageEdit.bodyBytes)
  row('requests', report.messageEdit.bodies)
  console.log('\n-- one settings edit --')
  row('delta plaintext', report.settingsEdit.plaintextBytes)
  row('wire bytes', report.settingsEdit.wireBodyBytes)
  console.log('\nTotal first link (snapshot + chats):', report.snapshot.wireBodyBytes + report.chatRows.wireBytes, 'bytes')
}
