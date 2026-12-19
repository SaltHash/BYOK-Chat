/* Localhost-only test model endpoint. It speaks the OpenAI streaming shape the
 * app already parses, but every token is generated here: no provider, key or
 * network call is involved. The route refuses non-loopback hosts so a deployed
 * Worker can never expose it.
 *
 * Two models are listed. `mock-demo` streams a reply, calls a couple of real
 * app tools in the middle of it, and continues from their results. `mock-script`
 * plays a script carried in the request (see `mockScript.mjs`): text,
 * tool calls, delays, errors, usage and raw chunks, selected by assistant turn.
 * A script knows no tool names, so the mock stays current as tools are added.
 *
 * Deep research rebuilds its own messages, so the plan call cannot carry a
 * script. Those requests (plan, search rounds, abstract, report) are answered
 * by a built-in research flow instead, which keeps the whole flow testable
 * without a provider.
 */
import { jsonResult, readBodyText, requestIsLocal } from './http.mjs'
import { MOCK_SCRIPT_HELP, assistantTurns, fillDeep, messageText, mockFill, mockScriptFromMessages, mockScriptTurn, parseMockScript, stepForTurn, stripMockScript, toolResultIndex } from './mockScript.mjs'

/* The app's proxy accepts 32 MB because chat bodies carry inline base64
 * images and long histories; the local mock is localhost-only, so it takes the
 * same bodies instead of refusing any image over 256 KB. */
const BODY_LIMIT = 32 * 1024 * 1024

const sse = (payload) => `data: ${typeof payload === 'string' ? payload : JSON.stringify(payload)}\n\n`
const delta = (content) => ({ id: 'mock', object: 'chat.completion.chunk', model: 'mock', choices: [{ index: 0, delta: { content } }] })
const usage = (tin, tout) => ({ id: 'mock', object: 'chat.completion.chunk', model: 'mock', choices: [], usage: { prompt_tokens: tin, completion_tokens: tout, total_tokens: tin + tout } })
const finish = (reason = 'stop') => ({ id: 'mock', object: 'chat.completion.chunk', model: 'mock', choices: [{ index: 0, delta: {}, finish_reason: reason }] })
const deltaOf = (d) => ({ id: 'mock', object: 'chat.completion.chunk', model: 'mock', choices: [{ index: 0, delta: d }] })

/** Several tool calls in one turn, the way a provider streams them. */
const toolCallsDelta = (calls) => deltaOf({
  tool_calls: calls.map((c, i) => ({
    index: i,
    id: c.id || `call_mock_${i + 1}`,
    type: 'function',
    function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
  })),
})

/** One streamed entry. The Node host honours `delayMs`, which is how a script
 *  paces a reply the way a slow provider (or a slow tool) would. */
const paced = (payload, delayMs = 0) => (delayMs > 0 ? { text: sse(payload), delayMs } : sse(payload))
const pieces = (text, size = 240) => String(text ?? '').match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')) ?? []

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'private, no-store',
  'x-accel-buffering': 'no',
}
const LISTED_MODELS = ['mock-demo', 'mock-script']
const DEFAULT_MODEL = 'mock-demo'

/** A plain streamed-text reply, used for the mock's own explanations. */
const textReply = (text) => streamText(text)

/** Fold a chunk list into the one `chat.completion` a `stream: false` request
 *  expects. An OpenAI-compatible server answers that request with one JSON
 *  object, not an event stream; the app's one-shot non-stream fallback parses
 *  exactly this shape. Folding the same chunks keeps both shapes in lockstep. */
function completionFrom(sseChunks) {
  let text = ''
  let finish = 'stop'
  const calls = new Map()
  let usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
  for (const entry of sseChunks) {
    const raw = typeof entry === 'string' ? entry : entry?.text
    for (const line of String(raw ?? '').split('\n')) {
      if (!line.startsWith('data:')) continue
      const value = line.slice(5).trim()
      if (!value || value === '[DONE]') continue
      let j
      try { j = JSON.parse(value) } catch { continue }
      if (j?.usage) usage = j.usage
      const choice = j?.choices?.[0]
      if (!choice) continue
      if (choice.finish_reason) finish = String(choice.finish_reason)
      const delta = choice.delta ?? choice.message ?? {}
      if (typeof delta.content === 'string') text += delta.content
      for (const t of delta.tool_calls ?? []) {
        const i = Number.isInteger(t.index) ? t.index : calls.size
        const call = calls.get(i) ?? { id: '', type: 'function', function: { name: '', arguments: '' } }
        if (t.id) call.id = t.id
        if (t.function?.name) call.function.name += t.function.name
        if (t.function?.arguments) call.function.arguments += t.function.arguments
        calls.set(i, call)
      }
    }
  }
  const toolCalls = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, call]) => call)
  return {
    id: 'mock',
    object: 'chat.completion',
    model: 'mock',
    choices: [{
      index: 0,
      message: { role: 'assistant', content: text || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
      finish_reason: finish,
    }],
    usage,
  }
}

/** Answer in the shape the request asked for: SSE chunks while streaming, one
 *  JSON completion when `stream` is explicitly false. */
const reply = (body, sseChunks) => body?.stream === false
  ? jsonResult(200, completionFrom(sseChunks))
  : { status: 200, headers: SSE_HEADERS, body: null, sseChunks }

/** The newest user message as text (a multimodal content array is flattened). */
function lastUserText(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m?.role !== 'user') continue
    return messageText(m.content)
  }
  return ''
}

/** Stream one scripted step: text, tool calls, raw chunks, then the
 *  finish reason and usage. Placeholders are filled from the request. */
function scriptChunks(step, ctx) {
  const out = []
  let first = true
  const push = (payload, extra = 0) => {
    const wait = first ? Math.max(step.delay, extra) : extra
    first = false
    out.push(paced(payload, wait))
  }
  for (const part of pieces(mockFill(step.text, ctx))) push(deltaOf({ content: part }), step.chunkDelay)
  step.tools.forEach((tool, i) => {
    const args = fillDeep(tool.args, ctx)
    push(deltaOf({ tool_calls: [{ index: i, id: tool.id || `call_mock_${ctx.turn + 1}_${i + 1}`, type: 'function', function: { name: tool.name, arguments: JSON.stringify(args ?? {}) } }] }), tool.delay)
  })
  // A raw entry is the escape hatch: an SSE string is written as-is, an object
  // is a chunk of any shape the app may grow to understand.
  for (const raw of step.raw) {
    // A raw `data:` entry is appended verbatim, so it must end its own SSE
    // event; otherwise the next chunk joins the same line and both are lost.
    if (typeof raw === 'string' && /^data:/.test(raw)) out.push(raw.endsWith('\n\n') ? raw : `${raw.replace(/\n*$/, '')}\n\n`)
    else push(typeof raw === 'string' ? sse(raw) : raw)
  }
  out.push(sse(finish(step.finish === 'length' ? 'length' : step.tools.length ? 'tool_calls' : 'stop')))
  const outTokens = step.usage?.out ?? Math.max(20, Math.ceil(step.text.length / 4))
  out.push(sse(usage(step.usage?.in ?? ctx.tokensIn, outTokens)))
  out.push(sse('[DONE]'))
  return out
}

/** Turn a piece of text into a few streamed SSE chunks. */
function streamText(text) {
  const chunks = String(text).match(/[\s\S]{1,240}/g) ?? []
  return [
    ...chunks.map((part) => sse(delta(part))),
    sse(finish()),
    sse(usage(Math.max(40, Math.ceil(String(text).length / 4)), Math.max(20, Math.ceil(String(text).length / 8)))),
    sse('[DONE]'),
  ]
}

/** Tool calls followed by their finish reason; a caller that wants text around
 *  them builds the chunk list itself. */
function streamToolCalls(calls) {
  return [
    sse(toolCallsDelta(calls)),
    sse(finish('tool_calls')),
    sse(usage(60, 18 * calls.length)),
    sse('[DONE]'),
  ]
}

/* ---- mock-demo: text, a couple of real local tools, then more text ---- */

/** Local app tools the demo may call: real tools, no network, no key. Web
 *  search is left out on purpose, so the demo never needs a search provider. */
const DEMO_TOOLS = ['calc', 'count', 'date', 'time', 'json', 'base64']
const DEMO_ARGS = {
  calc: { expression: '2 + 2 * 3' },
  count: { text: 'The demo model streams text and calls real local tools.' },
  date: {},
  time: {},
  json: { text: '{"mock":true}' },
  base64: { text: 'local demo' },
}

/** The first two local tools this request offers, so the demo only calls tools
 *  the app actually enabled for it. */
function demoCalls(toolNames) {
  return DEMO_TOOLS
    .filter((name) => toolNames.includes(name))
    .slice(0, 2)
    .map((name, i) => ({ id: `call_mock_demo_${i + 1}`, name, args: DEMO_ARGS[name] }))
}

function demoIntro(calls) {
  const head = '## Local demo stream\n\nThis reply comes from the **local test endpoint**: no provider, key or network call is involved.'
  if (!calls.length) {
    return `${head}\n\nIt streams Markdown and calls real app tools in the middle of a reply. No local tool (\`calc\`, \`count\`, \`date\`, \`time\`, \`json\`, \`base64\`) was offered on this request, so this turn is text only. Enable one in Settings → Tools to see the tool cards.`
  }
  const names = calls.map((c) => `\`${c.name}\``).join(' and ')
  return `${head}\n\nText streams first, then ${calls.length === 1 ? 'one real app tool call' : `${calls.length} real app tool calls`} (${names}) run in the app, then the reply continues from their results.\n\n**Calling the tools now…**`
}

function demoFinal(messages) {
  const index = toolResultIndex(messages)
  const rows = [...index.byName.entries()].map(([name, result]) => `- **${name}** returned \`${String(result).replace(/\s+/g, ' ').slice(0, 200)}\``)
  return [
    '### Tools returned',
    '',
    ...(rows.length ? rows : ['- No tool result reached this round.']),
    '',
    'The text, the tool cards and this follow-up round all came from the local endpoint, so nothing left the machine.',
    '',
    'Send a message with a ```mock fenced block to play a script instead — the **Scripted mock** notes explain the fields.',
  ].join('\n')
}

/** The demo reply as one stream: text, then its calls (first turn only), then
 *  the summary of what those calls returned. */
function demoChunks(messages, toolNames, tokensIn) {
  const used = messages.some((m) => m?.role === 'tool')
  const calls = used ? [] : demoCalls(toolNames)
  const text = used ? demoFinal(messages) : demoIntro(calls)
  const out = pieces(text).map((part) => sse(delta(part)))
  if (calls.length) out.push(sse(toolCallsDelta(calls)), sse(finish('tool_calls')))
  else out.push(sse(finish()))
  out.push(sse(usage(tokensIn, Math.max(20, Math.ceil(text.length / 8)))), sse('[DONE]'))
  return out
}

/* ---- Mock local deep research ---- */

function researchPlan() {
  return JSON.stringify({
    title: 'Mock local deep research',
    intro: 'Demonstrate the full deep-research flow using canned local evidence.',
    startNow: true,
    steps: [
      { kind: 'search', label: 'Gather mock evidence', items: ['Collect the three fictional sources from the local dataset', 'Compare the brief with the independent field notes'] },
      { kind: 'analyze', label: 'Weigh the evidence', items: ['Identify where the sources agree and where they conflict', 'Separate sourced findings from inference'] },
      { kind: 'report', label: 'Write the report', items: ['Lead with a TL;DR verdict and cite the mock sources'] },
    ],
  })
}

const cleanTopic = (system, prompt) => {
  const fromSystem = /You are doing deep research on:\s*([^\n]+)/i.exec(system)?.[1]
  const fromPrompt = /Topic:\s*([^\n]+)/i.exec(prompt)?.[1]
  // The app writes the topic with a full stop, which is not part of it.
  return String(fromSystem || fromPrompt || prompt || 'the request').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '').slice(0, 160)
}

const researchReport = (query) => `## TL;DR

This is a **local deep-research demonstration**. The mock evidence supports a clear three-part finding: the synthetic brief and the dataset documentation agree on scope and method, while the independent field notes contest one conclusion. Because every source here is fictional, the result demonstrates the research flow, citations and report layout rather than making a factual claim about “${String(query || 'the topic').slice(0, 120)}”.

## What the evidence shows

The demonstration dataset is deliberately small but internally consistent. The [S1] brief defines the question, names its sample and states the limits of the fictional data. The [S2] field notes corroborate the definitions and the method, but disagree with the brief's strongest conclusion. The [S3] dataset documentation is the closest thing to a primary source: it records the method, revision history and known gaps.

- **Agreement:** all three sources describe the same synthetic scope and warn against generalizing from it.
- **Disagreement:** the field notes treat the headline finding as provisional; the brief presents it as settled.
- **Best-supported reading:** treat the finding as provisional, because the source closest to the data documents known gaps.

## How much to trust this

This is not real evidence. The source names, URLs and findings are fabricated by the local test endpoint so the app can exercise planning, search, citations, synthesis and the report panel offline. In a real run, the same structure would carry genuine sources and credibility notes.

## Leads for further research

- Test a real question through the same flow and compare the citation coverage.
- Try a Full run to see the larger search and read budgets in the research card.
- Inspect how contested sources are surfaced when the report cites more than one side.

## Sources

- **[S1]** [Mock Research Brief: Local Demonstration Dataset](https://example.com/mock-research/brief): Defines the fictional scope and headline finding. *Relevance:* frames the question. *Credibility:* secondary and synthetic, but internally consistent.
- **[S2]** [Mock Field Notes: Secondary Analysis](https://example.com/mock-research/field-notes): Corroborates the method and disputes the strongest conclusion. *Relevance:* supplies the counterpoint. *Credibility:* independent within the fiction, explicitly provisional.
- **[S3]** [Mock Dataset Documentation](https://example.com/mock-research/dataset): Method notes, definitions and revision history. *Relevance:* grounds the analysis. *Credibility:* primary-source style for this fictional dataset, with known gaps disclosed.`

/** Which deep-research phase a request belongs to, judged by the prompts the
 *  app sends for it: the planning pass, the search loop, or the report. */
function researchPhase(system, user) {
  if (/You draft a deep-research plan/.test(system)) return 'plan'
  if (!/You are doing deep research on/.test(system)) return ''
  if (/Now write the final report|write the report from the evidence|Rewrite the report in full/i.test(user)) return 'report'
  return 'search'
}

/** Search evidence already gathered in this run: one tool result per search. */
const evidenceRounds = (messages) => (messages ?? []).filter((m) => {
  if (m?.role !== 'tool') return false
  const text = messageText(m.content)
  return /Source S\d+/i.test(text)
}).length

/** A short abstract, which is what closes the search phase of a run. */
const researchAbstract = () => `The mock run gathered three fictional sources that agree on scope and method but treat the headline finding as provisional [S1][S2][S3]. The report will set out what the evidence shows, how far it can be trusted, and where a real run would look next.`

/** One built-in research reply: plan JSON, the searches that gather evidence,
 *  or the abstract. The report itself is requested separately. */
function researchChunks(phase, ctx) {
  if (phase === 'plan') return streamText(researchPlan())
  if (phase === 'report') return streamText(researchReport(ctx.topic))
  // The loop runs until it has evidence from more than one search; then it
  // closes with the abstract, the way a real run does.
  if (ctx.toolNames.includes('search') && ctx.evidence < 2) {
    return streamToolCalls([{ id: `call_mock_research_${ctx.evidence + 1}`, name: 'search', args: { query: `mock research: ${ctx.topic}` } }])
  }
  return streamText(researchAbstract())
}

/** POST /api/mock/chat/completions, GET /api/mock/models */
export async function apiMock(req, env = process.env) {
  if (!requestIsLocal(req)) return jsonResult(404, { error: 'Not found' })
  const pathname = (() => { try { return new URL(req.url ?? '', 'http://localhost').pathname } catch { return '' } })()
  if (req.method === 'GET' && /\/models\/?$/.test(pathname)) {
    return jsonResult(200, { object: 'list', data: LISTED_MODELS.map((id) => ({ id, object: 'model', owned_by: 'local-test-models' })) })
  }
  if (req.method !== 'POST') return jsonResult(405, { error: 'Method not allowed' }, { allow: 'POST' })
  const raw = await readBodyText(req, BODY_LIMIT)
  if (raw === null) return jsonResult(413, { error: 'Request is too large' })
  let body
  try { body = JSON.parse(raw) } catch { return jsonResult(400, { error: 'Expected a JSON chat request' }) }
  const model = String(body?.model ?? DEFAULT_MODEL)
  const messages = Array.isArray(body?.messages) ? body.messages : []
  const tools = Array.isArray(body?.tools) ? body.tools : []
  const system = messages.filter((m) => m?.role === 'system').map((m) => messageText(m.content)).join('\n\n')
  const prompt = messages.filter((m) => m?.role === 'user').map((m) => messageText(m.content)).join('\n\n')
  const tokensIn = Math.max(40, Math.ceil(raw.length / 4))
  const toolNames = tools.map((t) => String(t?.function?.name ?? '')).filter(Boolean)
  const user = lastUserText(messages)

  /* Deep research builds its own messages — the plan call happens before any
   * chat turn — so its phases are answered here rather than from a script. */
  const phase = researchPhase(system, user)
  if (phase) {
    return reply(body, researchChunks(phase, { topic: cleanTopic(system, prompt), toolNames, evidence: evidenceRounds(messages) }))
  }

  /* A script replaces the demo reply. It arrives either on the request (for a
   * test that calls the route directly) or in the newest user message — which is
   * what makes one endpoint behave like whatever agent the prompt describes. */
  const bodyScript = body?.mockScript
  const scriptSource = bodyScript ?? mockScriptFromMessages(messages)
  if (scriptSource) {
    const parsed = parseMockScript(scriptSource)
    if (parsed.error) return reply(body, textReply(`### Mock script error\n\n${parsed.error}\n\n${MOCK_SCRIPT_HELP}`))
    const turn = bodyScript != null ? assistantTurns(messages) : mockScriptTurn(messages)
    const step = stepForTurn(parsed.script, turn)
    if (!step) {
      return reply(body, textReply(`### Mock script finished\n\nThis conversation is on assistant turn ${turn + 1}, and the script has ${parsed.script.steps.length} step${parsed.script.steps.length === 1 ? '' : 's'}. Send another message with a new \`\`\`mock block, or set \`"loop": true\` in the script.`))
    }
    if (step.error) return jsonResult(step.error.status, { error: { message: step.error.message, type: 'mock_error' } })
    const ctx = {
      // The script itself is plumbing: `{{user}}` is what the user actually asked.
      user: stripMockScript(user),
      system,
      tools: toolNames,
      turn,
      model,
      steps: parsed.script.steps.length,
      tokensIn,
      toolResult: toolResultIndex(messages),
    }
    return reply(body, scriptChunks(step, ctx))
  }

  return reply(body, demoChunks(messages, toolNames, tokensIn))
}
