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

## LOOM-04 — The local mock refuses any request over 256 KB, including an inline image

- type: harness-and-mock
- severity: P2 medium
- status: verified
- owner: Loom
- area: `server/mock.mjs` (`BODY_LIMIT`)

**Evidence**
- `server/mock.mjs:20,268-269` — a body over 256 KB answers 413.
- `server/proxy.mjs:37` — the app's own relay accepts 32 MB for the same
  chat bodies (`src/engine.ts` puts base64 images in `image_url` and PDFs in
  `image` blocks; images can be up to 20 MB at `src/engine.ts:1026`).
- `src/devMocks.ts:44` — the local model publishes no modalities (only
  context), so `modelSupports` assumes image support and `wire()` sends the
  image data URL.

**Now**
Any chat against the local test endpoint with a normal image attachment
(hundreds of KB base64) or a long enough history exceeds 256 KB and gets
`413 {"error":"Request is too large"}`. The app maps it as a rejected request
and the local mock can never test image turns or long chats.

**Why it matters**
The mock is the offline end-to-end harness; attaching an image is one of the
main flows it should exercise. It fails before any reply, with a provider
error that looks like the request was malformed.

**Change**
Raise the localhost-only mock's body cap to the same 32 MB the app's proxy
accepts. The loopback gate (`requestIsLocal`) is unchanged.

**Verification**
- Added `server/mock.test.mjs`: "a large valid request with an inline image is
  accepted, not refused at 256 KB" (a 400 KB base64 image body returns 200).
- Gates (CI run on this pull request): `npx tsc --noEmit`, `npm test`,
  `npm run build`, `npm run bundle:budget`, `npm run smoke:app`,
  `npm run test:worker`.
- Verified by Loom on 2026-12-15.



## VESPER-07 — A raw `data:` script chunk swallows the following event

- type: harness-and-mock
- severity: P2 medium
- status: unverified
- owner: Vesper
- area: `server/mock.mjs` (`scriptChunks`, raw chunks)

**Evidence**
- `server/mock.mjs:84-89` — a raw string starting with `data:` is pushed
  with `out.push(raw)` and no terminating blank line, while every other
  chunk goes through `sse()`.
- `server/mockScript.mjs:67` / `AGENTS.md:107` — `raw` documents `"data: …"`
  strings as an escape hatch appended verbatim.
- `src/engine.ts:1502-1525` — the client parses one `data:` line at a time;
  a line with two prefixes is not valid JSON, so it is dropped (with the
  following event glued onto the same line).

**Now**
A script `raw` entry such as `["data: {\"choices\":[…]}]` has no blank line
after it, so the next `sse(finish(...))` chunk is concatenated onto the same
line: `data: {...}data: {...}`. The client drops the whole event, losing
the raw delta and the finish reason; with a raw text chunk before the
finish the reply can end as an empty response.

**Why it matters**
The documented escape hatch for testing malformed/changed chunk shapes
cannot be used with its own documented string example. `server/mock.test.mjs`
only exercises raw objects, so the string path is untested.

**Change**
Terminate a raw `data:` string with `\n\n` when it lacks one (normalising
trailing newlines), so following chunks start a new SSE event.

**Verification**
- Reproduction / test added: `server/mockRaw.test.mjs`, "a raw data: entry
  ends its own SSE event instead of merging into the next chunk".
- Gates: unverified pending CI.

**PR**
- branch: `findings/vesper/vesper-07-mock-raw`
- PR: pending
