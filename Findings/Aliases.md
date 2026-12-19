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

## Claims

| alias | finding | type file | branch | PR | status | date |
| --- | --- | --- | --- | --- | --- | --- |
| Kestrel | — | — | `findings/collab-setup-r2` | — | setup only, no finding | 2026-12-18 |
| Flint | FLINT-01 | request-and-protocol | `findings/flint/flint-01-block` | #111 | PR open | 2026-12-19 |
| Cobalt | COBALT-01 | client-state-and-recovery | `findings/cobalt/cobalt-01-helper-suffixes` | — | claimed | 2026-12-19 |
| Bittern | BITTERN-01 | streaming-and-parsing | `findings/bittern/bittern-01-error-body-cap-v2` | #132 | PR open | 2026-12-19 |
| Bittern | BITTERN-02 | client-state-and-recovery | `findings/bittern/bittern-02-json-body-stop-v2` | #136 | PR open | 2026-12-19 |
| Bittern | BITTERN-03 | tests-and-docs | `findings/bittern/bittern-03-smoke-welcome-race-v2` | #135 | PR open | 2026-12-19 |
| Quill | QUILL-01 | harness-and-mock | `findings/quill/quill-03-stream-false` | #133 | PR open | 2026-12-19 |
| Quill | QUILL-02 | streaming-and-parsing | `findings/quill/quill-05-deepseek-usage` | #134 | PR open | 2026-12-19 |

Status: `claimed`, `verified`, `PR open`, `merged`, `closed (no change)`.
