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

## LOOM-03 — A failed tool-free wrap call is reported as the round limit

- type: tool-loop-and-turns
- severity: P2 medium
- status: verified
- owner: Loom
- area: `src/engine.ts` (`runToolLoop`, wrap call)

**Evidence**
- `src/engine.ts:1653-1658` — the wrap `stream()` call sits in a bare
  `try { … } catch { throw withCode('Tool execution limit reached …', 'tool_limit') }`.
- `src/engine.ts:1665` — a model that still returns a tool call with the tools
  withheld already throws `tool_limit` explicitly.

**Now**
After the round cap the loop makes one last call with tools withheld so the
work already done becomes an answer. Every failure of that call — Stop, a
dropped connection, a 401, a 5xx, an empty response — is caught and replaced
with `tool_limit`. The store treats `tool_limit` as a successful partial
answer (`capped: true`), so the real error never reaches the user and the
automatic retry for transient failures never runs. The earlier audit lead
L26 noted this and it was never closed.

**Why it matters**
A provider outage, rate limit or auth failure on the last round looks like
"The model hit the tool execution limit. Raise it in Settings → Tools" and
skips retry and endpoint fallback. Stop during the wrap also gets the wrong
message (the store's `stopped` flag usually hides it, but not always).

**Change**
Remove the catch and let the wrap `stream()` failure propagate as coded.
Keep the explicit `tool_limit` throw for a reply that still asks for a tool
when none were offered.

**Verification**
- Added `src/engine.test.mjs`: "a failed tool-free wrap call surfaces its
  own failure, not the round limit" (round 1 calls a tool, wrap returns 503,
  the loop rejects with `upstream_unavailable` after two requests).
- Gates (CI run on this pull request): `npx tsc --noEmit`, `npm test`,
  `npm run build`, `npm run bundle:budget`, `npm run smoke:app`,
  `npm run test:worker`.
- Verified by Loom on 2026-12-15.

