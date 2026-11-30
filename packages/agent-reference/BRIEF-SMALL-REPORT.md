<!-- AUTHORED-BY Claude Opus 5.5 -->

# Four small fixes (sst-ans.112, sst-ans.113, sst-ans.98, sst-ans.99)

All changes are in `packages/agent-reference`. No dependency, generated file or committed
trace changed. The `agent.ts` edits are local to `submitTrustDecision`, `conclude` and
`reconcileOne`. They do not touch the payment or step-down memory code.

## sst-ans.112: pre-stop trust approval emits the principal's sink event

**Change.** `submitTrustDecision` (`src/runtime/agent.ts`) still records `approval-refused`
and returns `stopped-by-principal`. It now also emits the same trace sink event as the
action approval path from PR #705: `part: "principal"`, `kind: "record"`,
`outcome: "refuse"`, `reason: "stopped-by-principal"`, and the approval's `actionDigest`.
The caption names it as a trust approval.

**Test.** `test/principal-stop.test.ts`, "tells the principal's trace that a pre-stop trust
approval is refused (sst-ans.112)". The test first asserts that no principal refusal event
exists. After the refused decision it asserts exactly one, with that reason and digest. The
scenario test `test/scenario-runs.test.ts` checks the payment path's event the same way.

**Before the fix.** Without the new `sink.emit` in `submitTrustDecision`, the new test fails with
`expected [] to deeply equal [ ObjectContaining{…} ]`: no principal refusal event is emitted.

## sst-ans.113: body timestamps need an explicit offset

The envelope rule from 60-06g-e is: `instantClockTick` returns `NaN` for a value that is not an
explicitly offset ISO instant, and the gate refuses it as `malformed`. The fix applies that
rule to each named body field at the point where it is admitted.

- **A challenge's `needs.expiresAt`.** `InboundGate.verifyIntegrity` (`src/gates/inbound.ts`)
  refuses a message as `malformed` after the envelope time window when a body instant fails
  `instantClockTick`. The new `bodyInstants` helper returns the challenge's
  `needs.expiresAt`. The legacy JSON path already applied `iso` through zod; the native
  graph path read the lexical value through `timeLexical` without that check.
- **Payment validity.** `bodyInstants` also returns a payment offer's (a `propose` whose terms
  carry `compensation`) `terms.validFrom` and `terms.validUntil`. `readPaymentOffer` requires
  the RDF offer to repeat these mirrors exactly, so this also covers the offer node. For
  defence in depth, `readPaymentOffer` refuses an RDF offer whose validity lacks an offset.
  `readPaymentObjects` (`src/wire/payment.ts`) refuses an RDF order whose `validUntil`, or
  whose held agreement's `validFrom` or `validUntil`, lacks an offset. The error is
  `Payment RDF refused: malformed validity time`. The comparisons in `src/gates/payment.ts`
  are unchanged because that file belongs to another lane. They now receive only offset
  instants from these readers.
- **Quality `validUntil`.** `fitnessOf` (`src/gates/quality.ts`) returns
  `{ verdict: "fail", reason: "malformed" }` when the value has no offset. A value with an
  offset is compared on its clock tick, as before. The inbound fitness caption names the
  cause.

**Tests.** The new file `test/body-instants.test.ts` has 14 tests:
- Native graph challenge and payment-offer `propose`, signed by a pinned sender: a value
  without an offset gets `{ ok: false, reason: "malformed" }`; `Z` and `+01:00` get
  `{ ok: true }`. `readPaymentOffer` rejects the same offset-less offer and returns the exact
  lexical values for the valid ones.
- RDF order and held agreement validity: the offset-less forms are refused with
  `Payment RDF refused: malformed`, and `Z` and `+01:00` read back unchanged.
- Quality: an offset-less `validUntil` fails fitness as `malformed`. With `Z` and `+01:00`,
  a future value passes and a past value is still `stale-data`.

**Before the fix.** With the four guards removed (the inbound `bodyInstants` refusal, the
`fitnessOf` malformed branch, and the `readPaymentOffer` and `readPaymentObjects` checks), the
six refusal tests fail and the eight offset tests pass. The failing tests are: challenge,
offer `validFrom`, offer `validUntil`, order `validUntil`, held agreement `validUntil`, and
quality `validUntil`. Without the fix, an offset-less challenge or offer was admitted
(`ok: true`), the readers returned the facts, and fitness compared the value as local time.

## sst-ans.98: an effect whose adapter was removed is concluded once

**Change.** When `reconcileOne` (`src/runtime/agent.ts`) finds an `attempting` effect whose
adapter the implementation statement no longer lists, it still records the
`unsupported-operation` refusal. It then concludes the effect through `conclude`. The
conclusion is `uncertain` and the reason begins with
`adapter-removed: the implementation statement no longer lists it`. The method is
`reconciliation`. `uncertain` is the honest outcome, because the adapter may have acted
before it was removed. `conclude` gained a `final` parameter, which defaults to its old rule
(`conclusion !== "uncertain"`). This call passes `true`, so the effect and its task become
`concluded`. Any receipt is final, and a later `recover` no longer revisits the effect. All
other callers behave as before.

The branch where the adapter is listed but not installed (`!adapter`) is unchanged. It records
nothing, and the bead did not cover it.

**Test.** `test/implementation-statement.test.ts`, "records a refusal when reconciling an effect
whose adapter was removed". The test previously asserted that the effect stayed `attempting`,
which was the bug. It now asserts the refusal on the first reconcile and the concluded
`uncertain` effect and task. It also checks the ledger's `outcome` record. A second
`reconcile()` returns no decisions and adds no ledger entry.

**Before the fix.** With `reconcileOne` returning `[]` after the refusal, as before, the test fails
with `expected { …(13) } to match object { status: 'concluded', … }`: the effect stays
`attempting`.

## sst-ans.99: engine case count independent of the offline proof adapter

**Change.** `test/engine.test.ts` "loads every declared case" already expected package blocks
from `availableAdapters()`. However, its final totals compared the runs with the manifest
alone. Without the `sparq-zk-result` adapter, the five proof rows that the committed manifest
records as runs are blocked. The test now computes those rows (`blockedHere`) from
`registry.proofSystems.has(SPARQ_ZK_RESULT.method)` and the manifest. It moves them from the
expected runs to the expected blocked count. With the adapter available, `blockedHere` is
empty and the totals are exactly the manifest's, as before. `expect(packageBlocks)` still
pins exactly which paths are blocked and why.

`test/labels.test.ts` needed no change here. It already derives `missingPaths` from
`availableAdapters()` and the committed proof recordings. It passed in this offline checkout
before and after the change.

**Before the fix.** This offline checkout has no `.sparq/sparq-zk-result`, so `availableAdapters()`
reports no proof system. With the original test, "loads every declared case" fails with
`expected 173 to be 178` (five proof rows blocked here). With the change it passes in 176 s.

## Validation

Run in `packages/agent-reference` with `PATH=/opt/node24/bin:$PATH`:

- Compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
  `npx tsc -p tsconfig.json --noEmit`, which includes the tests, is clean.
- `NODE_OPTIONS=--max-old-space-size=3072 npx vitest run --maxWorkers=1` passed every
  selected test:
  - `test/labels.test.ts`, `test/fixtures-jsonld.test.ts`, `test/body-instants.test.ts`,
    `test/principal-stop.test.ts`, `test/implementation-statement.test.ts`,
    `test/runtime-graph-ingress.test.ts` and `test/settlement/payment-checks.test.ts`:
    101 tests in 7 files.
  - `test/engine.test.ts -t "data contracts"`: 5 tests.
  - `test/engine.test.ts -t "loads every declared case"`: 1 test. It runs every scenario
    through the changed gates and matches the manifest.
- `node scripts/check-no-trace-change.mjs` passed: "Both scenario runs preserve the traces,
  outlines and manifest rows." Both runs reported 295 runs, 0 disagree and 5 blocked.
- `pnpm exec biome check --diagnostic-level=error` on the eight changed TypeScript files and
  `git diff --check` are clean.
- Not run, per the brief: the whole suite, `test/record-corpus.test.ts`, `pnpm build`, turbo
  and `scripts/run-scenarios.mjs`.
