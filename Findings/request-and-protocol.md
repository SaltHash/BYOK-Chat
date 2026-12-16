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
