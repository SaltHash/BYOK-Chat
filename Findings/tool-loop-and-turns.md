# Findings — tool loop and turns

Type: the agent loop between client and model — tool definitions/results on the
wire, parallel tool calls, ordering and orphaned results, terminal rounds,
follow-up chips and polls, history trimming/compaction, token guard, approvals,
research rounds. Append new blocks at the END, one per finding, in the format
of `Findings/_TEMPLATE.md`. Ids: `<ALIAS>-NN`.

## Where to look

- `src/engine.ts` — `wire()`, `runToolLoop`, tool call assembly, result
  serialization, max steps, abort, terminal-round handling, context guard.
- `src/store.ts` — turn orchestration, follow-up chip/poll consumption,
  approvals, retries, resume after reload, run journal.
- `src/compaction.ts` — history trim/compaction and summaries.
- `src/replyWidgets.ts`, `src/questions.ts` — follow-up round semantics.
- `src/toolApprovals.ts` — always-allow and approval retention.
- `src/workspace.ts` — workspace tool calls, read-before-write, revisions.
- `src/graph.ts`, `src/artifacts.ts`, `src/sandbox.ts`, `src/codesandbox.ts`,
  `src/imagegen.ts`, `src/voice.ts`, `src/mcp.ts`, `src/recall.ts`,
  `src/memory.ts`, `src/citations.ts` — tool result shapes returned to model.
- `tests/researchFlow.test.mjs`, `src/engine.test.mjs`,
  `src/helperFlow.test.mjs` — loop-level behavior.

## Fixed in the previous round — do not re-file unless regressed

LOOM-02 tool reply replayed once; LOOM-03 failed tool-free wrap failure;
RIVET-02 attached plan feedback; MARLIN-05 research stop queue; older F2,
F20, F21, F22, F29, F30, F7, F38, F39.

---

## Findings

_(none filed yet)_
