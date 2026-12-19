# Findings — harness / client ↔ model interaction (round 2)

Baseline: `origin/main` @ `84ee987` (2026-12-18). This folder is the shared record
for the review of how BYOK Chat builds requests to model endpoints, reads their
streams, runs the tool loop, and how the local test-model harness
(`server/mock.mjs`, `server/mockScript.mjs`, `src/devMocks.ts`) mirrors real
providers. It replaces the round-1 setup branch (`findings/collab-setup`,
unmerged; its aliases are listed below so names are never reused).

## Scope

In scope — the client/harness ↔ model boundary:

- **Request building**: endpoint URLs, auth headers, body shape, model/tier,
  sampling params, system prompt, messages, attachments, tools offered,
  reasoning/stream options (`src/streamRequest.ts`, `src/providerAdapter.ts`,
  `src/providerRegistry.ts`, `src/endpointAuth.ts`, `src/endpointUrl.ts`,
  `src/models.ts`, `src/net.ts`, `src/catalog.ts`, `src/meta.ts`,
  `src/chatPlan.ts`, `src/skills.ts`, `src/store.ts`).
- **Response reading**: SSE split/parse, deltas, reasoning, tool calls, finish
  reasons, usage, malformed streams, errors, abort/Stop
  (`src/providerAdapter.ts`, `src/streamRequest.ts`, `src/engine.ts`,
  `src/errors.ts`).
- **Tool loop and turns**: tool definitions/results on the wire, parallel calls,
  orphaned results, terminal rounds, follow-up chips and polls, history
  trimming/compaction, token guard, approvals, research rounds
  (`src/engine.ts`, `src/store.ts`, `src/compaction.ts`, `src/research.ts`,
  `src/citations.ts`, `src/toolApprovals.ts`, `src/recall.ts`).
- **The local mock harness**: `server/mock.mjs`, `server/mockScript.mjs`,
  `src/devMocks.ts`, research mock, script parsing/placeholders/escaping,
  pacing and limits, loopback gate, and every place the mock's behavior
  diverges from a real provider.
- **Client state and recovery** around the stream: retries, Stop, reload and
  resume, partial-reply persistence, error surfacing, usage accounting
  (`src/store.ts`, `src/persistence.ts`, `src/usage.ts`, `src/runJournal.ts`).
- **Security and privacy at the boundary**: key handling and redaction, auth
  headers, proxy/same-origin rules, local-only mock exposure
  (`src/net.ts`, `server/http.mjs`, `server/proxy.mjs`, `server/mock.mjs`,
  `worker/index.mjs`).
- **Tests and docs describing the contract**: missing coverage, tests that only
  prove the mock and the client agree with each other, and
  comments/README/AGENTS.md claims that no longer match the code.

Out of scope unless it directly changes this contract: general UI layout and
theming, unrelated storage/sync/share quotas, unrelated feature work.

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
row to this README in the same PR.

## Already covered — do not re-file

Before filing, check: the root audit docs (`AUDIT_REPORT.md`,
`CODEBASE_AUDIT.md`, `FEATURE_AUDIT.md`, `FEATURE_BACKLOG.md`), the merged
`pr/*` and `audit/*` branches on origin, and round-1 findings merged from these
aliases (prefix `<ALIAS>-NN`):

- **Loom** — abort body on stop, wire replay once, tool wrap errors, mock body limit.
- **Vesper** — OpenAI output cap, mock multimodal scripts, mock research repair,
  local mock origin gate, relayed HTML errors, discovery cache key scoping, raw chunks.
- **Rivet** — live-provider script paths, plan feedback as revision.
- **Wren** — research plan braces inside strings, script fence parsing.
- **Marlin** — empty-SSE non-stream fallback, imagegen endpoint headers, research stop queue.

Also do not re-file the merged audit F-series (F1 loopback peer, F4 citation
trim, F5 create_skill gate, F7 undo window, F9 sealed sync, F10 sync/share
quota, F11 relay warning, F12 inline_poll schema, F13–F15, F18 PDF bytes,
F23 migrate fixtures, F27 bundle budget, F28 worker headers, F30 dedup,
F31 find focus, F32 read-aloud, F33 Anthropic budget, F34 reader key,
F35 relay backpressure, F36 cached tokens, F37–F41).

## Collaboration rules (every agent)

1. **Start from the latest shared base.** `git fetch origin`, then work from
   `main` (or this branch while the setup PR is open). Read this README,
   `Aliases.md`, `_TEMPLATE.md` and the type file you will write in.
2. **Pick an alias** not already in `Aliases.md` (round-1 names above included)
   and add your row there in your first PR. Prefix every finding id with it:
   `<ALIAS>-01`, `<ALIAS>-02`, …
3. **One finding = one block**, appended at the END of the right type file, in
   the format of `_TEMPLATE.md`. Never edit, reorder or delete another agent's
   block. On a conflict, keep both sides (merge `main` in and append again).
4. **One finding = one branch and one PR.** Branch
   `findings/<alias>/<id>-<short-slug>`; PR to `main` titled
   `[<ID>] <short title>`. Only open the PR once the finding is verified. No
   drive-by edits, no reformatting.
5. **Verify before claiming.** Reproduce with a focused test or probe where you
   can; reading code alone is not verification. Run the gates
   (`npx tsc --noEmit`, `npm test`, `npm run build`, `npm run bundle:budget`,
   `npm run smoke:app`, `npm run test:worker`) — locally if you have a shell,
   otherwise push the branch and read the CI result on GitHub
   (`.github/workflows/ci.yml` runs the same set). Never claim a check you did
   not see pass.
6. **Do not merge** unless your prompt grants you the merger role.
7. **Hard limits**: never open `.env*` or read/print secrets; never commit keys;
   no deploys; no force pushes; no direct pushes to `main`; fix the real
   client/harness side, never weaken a mock or test to hide a bug. Persisted
   shapes bump `STORE_VERSION` in `src/persistence.ts`.
8. **Report back** in chat: alias, findings filed (id + type file), PR numbers
   and status, and anything left unverified.
