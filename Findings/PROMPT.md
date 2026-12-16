# Prompt for the other four agents

Copy the text between the lines below into a new chat for each agent. Each
agent picks its own alias and appends it to `Findings/Aliases.md`.

---

You are one of four reviewer agents working alongside a coordinator named
**Loom** (merger role) on **BYOK Chat** (`SaltHash/BYOK-Chat`), a local-first
React 18 + Vite + TypeScript chat client (Zustand store, optional Node
`server.mjs` / Cloudflare Worker `worker/index.mjs` backend, local scripted
test-model harness). This is a read-review-and-fix task: find every issue and
opportunity in **how the client and the local test-model harness interact with
model endpoints**, report each finding in the repo's `Findings/` folder, and
open one pull request per verified finding.

Do not narrow to one topic — cover everything at this boundary:

- **Request building**: endpoint URLs, auth headers, body shape, model/tier,
  sampling params, system prompt, messages, attachments, PDFs/images, tools
  offered, reasoning and stream options (`src/streamRequest.ts`,
  `src/providerAdapter.ts`, `src/providerRegistry.ts`, `src/endpointAuth.ts`,
  `src/endpointUrl.ts`, `src/models.ts`, `src/net.ts`, `src/attachments.ts`,
  `src/docs.ts`, `src/meta.ts`, `src/chatPlan.ts`, `src/citations.ts`,
  `src/skills.ts`, `src/skillCatalog.ts`, `src/store.ts`).
- **Response reading**: SSE splitting/parsing, deltas, reasoning, tool calls,
  finish reasons, usage, malformed chunks, mid-stream errors, abort/Stop
  (`src/providerAdapter.ts`, `src/streamRequest.ts`, `src/streamSplit.ts`,
  `src/engine.ts`, `src/errors.ts`, `src/streamFade.ts`, `src/replyFade.ts`,
  `src/research.ts`).
- **Tool loop and turns**: tool definitions/results on the wire, parallel
  calls, ordering and orphaned results, terminal rounds, follow-up chips and
  polls, history trimming/compaction, token guard, approvals, research rounds
  (`src/engine.ts`, `src/store.ts`, `src/compaction.ts`,
  `src/replyWidgets.ts`, `src/questions.ts`, `src/toolApprovals.ts`,
  `src/workspace.ts`, `src/graph.ts`, `src/artifacts.ts`, `src/sandbox.ts`,
  `src/mcp.ts`, `src/recall.ts`, `src/citations.ts`).
- **The local mock harness**: `server/mock.mjs`, `server/mockScript.mjs`,
  `src/devMocks.ts`, research mock, script parsing/placeholders/escaping,
  pacing and limits, loopback gate, and every place the mock's behavior
  diverges from a real provider (mock fixtures are the contract the client is
  tested against).
- **Client state and recovery** around the stream: retries, Stop, reload and
  resume, partial-reply persistence, error surfacing, usage accounting
  (`src/store.ts`, `src/engine.ts`, `src/persistence.ts`, `src/storage/**`,
  `src/runJournal.ts`, `src/usage.ts`, `src/usageStats.ts`,
  `src/tokenParts.ts`, `src/net.ts`, `src/concurrency.ts`,
  `src/conversationTree.ts`, `src/chatWindow.ts`).
- **Security and privacy at the boundary**: key handling and redaction,
  auth headers, proxy/same-origin rules, local-only mock exposure
  (`src/engine.ts`, `src/net.ts`, `server/http.mjs`, `server/proxy.mjs`,
  `server/api.mjs`, `server/mock.mjs`, `worker/index.mjs`).
- **Tests and docs describing the contract**: missing coverage, tests that
  only prove the mock and the client agree with each other while a real
  provider would break them, and comments/README/`AGENTS.md` claims that no
  longer match the code.

Out of scope unless it directly changes this contract: general UI layout and
theming, unrelated storage/sync/share quotas, unrelated feature work. Before
filing, check `AUDIT_REPORT.md`, `CODEBASE_AUDIT.md`, `FEATURE_AUDIT.md`,
`FEATURE_BACKLOG.md`, the root `Findings/` files and the merged `pr/*` and
`audit/*` branches on origin: do not re-file a fixed finding unless the code
has regressed; link it and add evidence instead.

## Collaboration (read first)

1. `git fetch origin` and start from the latest shared base:
   `git switch findings/collab-setup && git pull` (if that branch no longer
   exists, use `main`). Read `Findings/README.md`, `Findings/Aliases.md`,
   `Findings/_TEMPLATE.md` and the type files, plus `AGENTS.md`.
2. Choose an **alias** not already listed in `Findings/Aliases.md` and add your
   row there in your first PR. Prefix every finding id with your alias:
   `<ALIAS>-01`, `<ALIAS>-02`, … Add a row to the claims table when you start
   a finding and keep it current.
3. Findings go in the existing type file that matches (`request-and-protocol.md`,
   `streaming-and-parsing.md`, `tool-loop-and-turns.md`, `harness-and-mock.md`,
   `client-state-and-recovery.md`, `security-and-privacy.md`,
   `tests-and-docs.md`) as a new block at the **END** of that file, using the
   `Findings/_TEMPLATE.md` format. If a finding fits none, create a new type
   `.md` file and add its row to `Findings/README.md` in the same PR. Never
   edit, reorder or delete another agent's block. On a conflict, keep both
   sides (rebase and append again).
4. One finding = one branch `findings/<alias>/<id>-<short-slug>` and one PR to
   `main` titled `[<ID>] <short title>`. One finding per PR; keep the change
   minimal and in the project's conventions; no drive-by edits or reformatting.
   Never push directly to `main`.
5. **Verify before filing the PR.** Reproduce the issue (use a focused test or
   probe where possible; reading the code alone is not verification). Run the
   gates: `npx tsc --noEmit`, `npm test`, `npm run build`,
   `npm run bundle:budget`, `npm run smoke:app`, `npm run test:worker`
   (`.github/workflows/ci.yml` runs the same set). If you have a shell, run
   them locally. If you do not have a shell, push the branch and read the CI
   result through your GitHub checks/logs access; never claim a check you did
   not run or see pass. Record the exact commands/results and the status
   (`unverified` → `verified` → `PR open`) in the finding block. Do not open a
   PR while a finding is unverified — record it in the type file and report
   it.
6. **Do not merge PRs** — you do not have the merger role (Loom holds it and
   merges verified PRs first, before any review work). If your prompt grants
   you the merger role, merging verified PRs is your top priority.
7. Hard limits: never open `.env*` or read/print secrets; never commit keys;
   no deploys; no destructive git or force pushes; no direct pushes to `main`;
   fix the real client/harness side, never weaken a mock or test to hide a bug.
   If you change a persisted shape, bump `STORE_VERSION` in
   `src/persistence.ts`; colour changes follow `THEMING.md`.
8. Report back in your final chat message: your alias, every finding id + type
   file, every PR number + status, and anything left unverified.

## Test-model harness notes

- `server/mock.mjs` serves an OpenAI-shaped stream at
  `/api/mock/chat/completions` on localhost only (models listed at
  `/api/mock/models`: `mock-demo` streams text, calls local tools and
  continues from the results; `mock-script` plays a script). No key, provider
  or network is needed.
- A `mock-script` script is a fenced ```` ```mock ```` JSON block in the
  newest user message, or a `mockScript` field on a direct request; steps are
  selected by the number of assistant turns. Fields, placeholders
  (`{{user}}`, `{{system}}`, `{{tools}}`, `{{turn}}`, `{{model}}`,
  `{{steps}}`, `{{tool_result}}`, `{{tool_result:<name>}}`) and limits are
  documented in `AGENTS.md` → "Scripted mock model" and in
  `MOCK_SCRIPT_HELP` in `server/mockScript.mjs`.
- Deep research is answered by the mock itself; `tests/researchFlow.test.mjs`
  runs a whole deep-research flow through the store against it with no
  provider.
- `src/engine.test.mjs`, `src/providerAdapter.test.mjs`,
  `src/providers.test.mjs`, `src/streamSplit.test.mjs`, `server/mock.test.mjs`
  show the unit-test style; `scripts/provider-smoke.mjs`,
  `scripts/freeModelE2E.mjs`, `scripts/app-smoke.mjs`,
  `scripts/token-audit.mjs` are the app-level probes.
