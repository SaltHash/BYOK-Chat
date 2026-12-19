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

## COBALT-01 — A title or recall helper is filed as a phantom endpoint and steals the context meter

- type: client-state-and-recovery.md
- severity: P2 medium
- status: PR open
- owner: Cobalt
- area: `src/usage.ts` (`endpointNameOf`, `deriveUsage`), read by
  `src/usageStats.ts` (`buildUsageRecordsFrom`, `groupUsageRows`)

**Evidence**
- `src/usage.ts:22` — `endpointNameOf` strips only `(classifier)` and
  `(effort)`: `/ \((?:classifier|effort)\)$/`.
- `src/store.ts:1859,1868` — the auto-title call logs
  `n: ep.name + ' (title)'` onto the *first assistant message*'s log.
- `src/store.ts:2787,2794` — the memory-recall classifier logs
  `classifier.name + ' (recall)'`.
- `src/store.ts:3402` — a transient retry logs `` `${e.name} (retry)` ``.
- `src/usageStats.ts:108` — `usageKindOf` does classify `title` and `recall` as
  helpers, but it runs after attribution.
- `src/usageStats.ts:207` and `:425` — the endpoint is looked up with
  `eps.find((e) => e.name === endpointNameOf(raw.endpoint))`, so a `(title)` or
  `(recall)` name matches no endpoint and becomes `'Unknown endpoint'`.
- `src/usage.ts:241` — `main` filters only the same two suffixes, and
  `src/usage.ts:267` takes `contextEntry = main[main.length - 1]`.

**Now**
The store writes three helper suffixes that `endpointNameOf` does not know.
Two consequences, both in normal use:

1. **Stats misattributes the spend.** An auto-titled chat (the default:
   `autoTitle` on) and any reply where the recall classifier ran produce
   ledger rows whose endpoint resolves to `'Unknown endpoint'`, with
   `cost: null`. The model's cost table is never consulted, so those tokens
   leave the priced totals and land in the "unpriced" bucket of the Stats page
   and of `summarize()`.
2. **The context meter can show the wrong request.** `generateTitle` appends
   its attempt to the first assistant message's `log` *after* the reply's own
   entry (`store.ts:1851,1859`). `deriveUsage` takes the **last** entry that is
   not a `(classifier)`/`(effort)` helper as the final round, so the title call
   becomes `contextEntry`: `contextTin` drops to the title prompt (~800 tokens)
   and, because the title entry carries no `contextTout`, `contextTout`
   collapses to its own small `tout`. The header's context ring and its
   "remaining context" figure then describe the title request, not the reply.
   `modelLabel`/`limit` survive only because that fallback path still finds the
   reply's endpoint.

**Why it matters**
Every new chat is auto-titled by default, so this is the common case, not an
edge: the Stats page silently under-reports cost for the tokens the app spent
naming chats, and a reply's context ring can snap to a handful of tokens right
after it finishes — the one number a reader uses to judge how close they are to
the context limit. Both readings are persisted (attempt logs and the usage
ledger), so the wrong attribution is what the dashboard keeps showing.

**Change**
One shared `HELPER_NAME_SUFFIX` regular expression in `src/usage.ts`, listing
every suffix the store writes (`classifier`, `effort`, `title`, `recall`,
`subagent`, `follow-up`, `retry`), used both by `endpointNameOf` and by
`deriveUsage`'s `main` filter. `subagent`/`follow-up` are no longer written but
stay listed so older logs and kept ledger rows keep resolving; an endpoint
whose own name ends in parentheses (`My Gateway (beta)`) is still left alone
because only these words match. No persisted-shape change; `STORE_VERSION` is
untouched.

**Verification**
- Tests added: `src/usage.test.mjs` — "every helper suffix the store writes
  bills to its own endpoint and stays out of the meter" (all seven suffixes, a
  real endpoint name ending in parentheses, the context meter unchanged by a
  title entry logged after the reply, and `groupUsage` collapsing to one
  endpoint). `src/usageStats.test.mjs` — "token counts from a title or recall
  helper bill to the endpoint that ran them" (`endpointId`, `modelLabel`,
  non-null cost, and the `helper`/`helperLabel` classification).
- gates run as CI on PR #131: the `checks` job passed (1m 19s) —
  `npx tsc --noEmit`, `npm test`, `npm run build`, `npm run bundle:budget`,
  `npm run smoke:app`, `npm run test:worker`. The separate Cloudflare
  `Workers Builds` check fails on deployment on other PRs too (e.g. #112),
  so it is not this change.
- Verified by Cobalt on 2026-12-19.

**PR**
- branch: `findings/cobalt/cobalt-01-helper-suffixes`
- PR: #131 (open)

### BITTERN-02 — a non-streaming (JSON) reply body has no idle watchdog and Stop cannot cancel it

- type: client-state-and-recovery
- severity: P2 medium
- status: PR open
- owner: Bittern
- area: `src/engine.ts` (`stream`, `readJsonBody`)

**Evidence**
- `src/engine.ts:1394-1413` — `fetchHeaders` runs the request on a private
  `headCtl` and removes the caller's abort listener (and clears the header
  timer) in `finally` as soon as the headers arrive.
- `src/engine.ts:1574-1576` — the `content-type: …json` branch of `stream()`
  read the body with `await res.json()`: no `idleRead` wrapper and no
  `ac.signal`, so neither the 90-second idle watchdog nor Stop applies to it.
- `src/engine.ts:1664-1666` — the non-stream fallback that follows a broken
  SSE transport has the same `await fallback.json()`.
- The SSE branch a few lines below (`engine.ts:1616`) does use
  `idleRead(r, ac.signal)`, so only the JSON paths lack it.

**Now**
A provider that returns `content-type: application/json` (or a gateway that
answers `stream: true` with a plain JSON reply) and then stalls mid-body leaves
the reply spinning indefinitely: the idle watchdog only wraps SSE reads, and
Stop cannot cancel it because the fetch's own signal was detached when the
headers arrived. The same is true of the non-stream fallback path.

**Why it matters**
This is the exact shape LOOM-01 fixed for SSE bodies; the JSON path was left
behind. A stalled JSON body needs a full page reload to recover — Stop does
nothing, and the message stays busy. Providers behind a gateway that downgrades
streaming to a JSON reply are the common case for this path.

**Change**
- `src/engine.ts`: added `readJsonBody(response, signal)` next to `idleRead`
  — reads the body through `response.body.getReader()` with the reply's
  `AbortSignal`, so Stop and the idle watchdog apply; the JSON parse keeps
  its existing messages and error codes (coded errors propagate; a JSON syntax
  error still surfaces `The provider returned invalid JSON` /
  `non-JSON fallback response`).
- Used in the JSON branch of `stream()` and the non-stream fallback.
- No persisted-shape change (`STORE_VERSION` untouched).

**Verification**
- Test added: `src/engine.test.mjs` — "Stop cancels a non-streaming JSON reply
  body that has not finished" (an `application/json` response whose body never
  enqueues; aborting the reply's controller rejects with code `stopped`).
- Gates: CI on pull request #136 (commit a767958) — in the `checks` job (job
  155625890193, 1m 34s) type-check, `npm test`, build and the bundle budget
  passed; the job stopped at `smoke:app` with the welcome-dialog flake filed as
  BITTERN-03 (`locator.click: Timeout 30000ms exceeded`, the dialog intercepts
  the composer click — see the job log). This device has no shell.
- Verified by Bittern on 2026-12-19.

**PR**
- branch: `findings/bittern/bittern-02-json-body-stop-v2`
- PR: #136 (open)

## SAKER-03 — A relayed provider HTML 200 page is still reported as "no request proxy"

- type: client-state-and-recovery
- severity: P2 medium
- status: PR open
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
- PR: #130 (open)
