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

_(none filed yet)_
