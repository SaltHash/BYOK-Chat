import type { Ep, ModelTier } from './store'
import { tierAllowed } from './models'
import type { Wire } from './engine'
import { withCode } from './errors'
import { hasUnresolvedPlaceholder, providerBaseUrl, providerHeaders, resolveProvider } from './providerRegistry'
import { endpointAuthHeaders, endpointHeaders } from './endpointAuth'

export type StreamOptions = { cap?: number; max?: number; temp?: number; topp?: number; effort?: string }

/** Whether the model reports reasoning-effort levels (single source of truth). */
export const supportsEffort = (_model: string, _type: Ep['type'], detected?: string[]) =>
  Array.isArray(detected) && detected.length > 0

/** OpenRouter's routing-tier suffixes: `:nitro` sorts the model's providers
 * by throughput (admitting priority endpoints), `:floor` by price (admitting
 * flex endpoints). The suffix changes routing only; the model stays the same. */
export const tieredModelId = (model: string, tier?: ModelTier): string => {
  if (tier !== 'nitro' && tier !== 'floor') return model
  // Free endpoints have no paid tier for the variant to admit.
  if (!tierAllowed(model)) return model
  return /:(nitro|floor)$/i.test(model) ? model : `${model}:${tier}`
}

/** Whether an OpenAI-compatible request should send `max_completion_tokens`
 * instead of `max_tokens`. OpenAI's o-series and GPT-5 models reject
 * `max_tokens` on api.openai.com; providers that publish supported parameters
 * can also declare `max_completion_tokens` directly. */
export function usesMaxCompletionTokens(base: string, model: string, publishedParams?: string[]): boolean {
  if (publishedParams?.length) {
    const lower = publishedParams.map((p) => p.toLowerCase())
    if (lower.includes('max_completion_tokens') && !lower.includes('max_tokens')) return true
    if (lower.includes('max_tokens')) return false
  }
  return /api\.openai\.com/i.test(base) && /(?:^|\/)(?:o[134](?:[.-]|$)|gpt-5(?:[.-]|$))/i.test(model)
}

const ANTHROPIC_CACHEABLE_BLOCKS = new Set(['text', 'image', 'document', 'tool_use', 'tool_result'])

/** Mark the last cacheable block before the final message with Anthropic's
 * ephemeral cache_control breakpoint so multi-turn chats and tool loops reuse
 * the conversation prefix without mutating the caller's messages. */
function withAnthropicHistoryCache(ms: Wire[]): Wire[] {
  if (ms.length < 2) return ms
  for (let i = ms.length - 2; i >= 0; i--) {
    const msg = ms[i] as Record<string, unknown> | undefined
    if (!msg) continue
    const content = msg.content
    if (typeof content === 'string') {
      if (!content) continue
      const out = ms.slice()
      out[i] = { ...msg, content: [{ type: 'text', text: content, cache_control: { type: 'ephemeral' } }] } as Wire
      return out
    }
    if (Array.isArray(content) && content.length) {
      for (let j = content.length - 1; j >= 0; j--) {
        const block = content[j] as Record<string, unknown> | undefined
        if (!block || typeof block !== 'object') continue
        const type = typeof block.type === 'string' ? block.type : ''
        if (!ANTHROPIC_CACHEABLE_BLOCKS.has(type)) continue
        if (type === 'text' && !block.text) continue
        const nextContent = content.slice()
        nextContent[j] = { ...block, cache_control: { type: 'ephemeral' } }
        const out = ms.slice()
        out[i] = { ...msg, content: nextContent } as Wire
        return out
      }
    }
  }
  return ms
}

/** Pure request builder for stream(): no fetch, no side effects, unit-testable. */
export function buildStreamRequest(
  e: Ep,
  sys: string,
  ms: Wire[],
  availableTools: unknown[] = [],
  o: StreamOptions = {},
): { url: string; headers: Record<string, string>; body: unknown; isAnthropic: boolean; redirect?: RequestRedirect; providerId?: string } {
  // Temperature, top_p: some models reject these outright, and one bad field
  // fails the whole request. When the provider published what this model
  // accepts, only send a field the model accepts. No published list means
  // today's behavior: send it and let the provider decide.
  const publishedParams = e.modelParams?.[e.model]
  const tempOk = !publishedParams?.length || publishedParams.map((p) => p.toLowerCase()).includes('temperature')
  const topPOk = !publishedParams?.length || publishedParams.map((p) => p.toLowerCase()).includes('top_p')
  const an = e.type === 'anthropic'
  const b = e.url.trim().replace(/\/+$/, '')
  const provider = an ? undefined : resolveProvider({ preset: e.preset, url: b })
  const base = provider ? providerBaseUrl(provider, e) : b
  if (provider && hasUnresolvedPlaceholder(base)) throw withCode(`${provider.name} needs an Account ID before it can send a request. Add it in Settings → Endpoints.`, 'bad_request')
  const h: Record<string, string> = { 'content-type': 'application/json' }
  let u: string
  let body: Record<string, unknown>
  if (an) {
    u = b + '/messages'
    Object.assign(h, endpointAuthHeaders(e, 'x-api-key'))
    h['anthropic-version'] = '2023-06-01'
    h['anthropic-dangerous-direct-browser-access'] = 'true'
    const reported = e.modelEffortSource?.[e.model] ? e.modelEfforts?.[e.model] ?? [] : undefined
    const effortOn = !!(o.effort && o.effort.toLowerCase() !== 'off' && reported?.includes(o.effort) && supportsEffort(e.model, 'anthropic', reported))
    const maxTokens = o.max ?? o.cap ?? (effortOn ? 16384 : 8192)
    body = { model: e.model, max_tokens: maxTokens, stream: true, messages: withAnthropicHistoryCache(ms) }
    if (availableTools.length) {
      // Mark the last tool definition ephemeral so Anthropic caches the full
      // tool-schema prefix across multi-turn chats and tool-loop rounds.
      body.tools = availableTools.map((t, i) =>
        i === availableTools.length - 1 && t && typeof t === 'object'
          ? { ...(t as Record<string, unknown>), cache_control: { type: 'ephemeral' } }
          : t,
      )
    }
    if (sys) {
      body.system = [{ type: 'text', text: sys, cache_control: { type: 'ephemeral' } }]
    }
    // Reported effort uses adaptive thinking. Without it, direct Anthropic
    // keeps its own default thinking behaviour, so no thinking field is sent.
    if (effortOn) {
      body.thinking = { type: 'adaptive' }
      body.output_config = { effort: o.effort }
    } else {
      if (o.temp != null && tempOk) body.temperature = o.temp
      if (o.topp != null && topPOk) body.top_p = o.topp
    }
  } else {
    u = base + (provider?.chatPath ?? '/chat/completions')
    if (provider) Object.assign(h, providerHeaders(provider, e))
    else Object.assign(h, endpointAuthHeaders(e))
    body = { model: e.model, stream: true, messages: sys ? [{ role: 'system', content: sys }, ...ms] : ms }
    // Ask providers to include token usage (and, for OpenRouter, cost) in
    // the final streamed chunk. Without this most OpenAI-compatible APIs
    // omit `usage`, forcing token estimates and a $0 cost.
    body.stream_options = { include_usage: true }
    // OpenRouter reports per-request cost in `usage.cost`, but only when
    // explicitly requested. Harmless to other providers; only send there.
    if (/openrouter\.ai/i.test(base)) {
      body.usage = { include: true }
      // Per-model provider pin (Settings → Endpoints → model → Provider).
      // `order` alone only prioritizes, so also block fallbacks: picking a
      // provider must mean that provider. Absent = OpenRouter's default routing.
      const providerTag = e.modelProviders?.[e.model]?.tag
      if (providerTag) body.provider = { order: [providerTag], allow_fallbacks: false }
      // Routing tier chosen for this model (Settings → Endpoints → model →
      // Routing). Sent as the model's variant suffix; standard routing is the
      // bare id.
      body.model = tieredModelId(e.model, e.modelTiers?.[e.model])
    }
    if (availableTools.length) { body.tools = availableTools; body.tool_choice = 'auto' }
    // Helpers and connection tests pass their ceiling as `cap`; it must apply
    // to OpenAI-compatible requests too, not only Anthropic's max_tokens.
    const maxTokens = o.max ?? o.cap
    if (maxTokens != null) {
      if (usesMaxCompletionTokens(base, e.model, publishedParams)) body.max_completion_tokens = maxTokens
      else body.max_tokens = maxTokens
    }
    if (o.temp != null && tempOk) body.temperature = o.temp
    if (o.topp != null && topPOk) body.top_p = o.topp
    const reportedOpen = e.modelEffortSource?.[e.model] ? e.modelEfforts?.[e.model] ?? [] : undefined
    if (o.effort && o.effort.toLowerCase() !== 'off' && reportedOpen?.includes(o.effort) && supportsEffort(e.model, 'openai', reportedOpen)) body.reasoning_effort = o.effort
  }
  return {
    url: u,
    headers: endpointHeaders(e, h),
    body,
    isAnthropic: an,
    ...(provider?.followRedirects ? { redirect: 'follow' as RequestRedirect } : {}),
    ...(provider ? { providerId: provider.id } : {}),
  }
}

/** Split one SSE text buffer into complete lines + remainder (pure). */
export function splitSseBuffer(buf: string): { lines: string[]; rest: string } {
  const parts = buf.split('\n')
  const rest = parts.pop() ?? ''
  return { lines: parts, rest }
}
