import type { Ep } from './store'

/** Endpoint is enabled with a usable URL + model. */
export const usable = (e: Ep) => e.on && !!e.model.trim() && /^https?:\/\//i.test(e.url.trim())

export const modelsOf = (e: Ep) => [...new Set((e.models?.length ? e.models : [e.model]).map((x) => x?.trim()).filter(Boolean))]

export type DiscoveredModels = {
  models: string[]
  model: string
  modelNames?: Record<string, string>
  modelContext?: Record<string, number>
  /** Input modalities the provider published per model (e.g. `text`,
   *  `image`, `file`), used to decide what each model can actually take. */
  modelModalities?: Record<string, string[]>
  /** Request options the provider published per model (e.g. `temperature`,
   *  `top_p`), used to decide what a request may send. */
  modelParams?: Record<string, string[]>
}

/** What a model-list discovery contributes to an endpoint. The picked model
 *  becomes the default and the first entry; everything else in `found` is kept
 *  after it, so the caller decides how much of a catalog to take (the add
 *  wizard passes only the chosen entry). Names, context lengths and input
 *  modalities ride along when the provider published them. */
export function discoveredModelPatch(found: { id: string; name?: string; context?: number; inputModalities?: string[]; supportedParams?: string[] }[], picked: string): DiscoveredModels {
  const chosen = String(picked ?? '').trim()
  const models = [...new Set([...(chosen ? [chosen] : []), ...found.map((f) => f.id).filter(Boolean)])]
  const names: Record<string, string> = {}
  const contexts: Record<string, number> = {}
  const modalities: Record<string, string[]> = {}
  const params: Record<string, string[]> = {}
  for (const f of found) {
    if (!f.id) continue
    if (f.name) names[f.id] = f.name
    if (f.context && f.context > 0) contexts[f.id] = f.context
    if (f.inputModalities?.length) modalities[f.id] = f.inputModalities
    if (f.supportedParams?.length) params[f.id] = f.supportedParams
  }
  const out: DiscoveredModels = { models: models.length ? models : [''], model: chosen || models[0] || '' }
  if (Object.keys(names).length) out.modelNames = names
  if (Object.keys(contexts).length) out.modelContext = contexts
  if (Object.keys(modalities).length) out.modelModalities = modalities
  if (Object.keys(params).length) out.modelParams = params
  return out
}

/** Whether a model can take a file kind natively, from the input modalities
 *  the provider published (OpenRouter's `architecture.input_modalities`, and
 *  the equivalent `input_modalities`/`modalities` fields other catalogs use).
 *  When the provider said nothing, assume it can: the send path lets the
 *  provider decide, the same default images already rely on. */
export function modelSupports(e: Ep, model: string, kind: 'img' | 'pdf'): boolean {
  const mods = e.modelModalities?.[model]
  if (!mods?.length) return true
  if (kind === 'img') return mods.includes('image')
  // File/PDF input is published as `file` (OpenRouter), sometimes `pdf` or
  // `document`.
  return mods.includes('file') || mods.includes('pdf') || mods.includes('document')
}

/** Apply an edit to an endpoint's model list and stamp it.
 *
 * The list itself cannot express a deletion to a merge: a model missing from
 * one copy looks the same as a model that copy never had. `modelsAt` alone
 * also loses to any later unrelated edit. Each added or removed model id gets
 * its own add/delete time instead, so a stale copy cannot bring a deleted row
 * back and a real re-add beats the old delete. Pure. */
export function modelListEdit(
  prev: Pick<Ep, 'models' | 'modelAdds' | 'modelDrops'>,
  next: string[],
  now = Date.now(),
  model = next.find((m) => m.trim())?.trim() ?? '',
) {
  const before = (prev.models ?? []).map((m) => m?.trim()).filter(Boolean)
  const after = next.map((m) => m?.trim()).filter(Boolean)
  const modelAdds = { ...(prev.modelAdds ?? {}) }
  const modelDrops = { ...(prev.modelDrops ?? {}) }
  for (const m of after) if (!before.includes(m)) { modelAdds[m] = now; delete modelDrops[m] }
  for (const m of before) if (!after.includes(m)) { modelDrops[m] = now; delete modelAdds[m] }
  return { models: next, model, modelsAt: now, modelAdds, modelDrops }
}

const normVendor = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
/** True when a `Vendor:` display-name prefix names one of the owners
 * (endpoint, provider, or id slug). Fuzzy on purpose: the OpenRouter label
 * "Meta: Llama 3.1 8B Instruct" uses `Meta` while the id slug is
 * `meta-llama`, so a normalized prefix also matches when one side starts
 * with the other (minimum 3 shared characters). */
export const vendorPrefixOf = (name: string, owners: (string | undefined)[]): boolean => {
  const m = name.replace(/^~+/, '').match(/^([^:]+):\s*/)
  if (!m) return false
  const prefix = normVendor(m[1])
  if (!prefix) return false
  return owners.some((o) => {
    const owner = normVendor(o ?? '')
    if (!owner) return false
    if (owner === prefix) return true
    const short = prefix.length < owner.length ? prefix : owner
    return short.length >= 3 && (owner.startsWith(prefix) || prefix.startsWith(owner))
  })
}
/** Drop a `Vendor:` prefix that names one of the owners, if present. */
export const stripVendorPrefix = (name: string, owners: (string | undefined)[]): string => {
  const clean = name.replace(/^~+/, '')
  return vendorPrefixOf(clean, owners) ? clean.replace(/^([^:]+):\s*/, '') : clean
}

/** A readable label derived from the model id alone, for usage rows whose
 *  endpoint (or catalog entry) is no longer configured: "openai/gpt-4o-mini"
 *  reads as "Gpt 4o mini" instead of leaking the raw id into a stat. */
export const prettyModelId = (model: string) =>
  model.split('/').pop()!.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

export const modelNameOf = (e: Ep, model: string) => {
  const name = e.modelNames?.[model]
  if (name) return stripVendorPrefix(name, [e.name, e.endpointId, model.split('/')[0]])
  return prettyModelId(model)
}

/** Lab names that open a display name, longest phrase first so "Mistral AI"
 *  wins over "Mistral". Tokens, not substrings: "Meta" must not eat
 *  "Metadata". `muse` and `claude` sit here beside the labs because they
 *  play the same role in a name like "Muse Ember 1.1" or "Claude Sonnet":
 *  the brand that made it, not the model itself. */
const LAB_PHRASES: string[][] = [
  ['google', 'deepmind'], ['mistral', 'ai'], ['meta', 'ai'], ['ai21', 'labs'], ['liquid', 'ai'],
  ['anthropic'], ['openai'], ['google'], ['deepmind'], ['meta'], ['muse'], ['claude'],
  ['xai'], ['x', 'ai'], ['mistral'], ['deepseek'], ['alibaba'], ['microsoft'], ['amazon'],
  ['cohere'], ['perplexity'], ['ai21'], ['writer'], ['nvidia'], ['ibm'], ['apple'],
  ['baidu'], ['bytedance'], ['tencent'], ['zhipu'], ['moonshot'], ['minimax'], ['liquid'],
  ['snowflake'], ['databricks'], ['allenai'],
].sort((a, b) => b.length - a.length)

/** Drop a leading lab name from a model label, repeatedly, so
 *  "Meta: Muse Ember 1.1" and "meta/muse-ember-1.1" both read "Ember 1.1".
 *  `owners` adds endpoint-specific names (the endpoint's own name or id) to
 *  the lab list for this one label. A name that is only a lab, or only a
 *  version after it ("Muse 1.1", "Claude 4.5"), keeps its first word: the
 *  remainder alone would say nothing. Used by the composer picker, where the
 *  provider heading already carries the lab; other screens keep the full
 *  name. Pure. */
export const stripLabPrefix = (name: string, owners: (string | undefined)[] = []): string => {
  let out = String(name ?? '').replace(/^~+/, '')
  const ownerPhrases = owners
    .map((o) => String(o ?? '').toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter(Boolean)
    .map((t) => [t])
  const phrases = [...LAB_PHRASES, ...ownerPhrases]
  for (let pass = 0; pass < 4; pass++) {
    const tokens = [...out.matchAll(/[A-Za-z0-9]+/g)]
    if (tokens.length < 2) break
    const words = tokens.map((t) => t[0].toLowerCase())
    const phrase = phrases.find((p) => p.length < words.length && p.every((w, i) => w === words[i]))
    if (!phrase) break
    if (words.slice(phrase.length).every((w) => /^\d+$/.test(w))) break
    const last = tokens[phrase.length - 1]
    const rest = out.slice(last.index! + last[0].length).replace(/^[\s:;/_-]+/, '')
    if (!rest) break
    out = rest
  }
  return out
}

/** Free (`:free`) endpoints are not served on the priority or flex tiers that
 *  OpenRouter's `:nitro`/`:floor` variants admit, so a routing tier is refused
 *  for them. Kept here (not in the store) so request building never imports the
 *  store and creates a module cycle. */
export const tierAllowed = (model: string): boolean =>
  !String(model ?? '').split(':').slice(1).some((s) => /^free$/i.test(s.trim()))

/** A price per million tokens: four decimals when the value carries that much
 *  precision, never fewer than two ("$0.27", "$0.0125", "$3.00"). */
export const priceText = (n: number): string => {
  if (!Number.isFinite(n)) return ''
  const abs = Math.abs(n)
  const [whole, decimals = ''] = abs.toFixed(4).split('.')
  const trimmed = decimals.replace(/0+$/, '')
  const keep = trimmed.length >= 2 ? trimmed : decimals.slice(0, 2)
  return `${n < 0 ? '-' : ''}${whole}.${keep}`
}

export const contextLabel = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(2).replace(/\.00$/, '')}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}K` : String(n)

export const modelFilters = ['Images', 'PDF', 'Tools', 'Free'] as const
export type ModelFilter = typeof modelFilters[number]

/** Discovery is opt-in evidence here. The send path remains permissive when
 * a provider hasn't published its capabilities. */
export function modelDetails(ep: Ep, id: string) {
  const filters: ModelFilter[] = []
  if (ep.modelModalities?.[id]?.length) {
    if (modelSupports(ep, id, 'img')) filters.push('Images')
    if (modelSupports(ep, id, 'pdf')) filters.push('PDF')
  }
  if (ep.modelParams?.[id]?.includes('tools')) filters.push('Tools')
  const context = ep.modelContext?.[id]
  const price = ep.prices?.[id]
  const parts = context && context > 0 ? [`${contextLabel(context)} context`] : []
  let pricing = ''
  if (price && Number.isFinite(price.input) && Number.isFinite(price.output)) {
    if (!price.input && !price.output) {
      filters.push('Free')
      pricing = 'Free'
    } else {
      pricing = `$${priceText(price.input)} in / $${priceText(price.output)} out per 1M`
      parts.push(pricing)
    }
  }
  return { filters, pricing, summary: [...parts, ...filters].join(' · ') }
}

const effortRank: Record<string, number> = { none: 0, minimal: 1, low: 2, medium: 3, high: 4, xhigh: 5, max: 6 }

export function modelEffort(ep?: Ep, id?: string, stored?: string) {
  const reported = id ? ep?.modelEfforts?.[id] : undefined
  if (!reported?.length) return { levels: [], current: '' }
  const levels = [...new Map(reported.filter(Boolean).map(x => [x.toLowerCase(), x])).values()]
    .sort((a, b) => (effortRank[a.toLowerCase()] ?? 50) - (effortRank[b.toLowerCase()] ?? 50))
  return { levels, current: stored && levels.includes(stored) ? stored : levels[0] ?? '' }
}
