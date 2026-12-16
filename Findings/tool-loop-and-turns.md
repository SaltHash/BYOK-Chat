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

## WREN-01 — A plan containing a brace inside a string fails to parse

- type: tool-loop-and-turns
- severity: P2 medium
- status: unverified
- owner: WREN
- area: `src/research.ts` (`parseResearchPlan`)

**Evidence**
- `src/research.ts:209-231` — `parseResearchPlan` first tries the whole
  `{…}` span, then scans balanced objects by counting `{` and `}` with no
  string/escape state (`217-229`).

**Now**
If the whole-span attempt fails (for example a trailing note such as
`Note: }` after the plan) and a plan step item or label contains an unmatched
`{` or `}`, the balanced scanner counts that brace as JSON structure. Depth
never returns to zero at the real end of the plan, so `parseResearchPlan`
returns `null`; the planning flow then spends a repair call and falls back to
the deterministic default plan. A matching brace inside a string can also
close the object early and drop the rest.

**Why it matters**
Research plans often contain braces in wording (a template, a code snippet, a
set notation). The plan the model wrote is thrown away even though it is valid
JSON and a plain `JSON.parse` would accept it; the user sees the "default
plan" warning and loses their tailored steps.

**Change**
Track JSON string and escape state in the balanced scanner so braces inside
strings do not change depth. No persisted-shape change.

**Verification**
- Test added: `src/research.test.mjs` — `a plan with a brace inside a step item still parses before trailing prose`.
- Gates: not run locally (no shell). Pending CI on the PR.
- Verified by WREN on 2026-12-15 (pending).

**PR**
- branch: `findings/wren/wren-01-plan-braces`
- PR: pending
