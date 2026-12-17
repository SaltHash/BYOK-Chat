# Findings — streaming and parsing

Type: how the client reads a model stream — SSE splitting/parsing, text and
reasoning deltas, tool-call deltas, finish reasons, usage, malformed chunks,
mid-stream errors, abort/Stop, backpressure. Append new blocks at the END, one
per finding, in the format of `Findings/_TEMPLATE.md`. Ids: `<ALIAS>-NN`.

## Where to look

- `src/providerAdapter.ts` — `createSseParser`, `parseSseData`, response
  parsing per provider shape (`choices[0].delta`, Anthropic events, usage).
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

## Prior merged work (do not re-file unless regressed)

F8 activity live announcements (#39), F32 read-aloud only streams seen replies
(#62), F35 relay backpressure (#31), F36 cached tokens counted as uncached
input (#37), reply-fade spacing/wave/duration rounds (#22, #23, #26), research
live markdown (#25).

---

## Findings

## LOOM-01 — Stop does not abort a stream body once the headers arrived

- type: streaming-and-parsing
- severity: P1 high
- status: verified
- owner: Loom
- area: `src/engine.ts` (`idleRead`, `stream`)

**Evidence**
- `src/engine.ts:1252-1261` — the idle watchdog read only has a timeout.
- `src/engine.ts:1328-1348` — `fetchHeaders` passes `headCtl.signal` to
  `providerFetch` and removes the caller's abort listener in `finally` as soon
  as the headers arrive.

**Now**
`stream()` hands fetch a private `AbortController` so the headers timeout can
fire without replacing Stop. Its listener on the reply's own controller is
removed the moment the headers are read, and the body reader (`idleRead`) has
no signal. Pressing Stop while the model is streaming therefore does nothing:
the reader waits for the next chunk, or up to the 90 s idle watchdog. If the
stream finishes before that, `runToolLoop` returns normally and the store
(which only discards when the stream throws) keeps the cancelled reply.

**Why it matters**
A Stop mid-reply leaves the request running and keeps billing the provider.
A reply that finishes within 90 s is stored as if it had never been stopped
(the comment at `store.ts:3383` expects a cancelled reply to be discarded).
On a hung connection the reply stays busy until the watchdog.

**Change**
Give `idleRead` the reply's `AbortSignal`; on abort cancel the reader and
reject with the `stopped` code, clearing the timeout. Pass `ac.signal` from
the stream loop. A `stopped` code is not in the non-streaming fallback list,
so the partial reply is kept as before.

**Verification**
- Added `src/engine.test.mjs`: "stopping the reply aborts a stream body that
  is still waiting for data" (open body + abort → rejects with `code: 'stopped'`).
- Gates (CI run on this pull request): `npx tsc --noEmit`, `npm test`,
  `npm run build`, `npm run bundle:budget`, `npm run smoke:app`,
  `npm run test:worker`.
- Verified by Loom on 2026-12-15.




## MARLIN-01 — An empty SSE reply skips the non-stream fallback

- type: streaming-and-parsing
- severity: P2 medium
- status: unverified
- status: PR open
- owner: Marlin
- area: `src/engine.ts` (`stream`, empty `all`/`calls` check)

**Evidence**
- `src/engine.ts:1591-1625` — the empty-stream check sits after the
  `try`/`catch`, while the fallbackable `empty_response` branch lives in the
  `catch`.
- `src/engine.ts:1600` — `empty_response` is listed as fallbackable.
- `src/engine.ts:1541` — a 200 with no body throws `empty_response` inside the
  try and gets the fallback; an empty SSE body does not.
- `src/providerAdapter.ts:462-466` — the adapter's reader falls back when a
  stream ends with no text (`truncated` or `malformed`).

**Now**
When a gateway answers `200 text/event-stream` but sends no usable event (an
empty body, keep-alives only, or only `data: [DONE]`), the read loop ends
normally and the `if (!all && !calls.size)` check after the `catch` throws
`empty_response`. The one non-streaming retry never runs, so the store retries
the same streaming endpoint once and then reports "Empty response" instead of
recovering the reply the way a missing body does.

**Why it matters**
A gateway with the exact transport bug the fallback exists for (empty or garbled
SSE body while the non-streaming request works) fails twice instead of falling
back once; the user loses the reply and a second streaming request is spent.
The adapter path and the engine path disagree about what an empty stream means.

**Change**
Raise `empty_response` inside the streaming `try` (after the final tail line is
dispatched) so the existing `fallbackable` catch runs the non-streaming
fallback. The outer check after the `catch` stays as the final guard when the
fallback itself returned nothing. No persisted shape change.

**Verification**
- Added `src/engine.test.mjs`: "an empty SSE reply falls back to a
  non-streaming request before reporting Empty response" (`data: [DONE]` only
  first; asserts the second request has `stream: false` and its text is used).
- Gates: pending CI on this pull request.

**PR**
- branch: `findings/marlin/marlin-01-empty-sse-fallback`
- PR: pending
- Gates (CI run on pull request #103): `npx tsc --noEmit`, `npm test`,
  `npm run build`, `npm run bundle:budget`, `npm run smoke:app`,
  `npm run test:worker` — passed (checks job 153088907721, 1m 22s).
- Verified by Marlin on 2026-12-16.

**PR**
- branch: `findings/marlin/marlin-01-empty-sse-fallback`
- PR: #103 (open)
