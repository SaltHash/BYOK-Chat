import { Type, Image, ImagePlus, FileText, Files, Clock, Clipboard, Calculator, Activity, Layers, StickyNote, Bookmark, Fingerprint, Dices, Hash, MapPin, Coins, Timer, ScrollText, Keyboard, ListChecks, Search, Link, CornerDownLeft, LineChart, MessageSquare, Sparkles } from 'lucide-react'

export const CI = { text: Type, image: Image, 'image+text': ImagePlus, doc: FileText }

// [id, name, icon, usage, description, permission]
// Ordered by relevance: how often a tool is used and how much it changes a
// reply. Web research first, then everyday utilities, then workspaces and
// memory, then reply widgets, then niche developer utilities last.
export const TOOLS: [string, string, typeof Clock, string, string, string][] = [
  ['ask', 'Ask a question', MessageSquare, 'ask(question, options?, allowText?)', 'Pauses the reply to ask you one question inline and continues with your answer. The card appears above the composer; pending questions also collect in the sidebar’s Needs you section.', 'Shows a question card and waits for your answer. Nothing is sent to a provider while it waits.'],
  ['search', 'Web search and grounding', Search, 'from the + menu', 'Searches the web and adds linked sources to your message context.', 'Sends your query to the configured server search provider. Search results are sent to the selected model.'],
  ['fetch_page', 'Page reader', FileText, '@fetch_page(url, info?, raw?)', 'Reads the full text of a search result page for deeper quotes.', 'Fetches the page through the configured reader API and sends an excerpt to the selected model. With page summaries on, a second model summarizes the page first; the reading model can say what it wants from the page via info, and the summary answers that while keeping other important information. Passing raw skips the summarizer and returns the page\u2019s own text \u2014 meant for the rare read where exact wording, a figure, a table or code matters, not for routine reads.'],
  ['calc', 'Calculator', Calculator, '@calc(2*(3+4))', 'Evaluates arithmetic locally and inserts the result.', 'Runs the arithmetic evaluator (functions, constants, lists) inside the page.'],
  ['date', 'Date', Clock, '@date', 'Inserts the current local date.', 'Reads the device clock.'],
  ['time', 'Date and time', Clock, '@time', 'Inserts the device date, time and time zone.', 'Reads the device clock.'],
  ['workspace_upsert', 'Workspace files', Files, 'workspace_upsert({ action, workspaceId?, path?, content?, query?, startLine?, endLine? })', 'Reads, searches and edits project files shown beside the reply, with preview, diffs, versioning and zip download. One file per call. Inspect with list (folder tree), read (optional line range), search (grep with | alternatives, glob and regex) and diff; change with create/update/patch/continue/move/delete. patch takes a small diff and tolerates stale line numbers; dryRun previews it without saving. template scaffolds static-site, python-script or markdown-notes.', 'Creates local file previews and downloads in this browser.'],
  ['memory', 'Memory', Bookmark, 'memory(text, category)', 'Stores a concise memory about the user when appropriate.', 'Stores a user-approved or useful detail in this browser. Memory can be disabled and entries can be edited or deleted in Settings → Memory.'],
  ['clipboard', 'Clipboard', Clipboard, '@clipboard', 'Inserts the text currently on your clipboard.', 'Reads your clipboard. The browser may ask again on first use.'],
  ['prompt_chip', 'Quick prompt', CornerDownLeft, 'prompt_chip', 'Adds one or more clickable follow-up buttons below the reply. Offer at least one whenever the answer opens a next step or invites exploration; show several side by side for different directions. Omit for simple acknowledgements. Never mention the buttons in the reply text.', 'Creates one-click follow-up buttons.'],
  ['inline_poll', 'Inline poll', ListChecks, 'inline_poll', 'Asks a short survey-style question card below the reply to learn the user\'s environment or intent. Supports choice, slider, text and number questions. Any choice option can set fillBlank:true to attach a typeable answer field (usually for "Other"); the model chooses which options get one. Prefer choices and sliders over typed text. Never mention the card in the reply text.', 'Creates an interactive multi-question card.'],
  ['graph', 'Graphs and charts', LineChart, '@graph(equations, series, points, shapes)', 'Plots functions, implicit equations, inequalities, data series, points and geometry beside the reply, themed to the app with export and zoom.', 'Renders the graph locally in this browser. Nothing about the plot leaves the device.'],
  ['show_artifact', 'Interactive artifact', Layers, 'show_artifact({ title, html })', 'Renders a compact, sandboxed interactive HTML artifact inside the reply using app-owned native styling. The model writes semantic markup only, with no custom colors or styles.', 'Runs local HTML and JavaScript in a sandboxed frame with no network access or same-origin privileges.'],
  ['location', 'Location', MapPin, '@location', 'Inserts your approximate coordinates.', 'Reads your browser position after asking permission, with a coarse IP-based estimate when the browser location service fails. The coordinates are sent to the selected model.'],
  ['navigate', 'App links', Link, '@navigate(destination)', 'Provides a direct link to a page or setting in this app.', 'Returns links to built-in pages and settings.'],
  ['count', 'Text counts', Type, '@count(text)', 'Counts characters, words and lines in the supplied text.', 'Processes the supplied text locally.'],
  ['json', 'Format JSON', ScrollText, '@json({"ok":true})', 'Validates and pretty-prints JSON locally.', 'Processes the supplied text locally.'],
  ['base64', 'Base64 encode', Fingerprint, '@base64(text)', 'Encodes text as Base64 locally.', 'Processes the supplied text locally.'],
  ['uuid', 'UUID', Fingerprint, '@uuid', 'Inserts a fresh random UUID.', 'Uses the browser random generator. Needs a secure context (https or localhost).'],
  ['random', 'Random number', Dices, '@random(1,100)', 'Inserts a random whole number in a range.', 'Uses the browser random generator.'],
  ['hash', 'SHA-256 hash', Hash, '@hash(text)', 'Inserts the SHA-256 hash of the text you give it.', 'Hashes locally. Needs a secure context (https or localhost).'],
  ['create_skill', 'Save skills', Sparkles, 'create_skill(name, description, instructions)', 'Lets the model save a reusable workflow as a skill when you ask it to, so later chats can load it from the skills catalog. Off by default: its schema rides on every request.', 'Saves a skill under Settings → Skills in this browser. Only offered while the Skills feature is on.'],
]

/** Tools in display order: enabled tools first, each group still sorted by
 *  relevance. `memory` is left out because it lives in Settings → Memory. */
export const orderTools = (enabled: Record<string, boolean> = {}, skip: string[] = ['memory']) =>
  TOOLS
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => !skip.includes(t[0]))
    .sort((a, b) => (enabled[a.t[0]] ? 0 : 1) - (enabled[b.t[0]] ? 0 : 1) || a.i - b.i)
    .map(({ t }) => t)

export const WIDGETS: [string, string, typeof Clock, string][] = [
  ['eps', 'Endpoint status', Activity, 'Enabled state of every endpoint at a glance.'],
  ['usage', 'Usage', Layers, 'Successes and failures per endpoint from saved chats.'],
  ['pad', 'Scratchpad', StickyNote, 'A persistent note area next to the chat.'],
  ['snips', 'Snippets', Bookmark, 'Saved text you can insert into the composer.'],
  ['cost', 'Cost estimate', Coins, 'Estimated spend from your all-time token totals and the prices you enter.'],
  ['last', 'Last reply', Timer, 'Process and latency of the latest reply.'],
  ['prompts', 'Prompt picker', ScrollText, 'One-click system prompt override from the side panel.'],
  ['keys', 'Shortcut cheat sheet', Keyboard, 'Your current key bindings.'],
  ['draft', 'Draft counter', Type, 'Characters, words and estimated tokens in the message you are typing.'],
  ['todo', 'Checklist', ListChecks, 'A small persistent task list.'],
]

export const DEFAULT_TOOLS: Record<string, boolean> = { ask: true, search: false, fetch_page: true, calc: true, count: true, date: true, time: true, random: true, navigate: true, prompt_chip: true, inline_poll: true, graph: true, show_artifact: true, workspace_upsert: true, create_skill: false }
export const fmtDuration = (ms: number, unit: 'ms' | 's' | 'auto' = 'auto') => {
  if (unit === 'ms' || (unit === 'auto' && ms < 1000)) return `${Math.round(ms)} ms`
  return `${(ms / 1000).toFixed(unit === 's' ? 2 : 1)} s`
}

// [id, label, default combo]. Mod = Ctrl, or Cmd on macOS.
export const KEYS: [string, string, string][] = [
  ['palette', 'Command palette', 'Mod+K'],
  ['newChat', 'New chat', 'Mod+Shift+O'],
  ['sidebar', 'Toggle sidebar', 'Mod+B'],
  ['settings', 'Open or close settings', 'Mod+,'],
  ['focus', 'Focus the message box', 'Mod+/'],
  ['stop', 'Stop generating', 'Mod+.'],
  ['regen', 'Regenerate last reply', 'Alt+R'],
  ['widgets', 'Toggle widgets panel', 'Mod+J'],
  ['theme', 'Next theme', 'Alt+T'],
  ['export', 'Export chat as Markdown', 'Mod+Shift+E'],
  ['nextModel', 'Next model', 'Mod+Alt+ArrowDown'],
  ['prevModel', 'Previous model', 'Mod+Alt+ArrowUp'],
  ['nextPrompt', 'Next prompt', 'Mod+Alt+P'],
  ['tempChat', 'New temporary chat', 'Mod+Shift+T'],
]
