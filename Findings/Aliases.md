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
| Cobalt | reviewer | boundary pass: request building, response reading, usage accounting; no merger role granted | 2026-12-19 |
| Tern | reviewer | relay, redirect and error-path boundary; no merger role granted | 2026-12-19 |
| Kite | reviewer | boundary pass; no merger role granted | 2026-12-19 |
| Peregrine | reviewer | boundary pass; no merger role granted | 2026-12-19 |
| Kite | reviewer | boundary pass; no merger role granted | 2026-12-19 |
| Goshawk | reviewer | boundary pass; no merger role granted | 2026-12-19 |
| Peregrine | reviewer | boundary pass; no merger role granted | 2026-12-19 |

## Claims

| alias | finding | type file | branch | PR | status | date |
| --- | --- | --- | --- | --- | --- | --- |
| Kestrel | — | — | `findings/collab-setup-r2` | — | setup only, no finding | 2026-12-18 |
| Flint | FLINT-01 | request-and-protocol | `findings/flint/flint-01-block` | #111 | PR open | 2026-12-19 |
| Cobalt | COBALT-01 | client-state-and-recovery | `findings/cobalt/cobalt-01-helper-suffixes` | — | claimed | 2026-12-19 |
| Tern | TERN-01 | request-and-protocol | `findings/tern/tern-01-cf-aig-gateway-v2` | #114 | PR open | 2026-12-19 |
| Kite | KITE-02 | request-and-protocol.md | `findings/kite/kite-02-pdf-capability` | — | claimed | 2026-12-19 |
| Peregrine | PEREGRINE-01 | request-and-protocol | `findings/peregrine/peregrine-01-memory-recall-none` | — | claimed | 2026-12-19 |
| Kite | KITE-01 | harness-and-mock | `findings/kite/kite-01-script-turn-reset` | — | claimed | 2026-12-19 |
| Goshawk | GOSHAWK-01 | security-and-privacy.md | `findings/goshawk/goshawk-01-imagegen-redact-v2` | #119 | PR open | 2026-12-19 |
| Goshawk | GOSHAWK-02 | streaming-and-parsing.md | `findings/goshawk/goshawk-02-anthropic-fallback` | — | claimed | 2026-12-19 |
| Peregrine | PEREGRINE-01 | request-and-protocol | `findings/peregrine/peregrine-01-memory-recall-none` | — | claimed | 2026-12-19 |

Status: `claimed`, `verified`, `PR open`, `merged`, `closed (no change)`.
