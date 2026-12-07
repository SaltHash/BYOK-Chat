# BYOK Chat: agent notes

Local-first AI chat client for user-supplied model endpoints. React 18 + Vite +
TypeScript (`strict`) frontend, a Zustand store, and Tailwind v4 tokens. An
optional Node (`server.mjs`) or Cloudflare Worker (`worker/index.mjs`) backend
serves `/api/*` (search, page reader, sharing, encrypted sync, CORS relay); the
built frontend in `dist/` is served as static assets.

## Commands

- `npm run dev`: Vite plus the Node API, both loading the gitignored `.env`.
- `npm run build`, `npm start`: production frontend, then the Node host.
- `npm test`: `node --test` with `tests/register-loader.mjs` (TypeScript loader),
  covering colocated `*.test.mjs`, `server/`, `tests/` and the Worker.
- `npm run test:worker`: Worker routing smoke test.
- `npx tsc --noEmit`: type check (there is no script for it).
- `npm run deploy`: build and deploy to Cloudflare.

## Layout

- `src/*.ts`: one module per concern, nearly every one with a colocated
  `.test.mjs`. Prefer extending an existing module over adding a parallel one.
- `src/store.ts`: the single Zustand store and chat/tool orchestration;
  persisted to `localStorage` under `byok.v1`.
- `src/engine.ts`: provider streaming, the tool loop, and the session cache.
- `src/components/`: UI. `src/storage/`: IndexedDB/OPFS durable data, sync and
  coalesced persistence.
- `server/*.mjs`: route modules shared by `server.mjs` and the Worker. Change
  behaviour in the shared module, never fork the two hosts.
- `worker/index.mjs`: Workers entry, `/api` first and then `ASSETS`.
- `index.html`: pre-paint theme script; keep its palette keys in step with
  `THEME_COLOR_KEYS`.
- `tests/`, `scripts/`: integration and smoke tests.

## Conventions that bite

- Themes exist twice: `[data-theme=<family>][data-mode=<light|dark>]` blocks in
  `src/index.css` (runtime) and `THEME_COLORS` in `src/store.ts` (pickers,
  swatches, seeds). There are four families × two modes; Twilight + System is
  the default. Keep every token identical across the two files.
  `src/contrast.test.mjs` enforces text, muted, accent, focus, border-strong,
  status and syntax contrast, CSS/store palette sync, and the surface ladder.
- Fonts belong to the family, not the mode: `--font-display`, `--font-body`,
  `--font-mono` come from the family block and are saved with custom presets.
  Font files are self-hosted in `public/fonts`; never add a Google Fonts fetch.
- Built-in light palettes mirror the shipped scales: `--side` tints below
  `--bg`, panels lift toward white, and raised sits just below the panel. Dark
  palettes climb from `--bg` through sidebar and panels. Custom palettes come
  from `customPalette()` in `src/theme.ts`, where 50% is the balanced anchor and
  the generated ladder is calibrated to the shipped scale shape. Keep the
  sidebar-to-canvas step the smallest: the sidebar should read as the same room
  as the conversation.
- Colours only through theme tokens (including SVG and charts). No colour
  literals in components; `src/colorTokens.test.mjs` enforces it. Layering,
  accent/status roles and type rules are in `THEMING.md`.
- Style presets change radii and shadows only.
- Settings live in `localStorage`; chats, workspaces and blobs live in
  `src/storage/durable.ts` (IndexedDB, with OPFS and in-memory fallbacks).
  Bump `STORE_VERSION` in `src/persistence.ts` when the persisted shape changes.
- Model and search keys stay in the browser. The server must never store model
  credentials or chat content; sync only sees an encrypted envelope.
- Node tests run without a browser, so storage and DOM access needs the same
  fallbacks the existing modules already use.

## Scripted mock model

`server/mock.mjs` serves a localhost-only OpenAI-shaped stream at
`/api/mock/chat/completions` (listed at `/api/mock/models`). It needs no key,
provider or network, and offers two models:

- `mock-demo` streams text, calls two real local tools in the middle of the
  reply, then summarises their results. It only calls tools the request offered
  (`calc`, `count`, `date`, `time`, `json`, `base64`), never web search, so it
  needs no search key.
- `mock-script` plays a script you send. Deep research is built in for both
  models (see below), because its plan call happens before any chat turn and so
  cannot carry a script.

**Sending a script.** Put a fenced ```mock block holding JSON in the newest user
message. The fence is stripped from `{{user}}`; only the newest message is read,
so a later message replaces the script without editing history. A test or script
that calls the route directly can send the same object as a `mockScript` field.

```mock
{
  "steps": [
    { "reasoning": "Find sources for {{user}}.", "text": "Searching…", "chunkDelay": 18,
      "tools": [{ "name": "search", "args": { "query": "{{user}}", "count": 3 }, "delay": 800 }] },
    { "text": "## Found\n\n{{tool_result:search}}" }
  ]
}
```

**How steps are chosen.** One step is one assistant turn, and the turn is the
number of `assistant` messages already in the conversation: the first call runs
step 0, the call that follows its tool results runs step 1, and a retried turn
replays the same step because the history is resent. `"loop": true` cycles the
steps; a script that runs out replies with a note saying so. A missing or
malformed script streams the schema help, so nothing has to be looked up
elsewhere.

**Fields** (all optional; a step needs text, reasoning, a tool or an error):
`text`, `reasoning`, `tool` (one call: `"tool": "search"` plus `"args"`),
`tools` (several `{ name, args, delay, id }`), `delay` before the step,
`chunkDelay` between text chunks, `finish: "length"` for a cut-off reply,
`usage: { in, out }`, `error: { status, message }` to fail the request, and
`raw` (chunk objects or `data: …` strings appended verbatim).

**Placeholders** are filled from the request: `{{user}}`, `{{system}}`,
`{{tools}}` (the tools offered on this call), `{{turn}}`, `{{model}}`,
`{{steps}}`, `{{tool_result}}` and `{{tool_result:<tool name>}}`. Unknown
placeholders stay visible, and a placeholder inside tool arguments is escaped so
the arguments stay valid JSON.

**Nothing knows a tool by name.** A script calls whatever tool exists now or
later; the app executes it for real and returns the result, so adding a tool
needs no change to the mock. Deep research is the one exception: the mock
recognises its prompts and answers the plan (parseable plan JSON), the search
rounds (a `search` call until two searches returned evidence), the abstract and
the cited report. A script is ignored on those requests.

**Pacing** only shows with Settings → Chats → reply fade-in above 0. Entries are
clamped to 60 s each (5 s between text chunks), so a script cannot hang a reply.

**Checks:** `server/mock.test.mjs` (parser, route, demo model, research phases),
`src/devMocks.test.mjs` (the seeded model list) and the local-mock test in
`tests/researchFlow.test.mjs`, which runs a whole deep-research run through the
store against `apiMock` with no provider.

## Scratch files

- `agents_storage/screenshots/`: ignored by git. Never commit captures.
- `CODEBASE_AUDIT.md`, `FEATURE_AUDIT.md` and `FEATURE_BACKLOG.md` at the root:
  tracked. Put notes meant to survive a clone in tracked paths.
