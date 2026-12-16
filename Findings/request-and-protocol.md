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

