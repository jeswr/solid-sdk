<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b) -->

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

## Review round 1 fixes (60-06e-b)

- Opening the host performs no principal-key signing. `mandateDraft()` returns the mandate and
  representation. `setMandate(drafts)` compares both exact payloads and, in standard mode, checks
  one passkey challenge over the digest of both encoded payloads before signing either. Demo mode
  signs the same pair in one explicit step. The runtime installs the pair after validating the
  principal, actor key, operation scope and validity. It carries the representation on covered
  mortgage messages, including acceptance of the lender's terms.
- Face-check approval uses the existing `approvalDraft` and the caller's signed answer. The face
  check step collects the simulated provider's evidence and submits it with that answer. A signed
  denial goes through `answer`, is recorded, and releases no evidence.
- Stop closes challenged conversations and cuts off earlier attestations. The Stop tests recreate
  the exact held trust message or payment action before submitting the old signature. An expired
  challenge records `approval-refused`, clears the pending action, saves, and returns `expired`
  on retry or approval, including when the verified approval has also expired.
- DirectBus checks the destination selected by the interceptor, refuses non-thenable results other
  than `true`, and caps delivery checks at eight. Errand's shopping pins cover its local catalogue,
  the directly trusted store and the payment provider. Peak, the page publisher and lenders use
  their registers. Harbour and the index have purpose-specific pins.
- The CPU-heavy mortgage and Stop cases have 60-second per-test timeouts. They drive multiple
  signed and validated exchanges and preserve their release, trace and denial assertions.

The baseline app tests failed on signatures at startup, the broad shopping pin list and the face
check denial. The baseline bus tests delivered a redirected hop and looped on invalid results.
The review probe reproduced retry of a pre-Stop challenge and the exception on late approval.
A separate failing test showed that a signed approval expiring with its challenge returned
`approval-denied` and left the pending action. The final tests assert the corrected behavior.

### Engine mutation checks

Each mutation was run against the named regression and then reverted.

| Temporary mutation | Observed failure |
| --- | --- |
| Retain trust holds on Stop | The persisted hold survived Stop |
| Bypass the cutoff in `submitTrustDecision` | The old decision released the replayed held message |
| Check only current Stop state in `submitApprovalInner` | The old approval released the re-parked action after resume |
| Omit pending-action deletion in expired-challenge cleanup | All three expiry cases retained a pending action |
| Bypass `matchesApprovalAttestation` in approval submission | All nine refusal cases failed, including the individually changed binding fields and missing or unadmitted evidence |
| Bypass the DirectBus delivery barrier | The suspended hop proceeded before the second permission check |
| Leave challenged conversations open on Stop | The pre-Stop conversation could still be retried |
| Remove the latest-Stop cutoff from attestation matching | A matching attestation issued by the Stop time passed on a live challenge |

### Verification

| Command | Result |
| --- | --- |
| `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` in `packages/agent-reference` | Passed |
| `pnpm --filter @jeswr/app-agent-chat test --maxWorkers=2` | 215 passed across 9 files under concurrent test load. All coverage thresholds passed with 96.81% line coverage. |
| `npx vitest run test/{principal-stop,challenge-approval,direct-barrier,traces,approval-release,payment-mandate-reload,durable-capabilities,loadable-stores,oracle}.test.ts --maxWorkers=2` in `packages/agent-reference` | 102 passed. The mortgage-main trace hit the 60-second timeout during the concurrent app run. |
| `npx vitest run test/traces.test.ts --maxWorkers=1 --testTimeout=120000` in `packages/agent-reference` | All 16 trace tests passed on rerun, including mortgage-main. |
| `npx vitest run test/payment-mandate-reload.test.ts --maxWorkers=1` in `packages/agent-reference` | All 12 passed, including representation scope, signer and expiration checks. |
| `npx vitest run --config vitest.browser-platform.config.ts --maxWorkers=2` in `packages/agent-reference` | All 11 passed. |
| `node scripts/check-no-trace-change.mjs` in `packages/agent-reference` | Passed. Both scenario runs preserved the traces, outlines and manifest rows. A Git diff check confirmed the committed artifacts match HEAD. |
| App and reference runtime type checks and lint, `pnpm run check:rdf-discipline`, `pnpm run check:app-duplication`, and `git diff --check` | Passed with existing lint warnings. |

The updated Playwright smoke test awaits a loopback-capable environment. The worktree contains
no commit for this lane. Proposed follow-up for the reviewer's informational note I2 is to retain
the verified original attestation for forwarding and attach only evidence used for approval.
