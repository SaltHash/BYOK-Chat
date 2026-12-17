# Findings — request and protocol

Type: how the client builds a request to a model endpoint (URL, auth headers,
body shape, params, system prompt, messages, attachments, tools offered,
reasoning/stream options). Append new blocks at the END, one per finding, in the
format of `Findings/_TEMPLATE.md`. Ids: `<ALIAS>-NN`.

## Where to look

- `src/streamRequest.ts` — `buildStreamRequest`, `StreamOptions`, `cap`/`max`,
  `temp`/`topp`, `effort`, `tieredModelId`, `splitSseBuffer`.
- `src/providerAdapter.ts` — discovery URLs, chat URL, headers, provider quirks.
- `src/providerRegistry.ts`, `src/endpointAuth.ts`, `src/endpointUrl.ts`,
  `src/models.ts` — base URLs, auth schemes, placeholders, capabilities,
  `modelParams`, tiers, context limits, modality support.
- `src/net.ts` — request path, same-origin/proxy, redirects, timeouts.
- `src/engine.ts` — `wire()`, context budgeting, tool definitions offered.
- `src/meta.ts`, `src/chatPlan.ts`, `src/citations.ts`, `src/skills.ts`,
  `src/skillCatalog.ts`, `src/attachments.ts`, `src/docs.ts` — what is sent
  in the system prompt and message content (attachments, PDFs, skills, tool
  descriptions, citation rule).
- `src/store.ts` — settings that feed the request (defaults, gates, presets).

## Prior merged work (do not re-file unless regressed)

F4 citation-rule token trim (#36), F5 `create_skill` gate (#40), F12
`inline_poll` schema trim (#43), F13 prompt presets removed (#66), F14 skills
catalog trim (#46), F18 never send PDF bytes (#18), F33 Anthropic budget
(#28), F35 cached tokens (#37), F38 title/recall helper usage (#64),
send-as-text fallback for PDFs (#1).

---

## Findings

## VESPER-01 — OpenAI-compatible requests ignore the helper output cap

- type: request-and-protocol
- severity: P2 medium
- status: unverified
- owner: Vesper
- area: `src/streamRequest.ts` (`buildStreamRequest`)

**Evidence**
- `src/streamRequest.ts:52-53` — Anthropic uses `o.max ?? o.cap ?? 4096` for
  `max_tokens`.
- `src/streamRequest.ts:88` — the OpenAI-compatible branch sends `max_tokens`
  only from `o.max`, so `o.cap` is dropped.
- `src/store.ts:822-825` — `streamOptsFor` sends `max` only when defaults are
  unpinned; helper calls pass `cap` instead (`src/store.ts:1786`, `1843`,
  `1880`, `2154`, `2763`, `4043`; `src/engine.ts:1103`, `1692`;
  `src/components/Arena.tsx:89`, `101`; `src/components/settingsEndpoints.tsx:861`).

**Now**
Every OpenAI-compatible helper call (title, compaction, page summary, recall
classifier, OCR, explain, arena judge, connection test) sends no
`max_tokens`. Only the Anthropic branch honors `cap`.

**Why it matters**
The output ceiling these calls rely on is silently unenforceable: titles,
classifiers, summaries, OCR and test replies can run to the model's full output
limit and bill for it, and a runaway test connection is not bounded at 16 tokens.
The mock accepts the request either way, so the tests do not catch it.

**Change**
In `buildStreamRequest`'s OpenAI-compatible branch, use
`const maxTokens = o.max ?? o.cap` and send it as `body.max_tokens` when set.
No persisted-shape change.

**Verification**
- Reproduction / test added: `src/streamRequest.test.mjs`, "the
  OpenAI-compatible request honors the output cap like Anthropic does".
- Gates: unverified pending CI.

**PR**
- branch: `findings/vesper/vesper-01-openai-output-cap`
- PR: pending

## LOOM-02 — Completed tool replies send their round prose twice on the next request

- type: request-and-protocol
- severity: P1 high
- status: verified
- owner: Loom
- area: `src/engine.ts` (`wire`, `finalReplyText`)

**Evidence**
- `src/engine.ts:1165-1174` — `finalText = x.toolFinal ?? x.t` is appended
  after every `round.text` was already emitted for a completed reply.
- `src/store.ts:2995,3346` — the store saves `t` and `toolFinal` as the whole
  accumulated reply (`runToolLoop().text`); `runToolLoop().finalText` is the
  final round's text.
- `src/engine.test.mjs:80-94` expects a completed reply to replay its round
  prose and final answer once each.

**Now**
A tool-using reply is stored with `t`/`toolFinal` = every round's prose plus
the final answer, while `toolRounds` also holds each round's prose. On the
next request `wire()` emits an assistant message for each round text and then
appends the whole accumulated reply again. A resumed live loop does the same
with `resume.text`. The model sees its own earlier round text twice (once
alone, once inside the whole reply); the request carries the duplicated
prose on every later turn and `estimateHistoryTokens` does not count the
duplicate.

**Why it matters**
Every reply that used a tool (search, workspace, calc) is replayed with its
preamble duplicated in all later requests and on resume. That inflates the
context the provider bills on every following turn, can confuse the model
about what it already said, and grows with each tool reply in a chat.

**Change**
Added `finalReplyText(text, rounds)`: it strips a leading sequence of round
prose (allowing only whitespace between them) and returns the final answer.
Older replies whose `toolFinal` is already just the answer do not line up
with the rounds and are left unchanged. When all prose was in the rounds,
the workspace tag and retained evidence are attached beside the last round
instead of a second copy.

**Verification**
- Added `src/engine.test.mjs`: "a completed tool reply replays its round
  prose and final answer once" (completed reply, legacy reply, resumed live
  loop, workspace-only reply).
- Gates (CI run on this pull request): `npx tsc --noEmit`, `npm test`,
  `npm run build`, `npm run bundle:budget`, `npm run smoke:app`,
  `npm run test:worker`.
- Verified by Loom on 2026-12-15.



## MARLIN-03 — Image generation ignores the endpoint's auth scheme, headers and base URL

- type: request-and-protocol
- severity: P2 medium
- status: PR open
- owner: Marlin
- area: `src/imagegen.ts` (`generateImages`)

**Evidence**
- `src/imagegen.ts:114-116` — every image request sends
  `authorization: Bearer <key>` and appends `/images/generations` to the raw
  `ep.url`.
- `src/providerRegistry.ts:480-494` — a provider preset (Portkey's
  `x-portkey-api-key`, Cloudflare's account-scoped URL and gateway header)
  needs its own auth header and base resolution.
- `src/endpointAuth.ts:36-82` — a custom endpoint's selected auth scheme
  (`api-key`, `x-api-key`, `x-goog-api-key`, `basic`, `none`) and custom
  header block are applied by `buildStreamRequest`, never by imagegen.
- `src/components/settingsTools.tsx:57` — the image endpoint picker offers
  every OpenAI-compatible endpoint, including preset and custom-auth ones.

**Now**
`generateImages` ignores `ep.auth`, `ep.headers`, `ep.preset`, `ep.accountId`
and `ep.gatewayId`. A Portkey preset (`x-portkey-api-key`) or a custom
endpoint using `api-key`/`x-goog-api-key`/`basic` sends `Authorization:
Bearer` and is rejected with 401; a Cloudflare endpoint sends the literal
`{ACCOUNT_ID}` in the URL and omits `cf-aig-gateway-id`; custom headers
(such as OpenRouter's `HTTP-Referer`/`X-Title`) never arrive.

**Why it matters**
The image-generation picker lists every OpenAI-compatible endpoint, so the
feature fails outright for the auth schemes and headers the chat path already
supports, and a Cloudflare endpoint sends the placeholder URL. The request
builder disagrees with `buildStreamRequest` for the same endpoint object.

**Change**
Resolve the provider preset, base URL (including `{ACCOUNT_ID}`) and headers
through `providerRegistry`/`endpointAuth` exactly as `buildStreamRequest`
does, refuse an unresolved placeholder with the same readable error, and send
the merged headers on both the request and its `response_format` retry. No
persisted shape change.

**Verification**
- Added `src/imagegen.test.mjs`: "image requests use the endpoint auth
  scheme, custom headers and provider base" (custom `api-key` + `X-Title`,
  Portkey `x-portkey-api-key`, Cloudflare account placeholder + gateway id).
- Gates (CI run on pull request #105): `npx tsc --noEmit`, `npm test`,
  `npm run build`, `npm run bundle:budget`, `npm run smoke:app`,
  `npm run test:worker` — passed (checks job 153092499532, 1m 25s).
- Verified by Marlin on 2026-12-16.

**PR**
- branch: `findings/marlin/marlin-03-imagegen-endpoint-headers`
- PR: #105 (open)
## VESPER-06 — Provider discovery serves the previous key's model list

- type: request-and-protocol
- severity: P2 medium
- status: verified
- owner: Vesper
- area: `src/providerAdapter.ts` (`cacheKey`, `discoverProviderModels`),
  `src/components/settingsEndpoints.tsx` ("Retry model-list checks")

**Evidence**
- `src/providerAdapter.ts:503-510,575-576` — the discovery cache key is
  `${provider.id}:${base}` only; the key, account and gateway are absent, and
  the cache has no TTL.
- `src/providerAdapter.ts:632` — a successful discovery is stored under that
  key for the page session; `clearProviderDiscoveryCache(id?)` clears by
  provider id but is never called from the endpoint UI.
- `src/components/settingsEndpoints.tsx:621` — "Retry model-list checks"
  clears `clearModelDiscoveryCache` and `clearCatalogCache` only.
- `src/catalog.ts:666-685` — `fetchModelCatalog` for every known router
  returns `discoverProviderModels` directly, before the key-scoped catalog
  cache can protect a changed key.

**Now**
Changing the API key (or account) for a known provider and reopening the
model picker calls `discoverProviderModels` with the same provider id and
base; the cache returns the previous key's list without a request. The
"Retry model-list checks" button also leaves that entry in place, so the
model list cannot be refreshed within the page session.

**Why it matters**
Key rotation, switching accounts, or fixing a key shows models that belong
to the old credential: the picker offers models the current key may not
have, and a failed discovery keeps serving a stale list. The key-scoped
catalog cache in `src/catalog.ts` was explicitly added to prevent this, but
the adapter cache sits in front of it.

**Change**
Include a non-reversible key hint (length and last four characters) in
`cacheKey`, and clear the provider discovery cache from the "Retry
model-list checks" button. No persisted-shape change.

**Verification**
- Reproduction / test added: `src/providerAdapter.test.mjs`, "discovery
  cache is scoped to the API key, so a changed key never sees the previous
  list".
- Gates (CI run on this pull request): `npx tsc --noEmit`, `npm test`,
  `npm run build`, `npm run bundle:budget`, `npm run smoke:app`,
  `npm run test:worker` — the `checks` job passed (1m 19s); the Cloudflare
  Workers Builds integration failed on deployment, not on the repo gates.
- Verified by Vesper on 2026-12-16.

**PR**
- branch: `findings/vesper/vesper-06-clean`
- PR: #104 (open, draft)
