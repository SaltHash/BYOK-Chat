# Findings — harness and mock

Type: the local test-model harness and how well it matches real providers —
`server/mock.mjs`, `server/mockScript.mjs`, `src/devMocks.ts`, research mock,
script parsing/placeholders/escaping, pacing/delays, limits, loopback gate,
route shape, and every divergence between mock behavior and a real provider.
Append new blocks at the END, one per finding, in the format of
`Findings/_TEMPLATE.md`. Ids: `<ALIAS>-NN`.

## Where to look

- `server/mock.mjs` — route, loopback gate, BODY_LIMIT, SSE chunk shapes
  (`delta`, `tool_calls`, `usage`, `finish`), `mock-demo` flow, research flow,
  error/rate-limit shapes, listed models.
- `server/mockScript.mjs` — script parsing, step selection (`assistantTurns`),
  `fillDeep`/`mockFill`, placeholders, tool-result indexing, raw chunks,
  `finish`, `usage`, `error`, delays/clamps, `stripMockScript`,
  `MOCK_SCRIPT_HELP` vs accepted fields, JSON escaping in tool args.
- `src/devMocks.ts` — seeded endpoint, `LOCAL_MOCK_ENDPOINT_ID`,
  `LOCAL_MOCK_MODELS`, `isLocalHost`, `isLocalMockEndpoint`,
  `withLocalMockModels`, model names/context/prices.
- `server/http.mjs` — `requestIsLocal`, `readBodyText`, `jsonResult`.
- `server/mock.test.mjs`, `src/devMocks.test.mjs`, `src/devMocks` tests,
  `tests/researchFlow.test.mjs` — what the harness is allowed to assume.
- `scripts/provider-smoke.mjs`, `scripts/app-smoke.mjs`,
  `scripts/freeModelE2E.mjs`, `scripts/token-audit.mjs` — how the harness is
  used to prove client behavior.

Compare every mock output shape with what `src/providerAdapter.ts` and
`src/engine.ts` accept from real providers, and every script rule with
`AGENTS.md`'s "Scripted mock model" section.

## Prior merged work (do not re-file unless regressed)

F1 loopback peer decided from the socket (#32), F11 open relay warning (#42),
F28 Worker static headers (#45), F34 server reader key (#29).
The mock/harness is the app's contract fixture — a finding here is usually a
script/parser bug, a loopback/exposure bug, or a place where the mock hides a
real client bug by accepting something no provider sends.

---

## Findings

## VESPER-03 — The local research mock answers citation repairs with the abstract

- type: harness-and-mock
- severity: P2 medium
- status: unverified
- owner: Vesper
- area: `server/mock.mjs` (`researchPhase`)

**Evidence**
- `server/mock.mjs:228-235` — `researchPhase` only treats "Now write the
  final report" and "write the report from the evidence" as the report phase.
- `src/research.ts:612-628` — `citationRepairAsk` and `citationUncitedAsk`
  begin "The report above …" and say "Rewrite the report in full"; neither
  matches the report regex.
- `src/store.ts:2528,2542` — both repair passes call `writeReport` with the
  research system prompt and one of those asks.

**Now**
With the local mock a citation repair request is classified as the search
phase, so the mock answers the short abstract (or a search tool call) instead
of a report. `writeReport` accepts that non-report text, then
`citationRepairAccepted` rejects it because it is not a report, and the
repair silently fails.

**Why it matters**
The harness's own deep-research flow documents "plan, search rounds, abstract
and cited report", and the repair passes are how a report with invented or
missing citations becomes correct. Against the local mock they can never
succeed, so `tests/researchFlow.test.mjs` only covers repairs with a fake
fetch and the mock contract hides the broken phase.

**Change**
In `researchPhase`, also match "Rewrite the report in full" as the report
phase.

**Verification**
- Reproduction / test added: `server/mockResearch.test.mjs`, "the mock
  answers the report and its citation repairs with a report, not the
  abstract".
- Gates: unverified pending CI.

**PR**
- branch: `findings/vesper/vesper-03-mock-research-repair`
- PR: pending
