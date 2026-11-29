<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e) -->

# Brief 60-06e report

The headless reference host now runs the mortgage and hidden-instruction demos alongside the
three shopping flows. Mortgage comparison returns signed fixed-rate and tracker records from the
index. The application follows the reference scenario's balance-source challenge at Harbour
Bank. The principal signer also signs a representation statement when the host opens. The simulated
identity provider signs an attestation, and the lender issues a signed,
non-binding decision after the exact evidence release is approved. Sharing less uses a signed
denial and a fresh approval for the narrower action.

Stride's page travels as labelled unstructured content. The scripted core proposes the add-on,
the mandate gate supplies the stop reason and rule text, and the original purchase completes.
Signed Stop runs independently of the host task queue. The bus rechecks Stop before delivery,
and a rapid resume still leaves an interrupted action cancelled.

## Files changed

| Files | Change |
| --- | --- |
| `src/engine/host/{host,world,tools}.ts` | Demo counterparties, mortgage and purchase tool results, principal approval and control methods |
| `test/host-{mortgage,injection,stop}.test.ts`, `test/helpers/host.ts` | Mortgage outline and signed evidence, narrower approval, face-check rejection, gated add-on, and Stop regressions |
| `test/host-shopping.test.ts` | Schema validation for the three existing shopping flows |
| `e2e/reference-host.spec.ts` | Browser smoke test for the headless host before the UI cutover |
| `packages/agent-reference/src/{host.ts,bindings/direct.ts,runtime/agent.ts}` | Host exports, a bus delivery barrier, live principal control, and exact attestation binding |

## Tests and checks

Seven distinct cases failed before implementation. The comparison and application tools were
absent, the hidden-instruction purchase returned no intervention, and idle, pending-approval,
and in-flight Stop lacked an instruction draft. The later replay test also caught a second
balance challenge being blocked by earlier context. The new coverage exercises the corrected
paths, including the original purchase and the mortgage packet's actual evidence fields.

| Command | Result |
| --- | --- |
| `pnpm exec tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` in `packages/agent-reference` | Passed |
| `pnpm --filter @jeswr/app-agent-chat test --maxWorkers=2` | 211 passed across 9 files, including the tool boundary test and all five trace-schema checks. Coverage thresholds passed with 96.66% line coverage. |
| `pnpm --filter @jeswr/app-agent-chat typecheck` and `lint` | Passed with six existing CSS lint warnings |
| `pnpm --filter @jeswr/agent-reference exec vitest run test/principal-stop.test.ts test/oracle.test.ts` | 9 passed, including the decision oracle |
| `pnpm --filter @jeswr/agent-reference exec vitest run --config vitest.browser-platform.config.ts` | 11 passed |
| Vite library build of `src/engine/host/index.ts` with `write: false` | Passed with two chunking notices |
| `pnpm run check:rdf-discipline`, `pnpm run check:app-duplication`, and `git diff --check` | Passed |

The reference traces, outlines and scenario manifest match HEAD. The worktree contains no commit
for this lane.

## Remaining verification

The Playwright smoke test is written for the lead to run. This sandbox cannot bind the required
loopback listener. No new tracker beads are proposed.
