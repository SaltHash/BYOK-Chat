> Pass 2 status 2026-12-09T01:58Z: F31-F36 are in the canonical run note at
> /home/icodebugs/Documents/Obsidian Vault/Projects/byok-chat/Runs/2026-12-09-general-audit/Findings.md
> (vault). This repo copy stops at F30.

# General audit — findings

Run: 2026-12-09 · folder: `Runs/2026-12-09-general-audit/` · leader: Forge

Pass 1 filed 2026-12-09T01:44Z from five lens reports (Slate, Tally, Bulwark,
Flint, Cobble), read-only. Sorted by impact, highest first. The seeded F1/F2
from the baseline are superseded by F6 and F2/F4 below. No code has been
changed in pass 1; every "impl a" still needs consensus (diagnosis + code)
before a fix, per skill section 7.

| # | finding | impact | owner | impl | status | PR | merged | date |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| F1 | "Localhost" decided by client Host header: unauthenticated SSRF to private/metadata addresses on the Node host | 5 | Bulwark | a | open | — | — | 2026-12-09 |
| F2 | Widget tools (chip/poll) force a whole second request on most replies | 5 | Tally | a | open | — | — | 2026-12-09 |
| F3 | Rate limits bypassable: IPv6 rotation mints fresh buckets; 1,001 other IPs evict yours | 4 | Bulwark | a | open | — | — | 2026-12-09 |
| F4 | Token guard understates the real default turn; citation rule (194 tok) uncounted and trimmable to 75 | 4 | Tally | a | open | — | — | 2026-12-09 |
| F5 | `create_skill` (307 tok) offered every turn for a rarely used capability | 4 | Tally | a | open | — | — | 2026-12-09 |
| F6 | Entry chunk (361 kB gzip) is app code held eager; three conditional-only surfaces imported up front | 4 | Slate | a | open | — | — | 2026-12-09 |
| F7 | Undo button vanishes at 5 s while Undo still works until 8 s | 4 | Flint | a | open | — | — | 2026-12-09 |
| F8 | "Reply working" indicator is a live region whose label changes every second | 4 | Flint | a | open | — | — | 2026-12-09 |
| F9 | Server accepts and stores plaintext sync payloads (keys + chat text) | 3 | Bulwark | a | open | — | — | 2026-12-09 |
| F10 | No byte/global quota on anonymous sync/share creation; memory stores evict legitimate rows | 3 | Bulwark | a | open | — | — | 2026-12-09 |
| F11 | Public deployments are an unauthenticated open relay; README says an allowlist is required | 3 | Bulwark | a (wording) | open | — | — | 2026-12-09 |
| F12 | `inline_poll` schema ships 431 tok of field prose that duplicates the polls skill | 3 | Tally | a | open | — | — | 2026-12-09 |
| F13 | Software-engineering preset (258 tok) stacked by default on every chat | 3 | Tally | a | open | — | — | 2026-12-09 |
| F14 | Skills catalog (417 tok/turn) restates tool descriptions | 3 | Tally | a | open | — | — | 2026-12-09 |
| F15 | Syntax highlighting (markdown chunk 210 kB gzip) loads on first reply even with no code | 3 | Slate | a | open | — | — | 2026-12-09 |
| F16 | Message rail: up to 160 tab stops of 10 px dots before the conversation | 3 | Flint | a | open | — | — | 2026-12-09 |
| F17 | Palette and dropdown pickers move a silent highlight a screen reader cannot hear | 3 | Flint | a | open | — | — | 2026-12-09 |
| F18 | Main message box shows no focus ring when tabbed to | 3 | Flint | a | open | — | — | 2026-12-09 |
| F19 | Several touch targets under the 24 px minimum (attachment remove/transcribe 20 px) | 3 | Flint | a | open | — | — | 2026-12-09 |
| F20 | Tool fetches (search/page/read/MCP) have no client timeout; Stop never reaches them | 3 | Cobble | a | open | — | — | 2026-12-09 |
| F21 | Aborting one parallel tool call orphans its siblings, which keep executing | 3 | Cobble | a | open | — | — | 2026-12-09 |
| F22 | A stopped research run can keep showing "Researching" until reload | 3 | Cobble | a | open | — | — | 2026-12-09 |
| F23 | Saved-data upgrade (`migrate`, version 32) has no tests | 3 | Cobble | a | open | — | — | 2026-12-09 |
| F24 | Per-row selectors run an O(chats) find for every mounted row on every streamed token | 2 | Slate | a | open | — | — | 2026-12-09 |
| F25 | Sidebar mounts a DOM row for every chat, no cap or windowing | 2 | Slate | a | open | — | — | 2026-12-09 |
| F26 | Settings chunk (61 kB gzip) still carries its heaviest tabs whole | 2 | Slate | a | open | — | — | 2026-12-09 |
| F27 | No bundle-size budget in CI; entry grew ~19% since the last audit | 2 | Slate | a | open | — | — | 2026-12-09 |
| F28 | Worker loses static-asset security headers in normal Cloudflare routing | 2 | Bulwark | a | open | — | — | 2026-12-09 |
| F29 | Research delegation is unreachable dead code still wired through the store | 2 | Cobble | a (decide) | open | — | — | 2026-12-09 |
| F30 | Search-call and stream-options construction duplicated at four sites (already drifted once) | 2 | Cobble | a | open | — | — | 2026-12-09 |

Status: `open`, `in PR`, `merged`, `closed (no change)`, `reverted`.
No "proposed, nobody owns it" state, and "fixed in the working tree" is not done.

## F1 — Host-header SSRF (Bulwark)
- impact: 5 — anyone who can reach a publicly deployed Node host (binds 0.0.0.0, `server.mjs:179`) can make the server fetch cloud-metadata and LAN addresses and return the bodies; one curl, no key; effect: measured by Bulwark against the real `proxyRoute`/`apiMock` (public Host → 403; spoofed `Host: localhost` → 200 for both `127.0.0.1:4000/v1/models` and `169.254.169.254/latest/meta-data/`; mock models exposed the same way). Leader re-verified the mechanism in code 2026-12-09.
- owner: Bulwark · lens: in-lens (backend/security)
- evidence: `server/http.mjs:14-18` `requestHost` returns the Host header; `server/proxy.mjs:79-83,106,230,245-248`; `server/pinnedFetch.mjs:118`; `server/mock.mjs:22-26,263`; contrast `server/mcpStdio.mjs:331-332` gates on the socket peer.
- now: "came from this machine" means "claims Host: localhost", opening pinning, proxy private-host policy and the mock gate to remote callers. Worker unaffected (host from routed URL).
- shape: localness is a property of the connection (peer socket), never a client header — as `mcpStdioRoute` already does.
- change (**impl a**): `server/http.mjs` export `isLoopbackPeer(req)`; `server/proxy.mjs` compute local-app/allowPrivate from the peer (Host fallback only when no socket exists: Worker/tests), per hop only for IP-literal/internal/loopback matches; `server/mock.mjs:263` same peer test; `server.mjs:179` bind 127.0.0.1 by default, `HOST` env overrides.
- proves it: extend `server/proxy.test.mjs`/`server/mock.test.mjs` with socket-shaped cases (remote socket + Host: localhost → 403/404, upstream never called; loopback socket + public Host → allowed); gate: tsc + suite + worker 14/14.
- status: open

## F2 — Terminal widget rounds (Tally)
- impact: 5 — every reply that uses a follow-up chip or poll pays a whole extra request (system+tools 4,550 measured + full history + reply so far) to consume a fixed one-line result; the chip description ("Use them generously… at least one") makes this the common path; effect: measured components, frequency reasoned from that wording.
- owner: Tally · lens: in-lens (token use)
- evidence: `src/engine.ts:639-640` descriptions, `src/engine.ts:1684,1732` loop re-streams after tool calls, `src/meta.ts:55` on by default, `src/chatPlan.ts:121-122`; no terminal short-circuit in `src/store.ts`.
- now: render-only "after the answer" tools round-trip through the model.
- shape: execute, keep the round's text as final, end the turn.
- change (**impl a**): in `runToolLoop` (`src/engine.ts:1732`) if every call is `prompt_chip`/`inline_poll` and round text is non-empty, set `finalText` and break; replace the 684-char chip description with Tally's 302-char version (saves 95 tok/turn) making terminal behaviour the contract.
- proves it: new `engine.test.mjs` case (text + chip call → exactly 1 stream call, chip preserved); token-audit after-number; suite green.
- status: open

## F3 — Rate-limit bypass (Bulwark)
- impact: 4 — the limits are the only guard on server-side search keys, proxy egress and sync/share writes; both bypasses measured against real `server/ratelimit.mjs` (victim-over-limit flips false after 1,001 other IPs; two IPv6 addresses in one /64 do not share a bucket).
- owner: Bulwark · lens: in-lens
- evidence: `server/ratelimit.mjs:24-29` (evicts oldest live bucket over 1,000), `server/http.mjs:113-118` (`clientIp` unnormalized).
- now: a routed IPv6 /64 mints a new identity per request, or 1,001 junk IPs reset your own bucket.
- shape: normalize identity once (strip `::ffff:`, mask IPv6 to /64); evict only expired buckets.
- change (**impl a**): normalize in `clientIp`; in `bumpRateLimit` prune expired first, allow the map past 1,000 for live entries.
- proves it: new `server/ratelimit.test.mjs` (victim still limited after flood; same /64 shares; different /64s do not).
- status: open

## F4 — Token guard + citation trim (Tally)
- impact: 4 — the guard meant to stop silent growth measures 4,550 ≤ 4,700 but the real default (citation rule auto-added when fetch_page is on, and it is on by default) is ≥4,744; effect: measured (inline rule 775 chars / 194 tok, `src/citations.ts:34`).
- owner: Tally · lens: in-lens
- evidence: `src/tokenBudget.test.mjs:28,52-60`; `src/store.ts:2744-2747`; `src/meta.ts:55`. Also uncounted: workspace manifest, memory policy/tool, pinned reply (see History baseline note via L-T3 lead).
- now: audit script and guard agree with each other, not with the wire.
- shape: guard measures the default wire request; optional blocks reported separately.
- change (**impl a**): count `citationRule({inline:true})` in `scripts/token-audit.mjs` and `src/tokenBudget.test.mjs`; trim the inline rule to Tally's 300-char/75-tok text (−119 tok/grounded turn; 4,744−119=4,625 ≤ 4,700 honestly).
- proves it: token-audit before/after; `src/citations.test.mjs` green; guard passes at the existing budget.
- status: open

## F5 — Gate `create_skill` (Tally)
- impact: 4 — 307 tok measured, ~7% of pre-conversation cost, on every turn for anyone with skills on, used only when saving a workflow; effect: measured.
- owner: Tally · lens: in-lens
- evidence: `src/chatPlan.ts:65`, `src/store.ts:2863,1710`, catalog sentence `src/skills.ts:738`; opt-in pattern exists at `src/store.ts:2853-2861` (run_code/generate_image).
- now: hiding tools still charges it whenever skills are on.
- shape: opt-in capabilities default off, one toggle away.
- change (**impl a**): new default-off Tools setting ("Save skills") following the `generate_image` gate in `src/store.ts:2853-2856`, same gate in `src/chatPlan.ts:65` and conditional catalog sentence.
- proves it: token-audit −307 with gate off; `src/tokenBudget.test.mjs` hidden-tools test (explicit enabled map) still passes; skill-creation tests with toggle on green.
- status: open

## F6 — Eager conditional surfaces in entry chunk (Slate)
- impact: 4 — every cold start; entry 1,068.12 kB raw / 361.28 kB gzip measured (`npm run build`). Correction to the seeded F1: vendor code is already split (react/icons/katex/markdown separate); the entry is the app's own code (store.ts 324 kB source, Chat.tsx 133 kB, engine.ts 124 kB).
- owner: Slate · lens: in-lens (performance)
- evidence: `src/components/Chat.tsx:20,27,34` eager imports of ProjectOverview (rendered only for a project view, ~2151), Tutorial (only when no endpoint usable, ~2224), WorkspacePanel (only when workspace opened, ~2298); proven lazy pattern at `src/components/Chat.tsx:42-48` (Graph/Research cards, 94 kB saved then). Store's static engine imports (`src/store.ts:15,18,24,40,49`) are the bigger, riskier second step.
- now: surfaces a plain-chat user never sees are downloaded and parsed up front.
- shape: lazy-load conditional surfaces on first need (already the house pattern).
- change (**impl a**, smallest): lazy `WorkspacePanel`, `Tutorial`, `ProjectOverview` in Chat.tsx via `loadChunk` like lines 42-48; keep `WorkspaceCard` eager. Impl b (later, leader decision): dynamic-import research/sandbox/mcp engines in store.ts at first use.
- proves it: rebuild entry gzip before/after; suite green; the three surfaces still open.
- status: open

## F7 — Undo toast lifetime (Flint)
- impact: 4 — anyone who deletes a chat by mistake (daily action); the Undo button disappears 3 s before Undo stops working, and keyboard/screen-reader users (slowest to reach it) lose it first; effect: code literals measured (below).
- owner: Flint · lens: in-lens (UI/UX)
- evidence: `src/components/Toast.tsx:18` clears notices at 5000 ms; `src/store.ts:1280` `DELETE_UNDO_MS = 8000`. Leader re-verified both lines 2026-12-09.
- now: Undo visible 5 s, functional 8 s — a silent permanent commit for slow clickers.
- shape: an action-carrying notice lives at least as long as the action, pausing on hover/focus; one shared constant.
- change (**impl a**): in Toast.tsx skip auto-dismiss when `n.undo` is set (or use DELETE_UNDO_MS minus a margin), restart timer on hover/focus-within; plain notices keep 5 s.
- proves it: manual: delete a chat, wait 6 s, Undo still present and restores; delete/undo tests in `src/store.test.mjs` green.
- status: open

## F8 — Per-second live region (Flint)
- impact: 4 — screen-reader users on every long reply with a waiting phase; the status label includes elapsed seconds ticking each second inside a live region, and completion is never announced; effect: 1 s tick is a code literal, reader batching unmeasured.
- owner: Flint · lens: in-lens
- evidence: `src/components/Chat.tsx:835,838` (`role="status"`, aria-label with elapsed), tick at `src/components/Chat.tsx:812`.
- now: possible per-second speech over the user's other work; no finish announcement.
- shape: live regions announce changes in meaning (step change, completion), never clocks.
- change (**impl a**): remove `role="status"` from the ticking element (`aria-live="off"`), add one visually hidden polite status changing only on step change, plus a completion announcement; no elapsed time in any live region.
- proves it: manual screen-reader pass over a 30 s tool reply (once per step, once for finish, nothing per second).
- status: open

## F9 — Plaintext sync payloads stored (Bulwark; prior audit S6 still live)
- impact: 3 — current clients always seal, so this needs a legacy/buggy client or token holder; but the server then stores endpoint API keys verbatim, breaking the "sync only sees an encrypted envelope" rule; effect: measured by Bulwark (plaintext push → stored → pull contains `eps[].key`).
- owner: Bulwark · lens: in-lens
- evidence: `server/syncShape.mjs:89-90,140`; client mirror `src/storage/sync.ts:164-165`.
- now: chats are stripped for plaintext, settings (keys included) pass through.
- shape: server requires the shape of sealing; it never needs readable fields.
- change (**impl a**, own PR — compat break): reject non-envelope payloads/deltas/message bodies at push (400 `bad_payload`); keep serving stored legacy rows on pull so old slots migrate; update `server/sync.test.mjs` fixtures to envelope shapes.
- proves it: Bulwark's experiment flips to reject; suite + worker green; syncSize unchanged for sealed clients.
- status: open

## F10 — Sync/share quotas (Bulwark)
- impact: 3 — arithmetic ceiling ~240 MB/min/IP of Neon storage (8 MB bodies × 30/min, cap `server/sync.mjs:27`), no byte quota; memory backends evict legitimate rows oldest-first (`server/syncStore.mjs:33-34,155,186`, `server/shareStore.mjs:12,27`).
- owner: Bulwark · lens: in-lens
- change (**impl a**): per-IP byte budget for sync push/share create in `server/api.mjs` (429 over budget); memory stores prune expired then refuse new rows (503) instead of evicting live ones.
- proves it: inverted flood test in `server/sync.test.mjs` (legit slot survives; 201st new slot refused); byte-budget test in `server/api.test.mjs`.
- status: open

## F11 — Open relay vs README (Bulwark)
- impact: 3 — with no allowlist set, any public host is relayable through the host's IP at 120/min/IP while `README.md:177` claims an allowlist is required; effect: unmeasured (behaviour deliberate for single-user UX; the mismatch is the defect).
- owner: Bulwark · lens: in-lens
- change (**impl a**, preferred): startup/first-use warning when no allowlist and not loopback-only (`proxyOpenRelayWarning` in `server/proxy.mjs`, logged in `server.mjs`); correct README wording. Hard version (require allowlist off-loopback) breaks multi-provider BYOK — user decision.
- proves it: unit tests for the warning helper; README grep.
- status: open

## F12 — `inline_poll` schema trim (Tally)
- impact: 3 — largest tool: 525 tok (431 parameters, 1,722 chars) every turn, mostly field prose duplicated by the polls skill the model then also loads; effect: estimate from the exact proposed JSON (1,722 → 539 chars ≈ 135 tok, −296/turn).
- owner: Tally · lens: in-lens
- evidence: `src/engine.ts:640-676` (no `schemaInSkill`, unlike the other three guided tools at `src/engine.ts:799-802`); the known zero-question-card failure is guarded by keeping the typed skeleton + "never as a JSON string" warning (`src/tokenBudget.test.mjs:85-88`).
- change (**impl a**): minimal typed schema (questions array 1-4, item fields with types/enum, `required:[label,type]`, `additionalProperties:true`); skill carries field prose.
- proves it: token-audit after-number; `src/tokenBudget.test.mjs:85` still passes; poll normalization tests green; confirm once via mock-script poll flow.
- status: open

## F13 — SE preset by default (Tally) — product call
- impact: 3 — 258 tok measured on turn one of every new install, coder role prompt on prose chats too; effect: measured delta via `planRequest`.
- owner: Tally · lens: in-lens
- evidence: `src/store.ts:504` (GENERAL 1,044 tok), preset text 1,029 chars, default selection `src/store.ts:3257`.
- change (**impl a**): fresh state defaults to no preset (`pr: ''`); persisted setups untouched. Needs user/product decision before fixing.
- proves it: token-audit fixture `pr:''` −258; prompt-selection tests green.
- status: open

## F14 — Skills catalog trim (Tally)
- impact: 3 — catalog 417 tok/turn (1,668 chars, `src/skills.ts:733-742`); four entries restate the trigger already in the tool description's "Always load the X skill" pointer (`src/engine.ts:799`); effect: header −33 measured strings, descriptions ~−95 estimated.
- change (**impl a**): shorten header (`src/skills.ts:738`) to Tally's 168-char text; trim charts/polls/artifacts/workspaces descriptions (`src/skills.ts:199,291,330,575`) to one short clause each. Optional: default-off `pdf` (46 tok) and `prompt-writing` (35 tok).
- proves it: token-audit drops; skills tests green; mock turn loading `charts` via `use_skill` still works.
- status: open

## F15 — Defer syntax highlighting (Slate)
- impact: 3 — markdown chunk 753.11 kB / 209.82 kB gzip measured loads on first rendered reply even with no code; effect: split saving unmeasured until built.
- owner: Slate · lens: in-lens
- evidence: `src/components/Rich.tsx:9,12,223` static rehype-highlight + lowlight `common`; KaTeX in the same file already defers (`src/components/Rich.tsx:231-237`). Prior audit `CODEBASE_AUDIT.md:343` recommended this; the `common` half was done, deferral was not.
- change (**impl a**): dynamic-import the highlight plugin only when rendered text contains a fence (existing `FENCE` regex near `Rich.tsx:57`), mirroring `loadKatex`.
- proves it: rebuild (markdown chunk shrinks, small highlight chunk appears); Rich/markdown tests green; fenced reply ends highlighted.
- status: open

## F16 — Message rail tab stops (Flint)
- impact: 3 — keyboard users in every multi-exchange chat; up to 160 real buttons of 10 px before the composer, below the 24 px WCAG 2.5.8 AA minimum, focus style a colour change on the dot; effect: literals measured (cap/size), tab pain reasoned.
- owner: Flint · lens: in-lens
- evidence: `src/components/Chat.tsx:2129,2178-2179`.
- now: a 60-message chat puts 60 stops between header and message box.
- shape: one tab stop with arrow-key movement (roving tabindex, as `Seg` in `src/components/ui.tsx`), 24 px hit box around the 10 px visual dot, real focus ring.
- change (**impl a**): as in Flint's report (tabIndex pattern + transparent hit box + ring tokens).
- proves it: manual Tab path and arrow movement; chat tests green.
- status: open

## F17 — Silent highlight in palette/pickers (Flint)
- impact: 3 — screen-reader/keyboard users; arrows move a visual-only highlight, Enter acts on an unannounced selection (palette includes destructive actions); effect: unmeasured in a real reader; absence of `aria-activedescendant` in `src/` is a searched fact.
- owner: Flint · lens: in-lens
- evidence: `src/components/Palette.tsx:111-112,122`; `src/components/ui.tsx:297-298` (`SearchSelect`).
- shape: combobox/listbox contract — `aria-activedescendant` on the input, `aria-selected` on the active option.
- change (**impl a**): ids + listbox/option roles in Palette.tsx; same in `SearchSelect` with `aria-selected` tied to the active index.
- proves it: manual reader pass (each arrow announces the highlighted title; Enter runs the announced item); suite green.
- status: open

## F18 — Composer focus ring (Flint)
- impact: 3 — sighted keyboard users every session; the app's main input hides the global focus ring with no replacement, against the house rule in THEMING.md; effect: unmeasured visually, code facts cited.
- owner: Flint · lens: in-lens
- evidence: `src/components/Composer.tsx:912` (`outline-none`), shell `Composer.tsx:665` (no focus-within), global rule `src/index.css:360`.
- change (**impl a**): `focus-within:ring-2 focus-within:ring-ac/40` on the composer shell (FIELD pattern, `src/components/ui.tsx:244`); tokens only.
- proves it: manual Tab-to-composer in one dark and one light family; colorTokens/contrast tests green.
- status: open

## F19 — Touch targets (Flint)
- impact: 3 — touch/motor-impaired users; attachment remove/transcribe and the drag handle are 20 px (`size-5`, `src/components/Composer.tsx:738,744`), `.line-copy` is 20 px (`src/index.css:187-193`), under WCAG 24 px; mis-tap cost is re-attaching a file; effect: sizes are Tailwind arithmetic, mis-tap rate unmeasured.
- change (**impl a**): `size-5` → `size-7` keeping icon size (house floor `Btn sm`, `src/components/ui.tsx:21`); `.line-copy` min-height 1.75rem; check corner overlap visually.
- proves it: manual one-handed phone check; no colour changes.
- status: open

## F20 — Tool-call timeouts / Stop reach (Cobble)
- impact: 3 — anyone whose reply calls search, page read or an MCP tool; Stop appears to do nothing and a stalled body can hang the call indefinitely; effect: unmeasured (no stall reproduced), code-path proof.
- owner: Cobble · lens: in-lens (quality)
- evidence: `src/engine.ts:911,952,959` fetches with no signal/timer; `src/mcp.ts:697,703` clears the timer after headers, before the body read; `src/mcp.ts:748` no abort signal. Proven shape at `src/sandbox.ts:696-721` (timer covers body).
- change (**impl a**): MCP body read inside the timed try; `searchWeb`/`fetchPage` accept signal + client timer (from existing `timeoutMs`/60 s); thread the run controller from `src/store.ts:2900,2912`.
- proves it: new tests — MCP fetch resolving headers then never resolving the body rejects on timeout; aborted `searchWeb` asserts AbortError and no cache write.
- status: open

## F21 — Parallel abort orphans siblings (Cobble)
- impact: 3 — approval mode + parallel tool batch + Stop mid-batch: sibling tools (incl. MCP writes) keep executing invisibly after the reply ends; effect: unmeasured.
- owner: Cobble · lens: in-lens
- evidence: `src/engine.ts:873` (approve await uncaught), `src/engine.ts:887` (`Promise.all` rejects while workers run), `src/toolApprovals.ts:102` (abort rejects instead of resolving false), `src/store.ts:3152`.
- shape: a batch settles every started call; abort is a denial for the waiting call, not an abandonment.
- change (**impl a**): map approve AbortError to the denied result; drain with allSettled semantics, rethrow first rejection only after all workers finish; start no handler after abort.
- proves it: new engine test beside `src/engine.test.mjs:987` (call 1 approve aborts, call 2 completes, batch resolves only after settle, call 1 denied).
- status: open

## F22 — Research zombie status (Cobble)
- impact: 3 — stopping a research run via the composer Stop button (or stop swallowed by two internal nudges) leaves the card pulsing "Researching" until reload; effect: unmeasured, code-path proof including the reload repair at `src/store.ts:4311-4313`.
- owner: Cobble · lens: in-lens
- evidence: `src/store.ts:3664-3674` `stop:` never patches research status (compare `stopAll` 3692-3693, `stopResearch` 3867); swallow-all catches at `src/store.ts:2429,2439` then unconditional `status:'writing'` at 2449; dot rendered from status at `src/components/Research.tsx:137`.
- change (**impl a**): extract `markResearchStopped(chatId)` from `stopAll` and call it from `stop:`; guard the nudges with `r.stopped` checks before 2449.
- proves it: new `src/store.test.mjs` case (running research + stop → `stopped` with `finishedAt`).
- status: open

## F23 — Untested `migrate` (Cobble)
- impact: 3 — every existing user, once per version bump; a bad normalisation silently drops settings and CI would not catch it; effect: measured gap (zero test references to `migrate`/`rehydrate` in `*.test.mjs`; `src/persistence.test.mjs` covers sharding/pruning only).
- owner: Cobble · lens: in-lens
- evidence: `src/persistence.ts:40` STORE_VERSION 32; `src/store.ts:4055` ~200-line migration with gates at v<2/11/18/21/26. Already flagged in CODEBASE_AUDIT.md section 7.
- change (**impl a**): lift the body into exported `migratePersisted(p, v)` (behaviour unchanged); fixture tests per gate (v25 folders→projects, v17 theme split, v31 survival).
- proves it: new tests fail if a gate regresses; suite green.
- status: open

## F24 — Per-row O(chats) selector (Slate)
- impact: 2 — every streaming reply, cost grows with chat/message counts; magnitude unproven without a profile, hence 2.
- owner: Slate · lens: in-lens
- evidence: `src/store.ts:2880-2883` (per-chunk edit + pushChunk), `src/components/Chat.tsx:1072` per-row `chats.find`, whole prefs/eps subscriptions at `Chat.tsx:1066-1067`; rows are memoised (1062), so this is selector cost, not per-token renders. Leave the store double-tracking alone until profiling shows it matters (may be load-bearing for resume).
- change (**impl a**, safe slice): compute `bookmarkedIds` once from the selected chat and pass a boolean prop into the memoised row; delete the `useS` find at 1072.
- proves it: existing Chat/bookmark tests; profiler before/after on a long chat. Effect: unmeasured.
- status: open

## F25 — Sidebar unbounded rows (Slate)
- impact: 2 — only bites users with hundreds of chats, who feel it on every sidebar search keystroke; effect: unmeasured.
- owner: Slate · lens: in-lens
- evidence: `src/components/Sidebar.tsx:205-209,596,611,643,649` renders the full filtered list; only temp chats/bookmarks are capped (540, 659); transcript has a 120-row window (`src/chatWindow.ts:16`), sidebar has none.
- change (**impl a**): `content-visibility: auto; contain-intrinsic-size: 40px` on rows (cheap 90%); per-zone show-more caps only if profiling still shows pain.
- proves it: manual check with hundreds of seeded chats (scroll/search/drag intact).
- status: open

## F26 — Settings tabs split (Slate)
- impact: 2 — Settings chunk 209.71 kB / 60.79 kB gzip measured, warmed on idle after every start (`src/main.tsx:62-65`) and parsed whole on first open; partially done before (UsageStats/Arena lazy at `src/components/Settings.tsx:42-43`), remainder is Endpoints/Tools.
- owner: Slate · lens: in-lens
- change (**impl a**): lazy-split the Endpoints and Tools tab bodies like lines 42-43, warm on pointer intent (precedent `src/components/Sidebar.tsx:708`).
- proves it: rebuild chunk sizes; suite green; each tab opens. Effect: unmeasured split saving.
- status: open

## F27 — Bundle budget in CI (Slate)
- impact: 2 — process: entry grew 302.88 → 361.28 kB gzip (+19%) between audits with no alarm; `vite.config.ts:27` warning limit only prints; CI at `.github/workflows/ci.yml:28-35` asserts no size.
- owner: Slate · lens: in-lens
- change (**impl a**): `scripts/bundleBudget.mjs` (zlib approach as in `scripts/syncSize.mjs`) wired into CI after build, ceiling modestly above today; tighten as F6/F15 land.
- proves it: passes today, exits 1 on a locally inflated chunk.
- status: open

## F28 — Worker `_headers` (Bulwark)
- impact: 2 — defence-in-depth: `secure()` headers in `worker/index.mjs` never run for static assets in production (`wrangler.jsonc` `run_worker_first: /api/*`), no `public/_headers` exists; Node host sends them on every static response. Effect: unmeasured (platform behaviour).
- change (**impl a**): add `public/_headers` with nosniff/referrer/CSP for `/*`; keep `secure()` for direct hits.
- proves it: extend `scripts/worker-smoke.mjs` to assert `dist/_headers` content after build.
- status: open

## F29 — Dead research delegation (Cobble) — decide ship or delete
- impact: 2 — ~245 lines of store handlers plus a persisted setting that no user can reach (both tiers `agentRounds: 0`, `src/research.ts:69,72`; `tierOf` ignores its 2nd arg, `src/research.ts:83`; gate `src/store.ts:2032` always false); also hides F22's nudge. Tests assert the deadness (`tests/researchFlow.test.mjs:281`, `src/research.test.mjs:31,38`).
- change (**impl a**, leader/user call): delete the delegation block (`src/store.ts:2146-2389`, nudge 2425-2430), `researchRounds` plumbing, and unused agent helpers; or ship a tier with `agentRounds > 0`. No user behaviour change if deleted.
- proves it: suite still 1286 pass; tsc clean.
- status: open

## F30 — Duplicated search/options sites (Cobble)
- impact: 2 — identical search fetch core at `src/store.ts:1856,2109,2202` and options assembly at `1823,2063,2097,2467`; already drifted (main handler at 2900 lacks the mock branch the other three have). Effect: unmeasured.
- change (**impl a**): store-local helpers `searchDataFor(...)` and `streamOptsFor(...)`; replace the four sites, no semantics change.
- proves it: `tests/researchFlow.test.mjs` + engine tests green; one assertion that the mock branch is taken via the helper.
- status: open

## Checked and sound (do not re-file)
Recorded in the pass-1 reports: vendor chunk splitting, KaTeX deferral, lowlight `common`, transcript 120-row window, coalesced persistence, share/sync token hashing and constant-time compare, no secret logging, extract SSRF core protections, MCP stdio bridge gating, vault/backup crypto, dialog focus handling, switch names, reduced-motion handling, theme palette sync tests, engine streaming timeouts/watchdog, run-ownership guards. Details in History.md pass-1 note.
