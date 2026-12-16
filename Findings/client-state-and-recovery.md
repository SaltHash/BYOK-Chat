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

## VESPER-05 — A relayed provider HTML error is reported as a missing request proxy

- type: client-state-and-recovery
- severity: P2 medium
- status: verified
- owner: Vesper
- area: `src/net.ts` (`proxyMissing`, `providerFetch`)

**Evidence**
- `src/net.ts:70-76` — `proxyMissing` returns true for any response whose
  content type includes `text/html`, regardless of status.
- `src/net.ts:114-121` — `relay` throws `ProxyUnavailableError` when
  `proxyMissing` is true, and `providerFetch` in auto mode prefers that
  error over the direct one.
- `server/proxy.mjs:273-281` — a relayed provider response keeps its status
  and HTML body (e.g. a Cloudflare 403 challenge or a gateway 5xx page).

**Now**
When the browser blocks the direct request (CORS) and the relay reaches a
provider that answers with an HTML error, `proxyMissing` says there is no
request proxy at all. The user is told to run the Node server or the Worker
instead of seeing the provider's actual 403/5xx answer, and the auto fallback
hides the provider response. The same happens on a static host's 404 HTML,
which is correctly a missing proxy, but so is every provider HTML error.

**Why it matters**
Cloudflare challenges, gateway maintenance pages and self-hosted HTML errors
are the common cases where a relay is working and the provider is refusing;
the current message sends the reader to fix a deployment that is fine and
never shows the provider's status. `src/net.test.mjs` only covers a 404 HTML
page.

**Change**
Treat an HTML response as a missing proxy only when it is a successful SPA
shell or a 404 page; return any other relayed status (403, 429, 5xx) to the
caller, so the engine maps the provider's own answer.

**Verification**
- Reproduction / test added: `src/net.test.mjs`, "a provider HTML error
  relayed through a working proxy is not a missing proxy".
- Gates (CI run on this pull request): `npx tsc --noEmit`, `npm test`,
  `npm run build`, `npm run bundle:budget`, `npm run smoke:app`,
  `npm run test:worker` — the `checks` job passed (1m 8s); the Cloudflare
  Workers Builds integration failed on deployment, not on the repo gates.
- Verified by Vesper on 2026-12-16.

**PR**
- branch: `findings/vesper/vesper-05-relay-html-error`
- PR: #96 (open, draft)
