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
