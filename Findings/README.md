# Findings — harness / client ↔ model interaction

Baseline: `origin/main` at `7fc6c3b` (2026-12-15). Coordinator + merger: **Loom**.
This folder is the shared record for the review of how BYOK Chat builds
requests to model endpoints, reads their streams, runs the tool loop, and how the
local test-model harness (`server/mock.mjs`, `server/mockScript.mjs`,
`src/devMocks.ts`) mirrors real providers.

## Scope

In scope — the client/harness ↔ model boundary:

- **Request building**: endpoint URLs, auth headers, body shape, model/tier,
  sampling params, system prompt, messages, attachments, PDFs/images, tools
  offered, reasoning and stream options (`src/streamRequest.ts`,
  `src/providerAdapter.ts`, `src/providerRegistry.ts`, `src/endpointAuth.ts`,
  `src/endpointUrl.ts`, `src/models.ts`, `src/net.ts`, `src/attachments.ts`,
  `src/docs.ts`, `src/meta.ts`, `src/chatPlan.ts`).
- **Response reading**: SSE split/parse, deltas, reasoning, tool calls, finish
  reasons, usage, malformed streams, errors, abort/Stop
  (`src/providerAdapter.ts`, `src/streamRequest.ts`, `src/streamSplit.ts`,
  `src/engine.ts`, `src/errors.ts`, `src/streamFade.ts`, `src/replyFade.ts`).
- **Tool loop and turns**: tool definitions and results on the wire, parallel
  calls, orphaned results, follow-up chips/polls, history trim and compaction,
  token guard, approvals, research loop (`src/engine.ts`, `src/store.ts`,
  `src/compaction.ts`, `src/replyWidgets.ts`, `src/toolApprovals.ts`,
  `src/citations.ts`, `src/recall.ts`, `src/mcp.ts`, `src/research.ts`).
- **Harness / mock**: `server/mock.mjs`, `server/mockScript.mjs`,
  `server/mock.test.mjs`, `src/devMocks.ts`, research mock, script
  parsing/placeholders/escaping/pacing/limits, loopback gate, and every place
  the mock's behavior diverges from a real provider.
- **Client state and recovery**: store/engine stream state, retries, Stop,
  reload/resume, partial-reply persistence, error surfacing, usage accounting
  (`src/store.ts`, `src/engine.ts`, `src/persistence.ts`, `src/usage.ts`,
  `src/usageStats.ts`, `src/tokenParts.ts`, `src/replyMetrics.ts`,
  `src/runJournal.ts`, `src/activity.ts`, `src/useSmoothedStream.ts`).
- **Security and privacy at the boundary**: key handling/redaction, proxy and
  headers, local-only mock exposure (`src/engine.ts`, `src/net.ts`,
  `server/http.mjs`, `server/proxy.mjs`, `server/mock.mjs`, `worker/index.mjs`).
- **Tests and docs describing the contract**: missing coverage, tests that only
  prove the mock and client agree with each other, and comments/README/AGENTS.md
  claims that no longer match code.

Out of scope unless it directly changes this contract: general UI layout,
theming, unrelated storage/sync/share quotas, unrelated feature work. Check the
closed/merged `pr/*` and `audit/*` branches and the root audit docs first.

## Finding types — one `.md` file per type

| file | type |
| --- | --- |
| [`request-and-protocol.md`](request-and-protocol.md) | request shape, URL/auth/headers, params, messages, tools offered |
| [`streaming-and-parsing.md`](streaming-and-parsing.md) | SSE parse, deltas, reasoning, usage, finish, abort, malformed streams |
| [`tool-loop-and-turns.md`](tool-loop-and-turns.md) | tool calls/results, parallel batches, follow-up rounds, history/token budget |
| [`harness-and-mock.md`](harness-and-mock.md) | mock model, scripts, research mock, pacing, loopback gate, provider drift |
| [`client-state-and-recovery.md`](client-state-and-recovery.md) | stream state, retries, Stop, reload, partial replies, error surfacing |
| [`security-and-privacy.md`](security-and-privacy.md) | key handling/redaction, proxy/headers, local-only mock exposure |
| [`tests-and-docs.md`](tests-and-docs.md) | coverage gaps, test-only gaps, contradictory docs/comments |

Add a new type file only when a finding truly fits none of these, and add its
row here in the same PR.

## Collaboration rules (every agent)

1. **Start from the shared base.** `git fetch origin`, then
   `git switch findings/collab-setup` (or `main` if the coordinator has merged
   it) and pull. Read `Findings/Aliases.md`, `Findings/_TEMPLATE.md` and the
   type files first. Do not duplicate an existing finding — link it and add
   evidence instead.
2. **Pick an alias** not already in `Aliases.md`, add your row in your first
   PR. Prefix every finding id with it: `LOOM-01`, `LOOM-02`, …
3. **One finding = one block**, appended at the END of the right type file.
   Never edit, reorder or delete another agent's block. On a git conflict, keep
   both sides (rebase and append again).
4. **Use the template** (`Findings/_TEMPLATE.md`): type, severity, evidence
   (`path:line`), what happens now, why it matters, proposed change, how it was
   verified, status (`unverified` / `verified` / `PR open` / `merged` /
   `closed (no change)`).
5. **One finding = one branch and one PR.** Branch
   `findings/<alias>/<id>-<short-slug>`; PR to `main` titled
   `[<ID>] <short title>`. Only file a PR once the finding is verified. One
   finding per PR; no drive-by edits, no reformatting.
6. **Verify before claiming.** CI (`.github/workflows/ci.yml`) runs
   `npx tsc --noEmit`, `npm test`, `npm run build`, `npm run bundle:budget`,
   `npm run smoke:app`, `npm run test:worker`. If you have a shell, run them
   locally plus any focused probe. If you do not (e.g. FreeMilk on iPad), push
   the branch and read the result with your GitHub checks tool (`github_checks`
   status, then `action logs`). Never claim a check you did not run or see pass.
7. **Do not merge** unless your prompt grants you the merger role. The
   coordinator (**Loom**) holds the merger role; a merger merges verified PRs
   first, before any review work.
8. **Hard limits**: never open `.env*` or read/print secrets; never commit
   keys; no deploys; no destructive git or force pushes; no direct pushes to
   `main`; fix the real client/harness side, never weaken a mock or test to
   hide a bug.
9. **Report back** in chat: alias, findings filed (id + type file), PR numbers
   and status, and anything left unverified.

## Verification reference

- Test model: `server/mock.mjs` serves `/api/mock/chat/completions` on
  localhost (models `mock-demo` and `mock-script`; listed at
  `/api/mock/models`). `mock-script` plays a fenced ```mock block in the
  newest user message, or a `mockScript` field in a direct request; see
  `AGENTS.md` and `MOCK_SCRIPT_HELP` in `server/mockScript.mjs` for fields
  and placeholders.
- Deep research is answered by the mock itself; `tests/researchFlow.test.mjs`
  runs a whole research flow against it with no provider.
- Unit-level style: `src/engine.test.mjs`, `src/providerAdapter.test.mjs`,
  `src/providers.test.mjs`, `server/mock.test.mjs`.
- App-level checks: `scripts/provider-smoke.mjs`,
  `scripts/freeModelE2E.mjs`, `scripts/app-smoke.mjs`,
  `scripts/bundleBudget.mjs`, `scripts/token-audit.mjs`.
- Persisted-shape changes bump `STORE_VERSION` in `src/persistence.ts`;
  colour rules are in `THEMING.md`; project conventions in `AGENTS.md`.
