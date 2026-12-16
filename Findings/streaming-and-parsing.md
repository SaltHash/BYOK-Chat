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

