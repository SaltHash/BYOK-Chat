# Finding template

Copy this block to the END of the right type file. One block per finding.
Keep the id prefixed with your alias.

## <ALIAS>-NN — <short title>

- type: <type file>
- severity: P0 blocker | P1 high | P2 medium | P3 low | nit
- status: unverified | verified | PR open | merged | closed (no change)
- owner: <alias>
- area: <file / function>

**Evidence**
- `path:line` — what the code does.

**Now**
What the client/harness currently does (observed, or read from the code).

**Why it matters**
The concrete failure scenario, or the missed opportunity and its payoff.

**Change**
The minimal change (files/functions). Note any compatibility or persisted-shape
impact (`STORE_VERSION` in `src/persistence.ts`).

**Verification**
- Reproduction / test added (file and test name).
- Gates run and results: `npx tsc --noEmit`, `npm test`, `npm run build`,
  `npm run bundle:budget`, `npm run smoke:app`, `npm run test:worker`
  (or the CI run / job link when there is no shell).
- Verified by <alias> on <date>.

**PR**
- branch: `findings/<alias>/<id>-<slug>`
- PR: #<number> (open | draft | merged)
