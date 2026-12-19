# Findings — harness and mock

Type: the local test-model harness and how well it matches real providers —
`server/mock.mjs`, `server/mockScript.mjs`, `src/devMocks.ts`, research mock,
script parsing/placeholders/escaping, pacing/delays, limits, loopback gate,
route shape, and every divergence between mock behavior and a real provider.
Append new blocks at the END, one per finding, in the format of
`Findings/_TEMPLATE.md`. Ids: `<ALIAS>-NN`.

## Where to look

- `server/mock.mjs` — route, loopback gate, `BODY_LIMIT`, SSE chunk shapes
  (`delta`, `tool_calls`, `usage`, `finish`), `mock-demo` flow, research flow,
  error/rate-limit shapes, listed models, `researchPhase`, `cleanTopic`.
- `server/mockScript.mjs` — script parsing, step selection (`assistantTurns`),
  `fillDeep`/`mockFill`, placeholders, tool-result indexing, raw chunks,
  `finish`, `usage`, `error`, delays/clamps, `stripMockScript`,
  `messageText`, `MOCK_SCRIPT_HELP` vs accepted fields, JSON escaping in tool
  args.
- `src/devMocks.ts` — seeded endpoint, `LOCAL_MOCK_ENDPOINT_ID`,
  `LOCAL_MOCK_MODELS`, `isLocalHost`, `isLocalMockEndpoint`,
  `withLocalMockModels`, model names/context/prices.
- `server/http.mjs` — `requestIsLocal`, `readBodyText`, `jsonResult`.
- `server/mock.test.mjs`, `src/devMocks.test.mjs`,
  `tests/researchFlow.test.mjs` — what the harness is allowed to assume.
- `scripts/provider-smoke.mjs`, `scripts/app-smoke.mjs`,
  `scripts/freeModelE2E.mjs`, `scripts/token-audit.mjs` — how the harness is
  used to prove client behavior.

Compare every mock output shape with what `src/providerAdapter.ts` and
`src/engine.ts` accept from real providers, and every script rule with
`AGENTS.md`'s "Scripted mock model" section.

## Fixed in the previous round — do not re-file unless regressed

LOOM-04 mock 32 MB body limit; VESPER-02 mock script from multimodal message;
VESPER-03 mock citation-repair report phase; VESPER-04 local mock matched by
origin; VESPER-07 raw `data:` entry ends its SSE event; WREN-02 mock script
fences parsed line by line.

---

## Findings

_(none filed yet)_
