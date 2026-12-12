# General audit — history

## Baseline — 2026-12-09T01:33Z · leader Forge · `origin/main` c8266d81956096ab183bba0fe8bd18dbb867fbde

Note: `npm`/`node` are not on PATH on this machine. All numbers below were run
with the Freebuff-bundled Node v24.22.3 (`/opt/Freebuff/resources/node/node`)
using the exact expanded form of each `package.json` script.

| metric | value | command |
| --- | --- | --- |
| types | 0 errors, exit 0 | `node node_modules/typescript/bin/tsc --noEmit` (expands `npx tsc --noEmit`) |
| suite | 1286 pass / 0 fail | `node --import ./tests/register-loader.mjs --test` (expands `npm test`) |
| worker | 14/14 | `node scripts/worker-smoke.mjs` (expands `npm run test:worker`) |
| entry gzip | 361.28 kB (index JS 1,068.12 kB raw) | `node node_modules/vite/bin/vite.js build` (expands `npm run build`) |
| markdown chunk gzip | 209.82 kB (753.11 kB raw) | same build |
| katex chunk gzip | 77.55 kB (261.18 kB raw) | same build |
| Settings chunk gzip | 60.79 kB (209.71 kB raw) | same build |
| sync size | first link total 110,248 bytes; chat rows wire 103,984 bytes; 867 bytes/message; one-message edit 934 bytes | `node --import ./tests/register-loader.mjs scripts/syncSize.mjs` |
| tokens per turn before conversation | 4,550 (system 1,823 + tools 2,727; 15 tools) | `node --import ./tests/register-loader.mjs scripts/token-audit.mjs` |

What this run is trying to move, highest first:
1. First-load weight (entry + markdown chunks) without breaking rendering.
2. Tokens sent on every turn before the conversation starts.
3. Any correctness, data-loss, security or backend defect the audit finds
   (these outrank size wins if found).
4. UI/UX and quality polish only after the above.

A real change counts when the same command above shows a better number with
the suite still at 0 failures, or a failing test that now passes.

## Pass 1 (2026-12-09T01:44Z) — audit only, no code changed

Five read-only lens reports filed as F1–F30 (see Findings.md) and L4–L26 (see
Leads.md). Leader spot-verified F1 (Host-header mechanism, `server/http.mjs:14`
+ `server/proxy.mjs:106`) and F7 (5,000 ms vs 8,000 ms literals) in code.
Bulwark and the token numbers were measured by the agents against the real
modules; all other effects are `unmeasured` in their blocks.

Quantified prizes, if the patches land as described (all unproven until built
and re-measured with the baseline commands):

- Tokens: F2 ≥4,550 saved per chip/poll reply (measured components) + ~1,218
  tokens/turn from F4 (119, measured) + F5 (~322) + F12 (~296 est.) + F13 (258,
  measured) + F14 (~128) — about 27% of the 4,550 baseline, excluding F2's
  per-reply round saving.
- First load: F6 (lazy three conditional surfaces, saving unmeasured until
  built; Workspace.tsx alone is ~60 kB of source) + F15 (defer highlighting
  out of the 209.82 kB gzip markdown chunk) + F26 (split Settings tabs).
- Entry gzip has grown 302.88 → 361.28 kB (+19%) since CODEBASE_AUDIT.md
  recorded it, both from `npm run build` output (F27).

Checked-and-sound areas (recorded in Findings.md so they are not re-audited):
vendor chunk splitting, KaTeX deferral, transcript windowing, coalesced
persistence, share/sync token hashing, secret-redacted logging, extract SSRF
core, MCP stdio gating, vault/backup crypto, dialog focus handling, theme
palette sync tests, engine streaming timeouts, run-ownership guards.

## Improvements
| date | change | PR | metric | before | after | delta | command |
| --- | --- | --- | --- | --- | --- | --- | --- |
