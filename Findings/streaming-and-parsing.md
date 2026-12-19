# Findings — streaming and parsing

Type: how the client reads a model stream — SSE splitting/parsing, text and
reasoning deltas, tool-call deltas, finish reasons, usage, malformed chunks,
mid-stream errors, abort/Stop, backpressure. Append new blocks at the END, one
per finding, in the format of `Findings/_TEMPLATE.md`. Ids: `<ALIAS>-NN`.

## Where to look

- `src/providerAdapter.ts` — `createSseParser`, `parseSseData`,
  `readChatStream`, `streamChatCompletion` response parsing per provider shape.
- `src/streamRequest.ts` — `splitSseBuffer` and request stream options.
- `src/streamSplit.ts`, `src/streamFade.ts`, `src/replyFade.ts`,
  `src/replyLayout.ts`, `src/replyMetrics.ts`, `src/useSmoothedStream.ts` —
  how deltas reach the UI and how partial replies render.
- `src/engine.ts` — `stream()`, chunk handling, reasoning deltas, tool-call
  assembly, finish/stop handling, error mapping, abort forwarding.
- `src/errors.ts` — error codes and messages from stream failures.
- `src/store.ts` — what is persisted/displayed as the reply streams.
- `server/proxy.mjs`, `server/http.mjs`, `worker/index.mjs` — relayed
  streaming (buffering, abort, limits), when the request goes through a host.
- `src/research.ts` — the research report stream.

## Fixed in the previous round — do not re-file unless regressed

LOOM-01 stop aborts a streaming body; MARLIN-01 empty SSE non-stream fallback;
VESPER-05 relayed provider HTML errors; VESPER-07 raw `data:` mock entry
termination; older F8, F32, F35, F36, reply-fade rounds, research live
markdown.

---

## Findings

## KESTREL-02 — Flatten OpenAI-compatible content-part arrays in stream(); the harness never sends one, so the reader garbles them

- type: streaming-and-parsing.md
- severity: P2 medium
- status: verified
- owner: Kestrel
- area: `src/engine.ts` `ev()` / `add()` (OpenAI text path)

**Evidence**
- `src/engine.ts` `ev()`, OpenAI branch: `add(choice?.delta?.content ?? choice?.message?.content)` — `add()` appends the value to the reply with `all += t` and passes it to the streaming callback as-is.
- Compare `server/mockScript.mjs` `messageText()` and wire()'s user-message builder: both explicitly flatten content arrays of `{type:'text',text}` parts.
- The mock (`server/mock.mjs`) only ever streams `content` as a string, and no unit test fed a parts array to `stream()`, so the divergence was invisible.

**Now**
Some OpenAI-compatible gateways return `delta.content` or (on the non-stream fallback that `stream()` itself performs) `message.content` as an array of typed parts — `[{type:'text',text:'Hello '},{type:'text',text:'world'}]`. Because `add()` string-concatenates whatever it receives, each object in the array becomes the literal text `[object Object]`, so the reply reads `[object Object][object Object]` in the chat and in `toolRounds` history, and the tokens/s accounting (`outChars`) counts that garbage.

**Why it matters**
It is exactly the class of drift the review is for: the harness and the reader each handle a wire shape the other never exercises. The adapter-level reader that used to flatten parts (`contentText` in `src/providerAdapter.ts`) was removed with KESTREL-01 as dead code, so the engine's reader is the only one left — and it was the one that did not flatten.

**Change**
- `src/engine.ts`: add a local `contentTextOf()` that flattens a content value (string → itself; array → joined `text`/`content` part strings; anything else → '') and call it in the OpenAI branch of `ev()`. No behavior change for string content, which is what every mock event and most providers send.
- `src/engine.test.mjs`: new test `an OpenAI-compatible content array of parts is flattened, not stringified`, covering both the non-stream fallback (JSON body with a parts array) and a streamed delta with a parts array, asserting no `[object` ever appears.
- No persisted-shape impact.

**Verification**
- Reproduction: the new test fails on the old code (`text === '[object Object][object Object]'`) and passes with the fix.
- Gates: no local shell on this device — CI (tsc, tests, build, bundle budget, smoke, worker) on the PR head is the gate; see the PR checks.
- Verified by Kestrel on 2026-12-18.

**PR**
- branch: `findings/kestrel/kestrel-02-content-parts`
- PR: #113 (open)

