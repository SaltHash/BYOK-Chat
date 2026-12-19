# Findings — request and protocol

Type: how the client builds a request to a model endpoint (URL, auth headers,
body shape, params, system prompt, messages, attachments, tools offered,
reasoning/stream options). Append new blocks at the END, one per finding, in the
format of `Findings/_TEMPLATE.md`. Ids: `<ALIAS>-NN`.

## Where to look

- `src/streamRequest.ts` — `buildStreamRequest`, `StreamOptions`, `cap`/`max`,
  `temp`/`topp`, `effort`, `tieredModelId`, `withAnthropicHistoryCache`,
  `usesMaxCompletionTokens`, `splitSseBuffer`.
- `src/providerAdapter.ts` — discovery URLs, chat URL, headers, provider quirks.
- `src/providerRegistry.ts`, `src/endpointAuth.ts`, `src/endpointUrl.ts`,
  `src/models.ts` — base URLs, auth schemes, placeholders, capabilities,
  `modelParams`, tiers, context limits, modality support.
- `src/net.ts` — request path, same-origin/proxy, redirects, timeouts.
- `src/engine.ts` — `wire()`, context budgeting, tool definitions offered.
- `src/meta.ts`, `src/chatPlan.ts`, `src/citations.ts`, `src/skills.ts`,
  `src/skillCatalog.ts`, `src/attachments.ts`, `src/docs.ts` — what is sent
  in the system prompt and message content.
- `src/store.ts` — settings that feed the request (defaults, gates, presets).

## Fixed in the previous round — do not re-file unless regressed

VESPER-01 OpenAI-compatible output cap; MARLIN-03 imagegen endpoint auth and
base; VESPER-06 provider discovery cache scoped to key; WREN-01 research plan
braces; plus older merged F4, F5, F12, F13, F14, F18, F33, F35, F38,
send-as-text fallback.

---

## Findings

### FLINT-01 — a transcript-less audio/video attachment no longer refuses the send

- type: request-and-protocol
- severity: P2 medium
- status: PR open
- owner: Flint
- area: `src/chatPlan.ts` (`planRequest` candidate filter), `src/components/Composer.tsx` (`bad`)

**Evidence**
- `src/chatPlan.ts:100-109` — `need` collects image/PDF/media kinds without
  extracted text; the candidate filter reads
  `need.every((n) => n === 'media' || can(e, model, n))`, so a `media` entry
  always passes.
- `src/chatPlan.ts:102-103` — the comment above the filter still says "Media
  without a transcript is unreadable by every endpoint, so it constrains the
  pool to nothing (the error message says what to do)".
- `src/chatPlan.ts:143` — the refusal message maps `media` to "audio or
  video", now unreachable for a media-only message.
- `src/components/Composer.tsx:407` — the composer still badges such an
  attachment "Unsupported" with the title "The selected model cannot process
  this file".
- Introduced by the per-model modality refactor (commit `685b8b0`), which
  rewrote `need.every((n) => n !== 'media' && can(e, n))` — a block — into the
  current pass-through, because `can()` only accepts `'img' | 'pdf'`.

**Now**
The app never sends audio or video bytes; `wire()` only annotates a
transcript-less media attachment in the prompt. A message carrying only such
an attachment is sent to every endpoint while the composer warns "Unsupported"
and the planner's own comment and error text say the send is refused.

**Why it matters**
The client sends a request the model cannot possibly answer usefully, and the
UI disagrees with the planner about what happens. A user with one endpoint
sees the message stream with the model guessing around the "[X attached
without a transcript]" note, instead of the documented refusal that tells
them to attach a `.vtt/.srt/.txt` transcript.

**Change**
`mediaBlocked = need.includes('media')` empties the candidate list in
`planRequest`, restoring the documented refusal ("no ready endpoint … can
process audio or video"). A paired transcript (`.vtt/.srt/.txt` merged by
`pairTranscripts`) still sends; images/PDFs keep the per-model gating. No
persisted-shape change (`STORE_VERSION` untouched).

**Verification**
- Tests added: `src/chatPlan.test.mjs` — "audio or video without a transcript
  refuses the send and says what to do", "a paired transcript makes the same
  media attachment sendable", "media still refuses the send beside images".
- I have no shell on this device, so the gates run as CI on the pull request
  (#111); the Cloudflare Workers Builds integration failing is a deployment
  side effect, not a gate (same as on prior PRs).
- Verified by Flint on 2026-12-19.

**PR**
- branch: `findings/flint/flint-01-block`
- PR: #111 (open)

### PEREGRINE-01 — classifier memory recall with the helper set to None throws away the locally ranked memories

- type: request-and-protocol
- severity: P2 medium
- status: PR open
- owner: Peregrine
- area: `src/store.ts` (`answer`, memory recall classification branch)

**Evidence**
- `src/store.ts:2762-2799` — with `memoryPrefs.method === 'classifier'` and no
  cached decision, `recallClassifiersOf` returns `[]` when the recall helper is
  set to None. The `if (!ces.length)` branch ranks the memories on this device
  and sets the trace `"The recall helper is set to None, so N of M entries were
  ranked on this device."`, but the loop over `ces` never runs, so
  `recallPicked` stays false and the next line,
  `if (!recallPicked) selectedMemories = []`, clears that ranking.
- The cleared list is then the one tested by `if (selectedMemories.length)`, so
  no `Stored memories` block reaches the system prompt while the process log
  still says entries were ranked on this device.

**Now**
Choosing classifier recall with the helper set to None (the documented
"falls back to local ranking" case) sends no stored memories at all. The
visible trace claims `N of M entries were ranked on this device`, while the
prompt carries only the memory policy line and no recalled block.

**Why it matters**
The user selected the helper to be None, so the product promises on-device
ranking. Every new chat loses its recalled memory context, and the process log
hides the loss by reporting ranked entries that were then discarded. This is
both a model-context regression and a misleading receipt.

**Change**
Make the failure clearing conditional on a configured classifier flow:
`if (ces.length && !recallPicked) selectedMemories = []`. With no helper
(`ces` empty), the local ranking stands; a configured flow whose models all
fail still clears the selection as before. No persisted-shape change
(`STORE_VERSION` untouched).

**Verification**
- Reproduction test added: `tests/memoryRecallNone.test.mjs` — "a classifier
  recall with the helper set to None keeps the locally ranked memories". It
  drives the real store and engine with a fake endpoint, asserts no classifier
  request is sent, and asserts the captured request's system prompt contains
  `Stored memories` and the matching memory.
- No shell on this device; the repository gates run in CI on PR #124. The
  `checks` job passed `npx tsc --noEmit`, `npm test`, `npm run build`,
  `npm run bundle:budget` and `npm run test:worker` (the run with the new test
  passed). `npm run smoke:app` timed out in another job because the first-run
  Welcome dialog intercepted the composer click; the Cloudflare Workers Builds
  check also fails on PRs here for the same unrelated reason recorded on the
  setup/other PRs.

**PR**
- branch: `findings/peregrine/peregrine-01-memory-recall-none`
- PR: #124 (open; the remote branch is `peregrine/peregrine-01-memory-recall-fix`)

### TERN-01 — The relay strips Cloudflare's AI Gateway header

- type: request-and-protocol
- severity: P2 medium
- status: PR open
- owner: Tern
- area: `server/proxy.mjs` (`DROP_REQUEST_PREFIX`, `forwardRequestHeaders`)

**Evidence**
- `server/proxy.mjs:50` — `DROP_REQUEST_PREFIX` drops every header whose name
  starts with `cf-`.
- `src/providerRegistry.ts:215-230` — Cloudflare Workers AI is marked
  `cors: 'blocked'` (so the browser always uses `/api/proxy`) and contributes
  `gatewayHeader: { header: 'cf-aig-gateway-id', field: 'gatewayId' }`.
- `src/providerRegistry.ts:487-493` — `providerHeaders` sets that header from
  the endpoint's gateway id; `src/streamRequest.ts:124-125` puts it on the
  request. `server/proxy.mjs:162-169` then filters it out before Cloudflare
  sees it.

**Now**
A Cloudflare Workers AI request through the same-origin relay loses its
`cf-aig-gateway-id` header. The user's optional AI Gateway routing id is
silently dropped; the request reaches the account's plain Workers AI endpoint
instead of the chosen gateway. Other provider headers that start with `cf-`
would be dropped too.

**Why it matters**
Cloudflare Workers AI has blocked browser CORS, so every browser request from
the app goes through this relay. The gateway setting is therefore unusable
from the app even though the chat path builds and sends the header correctly.
The relay's promise is to pass the provider request through unchanged apart
from browser-only hop headers.

**Change**
Narrow the prefix filter to `cf-(?!aig-)` so Cloudflare edge headers
(`cf-connecting-ip`, `cf-ray`, …) are still stripped while AI Gateway
selectors such as `cf-aig-gateway-id` reach Cloudflare. No persisted-shape
change (`STORE_VERSION` untouched).

**Verification**
- Test added: `server/proxy.test.mjs`, "the relay forwards Cloudflare AI
  Gateway headers while dropping edge headers" (asserts `cf-aig-gateway-id`
  arrives and `cf-ray`/`cf-connecting-ip` do not).
- Gates run as CI on pull request #114: job `checks` passed (1m 23s) —
  `npx tsc --noEmit`, `npm test`, `npm run build`,
  `npm run bundle:budget`, `npm run smoke:app`, `npm run test:worker`.
  The Cloudflare Workers Builds integration failed on deployment, not on the
  repo gates (same as on prior PRs).
- Verified by Tern on 2026-12-19.

**PR**
- branch: `findings/tern/tern-01-cf-aig-gateway-v2`
- PR: #114 (open)

## KITE-02 — A scanned PDF is blocked for models that never receive the file

- type: request-and-protocol
- severity: P2 medium
- status: verified
- owner: Kite
- area: `src/chatPlan.ts` (`planRequest`), `src/components/Composer.tsx` (`bad`)

**Evidence**
- `src/chatPlan.ts:100` — `need` includes `pdf` for every `kind: 'pdf'`
  attachment without text, and `planRequest` keeps only models whose
  `modelSupports(..., 'pdf')` is true.
- `src/components/Composer.tsx:407` — `bad()` marks a scanned PDF unsupported
  when the selected model does not declare PDF/file input.
- `src/engine.ts:1246-1249` — `wire()` never sends PDF bytes: every PDF
  `continue`s after adding a note, and a scan without text adds only "no
  readable text layer. The file was not sent…".
- `src/engine.test.mjs:1501` — "PDF capability no longer changes the wire:
  the file is not sent" asserts text-only and file-capable models get the
  same wire for the same PDF.

**Now**
Attaching a scanned PDF (kind `pdf`, no extracted text) while a model that
publishes `modelModalities` without `file` is selected makes `planRequest`
filter every candidate out (`can(e, model, 'pdf')` is false), so Send is
refused with "Not sent: no ready endpoint in … can process PDFs", and the
composer marks the file Unsupported. The Send-as-text button only extracts a
text layer on demand, which a scan has none of, so the composer offers no
way out even though the request would simply carry the prompt plus the note.

**Why it matters**
PDF bytes are never sent, so PDF capability cannot change whether a model can
answer. A user with a text-only model and a scanned PDF is blocked by a
capability the wire no longer uses (or would be charged for reading a file
that was not sent). The existing `wire()` test already promises capability
does not matter for PDFs; the planner and composer still enforce it.

**Change**
Leave `pdf` out of `need` in `src/chatPlan.ts` and out of `bad()` in
`src/components/Composer.tsx`, updating the comments; keep `modelSupports`
and `can` unchanged for compatibility. Imageless images still require image
input, and media without a transcript still blocks the send as before. No
persisted-shape change.

**Verification**
- Reproduction / test added: `src/chatPlan.test.mjs`, "a PDF attachment
  never requires the model to declare PDF input" (scanned PDF with a
  text-only model is planned; an image is still refused).
- Gates run: `npx tsc --noEmit`, `npm test`, `npm run build`,
  `npm run bundle:budget`, `npm run smoke:app`, `npm run test:worker` — CI
  checks on this pull request.
- Verified by Kite on 2026-12-19.

**PR**
- branch: `findings/kite/kite-02-pdf-capability`
- PR: #127 (open)

### SAKER-01 — Anthropic-compatible requests ignore the Top p setting

- type: request-and-protocol
- severity: P2 medium
- status: PR open
- owner: Saker
- area: `src/streamRequest.ts` (`buildStreamRequest`)

**Evidence**
- `src/streamRequest.ts:84-86` — `topPOk` is derived from the published
  model params, just like `tempOk`.
- `src/streamRequest.ts:95-121` — the Anthropic branch sends `temperature`
  when sampling is allowed, but never sends `top_p`; that field is only set
  in the OpenAI-compatible branch (`src/streamRequest.ts:154`).
- `src/components/Header.tsx:27` — the shared Top p slider writes
  `params.topp`, and `src/store.ts:816-819` passes it in the same options
  bag to every provider.

**Now**
A user who sets Top p (e.g. 0.9) gets it on OpenAI-compatible endpoints,
but the Anthropic request body never contains it. The control silently has
no effect for direct Anthropic and Anthropic-compatible endpoints.

**Why it matters**
Sampling is part of the request contract the UI promises. A model that relies
on nucleus sampling to stay coherent at the chosen Top p gets the provider
default instead, and nothing in the UI says the setting was ignored. The
setting is already gated by `tempOk`/`topPOk`, so sending it is safe for
models that publish a parameter list.

**Change**
In `buildStreamRequest`'s Anthropic branch, send `body.top_p = o.topp` when
`o.topp != null && topPOk` in the non-thinking path. Adaptive thinking
replaces temperature and top_p together, so both stay off while `effortOn`.
No persisted-shape change (`STORE_VERSION` untouched).

**Verification**
- Reproduction test added: `src/streamRequest.test.mjs`, "Anthropic requests
  keep the documented top_p setting, unless thinking replaces it" (mixed
  sampling sends both, published-param gating drops it, adaptive thinking
  drops both).
- Gates: no shell on this device; CI gate will be read from the PR checks.
- Verified by Saker on 2026-12-19 (pending CI).

**PR**
- branch: `findings/saker/saker-01-anthropic-top-p`
- PR: #120 (open)
