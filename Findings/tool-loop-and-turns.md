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

## SAKER-02 — Deep-research requests trim history without counting the evidence they append

- type: tool-loop-and-turns
- severity: P2 medium
- status: unverified
- owner: Saker
- area: `src/store.ts` (`runResearch` → `wireRounds`)

**Evidence**
- `src/store.ts:2301-2318` — `wireRounds` trims `histFor()` against
  `ctxLimit` with no reserve (`trimHistory(base, { limit: ctxLimit, sys:
  system, charsPerToken: cpt, keepStart })`), then appends the compacted
  research rounds (`built`), an optional mid-run focus and any `tail` messages.
- `src/store.ts:2492-2504` — the report pass builds a user ask with
  `withReportEvidence(..., evidenceLimit)` where `evidenceLimit` is 25% of the
  context limit (at least 24,000 characters), and passes it as `tail`; the
  live search rounds likewise add tool calls and results after the trim.
- `src/store.ts:233-239` — `contextBudget` already computes a reply reserve
  (`4,000–16,000` tokens), but research never passes it to `trimHistory`.

**Now**
A long chat can make `trimHistory` keep history up to the full context
limit; the appended report evidence (up to 25% of the window), retained tool
evidence and round prose then go on top, so the request exceeds the model's
window. A smaller context window is even more exposed: `evidenceLimit` has a
24,000-character floor regardless of the limit. The same trim also ignores
the live tool rounds during the search phase.

**Why it matters**
Deep research is the most context-hungry flow in the app: it keeps a long
chat, compacts rounds, and then appends a large evidence block. When the
combined request crosses the window the provider rejects the report (or the
model silently truncates), after all the searches were paid for. The trim
log also claims the request was kept within the limit when it was not.

**Change**
In `wireRounds`, build the appended wire messages (`steer`, `built`, `tail`),
estimate their tokens, and pass `reserve + extraTokens` to `trimHistory`;
reuse `contextBudget` for `cpt`, `limit` and `reserve` in `runResearch`. No
persisted-shape change (`STORE_VERSION` untouched).

**Verification**
- Reproduction test added: `tests/researchFlow.test.mjs`, "the deep-research
  report leaves room for the evidence and ask it appends" (a long chat with a
  20,000-token window; the captured report request must fit).
- Gates: no shell on this device; CI gate will be read on the PR checks.
- Verified by Saker on 2026-12-19 (pending CI).

**PR**
- branch: `findings/saker/saker-02-research-context-budget`
- PR: pending
