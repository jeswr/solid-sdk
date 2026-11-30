<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14) -->
# Brief 60-14 mortgage suite scenarios

The four named scenarios run under the mortgage profile. The corpus gained five baseline paths, including the income refusal branch, for 295 runs, zero disagreements and five previously blocked paths. This supplies the named scenario evidence for P1.9 and the buildable part of P9.10.

| Scenario | Reviewed trace |
| --- | --- |
| `mortgage-income-answer` | Paywell sums twelve months of Sam’s payroll and signs the 90,000 annual income with `by-source` assurance. The lender verifies and stores the answer. A separate Harbour Bank signature over that derivation is refused at source with `deriver-not-accepted`. |
| `mortgage-deposit` | The lender’s signed opening names the session, rule, roster and receiver. Both banks sign commitments. Their encrypted partials go only to the lender’s computation desk and the lender’s intake agent admits the signed 56,610 total with `joint` assurance. |
| `mortgage-deposit-missing-attestation` | Lantern Bank stays on the roster and its attestation is absent. Sparq reports `input-not-attested`, check `missing-contributor`, at roster index 1. The gate stops with `derivation-not-verified` on the evidence check before a partial or total leaves. |
| `mortgage-claim` | Sam and the lender approve release of their respective witnessed record segments. The ombudsman checks both chains and finds the billed fee of 995 was outside the accepted terms. Both parties admit the signed decision. The manifest’s first noteworthy event is Sam’s approval request. |

The missing-attestation result agrees with section 11’s requirement to verify each holder’s attestation and DER-14’s requirement to fail the derivation when one is missing. The successful deposit uses separately keyed agents in the same fictional lender. The research-grade adapter is unaudited. Privacy depends on the documented routing and no-collusion assumptions. The event scans cover both individual balances, the total and the contributor list.

## Files changed

- Four scenario fixtures in `scenarios/` and five plain recordings each in `outlines/` and `traces/`. The trace index, run manifest and pre-RDF oracle gained five entries. The fixture-digest registry gained four.
- `src/engine/` and the generated authoring schema support a fixture-local `profileChange`. This keeps the additional authority, rule and operation declarations scoped to the four cases. The represented income query uses the existing invocation, derivation and delivery steps because the dataset-query capability requires a cohort of at least two people.
- `src/mechanisms/joint.ts` checks the question and receiver on the signed openings for explicitly selected aggregate scenarios. The recorder captures new targeted joint paths and verifies the saved recording hashes on subsequent runs.
- The data access, accountability, core and conformance matrices cite the new results. Tests cover the five outlines, repeatability, deposit visibility, signed openings and commitments, a gap in either claim record, and CF-8 on the refusal paths.

## Verification

- The test-first run of `pnpm exec vitest run --maxWorkers=1 test/mortgage-suite-scenarios.test.ts` failed all five initial tests with missing fixture or trace files. Those tests and the additional chain test now pass.
- The first repeatability run hit the known warm-cache RDF ordering difference. The test now compares cold runs, as the existing corpus check does. The first trace guard run caught the shared-profile advertisement crossing the direct-HTTP envelope limit. The fixture-local changes restored the original runs.
- `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` passed. The pinned offline Sparq archive passed SHA-256 verification and installed with `scripts/install-sparq.mjs`.
- Recorded each case with `node scripts/run-scenarios.mjs --scenario=<id> --configuration=baseline --record-outlines --no-linked` and reviewed all five outlines. Two archive replays with the adapter disabled retained both joint trace files byte for byte.
- `pnpm exec vitest run --maxWorkers=1` over the mortgage scenarios, labels, JSON-LD fixtures, conformance matrix, recorded joint, joint protocol and after-refusal tests passed all 58 tests. The CF-8 corpus checked 147 correlated decisions and 14 with the broad rule.
- `ANSWERABLE_SPARQ_AGGREGATE=/tmp/w-suite-no-aggregate pnpm exec vitest run --maxWorkers=1 test/oracle.test.ts` passed both tests. The oracle compared 173 paths, including eight joint recordings.
- `node scripts/check-no-trace-change.mjs` passed. The check regenerated mortgage-core and pay-an-invoice in a temporary copy. A separate diff confirmed existing trace index entries and manifest rows keep their order and values.
- `node scripts/export-schemas.mjs --check` and `git diff --check` passed.
- `pnpm run typecheck` and Biome’s error-level check for the touched code passed. `pnpm run check:rdf-pipeline` passed with zero failures and 216 existing explicit allowances.

## Remaining work and proposed tracker beads

- Explorer import is with the lead. The two proof scenarios remain pending the Sparq engine work.
- Proposed DER-14 follow-up. Bind the named item, subject and observation time to each holder’s signed commitment, and carry the mortgage profile’s per-bank account completeness, currency and oldest-balance timestamp into verified aggregate evidence.
- Proposed data access follow-up. Add a subject-scoped dataset-query grant for represented source queries such as Sam’s payroll answer, keeping the cohort route’s minimum-people safeguard.

## CI fixes (60-14-b)

- The schema contract test expected the previous scenario authorship string. The test and
  exporter now read the same value from `scripts/schema-authorship.mjs`. The exact schema
  comparison failed before the fix on `x-authored-by`. The published schemas retain their
  existing bytes.
- The mortgage income paths exposed `derivation` records in the untyped ratchet. New entries
  use `awp:DerivationRecord` with the requested rule as text, the `completed` or `refused`
  outcome, the reason and the timestamp. The existing legacy decoding path accepts the
  canonical untyped RDF encoding, and the untyped baseline stayed intact.
- The two new RDF round-trip tests failed before the fix because both outcomes were emitted
  as `awp:UntypedRecord`. The compatibility test passed before typing. It reads a frozen
  N-Quads segment from the previous writer and verifies it against the original sealed head.
- The package codegen command completed for its configured entities. Full-model admission
  reported two projection errors for the new shape's optional `recordFieldOrder` link to
  `StoreOrderedValuesShape`. The SHACL constraint and the shared typed-ledger codec remain in
  use. Projection of that field is unresolved.

### Verification

- With `--maxWorkers=1`, the four selected engine data-contract tests passed. All 70 tests
  across the mortgage scenarios, labels, JSON-LD fixtures, conformance matrix, record RDF,
  store vocabulary and byte-for-byte codegen suites passed.
- The record corpus passed with `--maxWorkers=1` in 10 minutes 56 seconds.
- The TypeScript compile and generated-file copy, package typecheck, schema export check,
  error-level Biome check and `git diff --check` passed. The RDF pipeline check passed
  with zero failures and 216 existing allowances.
- The trace guard passed for mortgage-core and pay-an-invoice. A scan of 417 committed
  trace JSON files found no RDF views of a `derivation` ledger payload. No trace, outline
  or manifest file needs regeneration for this change.
