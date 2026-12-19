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

## GOSHAWK-02 — Anthropic-compatible streams never get the one-shot non-streaming fallback

- type: streaming-and-parsing.md
- severity: P2 medium
- status: unverified
- owner: Goshawk
- area: `src/engine.ts` (`stream` catch / non-streaming fallback)

**Evidence**
- `src/engine.ts:1644` (before the fix) — `fallbackable = !an && !all && !calls.size && (...)`
  explicitly excludes Anthropic (`an`).
- `src/engine.ts:1500-1506` — the Anthropic branch of `ev()` already handles a
  non-streaming `{ type: 'message', content: [...] }` body, including text and
  tool_use blocks, and reads its usage.
- `src/streamRequest.ts:103` — the Anthropic request body sets `stream: true`;
  the fallback copies the body with `stream: false`, which the Messages API
  accepts and answers as a JSON `message`.
- `src/engine.test.mjs:1622-1635` and `:1404-1423` — the empty-SSE and
  broken-SSE fallback tests only call `stream(openai, ...)`.

**Now**
When an Anthropic-compatible endpoint accepts a request but its SSE transport
is broken or empty (the same gateway failure the OpenAI path recovers from),
`stream()` throws `Empty response` at the first empty/malformed event and the
`catch` rethrows because `fallbackable` is false for every Anthropic endpoint.
The user gets a failed reply instead of the provider's non-streaming answer,
even though `ev()` can parse that answer and the request builder emits a valid
`stream: false` body for the retry.

**Why it matters**
Anthropic-compatible gateways are common (LiteLLM, AI/ML API, proxies); a
gateway that garbles SSE while accepting the same Messages request loses the
reply on every turn. The engine already has the recovery, tests it for
OpenAI, and simply gates Anthropic out of it.

**Change**
`src/engine.ts`: drop `!an &&` from `fallbackable`, so the existing one-shot
fallback (before any text or tool calls arrived) applies to Anthropic too.
No persisted-shape change.

**Verification**
- Reproduction / test added: `src/engine.test.mjs` — "an Anthropic-compatible
  stream also falls back to a non-streaming reply when SSE yields nothing"
  (empty SSE then a JSON `message` body; asserts the recovered text, usage and
  `stream: [true, false]`).
- Gates: CI on this pull request (`npx tsc --noEmit`, `npm test`, `npm run
  build`, `npm run bundle:budget`, `npm run smoke:app`, `npm run test:worker`)
  — pending.
- Verified by Goshawk on 2026-12-19.

**PR**
- branch: `findings/goshawk/goshawk-02-anthropic-fallback`
- PR: pending
