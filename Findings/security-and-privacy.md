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

## GOSHAWK-01 — Image-generation errors echo the endpoint key into the tool result

- type: security-and-privacy.md
- severity: P2 medium
- status: unverified
- owner: Goshawk
- area: `src/imagegen.ts` (`errorDetail`, `generateImages`)

**Evidence**
- `src/imagegen.ts:137-148` (before the fix) — a non-OK image response throws
  `Image generation failed (HTTP ${status}): ${errorDetail(text, ...)}`.
- `src/imagegen.ts:79-88` (before the fix) — `errorDetail` returned the
  provider's error sentence (JSON `error.message` or the raw body) unchanged;
  `ep.key` and the merged auth/custom headers are in scope at the call.
- `src/store.ts:3168-3179` — the `generate_image` tool handler calls
  `generateImages`; `executeTool` catches the thrown message and stores it in
  the reply's `toolRounds[].calls[].result` (and the engine sends that result
  back to the model on the next round).
- `src/store.ts:3375-3376` — the persisted message keeps those tool rounds;
  sync and the lean chat copy can carry the result.
- `src/imagegen.ts:131-133` (before the fix) — the network-error path also
  interpolated `e.message` unchanged.
- `src/imagegen.test.mjs` — only checked the plain provider message, never an
  echo of the key.

**Now**
A provider that rejects the key and repeats it in the response body ("Invalid
API key sk-…") puts the secret into the tool result, the chat message, the
device-synced payload, and the next model request. The same applies to a
custom `Authorization` / `X-API-Key` header value echoed by the provider. The
image path never used the key redaction the search and reader paths got in
round 1.

**Why it matters**
Bring-your-own-key chats are supposed to keep credentials in the browser; a
stored chat that contains the key can be synced, exported, or read by a later
model. A rejected-key message is common (the provider is literally quoting the
credential), and image endpoints are user-configured, so any can reflect it.

**Change**
`src/imagegen.ts`: add a small `redactSecrets(text, key, headers)` helper that
masks the endpoint key, the auth-bearing header values
(authorization/api-key/token/secret) in their raw and Bearer/Basic forms, and
token-shaped strings, then use it in `errorDetail` and the network-error
message. No persisted-shape change.

**Verification**
- Reproduction / test added: `src/imagegen.test.mjs` — "image errors redact the
  endpoint key and auth headers echoed by the provider" (provider body echoes
  the key and a custom `X-API-Key`).
- Gates: CI on this pull request (`npx tsc --noEmit`, `npm test`, `npm run
  build`, `npm run bundle:budget`, `npm run smoke:app`, `npm run test:worker`)
  — pending.
- Verified by Goshawk on 2026-12-19.

**PR**
- branch: `findings/goshawk/goshawk-01-imagegen-redact`
- PR: pending
