# Findings — security and privacy at the model boundary

Type: key handling and redaction, provider auth headers, proxy and same-origin
rules, local-only mock exposure, and any way model interaction data leaks into
messages, logs or shared/synced data. Append new blocks at the END, one per
finding, in the format of `Findings/_TEMPLATE.md`. Ids: `<ALIAS>-NN`.

## Where to look

- `src/engine.ts` — `redact`, key use in errors, error text stored in chat
  history vs shown in UI.
- `src/providerRegistry.ts`, `src/endpointAuth.ts`, `src/endpointUrl.ts` —
  auth headers, placeholder expansion, key in URL vs header.
- `src/net.ts` — proxy usage, same-origin checks, headers added/forwarded.
- `server/http.mjs`, `server/proxy.mjs`, `server/api.mjs`,
  `server/search.mjs`, `server/share.mjs`, `server/sync.mjs`,
  `worker/index.mjs` — relay/proxy auth, header forwarding, loopback checks,
  CORS, body limits, anything that echoes model requests/responses.
- `server/mock.mjs`, `server/mockScript.mjs`, `src/devMocks.ts` — local-only
  gating, exposed model/tool names or script content, test data in requests.
- `src/share.ts`, `src/storage/sync*.ts`, `src/persistence.ts` — whether
  streamed/tool content or keys can reach shared chats or sync payloads.
- `src/mcp.ts`, `src/voice.ts`, `src/imagegen.ts` — third-party calls at the
  boundary.

## Prior merged work (do not re-file unless regressed)

C1 provider error echoing the API key into chat history, F1 loopback peer
(#32), F9 unsealed sync (#35), F10 sync/share quota (#41), F11 relay warning
(#42), F34 server reader key (#29), F28 Worker headers (#45), vault hardening
(#13, #14), artifact containment (#5).

---

## Findings

## VESPER-04 — Any remote endpoint with `/api/mock` in its path is treated as the local mock

- type: security-and-privacy
- severity: P2 medium
- status: unverified
- owner: Vesper
- area: `src/devMocks.ts` (`isLocalMockEndpoint`)

**Evidence**
- `src/devMocks.ts:25-26` — `isLocalMockEndpoint` matches any URL whose path
  contains `/api/mock` (`/\/api\/mock(?:\/|$)/`), with no origin or host check.
- `src/store.ts:4398-4402` — on every load from a loopback host, the first
  endpoint matching that test has its `models`, `modelNames`, `modelContext`
  and `model` overwritten by `withLocalMockModels`.
- `src/store.ts:832-833` — `searchDataFor` returns `mockSearchData` for any
  endpoint matching that test instead of calling the search provider.

**Now**
An endpoint configured at `https://gateway.example/api/mock` (or any path
containing `/api/mock`) is classified as the local mock: on localhost its
model list and model ids are overwritten with `mock-demo`/`mock-script` on
reload, and tool searches return the canned mock corpus instead of using the
configured search provider. On a public deployment the same-origin path is
also treated as local even though the mock route is not exposed there.

**Why it matters**
The local-only mock is meant to be the seeded same-origin endpoint. Path-only
matching reassigns a real configured endpoint's model list and silently
answers research/search with fictional sources, and the local-only gate rests
on the URL path alone rather than the app's origin.

**Change**
Match the id `local-test-models` or an `/api/mock` path only when it resolves
to this page's origin (or to localhost when there is no `location`), and only
while the page is served from a local host.

**Verification**
- Reproduction / test added: `src/devMocks.test.mjs`, "only this app's own
  mock path counts as the local mock endpoint".
- Gates: unverified pending CI.

**PR**
- branch: `findings/vesper/vesper-04-local-mock-url`
- branch: `findings/vesper/vesper-04-local-mock-origin`
- PR: pending
