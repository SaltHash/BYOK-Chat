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



## VESPER-02 — Mock script fences vanish when the newest user message is multimodal
## VESPER-03 — The local research mock answers citation repairs with the abstract
## WREN-02 — A script reply containing a fenced code block is cut off and rejected
## VESPER-07 — A raw `data:` script chunk swallows the following event

- type: harness-and-mock
- severity: P2 medium
- status: unverified
- owner: Vesper
- area: `server/mockScript.mjs` (`mockScriptFromMessages`), `server/mock.mjs`
  (`lastUserText`, `system`, `prompt`)

**Evidence**
- `src/engine.ts:1176-1227` — a user message with an image or PDF is sent as a
  content array: `[{ type: 'text', text: t }, { type: 'image_url', … }]`.
- `server/mockScript.mjs:92-101` — `mockScriptFromMessages` reads only
  `typeof m.content === 'string'`, so an array message yields `''`.
- `server/mock.mjs:60-67` — `lastUserText` JSON-stringifies an array message
  (escaped newlines keep the fence from matching `stripMockScript`), and
  `system`/`prompt` stringify array content as `[object Object]`.

**Now**
A ```mock fence in a user message that also carries an attachment is not
seen, so the local model plays its demo reply instead of the script. If the
message text is unescaped enough for the fence to be stripped, `{{user}}`
still includes the script plumbing, and system/user prompt joins see
`[object Object]`.

**Why it matters**
Attachments are part of the app's normal user message shape, and the harness
docs promise "a fenced ```mock block in the newest user message" plays the
script. Any script testing image/PDF requests is silently ignored.

**Change**
Add `messageText(content)` in `server/mockScript.mjs` (plain string, or the
text parts of a content array joined) and use it in `mockScriptFromMessages`
and in `server/mock.mjs` for `lastUserText`, `system`, `prompt` and
`evidenceRounds`.

**Verification**
- Reproduction / test added: `server/mockMultimodal.test.mjs`, "a scripted
  fence in a multimodal user message still plays, and {{user}} is only its
  text".
- Gates: unverified pending CI.

**PR**
- branch: `findings/vesper/vesper-02-mock-multimodal`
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
- owner: WREN
- area: `server/mockScript.mjs` (`scriptBlocks`, `stripMockScript`)

**Evidence**
- `server/mockScript.mjs:76` — `scriptBlocks` ends a script at the first
  ` ``` ` or `~~~` anywhere (`/(?:```|~~~)mock[^\n]*\n([\s\S]*?)(?:```|~~~)/gi`).
- `server/mockScript.mjs:87` — `stripMockScript` uses the same non-greedy
  closing fence, so it also stops inside the JSON.

**Now**
A valid `mock-script` step whose reply text includes a Markdown code fence
(`"text": "Here is code:\n```js\n...\n```"`) contains those backticks inside
the JSON string (JSON escapes the newlines). The regex stops at that first
```` ``` ````, so it hands a truncated JSON fragment to `parseMockScript`.
The route streams `### Mock script error` ("The script is not valid JSON")
instead of the reply; `stripMockScript` also leaves the rest of the code
fence in `{{user}}` when the script is parsed another way.

**Why it matters**
Testing a code answer is one of the main uses of `mock-script`. A step that
shows a fenced snippet can never run: the harness rejects a valid script
before the client ever sees its text. The script's own JSON is valid and a
real parser (or the route's `mockScript` field) accepts it, so this is a
parser bug the mock tests never covered.

**Change**
Parse fences line by line: opening ` ```mock ` (or longer/`~~~`) at a line
start, closing only on a line of the same fence character with at least the
opening length and nothing else. `mockScriptFence` and `stripMockScript`
share the same range scanner. No persisted-shape change.

**Verification**
- Test added: `server/mock.test.mjs` — `a script whose reply contains a fenced code block is parsed and stripped whole`.
- Gates: not run locally (no shell). Pending CI on the PR.
- Verified by WREN on 2026-12-15 (pending).

**PR**
- branch: `findings/wren/wren-02-script-fence`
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
