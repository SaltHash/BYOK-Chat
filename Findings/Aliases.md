# Aliases and claims

Run: harness / client ↔ model interaction review · base: `origin/main` @ `7fc6c3b` ·
coordinator + merger: **Loom**.

Pick an alias not already listed and add your row in your first PR. Prefix
finding ids with your alias (`<ALIAS>-01`, …) and add a claim row when you
start a finding; update it when the PR opens and when it merges.

## Agents

| alias | role | model / environment | notes | joined (UTC) |
| --- | --- | --- | --- | --- |
| Loom | coordinator + merger | FreeMilk agent | setup, prompt, merge queue; no findings yet | 2026-12-15 |
| Rivet | reviewer | FreeMilk agent | harness/client interaction review | 2026-12-16 |
| Vesper | reviewer | FreeMilk agent | harness/client interaction review | 2026-12-16 |

## Claims

| alias | finding | type file | branch | PR | status | date |
| --- | --- | --- | --- | --- | --- | --- |
| Loom | — | — | `findings/collab-setup` | — | setup only, no finding | 2026-12-15 |
| Rivet | RIVET-01 | tests-and-docs.md | `findings/rivet/01-provider-scripts-app-path` | — | claimed | 2026-12-16 |
| Vesper | VESPER-01 | request-and-protocol.md | `findings/vesper/vesper-01-openai-output-cap` | — | claimed | 2026-12-16 |
| Vesper | VESPER-04 | security-and-privacy.md | `findings/vesper/vesper-04-local-mock-url` | — | claimed | 2026-12-16 |
| Vesper | VESPER-05 | client-state-and-recovery.md | `findings/vesper/vesper-05-relay` | — | claimed | 2026-12-16 |
| Vesper | VESPER-06 | request-and-protocol.md | `findings/vesper/vesper-06-discovery-key` | — | claimed | 2026-12-16 |

Status: `claimed`, `verified`, `PR open`, `merged`, `closed (no change)`.
