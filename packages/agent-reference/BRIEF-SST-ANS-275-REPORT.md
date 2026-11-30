<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.275) -->

# sst-ans.275 — CORE-K-3 source blocks in register mode

## Finding

The gap was real. At `main` (`b4a8296fd`), `src/trust/resolver.ts:201` checked the
principal’s source block only when `ownListOnly` was true.
`TrustStore.assessSource` checks the store’s positive authority rules by claim type,
subject, and time. It has no own-list block data (`src/mechanisms/trust.ts:225`).
The lane and `main` had identical copies of both files before the change.

The regression tests ran first. Four cases returned `accepted` where they expected
`blocked`. The unrelated-source and own-list-only controls passed.

## Change

`resolveSource` checks for a matching own-list block before consulting a local
authority rule or a register (`src/trust/resolver.ts:200`). A match returns
`blocked` with the sole path step “The principal blocked this source.” Linked
trace evidence points to the principal’s block entry
(`src/trust/resolver.ts:253`).

The own-list schema defines blocks by party (`src/engine/schema.ts:299`). Claim
types scope positive authority rules, so the regression tests exercise one
party-wide block across two authorized claim types. Proof requests and inbound
derivation source checks use the same resolver
(`src/runtime/agent.ts:3413`, `src/gates/inbound.ts:1961`,
`src/gates/inbound.ts:2032`). Attested deriver allowlists use local policy
(`src/derive/rules.ts:557`).

## Verification

- Regression before the fix — 2 passed, 4 failed with `accepted` instead of
  `blocked`.
- Regression after the fix — 6 passed, covering both registered claim types, admitted
  register answers, another source’s block, a matching local authority rule, and
  own-list-only mode.
- Combined Vitest run — 13 files passed, with 113 tests passed and one existing
  expected failure for warm-cache trace bytes (`test/scenario-runs.test.ts:361`,
  sst-ans.74). The run included every direct resolver importer, the federation
  and reputation suites, the trust-index proofs, and the conformance-matrix
  and scenario-run tests. It used one Vitest process with `--maxWorkers=1`
  and `NODE_OPTIONS=--max-old-space-size=2048`.
- The TypeScript build, generated-file copy, `pnpm run typecheck`, and Biome at
  error level on changed TypeScript files passed.

## Trace verification

The unchanged `scripts/check-no-trace-change.mjs` passed before and after the fix.
Each run reported 295 manifest runs, zero disagreements, and five blocked runs.

`node scripts/generate-traces.mjs` produced 5 traces. Compared with the committed
corpus, it rewrote `traces/index.json` from 295 rows to 5. Five baseline
recordings changed in `generated.commit` and `x-authored-by`.

- `traces/mortgage-core--baseline.json`
- `traces/mortgage-injected-fee--baseline.json`
- `traces/mortgage-main--baseline.json`
- `traces/mortgage-out-of-limit--baseline.json`
- `traces/mortgage-over-ask--baseline.json`

All six changed files matched byte for byte when the generator ran in a temporary
copy with the original resolver from `main`. After reporting the differences,
I restored the files with `git checkout -- traces outlines scenario-runs.json`
using a temporary copy of the Git index because the worktree index is read-only.
`git status --short traces/ outlines/ scenario-runs.json` was clean afterward.

## Conformance row

Set `CORE-K-3` to `met`, cite `src/trust/resolver.ts` and
`test/trust-source-block.test.ts`, and keep the trace list empty.

> A principal’s party-wide source block prevails over register authority.
> The resolver returns blocked and records the principal’s own list as the
> decision path. Unit tests cover direct and admitted register entries and
> own-list-only mode.

## Round 2

All six review findings were reproduced before the corresponding fix. The tests
use local keys, signed synthetic records, and in-process fixtures.

| Finding | Pre-fix result and regression test | Fix |
| --- | --- | --- |
| 1. Federation overrides | Both lookups accepted a blocked lender with a valid chain in `test/trust-federation-proofs.test.ts`. | Both overrides consult the shared block check before accepting the chain. Inbound also checks for a block when the lender presents its chain as sender. |
| 2. Opaque attester | A signed proof passed the source phase through the rule-and-purpose allowlist in `test/trust-source-block-opaque.test.ts`. | The verifier rejects the blocked signer before calling the proof verifier and records the attester decision separately from input authority. The refusal leaves the request nonce unconsumed. |
| 3. Blocked root and register | Source and recipient lookups accepted authority through a blocked root, fixture register, or admitted-answer register in `test/trust-source-block.test.ts`. | Both lookups exclude a blocked root or register before using its entries or reading its answers. The lookup path identifies the principal’s exclusion and an independent unblocked register remains eligible. |
| 4. Recipient entry order | An earlier allow hid the block in both ordinary and registered-role lookup in `test/trust-source-block.test.ts`. | The resolver searches for a party-wide block before selecting a scoped allow or consulting a register. |
| 5. Direct trust-store lookups | The underwriting handler accepted the proposal in `test/mortgage-data.test.ts` against `origin/main`. A valid index receipt and a signed mapping table still established authority in `test/trust-index-proofs.test.ts` and `test/code-mapping.test.ts`. | The runtime’s handler context and inbound index and mapping checks use the source resolver. They preserve the typed authority assessment and record the block path on the source check. The registry meaning, origin register, quality certificate, income corroboration, and reputation checks also use the resolver where the agent has one. |
| 6. Dropped source resolution | The signed pod pointer had a generic evidence refusal in `test/solid-by-reference.test.ts`. The opaque proof rejected a blocked input issuer without its decision path in `test/trust-source-block-opaque.test.ts`. | The pointer refusal and the proof input source event carry the full block resolution. The pointer refusal reports `source-not-authoritative`. |

The block rule is centralized in `TrustResolver.resolveBlock`. It records the
principal’s own-list entry, including linked trace evidence when enabled. The
standalone trust-store assessment stays available for callers that have no
principal resolver.

### Trace verification

`node scripts/check-no-trace-change.mjs` passed. Both runs retained 295 manifest
entries, zero disagreements, and five blocked runs. The generator rewrote the
index and five reference traces. All six files matched an independently compiled
`origin/main` run at `d82bca7de` byte for byte with the same commit metadata.
The prescribed restore used a temporary index because the worktree index is
read-only. The trace, outline, and manifest paths are clean.

### Test results

- The serial 54-file reference suite passed 603 tests, including the block
  regressions, conformance matrix, scenario runs, and record corpus. It retained
  the existing expected warm-cache trace failure. The engine data-contract
  selection passed all seven tests.
- The package run had 48 existing conditional skips. The checksum-verified
  offline aggregate bundle let the aggregate and minimum-contributor files run
  separately, and all 14 tests passed. The remaining 34 real query and result
  proof cases require unavailable pinned bundles. The available result archive
  failed the repository checksum check.
- The downstream gate-adapter setup test passed. The daemon cloud suite
  collected 38 tests. Its one test that runs without a listener passed.
  The other 37 stopped at fixture setup because the sandbox returned
  `listen EPERM` on `127.0.0.1`.
- The TypeScript build and generated-file copy, package `pnpm run typecheck`,
  Biome at error level on the changed TypeScript files, and the RDF pipeline
  guard passed. All Vitest commands used one worker and a 2048 MiB Node heap.

<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.275c) -->

## Round 3

All nine round-two findings reproduced on PR head `1e9c536ef`. Each finding
had a regression that failed on the expected decision or trace assertion.

| Finding | Regression and fix |
| --- | --- |
| High — Shared source adapter changes policy | `trust-source-block.test.ts` exposed a register grant after the original subject-scoped rule rejected the source. The adapter now preserves the caller’s original assessment and vetoes an accepted result only when the own list blocks that source. |
| High — Actor key represents a blocked party | `trust-source-block-opaque.test.ts` exercised valid attestations with and without an opaque proof, both signed by an actor pinned to a blocked party. The gate checks the authenticated actor-to-party binding wherever the signature supplies attester authority. The block path identifies the matching party, and a refused proof leaves the request nonce available. |
| High — Sender pins and unknown-sender holds | `capabilities.test.ts` exercised a blocked party with and without a current purpose pin, plus a peer relying on a blocked register. Inbound refuses each with the source resolution before making a new hold or handing the message to the core. A signed approval of an existing hold rechecks the sender’s block before adding a pin. |
| High — Offline registration authority | `trust-pinned-mortgage.test.ts` showed that a cached role survived a block on its root or register and that the mortgage scenario could still rely on the blocked register. Provisioning excludes blocked routes and retains both authority identities per cached entry. Lookups recheck those identities on current registrations. |
| High — Direct service authority | `single-use.test.ts` exercised an otherwise valid escrow release. The runtime records the authority block before requesting status or redemption. `meaning-reliance-alternatives.test.ts` exercised valid exact-exchange approvals from a blocked platform. The outbound acceptance and disclosure gates both stop when the platform’s authority is vetoed and attach the block path. |
| Medium — Unrelated register suppresses a reply | `trust-source-block.test.ts` covers both fixture and admitted-answer routes. `capabilities.test.ts` exercises the verified-peer reply itself. A register block vetoes an accepted result only when that register supplied the first matching entry. An unlisted peer still receives `no-route`, with the excluded register visible in the path. |
| Medium — Independently proved results are refused | `trust-source-block-opaque.test.ts` and `joint.test.ts` exercised an independently verified result signed by a blocked presenter. DER-18 requires the deriver’s authority for `attested` assurance. The gate therefore looks up the presenter as an authority for attested results and verifies the rule, issuer and subject bindings of proved results independently. Joint results still require verification of the roster attestations and contributions. Blocked input issuers still fail their source checks. |
| Medium — False lender signature failure | `trust-index-proofs.test.ts` detected a lender signature-failure caption for an intact lender statement. The index block now has its own source refusal and trace path, with the lender’s verification result preserved. |
| Low — Duplicate positive entries | `trust-source-block.test.ts` showed that a later scope widened the first own-list entry and that removing an earlier rejected register entry could expose a later grant. The resolver scans for a direct block, then preserves the first positive own-list entry and first matching register entry. |

The resolver checks the scope and status of a cached answer to determine whether
the blocked route would have supplied authority. The answered-register test
checks the number of cache reads, the rejected outcome, and the block evidence
used in the trace.

### Trace verification

`check-no-trace-change.mjs` passed with 295 manifest runs, zero disagreements, and
five pre-existing blocked runs. The generator rewrote its index and five mortgage
traces. All six matched the output of a separate `origin/main` build at
`4191b9949` byte for byte with the same commit metadata. The trace, outline, and
manifest paths are clean after the trace-only restore through a temporary Git
index.

### Verification

- The TypeScript build and generated-file copy, package typecheck, Biome at
  error level on the 16 changed TypeScript files, and RDF pipeline guard passed.
- All seven engine data-contract tests and all 11 browser-platform tests passed.
- The compiled resolver passed 768 comparisons across source lookups, recipient
  lookups, and offline snapshots. The comparisons covered authority status,
  task and claim scope, selection order, and linked evidence for retained entries.
- The 108-file reference run covered every direct test importer, the conformance
  matrix, scenario runs, and record corpus. It reported 1,199 passes, one existing
  expected warm-cache trace failure, and 35 existing skips. Its sole failed
  assertion was the signed-attestation regression, which loaded the pre-fix
  transform already cached in that process.
- The fresh final-code run passed all 20 files and 224 tests, including the
  signed-attestation regression, the index trace, and the inbound and derivation
  importers. It retained the existing expected warm-cache failure and 23 skips
  tied to the optional proof coverage in that selection. Both reference runs
  used the locally available aggregate bundle.
- The gate-adapter setup test and the daemon memory tests passed. One daemon
  cloud test passed and the other 37 stopped at setup with `listen EPERM` on
  `127.0.0.1`. The main daemon suite initially could not resolve missing
  workspace build artifacts. All 111 tests passed on retry with a temporary
  Vitest config that resolves those missing exports to the workspace sources.

All Vitest runs used one worker and a 2048 MiB Node heap.
