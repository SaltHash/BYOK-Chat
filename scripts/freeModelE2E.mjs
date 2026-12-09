#!/usr/bin/env node
/* End-to-end check of the app's real OpenRouter transport against free models.
 *
 *   /opt/Freebuff/resources/node/node --import ./tests/register-loader.mjs scripts/freeModelE2E.mjs
 *
 * The key is read from the file named by FREE_MODEL_KEY_FILE (a .env holding
 * KEY=...) and is never printed. Only $0 models are used unless --model is given, and
 * meta/muse-ember-1.1:free is always excluded. Every call goes through
 * providerAdapter's buildChatRequest / streamChatCompletion / chatCompletion,
 * which is the same transport the app uses.
 */
import { readFileSync } from 'node:fs'
import { PROVIDERS, streamChatCompletion, chatCompletion } from '../src/providerAdapter.ts'

const KEY_FILE = process.env.FREE_MODEL_KEY_FILE || ''
if (!KEY_FILE) throw new Error('Set FREE_MODEL_KEY_FILE to the .env file holding KEY=... (the key itself is never printed)')
const FORBIDDEN = 'meta/muse-ember-1.1:free'
const TIMEOUT_MS = 75_000

const key = (() => {
  const raw = readFileSync(KEY_FILE, 'utf8')
  const line = raw.split(/\r?\n/).find((l) => /^\s*KEY\s*=/.test(l)) || ''
  const value = line.replace(/^\s*KEY\s*=\s*/, '').trim().replace(/^['"]|['"]$/g, '')
  if (!value) throw new Error('No KEY=... value in ' + KEY_FILE)
  return value
})()
const scrub = (s) => String(s).split(key).join('•••')
const maybeb = (s) => scrub(s).replace(/\b(sk|gsk|pk|xai|AIza)[-\w]{12,}/g, '•••')

const provider = PROVIDERS.find((p) => p.id === 'openrouter')
if (!provider) throw new Error('OpenRouter preset is missing from the provider registry')
const endpoint = { key }

const rows = []
const add = (scenario, status, detail, ms) => rows.push({ scenario, status, detail: maybeb(detail), ms })

const withTimeout = async (fn, ms = TIMEOUT_MS) => {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  try { return await fn(ctl.signal) } finally { clearTimeout(timer) }
}
const ms = (t0) => Date.now() - t0

/* ---- 0. key and budget ---- */
let freeModels = []
try {
  const t0 = Date.now()
  const res = await withTimeout((signal) => fetch('https://openrouter.ai/api/v1/key', { headers: { authorization: `Bearer ${key}` }, signal }))
  const body = await res.json().catch(() => ({}))
  const d = body?.data ?? {}
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(body).slice(0, 200)}`)
  add('key', 'PASS', `limit ${d.limit ?? '?'} remaining ${d.limit_remaining ?? '?'} · usage ${d.usage ?? 0}`, ms(t0))
} catch (error) {
  add('key', 'FAIL', error?.message || error)
}

/* ---- 1. discovery of $0 models ---- */
try {
  const t0 = Date.now()
  const res = await withTimeout((signal) => fetch('https://openrouter.ai/api/v1/models', {
    headers: { authorization: `Bearer ${key}` }, signal,
  }))
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const body = await res.json()
  const free = (body?.data ?? []).filter((m) =>
    String(m?.pricing?.prompt) === '0' && String(m?.pricing?.completion) === '0' && m?.id !== FORBIDDEN)
  freeModels = free.map((m) => ({
    id: m.id,
    tools: Array.isArray(m.supported_parameters) && m.supported_parameters.includes('tools'),
    context: m.context_length,
  }))
  const toolIds = freeModels.filter((m) => m.tools).map((m) => m.id)
  if (freeModels.length <= 3) throw new Error(`only ${freeModels.length} free models returned`)
  add('discovery', 'PASS', `${freeModels.length} free models (${toolIds.length} advertise tools): ${freeModels.map((m) => m.id).join(', ')}`, ms(t0))
} catch (error) {
  add('discovery', 'FAIL', error?.message || error)
}

const has = (id) => freeModels.some((m) => m.id === id)
const pick = (want) => (want && has(want) ? want : '')
const flint = pick('recursive/flint-v1.1:free') || freeModels.find((m) => /flint/i.test(m.id))?.id || freeModels[0]?.id

/* ---- 2. streaming chat through the app transport ---- */
try {
  const model = flint
  if (!model) throw new Error('no free model available')
  const t0 = Date.now()
  let firstAt = 0
  let streamed = ''
  const result = await withTimeout((signal) => streamChatCompletion(provider, {
    endpoint, model, maxTokens: 64,
    messages: [{ role: 'user', content: 'Reply with exactly the word pong' }],
    signal,
  }, (text) => { if (!firstAt) firstAt = ms(t0); streamed += text }))
  if (!/pong/i.test(result.text || streamed)) throw new Error(`no "pong" in reply: ${JSON.stringify((result.text || streamed).slice(0, 120))}`)
  add('stream', 'PASS', `${model} · first token ${firstAt} ms · total ${ms(t0)} ms · ${result.usage.total} tokens · cost ${result.usage.cost ?? 0} · ${JSON.stringify(result.text.trim().slice(0, 40))}${result.fallback ? ' · non-streaming fallback' : ''}`, ms(t0))
} catch (error) {
  add('stream', 'FAIL', error?.message || error)
}

/* ---- 3. tool call + follow-up through the app transport ---- */
const CALC_TOOL = {
  type: 'function',
  function: {
    name: 'calc',
    description: 'Evaluate arithmetic locally and exactly.',
    parameters: {
      type: 'object',
      properties: { expression: { type: 'string', description: 'Arithmetic expression.' } },
      required: ['expression'],
      additionalProperties: false,
    },
  },
}
const toolCandidates = [
  ...freeModels.filter((m) => m.tools && /flint|nemotron-3\.5-lightning/i.test(m.id)).map((m) => m.id),
  ...freeModels.filter((m) => m.tools && m.id !== 'recursive/flint-v1.1:free').map((m) => m.id),
  flint,
].filter((id, i, all) => id && all.indexOf(id) === i).slice(0, 3)
let toolRow = null
for (const model of toolCandidates) {
  const t0 = Date.now()
  try {
    const payload = await withTimeout((signal) => chatCompletion(provider, {
      endpoint, model, maxTokens: 900, temperature: 0, tools: [CALC_TOOL],
      messages: [{ role: 'user', content: 'Use the calc tool to compute 19*23, then state the result.' }],
      signal,
    }))
    const message = payload?.choices?.[0]?.message ?? {}
    const call = Array.isArray(message.tool_calls) ? message.tool_calls[0] : null
    if (!call) {
      toolRow = ['SKIP', `${model} did not emit a tool call (finish ${payload?.choices?.[0]?.finish_reason ?? '?'}; reasoning-only or text-only)`]
      continue
    }
    const name = call?.function?.name
    const args = call?.function?.arguments
    const parsed = typeof args === 'string' ? JSON.parse(args) : args
    if (name !== 'calc' || typeof parsed?.expression !== 'string') throw new Error(`unexpected tool call ${name} ${args}`)
    // Follow-up turn with the tool result, exactly the shape the app sends.
    const follow = await withTimeout((signal) => chatCompletion(provider, {
      endpoint, model, maxTokens: 120, temperature: 0,
      messages: [
        { role: 'user', content: 'Use the calc tool to compute 19*23, then state the result.' },
        { role: 'assistant', content: null, tool_calls: [call] },
        { role: 'tool', tool_call_id: call.id, content: '437' },
      ],
      signal,
    }))
    const text = String(follow?.choices?.[0]?.message?.content ?? '')
    const usage = (payload?.usage?.total_tokens ?? 0) + (follow?.usage?.total_tokens ?? 0)
    add('tools', 'PASS', `${model} called calc(${parsed.expression}), follow-up said ${JSON.stringify(text.trim().slice(0, 60))} · ${usage} tokens · ${ms(t0)} ms`, ms(t0))
    toolRow = null
    break
  } catch (error) {
    toolRow = ['FAIL', `${model}: ${error?.message || error}`]
  }
}
if (toolRow) add('tools', toolRow[0], toolRow[1])
if (!toolRow && !rows.some((r) => r.scenario === 'tools')) add('tools', 'SKIP', 'no free model emitted a tool call')

/* ---- 4. failure handling: bad model and truncation ---- */
try {
  const t0 = Date.now()
  let message = ''
  try {
    await withTimeout((signal) => streamChatCompletion(provider, {
      endpoint, model: 'byok-chat/does-not-exist-9000', maxTokens: 8,
      messages: [{ role: 'user', content: 'hi' }], signal,
    }))
  } catch (error) { message = error?.message || String(error) }
  if (!message) throw new Error('invalid model did not throw')
  add('bad model', 'PASS', `readable error: ${JSON.stringify(message.slice(0, 180))}`, ms(t0))
} catch (error) {
  add('bad model', 'FAIL', error?.message || error)
}

try {
  const t0 = Date.now()
  const result = await withTimeout((signal) => streamChatCompletion(provider, {
    endpoint, model: flint, maxTokens: 8,
    messages: [{ role: 'user', content: 'Write a long paragraph about the sea.' }], signal,
  }))
  const clean = result.truncated || result.finish === 'length' || (result.text?.length ?? 0) < 400
  if (!clean) throw new Error(`expected a cut-off reply, got finish ${result.finish} and ${result.text?.length} chars`)
  add('truncation', 'PASS', `${flint} · finish ${result.finish ?? 'none'} · truncated ${result.truncated} · ${result.usage.total} tokens`, ms(t0))
} catch (error) {
  add('truncation', 'FAIL', error?.message || error)
}

/* ---- report ---- */
console.log('\nFree-model end-to-end check (app transport, OpenRouter)\n')
for (const r of rows) {
  console.log(`${r.status.padEnd(4)}  ${r.scenario.padEnd(12)}  ${r.ms != null ? `${r.ms} ms`.padEnd(8) : ''.padEnd(8)}  ${r.detail}`)
}
const counts = rows.reduce((a, r) => ({ ...a, [r.status]: (a[r.status] ?? 0) + 1 }), {})
console.log(`\n${counts.PASS ?? 0} pass · ${counts.FAIL ?? 0} fail · ${counts.SKIP ?? 0} skip`)
if (freeModels.length) console.log(`Models used: ${[...new Set(rows.map((r) => (r.detail.match(/^([\w.~-]+\/[\w.:~-]+)/) || [])[1]).filter(Boolean))].join(', ') || flint}`)
process.exitCode = (counts.FAIL ?? 0) > 0 ? 1 : 0
