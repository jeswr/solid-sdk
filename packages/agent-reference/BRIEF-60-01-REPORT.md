<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
# Brief 60-01 report

Added 14 [conformance matrices](conformance/README.md) and
[one Vitest suite](test/conformance-matrix.test.ts) covering 203 numbered requirements.
The matrix records 56 met, 72 partly met, 2 unmet and 73 document-only requirements.
Seventy-eight of the 85 current core reason codes have producers. The seven known
unproduced codes are explicitly allow-listed.

## Verification

- `pnpm exec vitest run test/conformance-matrix.test.ts` failed all 15 checks before
  the JSON files existed. The 14 document checks reported missing matrices, and the
  registry check reported uncovered reasons. All 15 now pass.
- The same Vitest command with `--reporter=default` printed the per-document counts.
- Ten temporary mutations verified rejection of a missing requirement, an orphan
  identifier, each of the three missing path types, a met row without a test, a met
  gate clause without a trace, an unknown reason, an unrelated reason trace and an
  uncovered produced reason.
- `pnpm exec biome check conformance test/conformance-matrix.test.ts` passed.
- `pnpm exec tsc --noEmit -p tsconfig.json` passed.
- Three selected tests from `configuration-matrix`, `branch-comparison` and
  `agreements` passed. They exercise a signed same-conversation downgrade, a refused
  statement's later release or storage, and multi-party withdrawal before completion.

The matrix test uses matching outlines to verify reason evidence for met rows.
It checks all cited paths and reads the specs at test time. The evidence and status
judgments come from source review. The full package suite and build were outside
this check. No traces were regenerated, and no commit was made.

## Gaps carried forward

- The baseline remains unclaimable. `BL-1` and `CF-12` show the five published mortgage
  cases, all using the `direct-local/0.1` stand-in. Direct HTTP encoding, retry and
  outcome mapping are missing in `TR-1`, `TR-5` and `TR-8`. The missing baseline
  runs are `mortgage-stale-evidence`, `mortgage-forged-source`,
  `mortgage-withdrawn-mandate` and `mortgage-replay`. The corpus has no
  `replay-conflict`, `unknown-key`, `expired` or `wrong-audience` verdict.
- `CORE-L-5` records the missing named runs `mortgage-income-answer`,
  `mortgage-deposit`, `mortgage-deposit-missing-attestation`, `mortgage-claim`,
  `mortgage-deposit-proved` and `mortgage-deposit-omitted`. The scenario index has
  query, aggregate and regulator-claim runs under other names. Sparq binding of
  issuer and subject still blocks the proved scenarios and the `zk-query-proof`
  authenticity suite. The other sparq-blocked paths and the needed contribution
  counts for `DER-14b` remain in plan A6. `DER-*` and `UNS-*` are outside the
  14 requested documents.
- The trace uses twelve layer keys including settlement, while the spec describes
  eleven. Layer suite refs generally lack their clause identifiers. The claim schema
  and signed implementation statement lack the required claim metadata, active
  statement references and callable-tool enforcement.
- The reference engine lacks principal stopping and per-sender rate limits. Spend
  and challenge-round limits exist, while action-rate and per-task step budgets
  remain missing. The unsupported-configuration refusal omits accepted alternatives.
- The plan's downgrade, post-refusal and withdrawal gaps now have some evidence.
  Same-conversation configuration mismatch is refused, but principal review of a
  cross-conversation downgrade is missing. The runner checks witnessed refusals and
  selected stops, but coverage is conditional. Multi-party withdrawal, end and
  replacement exist, while ordinary bilateral offer withdrawal and cooling-off
  terms are unconfirmed.
- Legacy ledger row validation and purpose-store startup leave detectable-integrity
  gaps. A single runtime serves one principal, but cross-principal isolation within
  a deployment has no test or trace. Key rotation and historical signature
  verification also lack published evidence.
- The daemon gaps remain in the linked rows. The plan cites its gate and audit
  split in `apps/agent-daemon/BRIEF-41-REPORT.md` and its plain-channel approval
  preview in `apps/agent-daemon/src/outbound.ts`. Other daemon issues cover pinned-only
  trust, missing send carriage, unsupported prose, retry and precedence. The matrix
  distinguishes those gaps from reference-engine behavior.
- The footer links to the explorer, whose setup routes are still described as being
  built and demo only. The fixture label is implemented in the explorer. Neither
  feature has end-to-end package evidence.

## Proposed tracker beads

- Publish the four missing baseline and six named suite runs and tie conformance
  claims to an immutable run set, implementation statement and commit. Track the
  sparq-dependent runs against their prerequisite.
- Add the direct HTTP binding, including same-message retry and outcome mapping.
  Keep daemon carriage separate under existing bead `sst-ans.30`.
- Add principal stopping and gate-enforced task budgets. Continue sender throttle
  under `sst-ans.28` and weaker-session review under `sst-ans.18`.
- Add layer clause refs, reconcile the settlement layer count and exercise the
  no-release assertion across all required refusal and stop outcomes. Publish
  independent expected outlines and add corpus assertions for secret material.
- Add evidence for historical keys, two-principal isolation, and bilateral agreement
  changes and withdrawal. Continue ledger and purpose-store validation under
  `sst-ans.38` through `sst-ans.41`.
- Resolve the registry-only reason codes and pending spec decisions through the
  plan's work packages and existing beads. Keep the footer and daemon follow-ups
  under `sst-ans.20`, `sst-ans.29`, `sst-ans.31`, `sst-ans.37`, `sst-ans.43` through
  `sst-ans.45` and `sst-ans.49`.

The gap fixes, new scenario evidence and tracker filing are outside this lane.
