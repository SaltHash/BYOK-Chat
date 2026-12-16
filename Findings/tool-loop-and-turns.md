# Findings — tool loop and turns

Type: the agent loop between client and model — tool definitions/results on the
wire, parallel tool calls, ordering and orphaned results, terminal rounds,
follow-up chips and polls, history trimming/compaction, token guard, approvals,
research rounds. Append new blocks at the END, one per finding, in the format of
`Findings/_TEMPLATE.md`. Ids: `<ALIAS>-NN`.

## Where to look

- `src/engine.ts` — `wire()`, `runToolLoop`, tool call assembly, result
  serialization, max steps, abort, terminal-round handling, context guard.
- `src/store.ts` — turn orchestration, follow-up chip/poll consumption,
  approvals, retries, resume after reload, run journal.
- `src/compaction.ts` — history trim/compaction and summaries.
- `src/replyWidgets.ts`, `src/questions.ts`, `src/ask.ts`-style ask/poll tools —
  follow-up round semantics.
- `src/toolApprovals.ts` — always-allow and approval retention.
- `src/workspace.ts` — workspace tool calls, read-before-write, revisions.
- `src/graph.ts`, `src/artifacts.ts`, `src/sandbox.ts`,
  `src/codesandbox.ts`, `src/imagegen.ts`, `src/voice.ts`, `src/mcp.ts`,
  `src/recall.ts`, `src/memory.ts`, `src/citations.ts` — tool result shapes
  returned to the model.
- `tests/researchFlow.test.mjs`, `src/engine.test.mjs`, `src/helperFlow.test.mjs`
  — loop-level behavior.

## Prior merged work (do not re-file unless regressed)

F2 terminal widget rounds end the turn (#30), F20 tool timeouts and Stop (#52),
F21 parallel abort settles siblings (#53), F22 research stop status (#54),
F29 research delegation dead code removed (#67), F30 one search/options shape
(#60), F7 undo toast lifetime (#34), F38 title/recall helper usage (#64),
F39 free-model E2E procedure (#65).

---

## Findings

_(none filed yet)_
