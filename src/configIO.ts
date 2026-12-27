/* Pure config import/export helpers (no React, no store). UI stays in Extra.tsx. */

/** Settings retired from the UI. Persisted, imported, exported and synced
 *  copies drop them so an old value cannot reappear as a dead key. */
export const RETIRED_FIELDS = {
  prefs: ['customSearch', 'pinContextPercent', 'paletteMax', 'settingsWidth', 'settingsHeight', 'modelPickerHeight', 'modalBlur', 'fontBody', 'fontMono', 'fontHeader', 'chatLayout', 'uiLayout', 'treeEp', 'treeModel'],
  search: ['timeoutMs', 'maxSnippetChars', 'maxRetries', 'retryBaseMs', 'fetchTimeoutMs', 'fetchMaxChars', 'fetchMaxRetries', 'fetchRetryBaseMs'],
  docPrefs: ['perFileChars', 'totalChars', 'privateNames'],
  codeRun: ['timeoutMs', 'maxOutput', 'pyodideUrl'],
} as const
export const withoutRetiredFields = <T extends Record<string, unknown>>(section: keyof typeof RETIRED_FIELDS, v: T): T => {
  const out = { ...v }
  for (const k of RETIRED_FIELDS[section]) delete out[k]
  if (section === 'prefs' && out.stylePreset === 'floating') Object.assign(out, { stylePreset: 'modern' })
  return out
}
export const withoutRetiredPrefs = <T extends Record<string, unknown>>(v: T): T => withoutRetiredFields('prefs', v)

export type ExportCategory =
  | 'eps' | 'prompts' | 'pls' | 'cmds' | 'skills' | 'memory' | 'keys'
  | 'appearance' | 'features' | 'tools' | 'tuning' | 'widgets' | 'stats' | 'chats'

/** Which categories are present in an imported JSON blob. */
export function detectAvailableCategories(j: Record<string, unknown>, themes: Record<string, unknown>): Record<ExportCategory, boolean> {
  const o = (v: unknown) => !!v && typeof v === 'object'
  return {
    eps: Array.isArray(j.eps) || o(j.sel) || Array.isArray(j.favs),
    prompts: Array.isArray(j.prompts) || typeof j.pr === 'string' || o(j.globalPrompt) || Array.isArray(j.qualities),
    pls: Array.isArray(j.pls),
    cmds: Array.isArray(j.cmds),
    skills: Array.isArray(j.skills),
    memory: Array.isArray(j.memories) || o(j.memoryPrefs),
    keys: o(j.keys),
    appearance: (typeof j.themeMode === 'string' && (j.themeMode === 'dark' || j.themeMode === 'light' || j.themeMode === 'system'))
      || (typeof j.themeDark === 'string' && (j.themeDark as string) in themes)
      || (typeof j.themeLight === 'string' && (j.themeLight as string) in themes)
      || o(j.customDarkColors) || o(j.customLightColors) || o(j.customDarkTheme) || o(j.customLightTheme)
      || (typeof j.theme === 'string' && (j.theme as string) in themes) || o(j.customColors) || o(j.prefs),
    features: o(j.features) || Array.isArray(j.featureOrder) || o(j.libraryShow) || o(j.advanced),
    tools: o(j.tools) || o(j.search) || typeof j.toolMode === 'string' || o(j.toolApproval) || Array.isArray(j.mcps) || o(j.imageGen) || o(j.codeRun),
    tuning: o(j.params) || o(j.effort) || o(j.workspacePrefs) || o(j.docPrefs) || o(j.voicePrefs),
    widgets: o(j.widgets) || o(j.widgetPrefs),
    stats: o(j.stats) || o(j.routeStats),
    chats: Array.isArray(j.chats) || Array.isArray(j.todos) || Array.isArray(j.snips) || Array.isArray(j.projects) || Array.isArray(j.folders) || typeof j.pad === 'string',
  }
}

type ExportState = {
  themeMode: unknown; themeDark: unknown; themeLight: unknown
  customDarkColors: unknown; customLightColors: unknown; prefs: unknown
  customDarkTheme?: unknown; customLightTheme?: unknown
  keys: unknown; eps: { key: string }[] & Array<Record<string, unknown>>; sel: unknown; favs?: unknown
  qualities: unknown; globalPrompt: unknown
  pls: unknown; cmds: unknown; skills: unknown
  memories: unknown; memoryPrefs: unknown
  features: unknown; featureOrder: unknown; libraryShow: unknown; advanced: unknown
  tools: unknown; toolMode: unknown; toolApproval: unknown; search: { keys: Record<string, string> }; mcps: unknown; imageGen: unknown; codeRun: unknown
  params: unknown; effort: unknown; workspacePrefs: unknown; docPrefs: unknown; voicePrefs: unknown
  widgets: unknown; widgetPrefs: unknown; stats: unknown; routeStats: unknown
  chats: unknown; projects: unknown; chat: unknown; todos: unknown; snips: unknown; pad: unknown
}

/** Filter chats to those active inside an optional local-date range. A chat is
 *  active when any message timestamp falls in [from, to] (inclusive days). No
 *  range means every chat, including ones with no timestamps. Pure. */
export function chatsInDateRange<C extends { msgs?: { at?: unknown }[] }>(chats: C[], from?: string, to?: string): C[] {
  const start = from ? new Date(`${from}T00:00:00`).getTime() : null
  const end = to ? new Date(`${to}T23:59:59.999`).getTime() : null
  if (start == null && end == null) return chats
  return chats.filter((c) => (Array.isArray(c.msgs) ? c.msgs : []).some((m) => {
    const at = typeof m?.at === 'number' ? m.at : null
    if (at == null) return false
    return (start == null || at >= start) && (end == null || at <= end)
  }))
}

/** Combine an imported `search` block with this device's copy (pure).
 *
 * Exports and local backups omit credentials unless "Include API keys" was
 * ticked, so a blank key in a file means "not included", never "cleared": a
 * key this device already holds survives the import. Everything else the file
 * carries (provider, limits, citation style, reader choice, …) is applied as
 * given, because those are ordinary settings the file really does describe.
 * This applies to both merge and replace, otherwise restoring a backup or
 * moving a save destroys the keys it could not carry. */
export function mergeImportedSearch<T extends Record<string, unknown>>(current: unknown, incoming: T): T & { keys: Record<string, string>; readerKey: string } {
  const cur = (current && typeof current === 'object' && !Array.isArray(current) ? current : {}) as Record<string, unknown>
  const next = (incoming && typeof incoming === 'object' && !Array.isArray(incoming) ? incoming : {}) as Record<string, unknown>
  const mapOf = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
  const curKeys = mapOf(cur.keys)
  const nextKeys = mapOf(next.keys)
  const keys: Record<string, string> = {}
  for (const id of new Set([...Object.keys(curKeys), ...Object.keys(nextKeys)])) {
    const fromFile = typeof nextKeys[id] === 'string' ? (nextKeys[id] as string).trim() : ''
    const onDevice = typeof curKeys[id] === 'string' ? curKeys[id] as string : ''
    keys[id] = fromFile ? nextKeys[id] as string : onDevice
  }
  const fileReaderKey = typeof next.readerKey === 'string' ? next.readerKey.trim() : ''
  const readerKey = fileReaderKey ? next.readerKey as string : (typeof cur.readerKey === 'string' ? cur.readerKey : '')
  return withoutRetiredFields('search', { ...next, keys, readerKey } as T & { keys: Record<string, string>; readerKey: string })
}

/** Build the JSON payload for `dl('chat-config.json', …)` (pure). */
export function buildExportPayload(
  s: ExportState,
  exports: Record<ExportCategory, boolean>,
  withKeys: boolean,
  normSkills: (v: unknown) => { skills: unknown },
  normSearch: (v: unknown) => { keys: Record<string, string> } & Record<string, unknown>,
): Record<string, unknown> {
  const data: Record<string, unknown> = { v: 4 }
  if (exports.appearance) {
    data.themeMode = s.themeMode; data.themeDark = s.themeDark; data.themeLight = s.themeLight
    data.customDarkColors = s.customDarkColors; data.customLightColors = s.customLightColors
    data.customDarkTheme = s.customDarkTheme; data.customLightTheme = s.customLightTheme
    data.prefs = s.prefs && typeof s.prefs === 'object' && !Array.isArray(s.prefs) ? withoutRetiredPrefs(s.prefs as Record<string, unknown>) : s.prefs
  }
  if (exports.keys) data.keys = s.keys
  if (exports.eps) { data.eps = (s.eps as Record<string, unknown>[]).map((e) => (withKeys ? { ...e } : { ...e, key: '', ...('headers' in e ? { headers: '' } : {}) })); data.sel = s.sel; data.favs = Array.isArray(s.favs) ? s.favs : [] }
  if (exports.prompts) { data.globalPrompt = s.globalPrompt; data.qualities = s.qualities }
  if (exports.pls) data.pls = s.pls
  if (exports.cmds) data.cmds = s.cmds
  if (exports.skills) data.skills = normSkills(s.skills).skills
  if (exports.memory) { data.memories = s.memories; data.memoryPrefs = s.memoryPrefs }
  if (exports.features) { data.features = s.features; data.featureOrder = s.featureOrder; data.libraryShow = s.libraryShow; data.advanced = s.advanced }
  if (exports.tools) {
    data.tools = s.tools
    data.toolMode = s.toolMode
    data.toolApproval = s.toolApproval
    const sp = normSearch(s.search)
    // The reader key is a credential like the search keys: it is only
    // exported when the export explicitly includes keys. Every provider key is
    // blanked from the shape itself, so a provider added later cannot leak by
    // being missed in a hand-written list (Jina used to).
    data.search = withKeys ? sp : { ...sp, keys: Object.fromEntries(Object.keys(sp.keys).map((id) => [id, ''])), readerKey: '' }
    // MCP headers usually carry a bearer token, and a local server's env block
    // often carries an API key: strip both unless the export explicitly
    // includes keys, exactly like endpoint API keys.
    const mcps = Array.isArray(s.mcps) ? s.mcps : []
    data.mcps = withKeys ? mcps : mcps.map((m) => {
      const rec = m as Record<string, unknown>
      const env = rec.env && typeof rec.env === 'object' && !Array.isArray(rec.env)
        ? Object.fromEntries(Object.keys(rec.env as Record<string, unknown>).map((key) => [key, '']))
        : rec.env
      return { ...rec, headers: '', ...(env ? { env } : {}) }
    })
    data.imageGen = s.imageGen
    data.codeRun = s.codeRun && typeof s.codeRun === 'object' && !Array.isArray(s.codeRun) ? withoutRetiredFields('codeRun', s.codeRun as Record<string, unknown>) : s.codeRun
    // Sandbox provider keys are credentials like endpoint and search keys.
    const codeRun = data.codeRun
    if (!withKeys && codeRun && typeof codeRun === 'object' && !Array.isArray(codeRun)) {
      const sandbox = (codeRun as Record<string, unknown>).sandbox
      if (sandbox && typeof sandbox === 'object' && !Array.isArray(sandbox)) {
        data.codeRun = {
          ...(codeRun as Record<string, unknown>),
          sandbox: Object.fromEntries(Object.entries(sandbox as Record<string, unknown>).map(([id, cfg]) => {
            // `sandbox.provider` is a selector string, not a provider config.
            if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return [id, cfg]
            const clean = { ...(cfg as Record<string, unknown>) }
            if ('key' in clean) clean.key = ''
            if ('apiKey' in clean) clean.apiKey = ''
            return [id, clean]
          })),
        }
      }
    }
  }
  if (exports.tuning) {
    data.params = s.params; data.effort = s.effort; data.workspacePrefs = s.workspacePrefs
    data.docPrefs = s.docPrefs && typeof s.docPrefs === 'object' && !Array.isArray(s.docPrefs) ? withoutRetiredFields('docPrefs', s.docPrefs as Record<string, unknown>) : s.docPrefs
    data.voicePrefs = s.voicePrefs
  }
  if (exports.widgets) { data.widgets = s.widgets; data.widgetPrefs = s.widgetPrefs }
  if (exports.stats) data.stats = s.stats
  if (exports.stats) data.routeStats = s.routeStats
  if (exports.chats) { data.chats = s.chats; data.projects = s.projects; data.chat = s.chat; data.todos = s.todos; data.snips = s.snips; data.pad = s.pad }
  return data
}
