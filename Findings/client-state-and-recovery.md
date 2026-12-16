# Findings — client state and recovery

Type: how stream/turn state behaves in the client — store and engine state,
retries, Stop/abort, reload/resume, partial-reply persistence, error
surfacing, usage and token accounting, run journal. Append new blocks at the
END, one per finding, in the format of `Findings/_TEMPLATE.md`. Ids:
`<ALIAS>-NN`.

## Where to look

- `src/store.ts` — chat/turn state, streaming actions, retries, Stop,
  hydrate/resume, persistence, error/notice handling.
- `src/engine.ts` — stream lifecycle, session cache, usage accumulation,
  error mapping, abort propagation.
- `src/net.ts`, `src/concurrency.ts`, `src/throttle.ts` — retry/backoff,
  concurrent turns, abort signals.
- `src/persistence.ts`, `src/storage/durable.ts`, `src/storage/coalesce.ts`,
  `src/storage/boot.ts`, `src/runJournal.ts` — what survives reload/crash,
  version bumps, restore of in-flight replies.
- `src/errors.ts`, `src/activity.ts`, `src/usage.ts`, `src/usageStats.ts`,
  `src/tokenParts.ts`, `src/contextReceipt.ts` — error text/codes and token
  accounting shown or persisted.
- `src/chatWindow.ts`, `src/conversationTree.ts` — which messages a
  continuation/resume includes.
- `src/components/Chat.tsx`, `src/components/Composer.tsx`,
  `src/components/NeedsYou.tsx`, `src/components/ReplyActions.tsx` — only where
  they change stream/turn state or recovery behavior.

## Prior merged work (do not re-file unless regressed)

F7 undo window (#34), F9 sealed sync (#35), F23 migrate fixtures (#55), F31
find focus (#61), F37/F40/F41 usage stats (#63), store hydration (#77), store
chat/research/run lifecycle (#78), always-allow approvals (#79), boot/chunk
loading (#80), local backup retry (#82).

---

## Findings

_(none filed yet)_
