/* Where a chat's tokens went, split by the part of each request that spent
 * them.
 *
 * Providers report totals only: prompt tokens, cache reads and writes, and
 * output. This module apportions those totals across the parts that make up a
 * request: the system prompt, earlier turns, attached files, the message being
 * answered, the tool rounds, the visible reply and the hidden output behind
 * it. Part sizes are estimated from the text that was actually sent (the same
 * characters-per-token scale the context meter uses) and then scaled so the
 * parts add up to what the provider reported. A reply whose provider reported
 * nothing keeps the estimates, and the whole split is flagged as estimated.
 *
 * Cache reads and writes are reported per reply, not per part, so they are
 * apportioned across the input parts they were sent with: every input bar
 * carries its own cached share, and the parts still add up to the reported
 * cache totals. Output is never cached, so output bars have no cached share.
 *
 * Deep-research helper calls (the plan, research subagents, follow-ups and
 * page summaries) count in the totals but stay out of the averages by
 * default: they are many extra calls the reader never asked for, and they
 * would pull the per-reply average below what a reply really costs.
 */

import type { Attempt, Chat, Ep, Message } from './store'
import { RECALL_HEADING, RECALL_TOOL_NAME } from './toolRecall'
import { attemptCost } from './usage'

export type TokenPartId = 'system' | 'skills' | 'toolDefs' | 'history' | 'docs' | 'prompt' | 'toolCalls' | 'recall' | 'reply' | 'reasoning'
export type TokenPartKind = 'input' | 'output'

export type TokenPartDef = {
  id: TokenPartId
  label: string
  kind: TokenPartKind
  /** Theme token; the cached stretch of a bar reuses it at full strength. */
  color: string
  /** One line for the bar's tooltip. */
  note: string
}

export const TOKEN_PARTS: TokenPartDef[] = [
  { id: 'system', label: 'System prompt', kind: 'input', color: 'var(--ac)', note: 'Global prompt, prompt, qualities, memory, project files and the pinned reply.' },
  { id: 'skills', label: 'Skills', kind: 'input', color: 'var(--c3)', note: 'The enabled skill catalog: ids and descriptions. Full instructions are only sent when a skill is used.' },
  { id: 'toolDefs', label: 'Tool definitions', kind: 'input', color: 'var(--mu)', note: 'Tool names, descriptions and parameter schemas sent with every request.' },
  { id: 'history', label: 'Conversation', kind: 'input', color: 'var(--c2)', note: 'Earlier messages still sent with the request.' },
  { id: 'docs', label: 'Attached files', kind: 'input', color: 'var(--c5)', note: 'Text extracted from the files attached to these messages.' },
  { id: 'prompt', label: 'Your message', kind: 'input', color: 'var(--c4)', note: 'The message a reply answered, without its attachments.' },
  { id: 'toolCalls', label: 'Tool calls', kind: 'input', color: 'var(--c3)', note: 'Tool arguments and results sent back to the model.' },
  { id: 'recall', label: 'Recalled results', kind: 'input', color: 'var(--c1, var(--c5))', note: 'The short list of earlier tool calls sent with every request, plus any earlier result pulled back for this reply instead of running the call again.' },
  { id: 'reply', label: 'Reply', kind: 'output', color: 'var(--ac)', note: 'Answer text shown in the chat.' },
  { id: 'reasoning', label: 'Reasoning', kind: 'output', color: 'var(--c4)', note: 'Hidden output the provider bills: reasoning and tool-call arguments.' },
]

const INPUT_PARTS = TOKEN_PARTS.filter((p) => p.kind === 'input').map((p) => p.id)
const OUTPUT_PARTS = TOKEN_PARTS.filter((p) => p.kind === 'output').map((p) => p.id)

const count = (n: unknown): number => {
  const v = Number(n)
  return Number.isFinite(v) && v > 0 ? v : 0
}

const zeroParts = (): Record<TokenPartId, number> =>
  Object.fromEntries(TOKEN_PARTS.map((p) => [p.id, 0])) as Record<TokenPartId, number>

/** Tokens one attempt reported, in every category. */
export const attemptTokens = (a: Attempt): number =>
  count(a.tin) + count(a.cacheRead) + count(a.cacheWrite) + count(a.tout)

/** The app's one billable rule: a failed attempt reported no usage and is
 *  excluded from every metric (see `attemptCost`). */
export const billableAttempt = (a: Attempt): boolean => !a.err && (a.tin != null || a.tout != null)

const RESEARCH_SUFFIX = / \((?:subagent|follow-up)\)$/
const RESEARCH_DETAIL = /^(?:Research plan for |The planning reply had no usable JSON)/

/** Deep-research helper calls, which the averages leave out by default: the
 *  planning turn (and its repair), research subagents, follow-ups and page
 *  summaries. */
export const isResearchHelper = (a: Attempt): boolean =>
  a.n === 'Page summary' || RESEARCH_SUFFIX.test(a.n) || RESEARCH_DETAIL.test(a.detail ?? '')

const textOf = (m: Message): string => m.full || m.t || ''

/** Attached-file text that is actually inside the text sent for a message.
 *  A stored message without `full` can keep the attachment text apart from
 *  its prompt, so it is capped by that text and never makes the prompt
 *  itself negative. */
const docsOf = (m: Message): number => {
  const text = textOf(m).length
  const docs = (m.att ?? []).reduce((n, x) => n + (x.text?.length ?? 0), 0)
  return Math.min(text, docs)
}

const docsChars = (msgs: Message[]): number => msgs.reduce((n, m) => n + docsOf(m), 0)

const toolChars = (m: Message): number =>
  (m.toolRounds ?? []).reduce((n, round) =>
    n + (round.calls ?? []).reduce((a, c) => a + (c.arguments?.length ?? 0) + String(c.result ?? '').length, 0), 0)

/** Characters of this reply's tool payloads that were recall results rather
 *  than fresh calls. Recall calls are excluded from the tool-call estimate
 *  and counted on their own part instead. */
const recallResultChars = (m: Message): number =>
  (m.toolRounds ?? []).reduce((n, round) =>
    n + (round.calls ?? []).filter((c) => c.name === RECALL_TOOL_NAME).reduce((a, c) => a + String(c.result ?? '').length, 0), 0)

/** The short recall catalogue rides at the end of the system prompt (see
 *  store.ts) but is its own small fixed cost, so it is measured apart from
 *  the system text. Only the tail from its heading counts: everything before
 *  it belongs to the system prompt. */
const recallCatalogueChars = (sys: string): number => {
  if (!sys) return 0
  const at = sys.indexOf(RECALL_HEADING)
  return at < 0 ? 0 : sys.length - at
}

/** The skill catalog is appended to the system prompt, but it is a separate
 *  fixed cost the reader can act on (turn skills off, trim descriptions), so
 *  it gets its own part instead of hiding inside the system prompt. */
const SKILLS_SECTION = '\n\n# Available skills'

/** Split the system prompt into its own text and the skill catalog appended to
 *  it. A reply whose `sys` was pruned keeps the frozen counts instead. */
const systemAndSkillsTokens = (
  m: Message,
  cpt: number,
  fallbackSkillTokens: number,
): { system: number; skills: number } => {
  const sys = m.sys ?? ''
  if (sys !== '') {
    const at = sys.indexOf(SKILLS_SECTION)
    const skillChars = at < 0 ? 0 : sys.length - at
    // The recall catalogue (see recallTokensOf) is its own part too; without
    // cutting it out here it would inflate the system prompt and be counted
    // twice once the recall part adds it back.
    const recallChars = recallCatalogueChars(sys)
    const rest = Math.max(0, sys.length - skillChars - recallChars)
    return { system: est(rest, cpt), skills: est(skillChars, cpt) }
  }
  const frozenTotal = count(m.sysTokens)
  const skills = count(m.skillTokens) || fallbackSkillTokens
  const system = Math.max(0, frozenTotal - skills - count(m.recallTokens))
  return { system, skills }
}

/** Tool-round tokens: measured from the payloads when they are still on the
 *  message, else the count frozen when the reply finished (`toolTokens`).
 *  Recall calls/results are left out here: they are measured on the recall
 *  part below, and the frozen tool count already excludes them. */
const toolRoundTokens = (m: Message, cpt: number): number => {
  const chars = toolChars(m)
  if (chars > 0) return est(Math.max(0, chars - recallResultChars(m)), cpt)
  return count(m.toolTokens)
}

/** Recall tokens for one reply: the standing catalogue (from the system
 *  text when it survives, else the count frozen as `recallTokens`) plus the
 *  earlier results this reply actually pulled back. */
const recallTokensOf = (m: Message, cpt: number): number => {
  const sys = m.sys ?? ''
  const catalogue = sys !== '' ? est(recallCatalogueChars(sys), cpt) : count(m.recallTokens)
  const pulled = est(recallResultChars(m), cpt)
  // On a live reply the frozen count covers both halves from the start;
  // with the payloads dropped the catalogue half of it is all that remains.
  if (sys === '' && pulled === 0) return catalogue
  return catalogue + pulled
}

const est = (chars: number, cpt: number): number => (chars > 0 ? Math.ceil(chars / cpt) : 0)

/** Apportion `reported` tokens across input estimates so the parts add up to
 *  exactly what the provider reported: the largest part absorbs integer
 *  rounding. With nothing reported, the estimates stand alone. */
function apportionInput(estimates: Record<TokenPartId, number>, reported: number): Record<TokenPartId, number> {
  const estimated = INPUT_PARTS.reduce((n, id) => n + estimates[id], 0)
  if (estimated <= 0) return { ...estimates }
  const scale = reported > 0 ? reported / estimated : 1
  const out = { ...estimates }
  let biggest: TokenPartId = INPUT_PARTS[0]
  let total = 0
  for (const id of INPUT_PARTS) {
    out[id] = Math.max(0, Math.round(estimates[id] * scale))
    total += out[id]
    if (estimates[id] > estimates[biggest]) biggest = id
  }
  if (reported > 0) out[biggest] = Math.max(0, out[biggest] + reported - total)
  return out
}

export type PartBar = TokenPartDef & {
  tokens: number
  /** The stretch of `tokens` the provider reported as cached. */
  cached: number
  /** Share of its own group (`input` or `output`) in the period. */
  share: number | null
}

export type SplitTotals = {
  tokens: number
  input: number
  output: number
  cached: number
  /** Cached tokens as a share of input; null when the period sent nothing. */
  cachedShare: number | null
}

export type SplitAverages = SplitTotals & {
  replies: number
  /** Mean spend per priced reply; null when no reply had a known cost. */
  cost: number | null
  estimatedCost: boolean
}

export type TokenSplit = {
  replies: number
  parts: PartBar[]
  totals: SplitTotals
  averages: SplitAverages
  /** Deep-research helper calls in the period, left out of `averages` unless asked. */
  researchCalls: number
  /** Tokens those deep-research helper calls spent. */
  researchTokens: number
  /** Failed attempts in the period, excluded from every metric. */
  failed: number
  /** No reply reported usage, so the split is estimated from message text. */
  estimated: boolean
  /** At least one reply reported cached tokens. */
  cachedKnown: boolean
}

export type SplitInput = {
  chats: Chat[]
  chatId: string | null | undefined
  eps?: Ep[]
  /** Same scale as the context meter (Appearance → Context meter). */
  charsPerToken?: number
  /** Count deep-research helper calls in the averages too. */
  includeResearch?: boolean
  /** Skill-catalog tokens for replies saved before `skillTokens` was frozen. */
  skillTokens?: number
  /** Tool-definition tokens for replies saved before `toolDefTokens` was frozen. */
  toolDefTokens?: number
}

const emptyAverages = (replies: number): SplitAverages => ({
  replies, tokens: 0, input: 0, output: 0, cached: 0, cachedShare: null, cost: null, estimatedCost: false,
})

const noSplit = (): TokenSplit => ({
  replies: 0,
  parts: TOKEN_PARTS.map((def) => ({ ...def, tokens: 0, cached: 0, share: null })),
  totals: { tokens: 0, input: 0, output: 0, cached: 0, cachedShare: null },
  averages: emptyAverages(0),
  researchCalls: 0,
  researchTokens: 0,
  failed: 0,
  estimated: false,
  cachedKnown: false,
})

export function tokenSplit({ chats, chatId, eps = [], charsPerToken = 4, includeResearch = false, skillTokens = 0, toolDefTokens = 0 }: SplitInput): TokenSplit {
  const chat = chatId ? chats.find((c) => c.id === chatId) : undefined
  if (!chat) return noSplit()
  const cpt = Math.min(10, Math.max(1, Math.floor(Number(charsPerToken) || 4)))
  const tokens = zeroParts()
  const cached = zeroParts()
  let replies = 0
  let reportedIn = 0
  let reportedCache = 0
  let researchCalls = 0, researchTokens = 0, failed = 0
  let avgTokens = 0, avgIn = 0, avgOut = 0, avgCache = 0
  let avgCacheKnown = false
  let costSum = 0, costReplies = 0, costEstimated = false

  for (let index = 0; index < chat.msgs.length; index++) {
    const m = chat.msgs[index]
    if (m.r !== 'assistant') continue
    if (!(m.log ?? []).some(billableAttempt)) {
      failed += (m.log ?? []).filter((a) => !!a.err).length
      continue
    }
    const attempts = (m.log ?? []).filter(billableAttempt)
    replies++

    let inTokens = 0, outTokens = 0, cacheTokens = 0
    let incTokens = 0, incIn = 0, incOut = 0, incCache = 0
    let incCost: number | null = null
    let incCostEstimated = false
    for (const a of attempts) {
      const tin = count(a.tin), read = count(a.cacheRead), write = count(a.cacheWrite), out = count(a.tout)
      inTokens += tin + read + write
      cacheTokens += read + write
      outTokens += out
      const research = isResearchHelper(a)
      if (research) { researchCalls++; researchTokens += tin + read + write + out }
      if (research && !includeResearch) continue
      if (read + write > 0) avgCacheKnown = true
      incTokens += tin + read + write + out
      incIn += tin + read + write
      incOut += out
      incCache += read + write
      const priced = attemptCost(eps, a)
      if (priced.cost != null) {
        incCost = (incCost ?? 0) + priced.cost
        if (priced.estimated) incCostEstimated = true
      }
    }
    reportedIn += inTokens
    reportedCache += cacheTokens
    avgTokens += incTokens
    avgIn += incIn
    avgOut += incOut
    avgCache += incCache
    if (incCost != null) {
      costSum += incCost
      costReplies++
      if (incCostEstimated) costEstimated = true
    }

    // Composition of the request this reply answered: the message before it is
    // the prompt, everything above it is history, and the attachments in both
    // are counted once as files.
    let askAt = -1
    for (let i = index - 1; i >= 0; i--) if (chat.msgs[i].r === 'user') { askAt = i; break }
    const ask = askAt >= 0 ? chat.msgs[askAt] : undefined
    const earlier = chat.msgs.slice(0, askAt >= 0 ? askAt : index)
    const earlierChars = earlier.reduce((n, x) => n + textOf(x).length, 0)
    const earlierDocs = docsChars(earlier)
    const askChars = ask ? textOf(ask).length : 0
    const askDocs = ask ? docsChars([ask]) : 0
    const estimates = zeroParts()
    const sysSkills = systemAndSkillsTokens(m, cpt, count(skillTokens))
    estimates.system = sysSkills.system
    estimates.skills = sysSkills.skills
    // The tool schemas are sent with the request but are not part of the
    // system text; counting them here stops the apportionment from inflating
    // the system prompt to cover them.
    estimates.toolDefs = count(m.toolDefTokens) || count(toolDefTokens)
    estimates.history = est(Math.max(0, earlierChars - earlierDocs), cpt)
    estimates.docs = est(earlierDocs + askDocs, cpt)
    estimates.prompt = est(Math.max(0, askChars - askDocs), cpt)
    estimates.toolCalls = toolRoundTokens(m, cpt)
    estimates.recall = recallTokensOf(m, cpt)
    // A reply restored from sync can have no text left to measure. Its prompt
    // tokens were still sent with the message it answered, so they land there
    // instead of making the bars disagree with the reported totals.
    if (inTokens > 0 && INPUT_PARTS.every((id) => estimates[id] === 0)) estimates.prompt = inTokens
    // Scaled to the provider's prompt total; cache reads and writes are part
    // of that total, so the parts stay in the same units as the bars.
    const inputParts = apportionInput(estimates, inTokens)
    const cachedParts = cacheTokens > 0 ? apportionInput(inputParts, cacheTokens) : zeroParts()
    for (const id of INPUT_PARTS) {
      tokens[id] += inputParts[id]
      cached[id] += cachedParts[id]
    }
    // Output: the visible text is what the reader sees, so the provider's
    // remaining output tokens are hidden reasoning and tool arguments. A reply
    // with no reported output falls back to the visible text alone.
    const visible = est((m.toolFinal ?? m.t ?? '').length, cpt)
    const shown = outTokens > 0 ? Math.min(outTokens, visible) : visible
    tokens.reply += shown
    tokens.reasoning += outTokens > 0 ? Math.max(0, outTokens - shown) : 0
  }

  const input = INPUT_PARTS.reduce((n, id) => n + tokens[id], 0)
  const output = OUTPUT_PARTS.reduce((n, id) => n + tokens[id], 0)
  const cachedTotal = INPUT_PARTS.reduce((n, id) => n + cached[id], 0)

  return {
    replies,
    parts: TOKEN_PARTS.map((def) => {
      const group = def.kind === 'input' ? input : output
      return { ...def, tokens: tokens[def.id], cached: cached[def.id], share: group > 0 ? tokens[def.id] / group : null }
    }),
    totals: {
      tokens: input + output,
      input,
      output,
      cached: cachedTotal,
      cachedShare: input > 0 ? cachedTotal / input : null,
    },
    averages: replies > 0
      ? {
          replies,
          tokens: avgTokens / replies,
          input: avgIn / replies,
          output: avgOut / replies,
          cached: avgCache / replies,
          cachedShare: avgCacheKnown && avgIn > 0 ? avgCache / avgIn : null,
          cost: costReplies > 0 ? costSum / costReplies : null,
          estimatedCost: costEstimated,
        }
      : emptyAverages(0),
    researchCalls,
    researchTokens,
    failed,
    estimated: reportedIn === 0 && input > 0,
    cachedKnown: reportedCache > 0,
  }
}
