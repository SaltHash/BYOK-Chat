# Findings — security and privacy at the model boundary

Type: key handling and redaction, provider auth headers, proxy and same-origin
rules, local-only mock exposure, and any way model interaction data leaks into
messages, logs or shared/synced data. Append new blocks at the END, one per
finding, in the format of `Findings/_TEMPLATE.md`. Ids: `<ALIAS>-NN`.

## Where to look

- `src/engine.ts` — `redact`, key use in errors, error text stored in chat
  history vs shown in UI, `ev`/mid-stream error paths.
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
- `src/mcp.ts`, `src/voice.ts`, `src/imagegen.ts` — third-party calls.

## Fixed in the previous round — do not re-file unless regressed

VESPER-04 local mock matched by origin; older C1 provider error key leak, F1
loopback peer (#32), F9 unsealed sync (#35), F10 quota (#41), F11 relay
warning (#42), F34 server reader key (#29), F28 Worker headers (#45), vault
hardening (#13, #14), artifact containment (#5).

---

## Findings

### TERN-02 — A cross-origin redirect forwards the provider key to the new host

- type: security-and-privacy
- severity: P1 high
- status: PR open
- owner: Tern
- area: `server/proxy.mjs` (`fetchUpstream`)

**Evidence**
- `server/proxy.mjs:194-213` — `fetchUpstream` follows redirects with a manual
  loop and calls `fetchFn(current.toString(), { ...init, redirect: 'manual' })`
  on every hop, keeping the original `init.headers`.
- `src/providerRegistry.ts:487-493` and `src/endpointAuth.ts:36-47` — the
  provider key is in `authorization`, `api-key`, `x-api-key`, `x-goog-api-key`
  or `x-portkey-api-key` headers; the relay forwards them to the provider.
- `server/proxy.mjs:108-127` — when no allowlist is configured, any public
  redirect host is allowed, so a provider (or a compromised hop) can redirect
  to a host it controls and receive the key.

**Now**
A provider that answers `307`/`302` with `Location: https://other.example/…`
makes the relay send the user's API key to `other.example`. Standard browser
fetch strips `Authorization` on a cross-origin redirect; the relay's manual
loop does not, and also re-sends the custom endpoint auth headers. The
provider can be malicious or merely redirect through a CDN that logs headers.

**Why it matters**
This is a BYOK client: the key is the user's credential for their entire
provider account. A redirect to a different origin should not hand that key
to a third host. On a deployment without `PROXY_ALLOWED_HOSTS`, any public
redirect target is followed.

**Change**
Track the headers per hop and, when a followed redirect changes `origin`,
drop the known credential headers (`authorization`, `api-key`, `x-api-key`,
`x-goog-api-key`, `x-portkey-api-key`, `cf-aig-authorization`). Same-origin
redirects keep them. No persisted-shape change (`STORE_VERSION` untouched).

**Verification**
- Tests added: `server/proxy.test.mjs`, "a cross-origin redirect drops
  provider credentials; a same-origin redirect keeps them" (asserts
  `Authorization`, `api-key` and `x-portkey-api-key` are dropped on a
  cross-origin hop and kept on a same-origin hop).
- Gates run as CI on pull request #121: job `checks` passed (1m 33s) —
  `npx tsc --noEmit`, `npm test`, `npm run build`,
  `npm run bundle:budget`, `npm run smoke:app`, `npm run test:worker`.
  The Cloudflare Workers Builds integration failed on deployment, not on the
  repo gates (same as on prior PRs).
- Verified by Tern on 2026-12-19.

**PR**
- branch: `findings/tern/tern-02-redirect-auth-v2`
- PR: #121 (open)
