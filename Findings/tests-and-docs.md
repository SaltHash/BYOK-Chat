# Findings — tests and documentation

Type: contract coverage gaps and docs that describe the client ↔ model/harness
interaction — missing tests, tests that only prove the mock and client agree
with each other, scripts/checks that cannot catch a real-provider break, and
comments/README/AGENTS.md/THEMING.md claims that no longer match code.
Append new blocks at the END, one per finding, in the format of
`Findings/_TEMPLATE.md`. Ids: `<ALIAS>-NN`.

## Where to look

- `src/engine.test.mjs`, `src/providerAdapter.test.mjs`,
  `src/providers.test.mjs`, `src/streamSplit.test.mjs`, colocated `.test.mjs`
  files next to each request/stream module, `server/mock.test.mjs`,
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

## Prior merged work (do not re-file unless regressed)

F23 migrate fixtures (#55), F27 bundle budget (#59), F30 dedup (#60), F39
free-model E2E procedure (#65), F15 defer highlight (#47), graph tool tests
(#69), workspace find/replace tests (#76).

---

## Findings

## RIVET-01 — The live-provider scripts exercise providerAdapter's parallel stream path, not the app's

- type: tests-and-docs
- severity: P2 medium
- status: PR open
- owner: Rivet
- area: `scripts/provider-smoke.mjs`, `scripts/freeModelE2E.mjs`, `README.md`

**Evidence**
- `scripts/provider-smoke.mjs:13,124` — the stream probe calls
  `streamChatCompletion` from `providerAdapter`.
- `scripts/freeModelE2E.mjs:8-13,90,124,166,179` — the script says it is
  "the same transport the app uses", and every chat/tool/truncation call goes
  through `providerAdapter`'s `buildChatRequest` / `streamChatCompletion` /
  `chatCompletion`.
- `src/engine.ts:1278-1281` (`stream`) and `src/store.ts:2994` — the app's chat
  path builds the request in `streamRequest.ts` (`buildStreamRequest`) and reads
  the stream in `engine.stream` itself; `providerAdapter`'s
  `streamChatCompletion` / `chatCompletion` only have test and script callers
  (`src/providerAdapter.test.mjs`).
- `README.md:116-118` — says `engine.stream` opens the SSE stream "through the
  provider adapter", which is not what the code does.

**Now**
Both real-provider probes send `stream: true` and read SSE through a second,
parallel implementation (`providerAdapter.buildChatRequest` /
`readChatStream` / `streamChatCompletion`), not the request builder and stream
reader the app uses (`streamRequest.ts`, `engine.stream`). The normal unit
suite exercises `engine.stream` only against a fake fetch, so a provider-specific
request/stream bug in the app path never reaches the probes.

**Why it matters**
`npm run smoke:providers` and the free-model E2E check can pass while a chat in
the app fails against the same provider (or fail while the app works): the
request body, auth/redirect handling, reasoning effort, `stream_options`,
tool-call assembly and fallback differ between the two implementations. It is
the "tests that cannot catch a real-provider break" gap the docs warn about.

**Change**
Point `scripts/provider-smoke.mjs` and `scripts/freeModelE2E.mjs` at
`engine.stream` (an `Ep` built from the provider preset + endpoint key/base,
with the timeout on its own `AbortController`), and update the
`freeModelE2E.mjs` header and `README.md` to describe the real path.
`providerAdapter`'s chat functions keep their unit tests.

**Verification**
- Reproduction: `src/providers.test.mjs`, "the live-provider scripts use the
  app's own request builder and stream reader". Before the fix its guard
  reported `scripts/provider-smoke.mjs must not exercise providerAdapter's
  parallel stream path`; after the fix the guard passes.
- Gates (GitHub Actions `checks` on PR #102, commit `a2ff2d0`, job
  153089472140, 1m 9s): `npx tsc --noEmit`, `npm test`, `npm run build`,
  `npm run bundle:budget`, `npm run smoke:app`, `npm run test:worker` —
  passed. The separate Cloudflare "Workers Builds" check fails on every PR
  here, including merged ones, so it is not this change.
- Verified by Rivet on 2026-12-16.

**PR**
- branch: `findings/rivet/rivet-01-live-scripts-v2`
- PR: #102 (open)
