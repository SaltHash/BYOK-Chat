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

## Fixed in the previous round — do not re-file unless regressed

MARLIN-05 research stop queue; VESPER-05 relayed HTML error; older F7, F9,
F23, F31, F37/F40/F41, store hydration (#77), store lifecycle (#78),
always-allow approvals (#79), boot/chunk loading (#80), backup retry (#82).

---

## Findings

## SAKER-03 — A relayed provider HTML 200 page is still reported as "no request proxy"

- type: client-state-and-recovery
- severity: P2 medium
- status: unverified
- owner: Saker
- area: `src/net.ts` (`proxyMissing`), `server/proxy.mjs` (`proxyRoute`)

**Evidence**
- `src/net.ts:71-77` — `proxyMissing` treats any `text/html` response as a
  missing proxy when `res.ok` is true (`return res.ok || res.status === 404`).
- `server/proxy.mjs:273-280` — a working relay forwards the provider's own
  content type and status unchanged; an upstream HTML page with status 200 is
  therefore indistinguishable from the static host's SPA shell.
- `src/net.test.mjs` and `server/proxy.test.mjs` cover a relayed 403 HTML
  page (VESPER-05) and a missing-proxy 404, but not a relayed 200 HTML page.

**Now**
When the browser's direct provider call is blocked and the same-origin relay
reaches a provider that answers with an HTML page of its own at status 200
(for example a gateway sign-in page, a maintenance splash or a challenge that
returns 200), `providerFetch` throws `ProxyUnavailableError`. The user is
told the deployment has no request proxy and sent to run Node/Worker, while
the relay is actually working and the provider answered.

**Why it matters**
This is the one HTML status VESPER-05 left behind: a provider HTML error at
403/429/5xx now reaches the caller, but a 200 HTML page is silently turned
into a deployment error. It also makes the error message for a working relay
misleading, and the browser's HTML page is lost.

**Change**
Mark every upstream answer in `server/proxy.mjs` with `x-byok-relay: 1` and
have `proxyMissing` trust that marker (falling back to the existing HTML
heuristic for older hosts that do not send it). The marker is stripped from
the browser's CORS view? No: it is a same-origin relay header, present only
on `/api/proxy` responses, and says the relay answered. Static hosts never
send it, so their SPA shell and 404 still report a missing proxy. No
persisted-shape change (`STORE_VERSION` untouched).

**Verification**
- Reproduction tests added: `src/net.test.mjs`, "a relayed provider HTML 200
  page stays a provider answer, not a missing proxy" (marked 200 HTML is
  returned, unmarked 200 shell is still refused); `server/proxy.test.mjs`
  asserts the relay marker on an upstream answer.
- Gates: no shell on this device; CI gate will be read on the PR checks.
- Verified by Saker on 2026-12-19 (pending CI).

**PR**
- branch: `findings/saker/saker-03-relayed-html`
- PR: pending
