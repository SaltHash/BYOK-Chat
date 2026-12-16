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

_(none filed yet)_
