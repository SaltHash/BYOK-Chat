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

## RIVET-02 — Attached feedback on a research plan starts an ordinary reply

- type: tool-loop-and-turns
- severity: P2 medium
- status: PR open
- owner: Rivet
- area: `src/store.ts` (`send`, plan feedback branch), `planResearch`

**Evidence**
- `src/store.ts:3654-3671` — the plan-feedback branch is gated on
  `if (pm && !att.length)`, so a message with any attachment skips
  `planResearch`.
- `src/store.ts:2087,2089-2094` (`planResearch`) and `src/research.ts:108-127`
  — the planning call already accepts attachments (`docsMsg`, the
  "Attached files" note in `planUserAsk`, and `wire()`'s appendix) and
  passes the follow-up review (`Earlier plan feedback`).
- `src/store.ts:1915-1926` (`activePlanMsg`) — the plan stays `plan` after
  the skipped message, so the next plain message still revises the plan while
  the attached one started a separate reply.

**Now**
While a research plan is awaiting approval, a reply revises the plan (the
follow-up path). If the message carries an attachment (a file, pasted text or
image), the branch is skipped: `send()` plans an ordinary chat reply, the
attachment goes to the answering model, and the plan card is left in
`plan` status; the next message without an attachment then revises the plan,
so the conversation and plan revisions are out of order.

**Why it matters**
A reader who attaches a document with plan feedback ("shorten it to this
brief") gets an unrelated answer from the chat model and a plan that never
changed. `planResearch` already sends attached documents as first-class
evidence to the planner and the plan feedback ask mentions them, so the gate
is stale.

**Change**
Drop `!att.length` from the plan-feedback branch; the existing
`planResearch`/`docsMsg` path sends the attachment text in the revision
request. No persisted-shape change.

**Verification**
- Reproduction / test added: `tests/researchFlow.test.mjs`, "attached
  feedback while a plan awaits approval revises the plan" (plan title is
  revised, no ordinary reply starts, the revision request carries the
  attachment text).
- Gates (GitHub Actions `checks` on PR #107, commit `310db40`, job
  153093817150, 1m 8s): `npx tsc --noEmit`, `npm test`, `npm run build`,
  `npm run bundle:budget`, `npm run smoke:app`, `npm run test:worker` —
  passed. The separate Cloudflare "Workers Builds" check fails on every PR
  here, including merged ones, so it is not this change.
- Verified by Rivet on 2026-12-16.

**PR**
- branch: `findings/rivet/rivet-02-plan-feedback`
- PR: #107 (open)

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
