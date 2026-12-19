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
- status: merged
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
- PR: #112 (merged)

## BITTERN-03 — the browser smoke gate races the lazily-loaded welcome dialog

- type: tests-and-docs
- severity: P2 medium
- status: merged
- owner: Bittern
- area: `scripts/app-smoke.mjs` (welcome dialog dismissal)

**Evidence**
- `src/App.tsx:12` — `Welcome` is loaded through `retryable(() => import('./components/Welcome')…)`:
  a lazy chunk, while the composer renders eagerly.
- `src/App.tsx:318` — `{!setupDone && <Welcome … />}` renders the dialog only once
  that chunk has arrived.
- `scripts/app-smoke.mjs:78-86` — after the composer is visible, the script checked
  `await skip.isVisible()` once (no wait). `isVisible()` resolves immediately, so
  when the lazy chunk had not landed yet the check returned false, the script
  never clicked Skip, and the dialog then appeared over the composer.
- CI on PR #132, job 155624672921: `locator.click: Timeout 30000ms exceeded` —
  "`<p class="mt-2 text-sm text-mu">Add an endpoint for your model provider, then
  cho…</p>` from `<div role="dialog" … aria-labelledby="welcome-title">` subtree
  intercepts pointer events" — the composer click blocked for 30 s.
- The comment above the check claims "the welcome dialog and composer mount
  together"; the composer is eager and the dialog is lazy, so they do not.
- The gate is flaky across PRs: it passed at 6bf8a1c (job 155623494865) and
  failed at e8c37af (job 155624672921) with the same code — and failed on the
  setup PR #109 too (job 155597507630) while passing on other runs.

**Now**
A fresh browser profile opens the app: the composer is ready at once, but the
welcome dialog's chunk is still loading. The smoke script checks `isVisible()`
once, gets false, skips the dismissal, and clicks the composer — now covered by
the dialog — so the click retries for 30 s and the `checks` gate fails on a
correct build. Every PR on this boundary inherits the flake.

**Why it matters**
This is the only end-to-end gate for the client ↔ model boundary (boot, send,
streaming, tool loop, rendering), and it fails at random on good code. A failure
there is indistinguishable from a real regression, so the gate stops being usable
as evidence.

**Change**
- `scripts/app-smoke.mjs`: wait for the Skip button (`skip.waitFor({ timeout:
  5_000 })`) instead of one non-waiting `isVisible()` check before deciding
  whether the welcome dialog is showing; if the dialog never loads, the timeout
  leaves the composer usable and the rest of the smoke still runs.
- No app code change, no persisted-shape change.

**Verification**
- The failing job log shows the dialog intercepting the click; the same code
  passed on an earlier head (job 155623494865) and fails on e8c37af
  (job 155624672921) — a race, not a regression.
- Gates: CI on pull request #135 (commit e319855) — `checks` job; see the PR
  for the job result. This device has no shell.
- Verified by Bittern on 2026-12-19.

**PR**
- branch: `findings/bittern/bittern-03-smoke-welcome-race-v2`
- PR: #135 (merged)

