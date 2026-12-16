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

_(none filed yet)_
