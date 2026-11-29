# Feature backlog

The best remaining work, refreshed 29 November 2026 after a source pass over the
whole app. Shipped ideas were removed rather than left as open: conversation
paths with side-by-side compare, Arena, shared settings primitives, palette
coverage for every setting, drag-and-drop attachment ordering, the context and
cost meters, truncation badges, two-revision workspace diffs and local file
editing are all in the app now. Where an older idea survives only partly, the
remaining gap is stated.

Nothing below is built yet. Ordering is by value to a reader of this app, not by
effort.

## Signature bets

### Prove the answer, not just the citation

- **Claim ledger** — citation repair checks that ids exist, not that a sentence
  is supported. Split each finished reply into sentences, retrieve the closest
  source or tool-result passage with the local ranker already used for recall,
  and mark every sentence as supported, weak or unsupported. A click opens the
  exact passage. Run a verifier model only over the weak set, so an unsupported
  sentence costs one small check instead of a whole re-answer. This is the trust
  feature a hosted chat cannot copy without seeing your sources and tools.
- **Context receipt** — every send already assembles a system prompt, recalled
  memories, a pinned reply, a compaction handoff, attachments and tool schemas.
  Show that assembly beside the reply: tokens per item, why it was included
  (matched memory, pinned, recent turn) and what was trimmed away. Each row can
  be switched off for one resend, turning prompt debugging into an experiment.
  Today only the aggregate ring and an advanced raw system-prompt toggle exist.

### Make the models earn their place

- **Prompt regression suite** — any exchange can become a saved test: prompt,
  attachments and assertions (must contain, must not invent, valid JSON, cites
  at least two sources, workspace produces a file that parses, latency under a
  limit). Run the suite against chosen models or a playlist and show a pass
  matrix with cost and median latency; export it as JSON. This reuses `stream`,
  the code sandbox for file checks and the Arena judge for subjective criteria,
  and turns model choice from vibes into evidence.
- **Personal leaderboard** — Arena records runs but no standing. Aggregate them
  into an Elo/Bradley–Terry rating per benchmark with confidence, and plot
  quality against cost and latency. Judging is already blind (the prompt uses
  labels, not names), so keep that and show the mapping only with the result.
  Recommend "best value" and "best ceiling" separately, and offer "use this
  model for a new chat" once per-chat models land.
- **Model picker as a decision tool** — the picker shows names and providers.
  Add context window, input/output price, vision and file support, and measured
  median latency from local usage, plus a "fits this draft" badge and filters
  for capability and budget. Most of the data already exists in endpoint
  metadata and the usage ledger.

### Keep the thread, not just the transcript

- **Per-chat model and sampling** — the highest-value conventional gap. Snapshot
  endpoint, model, temperature, top-p, max tokens and effort into a chat on its
  first send, show an "inherits global" badge, and stop a global switch from
  changing the next send in every other chat. Helper tasks (title, recall,
  compaction) stay global.
- **Continuity brief** — one action distils a chat into an editable brief: goal,
  decisions, constraints, open questions, files and key sources, and next steps.
  Start a fresh chat from it, hand it to a different model, or export Markdown.
  Compaction already writes a handoff, but hides it and only uses it to replace
  old turns in the same chat.
- **Ask your history** — a question box over every local chat. Use the existing
  BM25 recall to gather candidates, let a model answer, and footnote each claim
  with a chat/message link that jumps and flashes. No embeddings or server
  needed, and it works across projects, archived chats and temporary chats that
  have not expired.

## Conversation and agency

- **Reply diff** — variants and paths can be stepped through but not compared
  as changes. Add a word-level diff between any two replies for the same prompt,
  with citations, tool calls and workspace changes summarised, and label the
  result "same answer, new wording" versus a substantive change.
- **Path-scoped workspace views** — paths fork messages but all share one live
  workspace. Let each path remember the revision it was written against, show a
  "files differ from the current path" badge, and offer a file-tree diff between
  two paths.
- **Approval inbox** — the sidebar marks a chat that is waiting, but answering
  means switching to it. Add a tray that lists every pending call with its tool,
  clipped arguments, risk (write, network, private data) and inline Allow/Deny,
  plus "always allow for this chat", without leaving the current conversation.
- **Steerable queue** — sends queued during a reply can be waited for, not
  edited. Show the queue under the composer, allow edit, reorder, delete and
  "send now" (interrupt the current turn), and carry attachments with reordered
  items.

## Research and knowledge

- **Spend ceiling with a graceful stop** — tiers cap searches and time but not
  money. Add an optional dollar ceiling that stops searching when reached and
  writes an evidence-only report listing what is still unverified. Spend is
  already measured per run, so the missing part is the policy and the report.
- **Stop with a partial deliverable** — Stop currently marks a run stopped and
  keeps its evidence, but writes no closing report. Offer "write what we have"
  with a coverage note and an export of the evidence table, instead of making
  the reader start over or read the raw trace.
- **Multi-query rounds** — one query per call is right for chat, but research
  pays a round trip per query. Accept two or three partitioned queries in one
  call, dedupe by URL, and keep run-wide source ids.
- **Evidence library and watches** — save a query, its provider and its results
  as a reusable pack; re-run it and see only what is new since last time, and
  attach a pack to any chat or research brief. The search cache is transient,
  so today a good query cannot be kept or watched.

## Workspace

- **Runnable preview** — the workspace preview uses `sandbox=""`, so a generated
  page's scripts never run; Preview shows markup and CSS only. Add a Run mode
  that uses `allow-scripts` without `allow-same-origin`, injects a CSP that
  blocks network access, captures console errors and uncaught rejections, and
  offers "send these errors to the model". Artifacts already use this sandbox
  pattern, so the security model is understood.
- **Checks bench** — the preview renders a project but never says whether it
  works. Let the model write a `checks.md` or a small test file, add a Run
  button that executes JavaScript checks in the existing sandbox (or in the
  runnable preview above), show pass/fail in the panel, and offer "fix these"
  with the failures attached.
- **Cross-file find and replace** — the panel searches nothing; only the model
  can grep the workspace. Add a find bar with match preview, jump-to-line and a
  replace-all action with an undoable revision, plus an "ask AI to apply" path
  for semantic replacements.
- **Read-range precision** — any line-range read currently satisfies
  read-before-write. Track which ranges were actually seen so a patch outside
  them asks for one more read, instead of accepting a stale mental model of the
  file.

## Models and routing

- **Per-model notes** — attach a short instruction note to a model or endpoint
  ("prefers XML tool calls", "keep prompts under 8k", "answers best in French")
  and append it only when that model is chosen. Qualities are per chat and
  global today, so guidance follows the conversation rather than the model.
- **Price freshness** — stamp every model price with its source and the date it
  was observed, mark estimates that use an old price, and warn when a catalog
  refresh leaves a price stale.

## Tools and MCP

- **Strict schemas and tool choice** — emit provider-strict schemas, then offer
  Auto / Required / None and a parallel-call switch per turn. Today
  `tool_choice` is always `auto` and the shared schemas are not strict, so bad
  arguments fail at execution instead of in the sampler.
- **Deferred tool definitions** — past roughly twenty tools, send names and
  one-line descriptions and add a `tool_search` loader that returns the full
  schema. This matters most with several MCP servers, whose schemas are re-sent
  on every round.
- **MCP hygiene** — calls run in parallel today. Serialise side-effecting calls
  using `readOnlyHint` where a server sends it, page large results with a
  cursor, stream progress notifications, and remember a per-server approval
  policy so a mixed read/write server is not all-or-nothing.
- **Retry one step** — a failed tool call is explained to the model but cannot
  be retried alone. Add a retry action in the process log that re-runs only that
  call and continues the same reply without rerunning successful steps.

## Data and reliability

- **Workspaces in backups and exports** — the daily local backup and the config
  export carry chats and settings but no workspace files (a manual zip download
  per project is the only copy path), even though generated projects are among
  the   hardest things to recreate. Add an optional Workspaces category (default on
  for local backups) with a size cap and manifest, so a cleared browser or a
  move to another device does not lose the files. A portable session bundle —
  chat, chosen workspace revision, sources and an attachment manifest — would
  cover the same need in one file, and could also be written to an encrypted
  file on a schedule.
- **Backups that admit failure** — `maybeRunDailyBackup` marks the day before
  writing, so a failed IndexedDB write suppresses retries for 24 hours while
  "last backup" still shows an attempt time. Track last success separately,
  retry with a short backoff after failure, and surface the error.
- **Sync conflict comparison** — a conflict shows message counts and the last
  visible line per side. Add a side-by-side message diff and a workspace file
  diff before "restore this side".
- **Share expiry and revoke** — share links have history but no expiry, revoke
  or view count. Add an expiry choice, a server-side delete, and a quiet "n
  views" indicator on the link row.
- **Commit generations** — persist an explicit generation per chat and
  workspace so recovery can distinguish a stale mirror from a newer edit or
  deletion after an interrupted write.

## Performance and polish

- **Two-sided transcript windowing** — a moving window keeps the DOM bounded,
  but "show earlier" widens it and the old end never trims. Make it a true
  sliding window with anchored scroll position, working find/jump, and a
  screen-reader order that matches the visual one.
- **Heavy settings tabs** — Usage stats and Arena are already lazy; Endpoints
  and Tools still ride the main Settings chunk. Split the largest tabs and warm
  them on pointer intent.
- **Settings triage** — pin frequently used sections, show the last few opened,
  and add "reset this section" beside each heading. The palette already finds
  every section, so this is about repeat visits, not discovery.
