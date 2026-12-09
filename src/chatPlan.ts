import { TOOLS } from './meta'
import { can, toolsFor } from './engine'
import { enabledSkills, normSkills, composeSystemPrompt, SKILL_TOOL_NAME, SKILL_CREATE_TOOL_NAME } from './skills'
import { modelsOf, usable } from './models'
import { qualityEffects, qualityPrompt, type GlobalPrompt, type Quality, type QualityEffect } from './flair'
import { applyPromptVars, dateContext } from './promptVars'
import { codeRunNote } from './sandbox'
import { normCodeRun } from './codesandbox'
import type { Ep, Pl, Cmd, Msg, Notice, FeatureId } from './store'
import type { ToolMode } from './toolApprovals'

export const splitEntry = (ref: string) => {
  const i = ref.indexOf('::')
  return i < 0 ? [ref, ''] : [ref.slice(0, i), ref.slice(i + 2)]
}

type PlanState = {
  eps: Ep[]; pls: Pl[]; cmds: Cmd[]
  prompts: { id: string; text: string }[]
  pr: string; sel: { k: 'ep' | 'pl'; id: string; model?: string } | null
  globalPrompt: GlobalPrompt
  qualities: Quality[]
  features?: Record<FeatureId, boolean>
  tools: Record<string, boolean>
  /** Full/standard/restricted/off; off must not advertise tools to the model. */
  toolMode?: ToolMode
  skills: unknown
  /** Bare bones mode: send the message alone, with no system prompt, skill
   *  catalog, tool definitions or earlier turns. */
  bareBones?: boolean
  /** Code execution settings decide which languages the model may run. */
  codeRun?: unknown
}

export const playlistEntries = (s: Pick<PlanState, 'eps'>, p: Pl) =>
  p.e.flatMap((ref) => {
    const [id, model] = splitEntry(ref)
    const e = s.eps.find((x) => x.id === id)
    if (!e) return []
    return (model ? [model] : modelsOf(e)).map((m) => ({ ...e, model: m }))
  })

export const applyCommandTemplate = (c: Cmd | undefined, t: string) =>
  (!c?.tpl ? t : c.tpl.includes('{{input}}') ? c.tpl.split('{{input}}').join(t) : c.tpl + (t ? '\n\n' + t : ''))

export const composeFullInput = (b: string, ctx: string[] = [], fx = '') =>
  b + (ctx.length ? '\n\n[tool results]\n' + ctx.join('\n') : '') + fx

/** The fixed per-request overhead that is not user-visible prompt text: the
 *  skill catalog appended to the system prompt, and the tool definitions sent
 *  with every call. Shared by the context meter and the token breakdown so
 *  both show the same request size. Frozen per reply once it has run; this is
 *  the fallback for replies saved before those counts existed. */
export function requestOverhead(
  s: { tools?: Record<string, boolean>; skills?: unknown },
  opts: { charsPerToken?: number; toolsOn?: boolean; skillsOn?: boolean; provider?: Ep['type'] } = {},
): { skillTokens: number; toolDefTokens: number; toolCount: number } {
  const cpt = Math.min(10, Math.max(1, Math.floor(Number(opts.charsPerToken) || 4)))
  const skills = opts.skillsOn === false ? [] : enabledSkills(normSkills(s.skills).skills)
  const createSkill = opts.skillsOn !== false && s.tools?.[SKILL_CREATE_TOOL_NAME] === true
  const catalog = composeSystemPrompt('', skills, { createSkill })
  const enabled: Record<string, boolean> = opts.toolsOn === false ? {} : { ...(s.tools ?? {}) }
  // Loading skills is a model capability, not a user-facing tool, so it is
  // offered whenever skills are on — including with the Tools feature off.
  // Saving skills is opt-in (Settings → Tools, off by default): its schema
  // costs about 307 tokens on every turn, so it only rides when switched on.
  if (opts.skillsOn !== false) {
    if (createSkill) enabled[SKILL_CREATE_TOOL_NAME] = true
    else delete enabled[SKILL_CREATE_TOOL_NAME]
    if (skills.length) enabled[SKILL_TOOL_NAME] = true
  } else delete enabled[SKILL_CREATE_TOOL_NAME]
  const defs = toolsFor(enabled, opts.provider ?? 'openai')
  return {
    skillTokens: catalog ? Math.ceil(catalog.length / cpt) : 0,
    toolDefTokens: defs.length ? Math.ceil(JSON.stringify(defs).length / cpt) : 0,
    toolCount: defs.length,
  }
}

/** Pure request planner: picks pool/candidates/system prompt/validation error. */
export function planRequest(s: PlanState, um: Msg, defaultFeatures: Record<FeatureId, boolean>) {
  const F = s.features ?? defaultFeatures
  // Bare bones sends one message on its own: no system prompt, skill catalog,
  // tool definitions or earlier turns. Deep research is a multi-call flow that
  // cannot run without tools, so its own requests keep the full prompt.
  const bare = (s.bareBones === true || um.bare === true) && um.intent !== 'research'
  const cmd = F.commands && um.cmd ? s.cmds.find((c) => c.id === um.cmd) : undefined
  const rawSel = s.sel ? (s.sel.k === 'pl' && !F.playlists ? undefined : (s.sel.k === 'pl' ? s.pls : s.eps).find((x) => x.id === s.sel!.id)) : undefined
  const sel = rawSel
  let pool: Ep[]
  let pl: Pl | null = null
  let ex = false
  let tgt: string
  if (cmd) { pl = F.playlists ? s.pls.find((p) => p.id === cmd.pl) ?? null : null; pool = pl ? playlistEntries(s, pl) : s.eps; tgt = '/' + cmd.name }
  else if (sel && s.sel!.k === 'ep') { pool = [sel as Ep]; ex = true; tgt = (sel as Ep).name }
  else if (sel) { pl = sel as Pl; pool = playlistEntries(s, pl); tgt = 'playlist ' + pl.name }
  else { pool = s.eps; tgt = 'your endpoints' }
  // Attachments with extracted text (txt, PDF text layer, Office docs,
  // transcripts, OCR) travel inline and need no native capability — only
  // imageless binaries (images/PDFs/media without text) constrain the pool.
  const need = [...new Set((um.att ?? []).filter((a) => (a.kind === 'img' || a.kind === 'pdf' || (a as { kind: string }).kind === 'media') && !a.text).map((a) => a.kind as 'img' | 'pdf' | 'media'))]
  const ready = pool.filter(usable)
  // Media without a transcript is unreadable by every endpoint, so it
  // constrains the pool to nothing (the error message says what to do).
  // Image/PDF support is per model, so a text-only model is dropped while its
  // vision/file-capable siblings on the same endpoint stay.
  const cand = ready.flatMap((e) => modelsOf(e)
    .filter((model) => !(s.sel?.k === 'ep' && s.sel.id === e.id && s.sel.model) || s.sel?.model === model)
    .filter((model) => need.every((n) => n === 'media' || can(e, model, n)))
    .map((model) => ({ ...e, model })))
  // User-facing prompt text may use {variable} placeholders (e.g. {date});
  // they are resolved here, once, right before the request is built.
  const scoped = F.prompts ? applyPromptVars(cmd?.sys || s.prompts.find((x) => x.id === s.pr)?.text || (pl && !cmd ? pl.sys : '') || '') : ''
  // Qualities are independent of the base prompt toggle: the composer offers
  // them as their own switches, so they still apply when the long base text is
  // switched off. The base text itself rides along only while it is on.
  const effects: QualityEffect = F.prompts ? qualityEffects(s.globalPrompt?.qualities, s.qualities) : {}
  const globalSys = F.prompts
    ? [(s.globalPrompt?.on ? applyPromptVars(s.globalPrompt.text.trim()) : ''), qualityPrompt(s.globalPrompt?.qualities, s.qualities)].filter(Boolean).join('\n\n')
    : ''
  // The date context rides along with every prompt so the model always knows
  // which day it is, even when the user wrote no prompt at all.
  const baseSys = [dateContext(), globalSys, scoped].filter(Boolean).join('\n\n')
  const enabledTools = !bare && F.tools && s.toolMode !== 'off' ? TOOLS.filter(([name]) => s.tools[name] === true).map(([name]) => name) : []
  const widgetTools = enabledTools.some((name) => name === 'prompt_chip' || name === 'inline_poll')
  const widgetSys = widgetTools ? 'Follow-up chips and choice cards are rendered by the interface after your reply. Never mention them in your prose, never say that you added follow-up options, and never tell the user to click or fill them.' : ''
  // A search request is stored on the message, so the prompt has to say what
  // it asks for rather than relying on the reader's wording to imply it.
  const searchSys = um.intent === 'search' && enabledTools.includes('search')
    ? 'The reader explicitly asked for a web search with this message: call the web search tool before you answer, then base the reply on what it returns.'
    : ''
  const toolLine = enabledTools.length ? `${baseSys}${baseSys ? '\n\n' : ''}You may use the enabled tools when needed to answer the user. Call a tool for requests that need its actual result, then base your answer on the returned result.${widgetSys ? ` ${widgetSys}` : ''}${searchSys ? ` ${searchSys}` : ''}` : baseSys
  // The code sandbox is its own capability: `run_code` is offered whenever the
  // switch is on, even though it is not one of the user-facing tool rows. The
  // note states which languages exist and that no libraries are available, so
  // the model never promises `pip install` or offers a language it cannot run.
  const sandboxNote = F.tools && s.toolMode !== 'off' ? codeRunNote(normCodeRun(s.codeRun)) : ''
  const toolSys = sandboxNote ? `${toolLine}${toolLine ? '\n\n' : ''}${sandboxNote}` : toolLine
  const skills = !bare && F.skills && !effects.skillsOff ? enabledSkills(normSkills(s.skills).skills) : []
  const sys = bare ? '' : composeSystemPrompt(toolSys, skills, { createSkill: s.tools?.[SKILL_CREATE_TOOL_NAME] === true })
  let err: Notice = null
  if (!s.eps.length) err = { t: 'You have not added a model endpoint yet. Open Settings → Endpoints, choose a provider preset, paste your API key and the model id, then press Test connection. After that, send your message again.', tab: 'eps', label: 'Add an endpoint' }
  else if (!ready.length) err = { t: ex ? `${tgt} is disabled or incomplete. An endpoint must be enabled and have a base URL and a model id.` : `No endpoint in ${tgt} is ready. Enable one and make sure it has a base URL and a model id.`, tab: pl ? 'pls' : 'eps', label: 'Fix endpoints' }
  else if (!cand.length) err = { t: `Not sent: no ready endpoint in ${tgt} can process ${need.map((n) => (n === 'img' ? 'images' : n === 'media' ? 'audio or video' : 'PDFs')).join(' and ')}. Your attachments are still in the message box. Choose a compatible endpoint or model.`, tab: 'eps', label: 'Open endpoints' }
  else if (s.sel && !sel && (s.sel.k === 'ep' || F.playlists)) err = { t: `The selected ${s.sel.k === 'pl' ? 'playlist' : 'endpoint'} is no longer available. Choose another model${s.sel.k === 'pl' ? ' or playlist' : ''}, then send again.`, tab: s.sel.k === 'pl' ? 'pls' : 'eps', label: 'Fix selection' }
  return { cmd, pl, ex, sys, cand, err, tgt, skills, effects, bare }
}
