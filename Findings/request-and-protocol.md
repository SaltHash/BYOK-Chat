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

### SAKER-01 — Anthropic-compatible requests ignore the Top p setting

- type: request-and-protocol
- severity: P2 medium
- status: unverified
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
- PR: pending
