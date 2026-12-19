/* Generic OpenAI-compatible adapter used by every inference-router entry in
 * providerRegistry.ts. There is deliberately no per-provider request code:
 * URLs, auth, discovery quirks, redirects, and capability filters all come
 * from configuration. */

import { withCode, type CodedError, type ErrorCode } from './errors'
import { providerFetch } from './net'
import {
  hasUnresolvedPlaceholder,
  providerBaseUrl,
  providerChatUrl,
  providerHeaders,
  providerModelsUrl,
  type ProviderConfig,
  type ProviderEndpoint,
} from './providerRegistry'

export { PROVIDERS, PROVIDER_IDS, getProvider, resolveProvider, providerPresetEntries, providerBaseUrl, providerChatUrl, providerHeaders, providerModelsUrl, providerSingleModelUrl, extractAccountId, hasUnresolvedPlaceholder } from './providerRegistry'
export type { ProviderConfig, ProviderCors, ProviderEndpoint, ProviderDiscovery } from './providerRegistry'

/* ------------------------------------------------------------------------ *
 * Error mapping
 * ------------------------------------------------------------------------ */

export const errorMessageFromBody = (body: string): string => {
  const text = String(body ?? '')
  try {
    const j = JSON.parse(text) as Record<string, any>
    const candidate = j?.error?.message ?? j?.error ?? j?.message ?? j?.detail
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim().slice(0, 300)
    if (candidate && typeof candidate === 'object') {
      const nested = candidate.message ?? candidate.detail
      if (typeof nested === 'string' && nested.trim()) return nested.trim().slice(0, 300)
    }
  } catch { /* plain-text provider error */ }
  return text.replace(/\s+/g, ' ').trim().slice(0, 300)
}

const redact = (text: string, key?: string): string => {
  let out = String(text ?? '')
  if (key) out = out.split(key).join('•••')
  return out.replace(/\b(sk|gsk|pk|xai|AIza)[-\w]{12,}/g, '•••')
}

function retryAfterMs(headers?: HeadersInit): number | undefined {
  if (!headers) return undefined
  let h: Headers
  try { h = new Headers(headers) } catch { return undefined }
  const raw = h.get('retry-after')
  if (!raw) return undefined
  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000)
  const date = Date.parse(raw)
  if (Number.isFinite(date)) return Math.max(0, date - Date.now())
  return undefined
}

export type MappedProviderError = {
  code: ErrorCode
  message: string
  retryable: boolean
  status?: number
  retryAfterMs?: number
}

export type MapErrorOptions = {
  hasKey?: boolean
  headers?: HeadersInit
  key?: string
}

/** Turn a provider HTTP failure into a readable, provider-named message and a
 *  stable error code. No key ever appears in the result. */
export function mapProviderError(provider: ProviderConfig, status: number, body = '', opts: MapErrorOptions = {}): MappedProviderError {
  const name = provider.name
  const detail = redact(errorMessageFromBody(body), opts.key)
  const suffix = detail && !/^https?:\/\//i.test(detail) ? ` ${detail}` : ''
  const retry = retryAfterMs(opts.headers)
  const retryText = retry == null ? '' : ` Try again in about ${Math.max(1, Math.ceil(retry / 1000))} seconds.`
  if (status === 401 || status === 403) {
    const cause = opts.hasKey === false ? 'no API key is configured' : 'the API key was rejected or lacks permission'
    return {
      code: 'upstream_auth',
      status,
      retryable: false,
      message: `${name}: ${cause} (HTTP ${status}).${provider.authHint ? ` ${provider.authHint}` : ''}${suffix}`,
    }
  }
  if (status === 402) {
    return { code: 'billing', status, retryable: false, message: `${name}: the account cannot be billed for this request (HTTP 402). Check credits and plan.${suffix}` }
  }
  if (status === 429) {
    return {
      code: 'rate_limited',
      status,
      retryable: false,
      ...(retry != null ? { retryAfterMs: retry } : {}),
      message: `${name}: rate limit or quota reached (HTTP 429).${retryText || ' Wait a moment before trying again.'}${suffix}`,
    }
  }
  if (status === 307 || status === 308) {
    return {
      code: 'bad_response',
      status,
      retryable: false,
      message: `${name}: the provider returned a redirect (HTTP ${status}) that was not followed. Check the base URL.${suffix}`,
    }
  }
  if (status === 404) {
    return { code: 'not_found', status, retryable: false, message: `${name}: the endpoint or model was not found (HTTP 404). Check the base URL and model id.${suffix}` }
  }
  if (status === 400 || status === 422) {
    return {
      code: 'bad_request',
      status,
      retryable: false,
      message: `${name}: the request was rejected by the provider (HTTP ${status}). This is a provider-side request error; check the selected model and connection settings.${suffix}`,
    }
  }
  if (status >= 500) {
    return { code: 'upstream_unavailable', status, retryable: true, message: `${name}: the provider is temporarily unavailable (HTTP ${status}). Try again shortly.${suffix}` }
  }
  return { code: 'bad_response', status, retryable: false, message: `${name}: unexpected response (HTTP ${status}).${suffix}` }
}

export function providerError(provider: ProviderConfig, status: number, body = '', opts: MapErrorOptions = {}): CodedError {
  const mapped = mapProviderError(provider, status, body, opts)
  return withCode(mapped.message, mapped.code, { retryable: mapped.retryable, status })
}

export function mapNetworkError(provider: ProviderConfig, url: string): MappedProviderError {
  let host = url
  try { host = new URL(url).host || url } catch { /* keep raw */ }
  const cors = provider.cors === 'blocked'
    ? ' This provider does not send browser CORS headers, so its requests have to travel through this app\'s same-origin proxy (Settings → Endpoints → Request routing).'
    : provider.cors === 'unverified'
      ? ' Browser CORS for this provider is unverified.'
      : ''
  return {
    code: 'cors',
    retryable: true,
    message: `${provider.name}: network or CORS error contacting ${host}. Check the connection and whether the provider allows browser requests.${cors}`,
  }
}

/* ------------------------------------------------------------------------ *
 * Model discovery
 * ------------------------------------------------------------------------ */

export type ProviderModel = {
  id: string
  name?: string
  context?: number
  type?: string
  inputPrice?: number
  outputPrice?: number
  cacheReadPrice?: number
  providerId?: string
  /** Request options the provider says this model accepts (its
   *  `supported_parameters` list), when it published one. */
  supportedParams?: string[]
  capabilities?: Record<string, unknown>
}

export type DiscoveryResult = {
  entries: ProviderModel[]
  error?: string
  stale?: boolean
  cached?: boolean
  etag?: string
}

type CacheEntry = { entries: ProviderModel[]; etag?: string; at: number }
const discoveryCache = new Map<string, CacheEntry>()

/** Exposed for tests and for "clear cached model list" UI affordances. */
export function clearProviderDiscoveryCache(id?: string) {
  if (!id) { discoveryCache.clear(); return }
  for (const key of discoveryCache.keys()) if (key.startsWith(`${id}:`)) discoveryCache.delete(key)
}

/* Four decimals so sub-cent models keep their real price; the settings UI
 * trims the display back to the precision a value has. */
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 1e4) / 1e4
const perMillion = (value: unknown, alreadyPerMillion = false): number | undefined => {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return undefined
  return round2(alreadyPerMillion ? n : n * 1e6)
}

const rowsOf = (body: any): Record<string, any>[] => {
  if (Array.isArray(body)) return body
  if (Array.isArray(body?.data)) return body.data
  if (Array.isArray(body?.models)) return body.models
  if (Array.isArray(body?.model_catalog)) return body.model_catalog
  return []
}

function normalizeModel(row: Record<string, any>): ProviderModel | null {
  const id = String(row?.id ?? row?.model_id ?? row?.model_name ?? row?.model ?? row?.name ?? '').trim()
  if (!id || /batch/i.test(id)) return null
  const name = String(row?.display_name ?? row?.displayName ?? row?.name ?? row?.info?.name ?? '').trim()
  const context = Number(row?.context_length ?? row?.context_window ?? row?.max_input_tokens ?? row?.max_context_length ?? row?.spec?.contextLength ?? row?.info?.contextLength)
  const pricing = row?.pricing ?? {}
  const input = perMillion(pricing.prompt ?? pricing.input ?? pricing.promptToken ?? row?.input_price ?? row?.prompt_text_token_price ?? row?.info?.inputPrice)
  const output = perMillion(pricing.completion ?? pricing.output ?? pricing.completionToken ?? row?.output_price ?? row?.completion_text_token_price ?? row?.info?.outputPrice)
  const cached = perMillion(pricing.input_cache_read ?? pricing.cached_input ?? row?.cached_price ?? row?.cached_prompt_text_token_price)
  const capabilities = row?.capabilities && typeof row.capabilities === 'object'
    ? row.capabilities as Record<string, unknown>
    : row?.info?.capabilities && typeof row.info.capabilities === 'object'
      ? row.info.capabilities as Record<string, unknown>
      : undefined
  const type = String(row?.type ?? row?.info?.type ?? '').trim().toLowerCase()
  const supportedParams = Array.isArray(row?.supported_parameters)
    ? [...new Set(row.supported_parameters.map((p: unknown) => String(p).toLowerCase()).filter(Boolean))]
    : undefined
  return {
    id,
    ...(name ? { name } : {}),
    ...(context > 0 ? { context } : {}),
    ...(type ? { type } : {}),
    ...(input !== undefined ? { inputPrice: input } : {}),
    ...(output !== undefined ? { outputPrice: output } : {}),
    ...(cached !== undefined ? { cacheReadPrice: cached } : {}),
    ...(supportedParams?.length ? { supportedParams } : {}),
    ...(capabilities ? { capabilities } : {}),
    ...(typeof (row?.owned_by ?? row?.provider) === 'string' ? { providerId: String(row.owned_by ?? row.provider) } : {}),
  }
}

/** Capability and type fields are only used to exclude models that explicitly
 *  say they are not chat models. A missing field is not treated as a failure. */
export function filterChatModels(provider: ProviderConfig, rows: ProviderModel[]): ProviderModel[] {
  const required = provider.discovery?.requireCapabilities ?? []
  const types = provider.discovery?.chatTypes ?? []
  return rows.filter((row) => {
    if (required.length && row.capabilities) {
      for (const capability of required) if (row.capabilities[capability] === false) return false
    }
    if (types.length && row.type && !types.includes(row.type)) return false
    return true
  })
}

const cacheKey = (provider: ProviderConfig, endpoint: ProviderEndpoint): string => {
  // A changed key starts a fresh discovery: the model list is scoped to the
  // account the key belongs to, and the cache lives for the page session.
  const key = String(endpoint.key ?? '')
  return `${provider.id}:${providerBaseUrl(provider, endpoint) || provider.baseURL}:${key.length}:${key.slice(-4)}`
}

/** Discover the models available to this key. On failure, returns the last
 *  known list for this provider marked `stale`, so one failing provider never
 *  blanks the picker. */
export async function discoverProviderModels(
  provider: ProviderConfig,
  endpoint: ProviderEndpoint = {},
  fetchFn: typeof fetch = providerFetch,
): Promise<DiscoveryResult> {
  if (!provider.discovery) {
    return { entries: [], error: `${provider.name}: model discovery is not available for this provider. Enter a model id manually.` }
  }
  const key = cacheKey(provider, endpoint)
  const cached = discoveryCache.get(key)
  const base = providerBaseUrl(provider, endpoint)
  if (hasUnresolvedPlaceholder(base)) return { entries: cached?.entries ?? [], ...(cached ? { stale: true } : {}), error: `${provider.name} needs an Account ID before models can be listed.` }
  const url = providerModelsUrl(provider, endpoint)
  if (!url) return { entries: [], error: `${provider.name}: model discovery is not available.` }
  const secret = String(endpoint.key ?? '').trim()
  const auth = provider.discovery.authPrefix && secret
    ? { [provider.authHeader]: `${provider.discovery.authPrefix}${secret}` }
    : providerHeaders(provider, endpoint)
  const headers: Record<string, string> = { accept: 'application/json', ...auth }
  if (provider.discovery.etag && cached?.etag) headers['if-none-match'] = cached.etag
  try {
    const res = await fetchFn(url, { headers, ...(provider.followRedirects ? { redirect: 'follow' as RequestRedirect } : {}) })
    if (res.status === 304 && cached) {
      return { entries: cached.entries, cached: true, etag: cached.etag }
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      const mapped = mapProviderError(provider, res.status, body, { hasKey: !!endpoint.key, headers: res.headers, key: endpoint.key })
      return { entries: cached?.entries ?? [], ...(cached ? { stale: true } : {}), error: mapped.message }
    }
    const body = await res.json()
    let entries = rowsOf(body).map(normalizeModel).filter((x): x is ProviderModel => !!x)
    entries = filterChatModels(provider, entries)
    if (provider.discovery.providerPrefix) {
      entries = entries.map((row) => row.providerId && !row.id.startsWith(`${row.providerId}/`)
        ? { ...row, id: `${row.providerId}/${row.id}` }
        : row)
    }
    const seen = new Set<string>()
    entries = entries.filter((row) => {
      if (seen.has(row.id)) return false
      seen.add(row.id)
      return true
    })
    for (const id of provider.discovery.extraModels ?? []) {
      if (!entries.some((x) => x.id === id)) entries.unshift({ id, name: id })
    }
    if (!entries.length) {
      return { entries: cached?.entries ?? [], ...(cached ? { stale: true } : {}), error: `${provider.name}: the model list was empty.` }
    }
    const etag = res.headers.get('etag') ?? undefined
    discoveryCache.set(key, { entries, ...(etag ? { etag } : {}), at: Date.now() })
    return { entries, ...(etag ? { etag } : {}) }
  } catch (x: any) {
    const mapped = x?.code
      ? { message: String(x.message), code: x.code }
      : mapNetworkError(provider, url)
    return { entries: cached?.entries ?? [], ...(cached ? { stale: true } : {}), error: mapped.message }
  }
}

/* ------------------------------------------------------------------------ *
 * Browser CORS check
 * ------------------------------------------------------------------------ */

export type CorsProbe = {
  ok: boolean
  status: number
  allowOrigin: string
  allowHeaders: string
  error?: string
}

/** On-demand preflight against the provider's chat endpoint. The registry has
 *  a static confidence value, but the browser can be behind a different
 *  origin, so this measures the real answer instead of assuming. */
export async function probeProviderCors(
  provider: ProviderConfig,
  endpoint: ProviderEndpoint = {},
  opts: { origin?: string; fetchFn?: typeof fetch } = {},
): Promise<CorsProbe> {
  const fetchFn = opts.fetchFn ?? fetch
  const url = providerChatUrl(provider, endpoint)
  const origin = opts.origin ?? (typeof location !== 'undefined' ? location.origin : 'https://localhost')
  const requested = ['content-type']
  if (provider.authRequired) requested.unshift(provider.authHeader)
  if (provider.gatewayHeader && String(endpoint[provider.gatewayHeader.field] ?? '').trim()) requested.push(provider.gatewayHeader.header)
  const requestHeaders = [...new Set(requested.map((h) => h.toLowerCase()))].join(',')
  try {
    const res = await fetchFn(url, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': requestHeaders,
      },
    })
    const allowOrigin = res.headers.get('access-control-allow-origin') ?? ''
    const allowHeaders = res.headers.get('access-control-allow-headers') ?? ''
    // A browser only resolves this fetch when the provider's CORS check passed.
    // `Access-Control-Allow-*` is not readable from page JS, so the headers are
    // best-effort detail (they are visible in Node, which the smoke test uses).
    const ok = res.ok
    return {
      ok,
      status: res.status,
      allowOrigin,
      allowHeaders,
      ...(ok ? {} : { error: `${provider.name} rejected the browser preflight (HTTP ${res.status}).` }),
    }
  } catch (x: any) {
    return {
      ok: false,
      status: 0,
      allowOrigin: '',
      allowHeaders: '',
      error: `${provider.name}: preflight failed (${String(x?.message ?? x)}). The provider may not allow browser requests from this origin.`,
    }
  }
}
