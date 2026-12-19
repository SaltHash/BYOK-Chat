/* The scripted test model's language.
 *
 * The mock endpoint is a real OpenAI-shaped stream, so a script has to ride in
 * the request. The natural place is the message you send: a fenced ```mock
 * block holding JSON is read from the newest user message, so one chat can try
 * a different script on every turn with no restart, no file and no settings
 * screen. A caller that talks to the route directly can send the same object as
 * a `mockScript` field instead.
 *
 * Nothing here knows any tool by name. A step calls whatever the script says,
 * and `{{tools}}` lists what this request actually offered, so the mock keeps up
 * as tools are added or removed: the script, not the mock, describes the agent.
 *
 * A script step is one assistant turn. Which step a request gets is the number
 * of assistant messages already in the conversation, so the script is stateless:
 * the first call runs step 0, the call that follows its tool results runs step 1,
 * and a retry of the same turn replays the same step.
 *
 * All pure and DOM-free, so every rule below is unit-tested.
 */

/** Fence tag that marks a script inside a chat message. */
export const MOCK_SCRIPT_TAG = 'mock'

/** One script is held in a message, which also carries the prompt: past this it
 *  is a paste accident, not a test. */
export const MOCK_SCRIPT_MAX = 200_000

/** Tool-entry delay and text chunk delay caps, so a script cannot hang a reply. */
const MAX_DELAY_MS = 60_000

const obj = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v) => (typeof v === 'string' ? v : '')
/** The text a message carries: a plain string, or the text parts of the
 *  content array the app sends when the message has images or PDFs beside it. */
export const messageText = (content) => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((part) => {
    if (typeof part === 'string') return part
    if (part && typeof part === 'object' && typeof part.text === 'string') return part.text
    return ''
  }).filter(Boolean).join('\n')
}
const delay = (v, max = MAX_DELAY_MS) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(max, Math.round(v)) : 0)

/** The schema, in the words the model's help reply uses. Kept next to the
 *  parser so a new field documented here is a field the parser accepts. */
export const MOCK_SCRIPT_HELP = `Send a message with a fenced \`\`\`mock block holding JSON, and the local test model plays that script instead of its canned reply. Each step is one assistant turn; nothing is hardcoded per tool.

\`\`\`mock
{
  "loop": false,
  "steps": [
    {
      "text": "Searching for {{user}}…",
      "delay": 300,
      "chunkDelay": 18,
      "tools": [{ "name": "search", "args": { "query": "{{user}}", "count": 3 }, "delay": 800 }]
    },
    { "text": "## Found\\n\\n{{tool_result:search}}", "chunkDelay": 12 },
    { "text": "This reply is cut off on purpose.", "finish": "length" }
  ]
}
\`\`\`

A step is one assistant turn, and the turn after it is the next request the app makes — so a tool call belongs in the same step as the text you want shown before it, and the step after sees that tool's result. Give a conversation one more message per step; a step left without text or a tool answers with an empty reply, which is its own thing to test.

Every field is optional except that a step must say something:

- \`text\` — the reply text, streamed in order.
- \`tool\` — one tool call: \`"tool": "search"\` with \`"args": { … }\` beside it, or \`"tool": { "name": "…", "args": { … } }\`.
- \`tools\` — several calls in one turn (an array of \`{ "name", "args", "delay", "id" }\`).
- \`delay\` — milliseconds before the step starts, and \`chunkDelay\` — milliseconds between text chunks. A tool entry may carry its own \`delay\`.
- \`finish\` — \`"length"\` marks the reply as cut off at the output limit.
- \`usage\` — \`{ "in": 1200, "out": 90 }\` to pin the token counts shown in the footer.
- \`error\` — \`{ "status": 429, "message": "Rate limited" }\` (or just a number) fails the request instead of streaming.
- \`raw\` — raw chunk objects (or \`"data: …"\` strings) appended verbatim, the escape hatch for anything this schema does not cover.

Placeholders are filled from the request: \`{{user}}\`, \`{{system}}\`, \`{{tools}}\` (the tools offered on this request), \`{{turn}}\`, \`{{model}}\`, \`{{steps}}\`, \`{{tool_result}}\` (the newest tool result) and \`{{tool_result:<tool name>}}\`. An unknown placeholder is left as written, so a typo is visible instead of silently empty.

Set \`"loop": true\` to repeat the steps once the script runs out. Reach the same model from \`/api/mock/chat/completions\` with a \`mockScript\` field when you are scripting a test rather than chatting.

Deep research is answered by the mock itself rather than by a script: its plan call happens before any chat turn, so it returns a plan, searches until it has evidence from two searches, closes with an abstract, and writes a cited report.`

/** Every fenced script in a message, as line ranges. A closing fence must be
 *  on its own line with the same character and at least the opening length, so
 *  code fences inside a script's text do not end the script block early. */
const OPEN_FENCE = /^ {0,3}(`{3,}|~{3,})mock[^\n]*$/i
const closeFence = (fence) => new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`)
const scriptRanges = (text) => {
  const source = String(text ?? '')
  const ranges = []
  let open = ''
  let start = 0
  let bodyStart = 0
  let pos = 0
  while (pos <= source.length) {
    const nl = source.indexOf('\n', pos)
    const stop = nl < 0 ? source.length : nl
    const line = source.slice(pos, stop).replace(/\r$/, '')
    if (!open) {
      const m = OPEN_FENCE.exec(line)
      if (m) { open = m[1]; start = pos; bodyStart = nl < 0 ? source.length : nl + 1 }
    } else if (closeFence(open).test(line)) {
      const end = nl < 0 ? source.length : nl + 1
      ranges.push({ start, end, body: source.slice(bodyStart, pos) })
      open = ''
    }
    if (nl < 0) break
    pos = nl + 1
  }
  return ranges
}

/** The last fenced script in one message, as text; '' when there is none. */
export function mockScriptFence(text) {
  const ranges = scriptRanges(text)
  return ranges.length ? ranges[ranges.length - 1].body.trim() : ''
}

/** A message with its script fences removed: the script is plumbing, so it must
 *  not show up in `{{user}}` or in a prompt the script echoes back. */
export function stripMockScript(text) {
  const source = String(text ?? '')
  const ranges = scriptRanges(source)
  if (!ranges.length) return source.trim()
  let out = ''
  let from = 0
  for (const range of ranges) {
    out += source.slice(from, range.start)
    from = range.end
  }
  out += source.slice(from)
  return out.trim()
}

/** The newest script in a conversation: the most recent user message carrying
 *  one wins, so a later message replaces the script without editing history. */
export function mockScriptFromMessages(messages) {
  for (let i = (messages?.length ?? 0) - 1; i >= 0; i--) {
    const m = messages[i]
    if (m?.role !== 'user') continue
    const text = messageText(m.content)
    const block = mockScriptFence(text)
    if (block) return block
  }
  return ''
}

/** The assistant turns since the user message that carried the newest script:
 *  a new script sent later in the same chat starts at its own step 0, while a
 *  tool-result continuation still counts the assistant call that asked for it. */
export function mockScriptTurn(messages) {
  for (let i = (messages?.length ?? 0) - 1; i >= 0; i--) {
    const m = messages[i]
    if (m?.role !== 'user') continue
    if (mockScriptFence(messageText(m.content))) return assistantTurns(messages.slice(i + 1))
  }
  return assistantTurns(messages)
}

/** One tool entry, or null when it names nothing callable. */
export function normalizeTool(t) {
  const def = typeof t === 'string' ? { name: t } : obj(t) ? t : null
  if (!def) return null
  const name = str(def.name ?? def.tool).trim()
  if (!name) return null
  return {
    name,
    args: obj(def.args) ? def.args : obj(def.arguments) ? def.arguments : {},
    delay: delay(def.delay),
    id: str(def.id).trim(),
  }
}

/** A step with every field in its final shape. */
export function normalizeStep(step) {
  const s = obj(step) ? step : {}
  const tools = []
  const add = (t) => { const tool = normalizeTool(t); if (tool) tools.push(tool) }
  // `"tool": "search"` takes its arguments from the step beside it.
  if (s.tool !== undefined) add(typeof s.tool === 'string' ? { name: s.tool, args: s.args } : s.tool)
  if (Array.isArray(s.tools)) for (const t of s.tools) add(t)
  const error = s.error == null
    ? null
    : obj(s.error)
      ? { status: Number(s.error.status) || 500, message: str(s.error.message) || 'Mock error' }
      : { status: typeof s.error === 'number' ? Math.round(s.error) : 500, message: str(s.message) || 'Mock error' }
  return {
    text: str(s.text),
    tools,
    delay: delay(s.delay),
    chunkDelay: delay(s.chunkDelay, 5_000),
    finish: s.finish === 'length' ? 'length' : 'stop',
    usage: obj(s.usage) ? { in: Number(s.usage.in) || 0, out: Number(s.usage.out) || 0 } : null,
    raw: Array.isArray(s.raw) ? s.raw.slice(0, 50) : [],
    error,
  }
}

/** A whole script: `{ steps, loop }`, or a bare array of steps. Throws a message
 *  a reader can act on, which the route then streams back as the reply. */
export function normalizeMockScript(raw) {
  const source = Array.isArray(raw) ? { steps: raw } : raw
  if (!obj(source)) throw Error('A script is a JSON object with a "steps" array, or just that array.')
  if (!Array.isArray(source.steps) || !source.steps.length) throw Error('A script needs a non-empty "steps" array.')
  const steps = source.steps.filter(obj).map(normalizeStep)
  if (!steps.length) throw Error('None of the script steps was an object.')
  return { steps, loop: source.loop === true }
}

/** Parse a script's text. `{ script }` or `{ error }` — never throws. */
export function parseMockScript(source) {
  const text = typeof source === 'string' ? source : source == null ? '' : JSON.stringify(source)
  const trimmed = String(text ?? '').trim()
  if (!trimmed) return { error: 'The script is empty.' }
  if (trimmed.length > MOCK_SCRIPT_MAX) return { error: `The script is longer than ${MOCK_SCRIPT_MAX.toLocaleString()} characters.` }
  let raw
  try { raw = JSON.parse(trimmed) } catch (e) { return { error: `The script is not valid JSON: ${e?.message ?? e}` } }
  try { return { script: normalizeMockScript(raw) } } catch (e) { return { error: e?.message ?? String(e) } }
}

/** Assistant messages already in the conversation: the turn index a request is
 *  on. Retried turns and replays send the same history, so they land on the
 *  same step. */
export const assistantTurns = (messages) => (messages ?? []).filter((m) => m?.role === 'assistant').length

/** The step for a turn, or null once a non-looping script has run out. */
export function stepForTurn(script, turn) {
  const steps = script?.steps ?? []
  if (!steps.length) return null
  if (turn >= 0 && turn < steps.length) return steps[turn]
  if (steps.length && script.loop && turn >= 0) return steps[turn % steps.length]
  return null
}

/** Tool results in the conversation, newest per tool name plus the newest one.
 *  The assistant's tool_calls name each id, so a result is findable by tool even
 *  when the provider did not repeat the name on the tool message. */
export function toolResultIndex(messages) {
  const names = new Map()
  for (const m of messages ?? []) {
    if (m?.role !== 'assistant' || !Array.isArray(m.tool_calls)) continue
    for (const c of m.tool_calls) {
      const id = str(c?.id)
      const name = str(c?.function?.name)
      if (id && name) names.set(id, name)
    }
  }
  const byName = new Map()
  let last = ''
  for (const m of messages ?? []) {
    if (m?.role !== 'tool') continue
    const content = typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '')
    const name = names.get(str(m.tool_call_id)) ?? str(m.name)
    last = content
    if (name) byName.set(name, content)
  }
  return { last, byName }
}

/** Fill `{{placeholders}}` from the request. Unknown ones stay as written. */
export function mockFill(template, ctx = {}) {
  return String(template ?? '').replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (whole, expr) => {
    const key = String(expr).trim().toLowerCase()
    if (key === 'user') return String(ctx.user ?? '')
    if (key === 'system') return String(ctx.system ?? '')
    if (key === 'tools') return (ctx.tools ?? []).join(', ')
    if (key === 'turn') return String(ctx.turn ?? 0)
    if (key === 'model') return String(ctx.model ?? '')
    if (key === 'steps') return String(ctx.steps ?? 0)
    if (key === 'tool_result') return String(ctx.toolResult?.last ?? '')
    const named = /^tool_result:\s*(.+)$/.exec(key)
    if (named) return String(ctx.toolResult?.byName?.get(named[1].trim()) ?? '')
    return whole
  })
}

/** Fill placeholders inside tool arguments, keeping the JSON shape: a result
 *  containing quotes or newlines ends up as a correct string value, not as
 *  broken JSON spliced into the arguments. */
export function fillDeep(value, ctx) {
  if (typeof value === 'string') return mockFill(value, ctx)
  if (Array.isArray(value)) return value.map((v) => fillDeep(v, ctx))
  if (obj(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillDeep(v, ctx)]))
  return value
}
