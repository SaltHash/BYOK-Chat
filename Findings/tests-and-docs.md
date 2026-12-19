# Findings — tests and documentation

Type: contract coverage gaps and docs that describe the client ↔ model/harness
interaction — missing tests, tests that only prove the mock and client agree
with each other while a real provider would break, scripts/checks that cannot
catch a real-provider break, and comments/README/`AGENTS.md` claims that no
longer match code. Append new blocks at the END, one per finding, in the format
of `Findings/_TEMPLATE.md`. Ids: `<ALIAS>-NN`.

## Where to look

- `src/engine.test.mjs`, `src/providerAdapter.test.mjs`,
  `src/providers.test.mjs`, `src/streamRequest.test.mjs`,
  `src/streamSplit.test.mjs`, colocated `.test.mjs` files next to each
  request/stream module, `server/mock.test.mjs`,
  `tests/researchFlow.test.mjs`, `tests/worker/worker.test.mjs`.
- `scripts/provider-smoke.mjs`, `scripts/freeModelE2E.mjs`,
  `scripts/app-smoke.mjs`, `scripts/token-audit.mjs`,
  `scripts/bundleBudget.mjs`, `scripts/worker-smoke.mjs`.
- `AGENTS.md` (especially "Scripted mock model", "Checks", "Conventions that
  bite"), `README.md`, comments at the top of `server/mock.mjs`,
  `server/mockScript.mjs`, `src/engine.ts`, `src/streamRequest.ts`,
  `src/providerAdapter.ts`.
- `.github/workflows/ci.yml` — what is actually gated.

Check whether a test asserts an assumption only the mock makes (e.g. a stream
shape, finish reason, placeholder or error text), so tests can stay green
while a real provider breaks the client.

## Fixed in the previous round — do not re-file unless regressed

RIVET-01 live-provider scripts use the app path; older F23, F27, F30, F39,
F15, graph tests, workspace find/replace tests.

---

## Findings

## KESTREL-01 — Delete the production-dead parallel OpenAI stream path and its self-agreeing tests

- type: tests-and-docs.md
- severity: P2 medium
- status: verified
- owner: Kestrel
- area: `src/providerAdapter.ts` (request/stream half) + `src/providerAdapter.test.mjs`

**Evidence**
- `src/providerAdapter.ts` (before the fix, the "SSE parsing" and "Request construction" sections) — `buildChatRequest`, `chatCompletion`, `streamChatCompletion`, `readChatStream`, `createSseParser`, `parseSseData`, `paramAllowed`, `contentText`, `usageNumbers`, plus the `ChatMessage` / `ChatRequestOptions` / `BuiltChatRequest` / `StreamedChat` / `SseEvent` / `SseParseResult` types.
- Project-wide search for those names: the only importers were `src/providerAdapter.test.mjs` and a negative assertion in `src/providers.test.mjs`. Nothing in `src/`, `server/`, `scripts/` or `worker/` calls them (`scripts/provider-smoke.mjs` and `scripts/freeModelE2E.mjs` import only `PROVIDERS`, and `src/providers.test.mjs` even *asserts* the scripts must not use this path).
- The real path is `src/streamRequest.ts` `buildStreamRequest` + `src/engine.ts` `stream()`.

**Now**
`src/providerAdapter.ts` carries a second, parallel implementation of exactly the boundary this review is about: a request builder and an SSE stream reader for OpenAI-compatible providers. Its only callers are its own tests, so the suite proves the dead path agrees with itself while the live path is tested separately. The two implementations had already drifted: the dead one sends plain `max_tokens` with no `usesMaxCompletionTokens` rule, never sends `stream_options.include_usage` or OpenRouter's `usage.include`/provider pin/`:nitro`/`:floor` tier suffix, and never applies Anthropic `cache_control` — so a regression reintroducing any of that into the live path would leave the parallel tests green.

**Why it matters**
~230 lines of dead production code on the boot graph (`engine.ts` imports the module), plus tests whose only effect is to keep that drift invisible. AGENTS.md says to delete dead exports rather than leave shims behind; `providers.test.mjs` already documents the trap ("a script that uses them can stay green while the real path is broken").

**Change**
- `src/providerAdapter.ts`: remove the request/stream half and its types/helpers; keep the exports still used by the app (registry re-exports, error mapping, discovery, CORS probe). Net about −230 lines.
- `src/providerAdapter.test.mjs`: drop the four tests that only exercised the removed path; move the Portkey URL and Cloudflare account/gateway wire assertions onto `buildStreamRequest` so that coverage lives on the real path.
- No persisted-shape impact; no runtime behavior change (nothing called these).

**Verification**
- Reproduction: the dead exports resolved only from tests (`grep` across the repo); a `tsc --noEmit` pass after removal proves no live import existed.
- Gates: no local shell on this device — the branch is pushed and the full CI gate (`tsc`, `npm test`, build, bundle budget, smoke, worker) is read from GitHub Actions on the PR head; all green.
- Verified by Kestrel on 2026-12-18.

**PR**
- branch: `findings/kestrel/kestrel-01-dead-stream-path`
- PR: #111 (open)

