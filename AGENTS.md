# BYOK Chat — Agent Guide

Local-first AI chat client for user-supplied model endpoints. React 18 + Vite +
TypeScript (`strict`), a single Zustand store (`src/store.ts`), and Tailwind v4
theme tokens. An optional Node (`server.mjs`) or Cloudflare Worker
(`worker/index.mjs`) backend serves `/api/*` (search, page reader, sharing,
encrypted sync, CORS relay) and static assets from `dist/`.

## Commands & Verification

Run the cheapest relevant check during edits; before finishing any meaningful
change, verify the full gate:

```bash
npx tsc --noEmit && npm test && npm run test:worker && npm run build && npm run bundle:budget
```

- `npm run dev`: Vite + Node API, both loading gitignored `.env`.
- `npm run build` / `npm start`: production build, then Node host.
- `npm test`: `node --test` via `tests/register-loader.mjs` (TS loader),
  covering colocated `src/*.test.mjs`, `server/*.test.mjs`, `tests/`, and Worker.
- `npm run test:worker`: Cloudflare Worker routing and security smoke checks.
- `npm run bundle:budget`: enforces gzip ceilings for entry JS, total JS, and CSS.
- `npm run deploy`: build and deploy to Cloudflare.

## Architecture & Layout

- `src/*.ts`: one module per concern with a colocated `.test.mjs`. Extend an
  existing module rather than adding a parallel one.
- `src/store.ts`: single Zustand store and chat/tool orchestration, persisted to
  `localStorage` (`byok.v1`). Heavy data (chats, workspaces, blobs) lives in
  `src/storage/durable.ts` (IndexedDB, with OPFS and in-memory fallbacks).
- `src/engine.ts` & `src/streamRequest.ts`: provider wire framing, streaming,
  tool loop, and session cache.
- `src/components/`: UI. Keep pure logic out of React components so it stays
  unit-testable in Node without a DOM.
- `server/*.mjs`: route modules shared by `server.mjs` and `worker/index.mjs`.
  **Never fork behavior between the two hosts**—put shared logic in `server/*.mjs`.
- `index.html`: pre-paint theme script; keep its palette keys in lockstep with
  `THEME_COLOR_KEYS`.

## Keeping It Fast & Lightweight

### Bundle discipline (`npm run bundle:budget`)
- Keep heavy optional modules off the boot graph (`main.tsx`, `App.tsx`,
  `store.ts`, `engine.ts`, `Chat.tsx`, `Composer.tsx`, `replyLayout.ts`).
  Load `src/docs.ts` (`fflate`), `src/graph.ts`, `src/settingsCatalog.ts`,
  `src/storage/backupCrypto.ts`, `src/storage/syncRuntime.ts`, and secondary
  views (`Settings`, `UsageStats`, `Workspace`, `TokenBreakdown`, `Welcome`)
  via dynamic `import()` / `React.lazy`.
- If boot code only needs constants, defaults, or types from a heavy module,
  extract a tiny pure module (see `src/docsPrefs.ts`) instead of statically
  importing the heavy one.
- Keep `@source not "**/*.test.*";` in `src/index.css` so Tailwind v4 never
  scans test fixtures into production CSS.

### Runtime hot paths
- **Streaming**: coalesce token deltas with `createFrameThrottle` (`src/throttle.ts`)
  so the store updates at most once per animation frame. Always call `.flush()`
  before tool-round transitions and in a `finally` block so stopped or errored
  streams never lose buffered text or fire stale callbacks after exit.
- **Zustand selectors**: subscribe hot components (especially `Chat.tsx`) to the
  active chat and minimal scalar fields—never to the full `chats` array.
- **Local compute**: avoid quadratic loops in recall/dedup paths (`src/recall.ts`).
  Precompute term indices/document frequencies for BM25 and use single-pass `Set`
  tokenization with size-ratio pruning for pairwise similarity.

## Token Efficiency & Prompt Contracts

Every default turn sends system instructions, skill summaries, and tool schemas.
Keep fixed overhead low (`src/tokenBudget.test.mjs` enforces the ceiling):

- Write terse, non-repetitive copy in `GENERAL_PROMPT_TEXT` (`src/store.ts`),
  `TOOL_REGISTRY` (`src/engine.ts`), `BUILTIN_SKILLS` (`src/skills.ts`),
  `citations.ts`, and `research.ts`.
- Prefer `schemaInSkill` pointers over full schemas for tools whose manual lives
  in a skill; `toolsFor()` strips redundant `additionalProperties: false` on the
  wire.
- Keep Anthropic ephemeral prompt caching in `src/streamRequest.ts`
  (`cache_control: { type: 'ephemeral' }` on `body.system` text blocks and the
  last `body.tools` entry) without mutating the caller's tool array.
- **Contract phrases guarded by tests/mocks** — preserve these exact invariants
  when tightening prompts:
  - `src/engine.ts`: `"one file per call"` / `"one call per file"`, `"<skill>" skill with use_skill`
  - `src/citations.ts`: `"cite every factual claim from web evidence inline"`, `"do not put [S1] markers"`
  - `src/research.ts`: `"Now write the final report"` (matched by `server/mock.mjs`), `"write each search query"`, `"pick which result pages to read"`, `"do not count against your budget"`
  - `src/store.ts`: `"never as your default read"`

## Egress, Caching & Security

- **Static caching**: `/assets/*` and `/fonts/*` are immutable and served
  cache-first in `public/sw.js` (bump `CACHE` when shell caching changes) and
  with `public, max-age=31536000, immutable` in `server.mjs`.
- **API caching & compression**:
  - Public `GET /api/share/:id` emits a weak `ETag` and answers `304 Not Modified`
    on `If-None-Match`. Private shares must stay `private, no-store` with no `ETag`.
  - `server/api.mjs` maintains bounded in-memory TTL caches (`searchCache`,
    `extractCache`). Never cache error responses or caller-injected `fetchFn` calls.
  - `server.mjs` compresses JSON API responses `>= 1 KiB` with Brotli/Gzip and
    sets `Vary: accept-encoding`.
- **Privacy & sandboxing (non-negotiable)**:
  - Model, search, and reader keys stay in the browser; never log, echo, or store
    credentials or plaintext chats on the server.
  - Sync only accepts encrypted envelopes; artifacts stay sandboxed with
    `allow-scripts` only (never `allow-same-origin`).

## Theming, Persistence & Codebase Hygiene

- **Dual theme tables**: `[data-theme=<family>][data-mode=<light|dark>]` in
  `src/index.css` and `THEME_COLORS` in `src/store.ts` (4 families × 2 modes;
  Twilight + System default) must stay identical. `src/contrast.test.mjs` checks
  contrast, CSS/store sync, and the surface ladder.
- **Tokens & fonts**: no color literals in components (`src/colorTokens.test.mjs`
  enforces it); see `THEMING.md`. Fonts belong to the family and are self-hosted
  in `public/fonts`—never fetch Google Fonts. Style presets change radii/shadows only.
- **Persistence**: bump `STORE_VERSION` in `src/persistence.ts` with a migration
  whenever a persisted shape changes. Node tests run without a browser, so guard
  DOM/storage globals with the existing fallbacks.
- **Keep LOC lean**: delete dead exports, unreferenced files, and unused imports
  rather than leaving compatibility shims behind. Consolidate repeated helpers
  into shared pure modules; never golf away readability or strict types.
- **Lifecycle safety**: every async flow (streaming, tool approvals, abortable
  fetches, storage writes) must propagate `AbortSignal` and release timers/state
  in `finally`.

## Scripted Mock Model (`server/mock.mjs`)

Localhost-only OpenAI-shaped stream at `/api/mock/chat/completions` (listed at
`/api/mock/models`), needing no key or network:

- `mock-demo`: streams text, calls two offered local tools (`calc`, `count`,
  `date`, `time`, `json`, `base64`), then summarizes.
- `mock-script`: replays a JSON script in a fenced ```` ```mock ```` block in
  the newest user message (or direct `mockScript` field). Turn index = count of
  prior `assistant` messages; `"loop": true` cycles steps. Missing/invalid
  scripts stream schema help.
  - Step fields: `text`, `tool` + `args`, `tools` (`[{ name, args, delay, id }]`),
    `delay`, `chunkDelay` (clamped to 60 s / 5 s; visible when reply fade-in > 0),
    `finish: "length"`, `usage: { in, out }`, `error: { status, message }`, `raw`.
  - Placeholders: `{{user}}`, `{{system}}`, `{{tools}}`, `{{turn}}`, `{{model}}`,
    `{{steps}}`, `{{tool_result}}`, `{{tool_result:<name>}}`.
  - Deep research prompts are detected automatically for both models (plan JSON,
    two search rounds, abstract, cited report).
- Checks: `server/mock.test.mjs`, `src/devMocks.test.mjs`, and the end-to-end
  local mock run in `tests/researchFlow.test.mjs`.

## Scratch & Audit Files

- `agents_storage/screenshots/`: gitignored; never commit captures.
- `CODEBASE_AUDIT.md`, `FEATURE_AUDIT.md`, `FEATURE_BACKLOG.md`: tracked root
  notes for findings meant to survive a clone.
