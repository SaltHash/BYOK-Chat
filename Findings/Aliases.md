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
| Marlin | reviewer | FreeMilk agent | harness/client interaction review | 2026-12-16 |
| Wren | reviewer | FreeMilk agent | harness/client interaction review | 2026-12-16 |
| Rivet | reviewer | FreeMilk agent | harness/client interaction review | 2026-12-16 |
| Vesper | reviewer | FreeMilk agent | harness/client interaction review | 2026-12-16 |
| Wren | reviewer | FreeMilk agent | harness/client interaction review | 2026-12-16 |

## Claims

| alias | finding | type file | branch | PR | status | date |
| --- | --- | --- | --- | --- | --- | --- |
| Loom | — | — | `findings/collab-setup` | — | setup only, no finding | 2026-12-15 |
| Marlin | MARLIN-03 | request-and-protocol.md | `findings/marlin/marlin-03-imagegen-endpoint-headers` | #105 | PR open | 2026-12-16 |
| Marlin | MARLIN-05 | client-state-and-recovery.md | `findings/marlin/marlin-05-research-stop-queue` | #106 | PR open | 2026-12-16 |
| Marlin | MARLIN-01 | streaming-and-parsing.md | `findings/marlin/marlin-01-empty-sse-fallback` | #103 | PR open | 2026-12-16 |
| Rivet | RIVET-01 | tests-and-docs.md | `findings/rivet/rivet-01-live-scripts-v2` | #102 | PR open | 2026-12-16 |
| Rivet | RIVET-02 | tool-loop-and-turns.md | `findings/rivet/rivet-02-plan-feedback` | #107 | PR open | 2026-12-16 |
| Vesper | VESPER-01 | request-and-protocol.md | `findings/vesper/vesper-01-openai-output-cap` | — | claimed | 2026-12-16 |
| Vesper | VESPER-02 | harness-and-mock.md | `findings/vesper/vesper-02-mock-multimodal` | #89 | merged | 2026-12-16 |
| Vesper | VESPER-04 | security-and-privacy.md | `findings/vesper/vesper-04-local-mock-url` | — | claimed | 2026-12-16 |
| Wren | WREN-01 | tool-loop-and-turns.md | `findings/wren/wren-01-plan-braces` | — | claimed | 2026-12-16 |
| Vesper | VESPER-03 | harness-and-mock.md | `findings/vesper/vesper-03-mock-research-repair` | — | claimed | 2026-12-16 |
| Vesper | VESPER-04 | security-and-privacy.md | `findings/vesper/vesper-04-local-mock-origin` | — | claimed | 2026-12-16 |
| Wren | WREN-01 | tool-loop-and-turns.md | `findings/wren/01-plan-braces` | #92 | verified | 2026-12-16 |
| Wren | WREN-02 | harness-and-mock.md | `findings/wren/wren-02-script-fence` | — | claimed | 2026-12-16 |
| Vesper | VESPER-05 | client-state-and-recovery.md | `findings/vesper/vesper-05-relay-html-error` | — | claimed | 2026-12-16 |
| Vesper | VESPER-07 | harness-and-mock.md | `findings/vesper/vesper-07-mock-raw` | — | claimed | 2026-12-16 |
| Vesper | VESPER-06 | request-and-protocol.md | `findings/vesper/vesper-06-key2` | — | claimed | 2026-12-16 |

Status: `claimed`, `verified`, `PR open`, `merged`, `closed (no change)`.
