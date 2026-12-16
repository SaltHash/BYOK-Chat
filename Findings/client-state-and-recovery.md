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



## MARLIN-05 — Stopping a research card strands a message queued behind it

- type: client-state-and-recovery
- severity: P2 medium
- status: PR open
- owner: Marlin
- area: `src/store.ts` (`stopResearch`, `flushQueued`)

**Evidence**
- `src/store.ts:4093-4104` — `stopResearch` aborts the run, deletes it
  from `runs` and clears the chat's busy flag, but never calls
  `flushQueued(c.id)`.
- `src/store.ts:1597-1617` — `flushQueued` is called only by `endRun` and
  `stopRunForChat`; `endRun` returns early when the run no longer owns the
  chat (`runs.get(chatId) !== run`).
- `src/store.ts:3589-3596` — `send` queues a message while the chat is busy
  by default (`sendWhileBusy: 'queue'`).

**Now**
A message sent while a deep-research run is busy is queued. Pressing Stop on
the research card calls `stopResearch`, which removes the run from `runs` and
clears busy; when the aborted run unwinds, `endRun` sees it no longer owns
the chat and returns before `flushQueued`. The queued message stays in
`queued[chatId]` with no run to dispatch it, so it never sends until the
user sends or stops something else in that chat.

**Why it matters**
Stop on the normal chat composer path flushes the queue (`stopRunForChat`
passes `flush: true`), but Stop on a research card silently leaves the next
message behind its "Queued — this message will send when the current reply
finishes" notice. The user's queued message is lost from view.

**Change**
Call `flushQueued(c.id)` and `forgetRun(c.id)` from `stopResearch`, matching
`stopRunForChat`. No persisted shape change (`queued` and `runJournal` are
session state).

**Verification**
- Added `src/store.test.mjs`: "stopping a research card dispatches the message
  queued behind it" (running research card + queued message → Stop → queued
  list drains after the dispatch tick).
- Gates (CI run on pull request #106): `npx tsc --noEmit`, `npm test`,
  `npm run build`, `npm run bundle:budget`, `npm run smoke:app`,
  `npm run test:worker` — passed (checks job 153093536959, 1m 16s).
- Verified by Marlin on 2026-12-16.

**PR**
- branch: `findings/marlin/marlin-05-research-stop-queue`
- PR: #106 (open)
