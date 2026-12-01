<!-- // AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d) -->

# sst-ans.275d own-list block coverage

The lane was verified at its existing base, `a21e46d59`, which includes PR #746. These changes reuse `TrustResolver.blockedBy()` and `resolveBlock()` for each veto. The original local authority rules, first-entry selection, and `no-route` result for unlisted peers are the controls for the new tests.

| Gap from the overlap review | Result and regression coverage |
| --- | --- |
| R1.2 Opaque attester authority | Fixed in [derive/verification.ts](src/derive/verification.ts) and [gates/inbound.ts](src/gates/inbound.ts). An attested proof fails with the own-list path before the verifier runs or the request is consumed. [trust-source-block-opaque.test.ts](test/trust-source-block-opaque.test.ts) |
| R2.2 Verified actor-to-party binding | Fixed in [gates/inbound.ts](src/gates/inbound.ts) and [derive/verification.ts](src/derive/verification.ts). The bound party of the key that verified the statement can veto both proof-based and signed non-opaque attestations. Independently proved results still run the proof and input-issuer checks. [trust-source-block-opaque.test.ts](test/trust-source-block-opaque.test.ts) |
| R1.3 Delegating roots and registers online | Fixed in [trust/resolver.ts](src/trust/resolver.ts) and [runtime/agent.ts](src/runtime/agent.ts). A supplying root, fixture register, or signed-answer register can veto the otherwise-accepted route. The path names the supplying authority. An unlisted peer still gets `no-route`, another party can use an independent unblocked route, and a rejected first answer cannot uncover a later allow. [trust-source-block.test.ts](test/trust-source-block.test.ts) |
| R2.4 Retained registrations offline | Fixed in [engine/run.ts](src/engine/run.ts) and [trust/resolver.ts](src/trust/resolver.ts). The scenario snapshot binds each registration to its root and register. It retains a refusal for a blocked route at provisioning, and rechecks both authorities at use. The direct resolver fixture API also accepts older caller-supplied pins with no root or register metadata, where only identified parties can be checked. [trust-source-block.test.ts](test/trust-source-block.test.ts), [trust-pinned-mortgage.test.ts](test/trust-pinned-mortgage.test.ts) |
| R1.5 Mapping publisher authority | Fixed in [gates/inbound.ts](src/gates/inbound.ts), [mechanisms/code-mapping.ts](src/mechanisms/code-mapping.ts), and [suites/meaning-registry.ts](src/suites/meaning-registry.ts). Both inbound mapping paths use a block-aware check and emit the publisher's own-list path. The original subject-scoped trust-store policy governs unblocked assessments. [code-mapping.test.ts](test/code-mapping.test.ts), [trust-source-block.test.ts](test/trust-source-block.test.ts) |
| R1.5 Index publisher authority | Fixed in [gates/inbound.ts](src/gates/inbound.ts) and [suites/trust-index.ts](src/suites/trust-index.ts). Receipt admission checks the index's block before relying on its history. The test calls the source gate directly because normal inbound sender admission already refuses a blocked index carrier. [trust-index-proofs.test.ts](test/trust-index-proofs.test.ts) |
| R2.5 Single-use register authority | Fixed in [runtime/agent.ts](src/runtime/agent.ts) and [gates/outbound.ts](src/gates/outbound.ts). The runtime records the register block and stops before querying or redeeming. [single-use.test.ts](test/single-use.test.ts) |
| R2.5 Deliberation platform authority | Fixed in [gates/common.ts](src/gates/common.ts), [gates/outbound.ts](src/gates/outbound.ts), and [engine/run.ts](src/engine/run.ts). The block vetoes use of otherwise valid platform approvals at both the acceptance and disclosure boundaries. [meaning-negotiated.test.ts](test/meaning-negotiated.test.ts) |
| R1.6 Signed pod pointer trace | Fixed in [gates/inbound.ts](src/gates/inbound.ts). The source refusal retains the path for the blocked issuer named by the signed pointer. [solid-by-reference.test.ts](test/solid-by-reference.test.ts) |
| R1.6 Opaque proof input trace | Fixed in [gates/inbound.ts](src/gates/inbound.ts). An excluded input issuer's source event carries its own-list resolution. The attested and proved regressions verify that the request stays unconsumed. [trust-source-block-opaque.test.ts](test/trust-source-block-opaque.test.ts) |
| R2.8 Misleading lender signature trace | Fixed in [gates/inbound.ts](src/gates/inbound.ts). A failed receipt gets an index-specific source refusal after lender verification. The missing-receipt case keeps its `evidence-invalid` reason, and the blocked index case carries the index's own-list path. [trust-index-proofs.test.ts](test/trust-index-proofs.test.ts), [trust-index-mortgage.test.ts](test/trust-index-mortgage.test.ts) |

The existing CORE-K-3 coverage for federation, direct sender and recipient blocks, mortgage handler checks, scoped local authority, and duplicate positive own-list entries continues to apply. The only conformance edits are the CORE-K-3 note and test list in [01-core.json](conformance/01-core.json).

## Verification

Commands used `PATH=/opt/node24/bin:$PATH`. The package's nine workspace dependencies compiled with `pnpm --filter '@jeswr/agent-reference^...' --workspace-concurrency=1 run build`. All package commands below ran from `packages/agent-reference`.

| Command | Result |
| --- | --- |
| `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` | Passed. |
| `pnpm run typecheck` | Passed. |
| `NODE_OPTIONS=--max-old-space-size=2048 npx vitest run --maxWorkers=1 test/trust-source-block*.test.ts test/trust-index-proofs.test.ts test/meaning-negotiated.test.ts test/code-mapping.test.ts test/single-use.test.ts test/joint.test.ts` | 7 files and 104 tests passed. |
| `node scripts/check-no-trace-change.mjs` | Passed. Both checked scenarios preserved traces, outlines, the index and manifest rows. Each runner reported 297 runs, 0 disagreements and 5 blocked paths. |
| `node scripts/generate-traces.mjs` | Passed and wrote 5 traces. |
| `git checkout -- traces outlines scenario-runs.json` | The real index could not be locked on the read-only Git path. The same checkout succeeded with `GIT_INDEX_FILE` set to a temporary copy. The generator left 0 new untracked files. |
| `git diff --exit-code HEAD -- traces outlines scenario-runs.json` and `git status --short -- traces outlines scenario-runs.json` | Both empty after restoration. |
| `git ls-files --modified --others --exclude-standard -z -- packages/agent-reference \| xargs -0 npx biome check` from the repository root | Passed with 145 warnings and 12 informational diagnostics across 18 files. |
| `NODE_OPTIONS=--max-old-space-size=2048 npx vitest run --maxWorkers=1 --exclude test/platform/scenarios.browser.test.ts` | 189 files passed and 2 skipped. The run reported 2,203 passes, 1 expected failure, 50 skips, and 1 worker exit at the V8 heap limit. Exit 1. |
| `NODE_OPTIONS=--max-old-space-size=2048 npx vitest run --maxWorkers=1 --config eval/e0/vitest.config.ts` | All 17 tests passed. |
| `NODE_OPTIONS=--max-old-space-size=2048 npx vitest run --maxWorkers=1 --config vitest.browser-platform.config.ts` | All 11 tests passed. |
| `NODE_OPTIONS=--max-old-space-size=2048 npx vitest run --maxWorkers=1 --reporter=verbose test/state-file-format.test.ts` | Reproduced the heap-limit error in isolation. The last completed case exercised the one-entry root link. The 40-entry root-link case followed it. |
