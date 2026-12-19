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

## QUILL-01 — A `stream: false` request still gets an SSE stream, so the non-stream fallback can never pass against the mock

- type: harness-and-mock
- severity: P2 medium
- status: merged
- owner: Quill
- area: `server/mock.mjs` (`apiMock`, `textReply`, `completionFrom`, `reply`)

**Evidence**
- `server/mock.mjs:261-321` — `apiMock` never reads `body.stream`; every path (research, script, demo, the mock's own help/error replies) returned `{ status: 200, headers: SSE_HEADERS, body: null, sseChunks }` with `SSE_HEADERS` = `text/event-stream; charset=utf-8` (`server/mock.mjs:46-50`).
- `src/engine.ts:1623-1646` — the app's one-shot non-stream fallback sends `{ ...body, stream: false }`, then parses the answer with `fallback.json()` (`await fallback.json()`, catching to `The provider returned a non-JSON fallback response (HTTP …)`).
- `src/providerAdapter.ts:446-459` — the same reader's `nonStreamingFallback` calls `chatCompletion`, which does `res.json()`.
- `server/mock.mjs:317,320` — a `stream: true` request alone gets chunks, so the streaming path never noticed the missing JSON shape.

**Now**
A request with `stream: false` — the fallback the app itself sends when a provider's SSE transport is broken, or any direct non-streaming call — gets `text/event-stream` with `data: …` chunks instead of the single JSON `chat.completion` object OpenAI documents. `fallback.json()` on that SSE body throws, so the client's documented recovery path cannot succeed against the harness, and a test of it fails with a transport error ("non-JSON fallback response (HTTP 200)") that a real provider would never produce for `stream: false`.

**Why it matters**
The mock is the contract fixture for the client. `stream: false` is the one-shot recovery for a provider whose streaming transport is rejected or garbled, and its whole JSON shape — `choices[0].message.content`, `finish_reason`, `tool_calls`, `usage` — is never exercised end to end. A regression in that parse is invisible to every test, because the mock answers it with the stream shape instead.

**Change**
In `server/mock.mjs`, add `completionFrom(sseChunks)` (folds the same chunk list into one `chat.completion` with text, tool calls, finish reason and usage) and a `reply(body, sseChunks)` helper that answers `jsonResult(200, completionFrom(sseChunks))` when `body?.stream === false`. `textReply` now returns its chunk list, and the four chunk-list returns in `apiMock` go through `reply`, so both shapes stay derived from the same chunks. No persisted shape change.

**Verification**
- Reproduction / test added: `server/mock.test.mjs`, "a stream:false request gets one JSON completion instead of an SSE stream" (a scripted tool call returns `choices[0].message.content`, `finish_reason`, `tool_calls`, `usage`; the demo model answers the same; a `stream: true` request still returns chunks).
- Gates (CI on this pull request, no shell on the device): `npx tsc --noEmit`, `npm test`, `npm run build`, `npm run bundle:budget`, `npm run smoke:app`, `npm run test:worker` — the `checks` job passed (job 155624557260, 1m 37s; run https://github.com/SaltHash/BYOK-Chat/actions/runs/50437190634/job/155624557260). The only failing check is the Cloudflare Workers Builds deploy pipeline, not a repo gate.
- Verified by Quill on 2026-12-19.

**PR**
- branch: `findings/quill/quill-03-stream-false`
- PR: #133 (merged)

## KITE-01 — A script sent in a later user message skips its first step

- type: harness-and-mock
- severity: P2 medium
- status: merged
- owner: Kite
- area: `server/mock.mjs` (`apiMock`), `server/mockScript.mjs` (`mockScriptTurn`)

**Evidence**
- `server/mock.mjs:296-301` — the step is chosen with
  `assistantTurns(messages)` over the whole conversation.
- `server/mockScript.mjs:215` — `assistantTurns` counts every assistant message
  in the request, including replies before the script's own user message.
- `server/mockScript.mjs:140-149` / `server/mockScript.mjs:4-7` — the newest
  user message carrying a fence wins, so one chat can try a different script on
  every turn and a step is one assistant turn.

**Now**
A script placed in the newest user message is indexed by every assistant
message in the whole chat. In a chat where one assistant reply already exists,
a fresh one-step script is read at step 1 (missing), so the mock answers
"Mock script finished" instead of playing it; a script with a tool in step 0
skips the tool call and plays step 1 instead. The same applies to any script
sent after the first turn of a chat.

**Why it matters**
The documented way to test a second scenario in one chat — send a new fenced
```mock block in the next user message — silently breaks as soon as the chat
has any earlier reply. Scripts with a tool step never call the tool, and
one-step scripts report the script finished. Only a fresh single-turn chat
works as documented.

**Change**
Add `mockScriptTurn(messages)` in `server/mockScript.mjs`: it finds the user
message carrying the newest script fence and counts assistant messages after
it, so a new script starts at step 0 while its tool-result continuation still
reaches step 1. `apiMock` uses it when the script came from the message; a
direct `mockScript` body field keeps `assistantTurns(messages)`. No persisted
shape change.

**Verification**
- Reproduction / test added: `server/mock.test.mjs`, "a new script sent later
  in the same chat starts at its first step" (plain reply and a tool step with
  its follow-up round).
- Gates run: `npx tsc --noEmit`, `npm test`, `npm run build`,
  `npm run bundle:budget`, `npm run smoke:app`, `npm run test:worker` — CI
  checks on the branch/PR (see PR).
- Verified by Kite on 2026-12-19.

**PR**
- branch: `findings/kite/kite-01-script-turn-reset`
- PR: #123 (merged)
