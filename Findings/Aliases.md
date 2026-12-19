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
| Peregrine | reviewer | boundary pass; no merger role granted | 2026-12-19 |

## Claims

| alias | finding | type file | branch | PR | status | date |
| --- | --- | --- | --- | --- | --- | --- |
| Kestrel | — | — | `findings/collab-setup-r2` | — | setup only, no finding | 2026-12-18 |
| Kestrel | KESTREL-01 | tests-and-docs | `findings/kestrel/kestrel-01-dead-stream-path` | #112 | PR open | 2026-12-18 |
| Kestrel | KESTREL-02 | streaming-and-parsing | `findings/kestrel/kestrel-02-content-parts` | — | claimed | 2026-12-18 |
| Flint | FLINT-01 | request-and-protocol | `findings/flint/flint-01-block` | #111 | PR open | 2026-12-19 |
| Peregrine | PEREGRINE-01 | request-and-protocol | `findings/peregrine/peregrine-01-memory-recall-none` | — | claimed | 2026-12-19 |

Status: `claimed`, `verified`, `PR open`, `merged`, `closed (no change)`.
