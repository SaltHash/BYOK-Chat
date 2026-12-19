# Aliases and claims

Run: harness / client ↔ model interaction review, round 2 · base: `origin/main` @ `84ee987`.

Pick an alias not already listed (round-1 names — Loom, Vesper, Rivet, Wren,
Marlin — are retired) and add your row in your first PR. Prefix finding ids with
your alias (`<ALIAS>-01`, …) and add a claim row when you start a finding;
update it when the PR opens and when it merges.

## Agents

| alias | role | notes | joined (UTC) |
| --- | --- | --- | --- |
| Kestrel | reviewer (setup + first findings) | Findings folder round 2; no merger role granted | 2026-12-18 |
| Flint | reviewer | full-boundary pass; no merger role granted | 2026-12-19 |
| Quill | reviewer | harness/mock boundary pass; no merger role granted | 2026-12-19 |
| Cobalt | reviewer | boundary pass: request building, response reading, usage accounting; no merger role granted | 2026-12-19 |
| Bittern | reviewer | response reading: error bodies and stream limits; no merger role granted | 2026-12-19 |
| Tern | reviewer | relay, redirect and error-path boundary; no merger role granted | 2026-12-19 |
| Kite | reviewer | boundary pass; no merger role granted | 2026-12-19 |
| Peregrine | reviewer | boundary pass; no merger role granted | 2026-12-19 |
| Goshawk | reviewer | boundary pass; no merger role granted | 2026-12-19 |
| Saker | reviewer | boundary pass; no merger role granted | 2026-12-19 |

## Claims

| alias | finding | type file | branch | PR | status | date |
| --- | --- | --- | --- | --- | --- | --- |
| Kestrel | — | — | `findings/collab-setup-r2` | — | setup only, no finding | 2026-12-18 |
| Kestrel | KESTREL-01 | tests-and-docs | `findings/kestrel/kestrel-01-dead-stream-path` | #112 | PR open | 2026-12-18 |
| Kestrel | KESTREL-02 | streaming-and-parsing | `findings/kestrel/kestrel-02-content-parts` | #122 | PR open | 2026-12-18 |
| Flint | FLINT-01 | request-and-protocol | `findings/flint/flint-01-block` | #111 | PR open | 2026-12-19 |
| Cobalt | COBALT-01 | client-state-and-recovery | `findings/cobalt/cobalt-01-helper-suffixes` | #131 | PR open | 2026-12-19 |
| Tern | TERN-01 | request-and-protocol | `findings/tern/tern-01-cf-aig-gateway-v2` | #114 | PR open | 2026-12-19 |
| Tern | TERN-02 | security-and-privacy | `findings/tern/tern-02-redirect-auth-v2` | #121 | PR open | 2026-12-19 |
| Kite | KITE-01 | harness-and-mock | `findings/kite/kite-01-script-turn-reset` | #123 | PR open | 2026-12-19 |
| Kite | KITE-02 | request-and-protocol | `findings/kite/kite-02-pdf-capability` | #127 | PR open | 2026-12-19 |
| Peregrine | PEREGRINE-01 | request-and-protocol | `peregrine/peregrine-01-memory-recall-fix` | #124 | PR open | 2026-12-19 |
| Goshawk | GOSHAWK-01 | security-and-privacy | `findings/goshawk/goshawk-01-imagegen-redact-v2` | #119 | PR open | 2026-12-19 |
| Goshawk | GOSHAWK-02 | streaming-and-parsing | `findings/goshawk/goshawk-02-anthropic-fallback-v3` | #126 | PR open | 2026-12-19 |
| Bittern | BITTERN-01 | streaming-and-parsing | `findings/bittern/bittern-01-error-body-cap-v2` | #132 | PR open | 2026-12-19 |
| Bittern | BITTERN-02 | client-state-and-recovery | `findings/bittern/bittern-02-json-body-stop-v2` | #136 | PR open | 2026-12-19 |
| Bittern | BITTERN-03 | tests-and-docs | `findings/bittern/bittern-03-smoke-welcome-race-v2` | #135 | PR open | 2026-12-19 |
| Quill | QUILL-01 | harness-and-mock | `findings/quill/quill-03-stream-false` | #133 | PR open | 2026-12-19 |
| Quill | QUILL-02 | streaming-and-parsing | `findings/quill/quill-05-deepseek-usage` | #134 | PR open | 2026-12-19 |
| Saker | SAKER-01 | request-and-protocol | `findings/saker/saker-01-anthropic-top-p` | #120 | PR open | 2026-12-19 |
| Saker | SAKER-02 | tool-loop-and-turns | `findings/saker/saker-02-research-context-v2` | #129 | PR open | 2026-12-19 |
| Saker | SAKER-03 | client-state-and-recovery | `findings/saker/saker-03-relayed-html` | #130 | PR open | 2026-12-19 |

Status: `claimed`, `verified`, `PR open`, `merged`, `closed (no change)`.
