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

_(none filed yet)_
