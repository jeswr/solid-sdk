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

## GPT review follow-up

The cross-review of 056f5606b
(`agent-architecture/reviews/728-small-fixes-gpt-review.md`) made four findings. I checked
each against the code, and all four were real. Each fix has a test that fails when the fix is
reverted to 056f5606b and passes with it.

### 1. High: a stopped receipt release kept the removed-adapter effect open (sst-ans.98)

**Confirmed.** `conclude` awaited `emit` for the peer receipt before it saved the effect or
task. Under a principal stop the outbound gate refuses that release, so `emit` throws.
`reconcile()` then returned `rejected` and the effect stayed `attempting`. Each later
reconcile repeated the refusal.

**Change** (`src/runtime/agent.ts`):
- `conclude` saves the effect and task conclusion, and persists them, before releasing any
  receipt.
- Under a stop it does not release the receipt. The receipt stays owed (`receiptSent: false`).
- The recovery branch that sends owed receipts now also waits while the agent is stopped, and
  sends after resume.
- A release that a gate refuses for any other reason still throws as before, but the effect is
  already concluded. Any approval hold that the release creates is not discarded.
- The non-stopped release path is unchanged, so traces are unaffected.

**Test.** `test/implementation-statement.test.ts`, "concludes an unreconcilable conversation
effect under a stop and sends its receipt after resume". It uses an attempting effect on an
agreed conversation whose receipt is still owed, and an adapter that has been removed.
- Under a stop, `reconcile()` is `local`, the effect is `concluded` / `uncertain` with
  `receiptSent: false`, and a second stopped reconcile adds no ledger entry.
- After resume, one reconcile releases exactly one receipt, and a further reconcile releases
  nothing.
- **Before the fix:** the test fails with `expected { disposition: 'rejected', … } to match
  object { disposition: 'local', outbound: [] }`.

### 2. Medium: certificate shortcuts skipped the timestamp check (sst-ans.113)

**Confirmed.** On the main mortgage path's `reliance-quality-certificate` configuration, the
index admitted a certified product claim whose `validUntil` had no offset, with
`An accepted current certificate covers …`.

**Change.**
- `src/gates/quality.ts` exports `qualityTimesWellFormed`, which `fitnessOf` also uses.
- In `src/gates/inbound.ts`, the claim fitness check runs that check before the certificate
  shortcut. A malformed time fails fitness as `malformed`, and the certificate is not consulted.
- The corroboration-candidate filter also requires `qualityTimesWellFormed` before its
  certificate shortcut.
- A well-formed certified claim keeps its exemption from per-record freshness.

**Test.** `test/body-instants.test.ts`, "a certified product claim's quality validUntil". It
runs `mortgage-main` under that configuration up to `index-admission`, with the base scenario's
`north-product` statement carrying the value.
- Without an offset, the index's fitness verdict is `fail` / `malformed`.
- With `Z`, the certificate pass is unchanged and nothing is malformed.
- **Before the fix:** the malformed test fails because the certified pass is recorded instead.
- **Limitation:** no scenario combines income corroboration with a quality certificate, so the
  corroboration-candidate guard is covered only through the shared helper. No test exercises
  that call site directly.

### 3. Medium: sub-millisecond payment validity (sst-ans.113)

**Confirmed.** The readers accept up to nine fractional digits, as the envelope rule does.
`Date.parse` in `src/gates/payment.ts` truncated those values to milliseconds.

**Choice: exact comparison.** I did not reject more than three digits, because the envelope
rule (`instantClockTick`, `iso`) accepts nine; rejecting them would contradict it.
- `src/core/schema.ts` adds `instantNanoseconds`, an exact `bigint` built on
  `instantClockTick`, and the comparators `instantBefore` and `instantAtOrBefore`. Both
  comparators return false unless both values are valid offset instants.
- `paymentAgreementStatus` and check P8 use these comparators. The `src/gates/payment.ts` diff is
  one import and the two comparison expressions (6 lines added, 7 removed).
- `verifyPaymentProofs` (`src/wire/payment.ts`) uses `instantBefore` for its two agreement
  expiry comparisons, which had the same truncation.
- For millisecond values the results are identical to before.

**Test.** `test/body-instants.test.ts`, "payment validity compares exact instants":
- Exact ordering of `.000001Z` and `.000002Z`, and offset equivalence.
- An order ending 1 µs after its agreement fails P8 with `protocol-violation`; an order ending
  exactly at it passes.
- An agreement whose `validFrom` is 1 µs after now fails P1 with `expired`.
- **Before the fix:** both `checkPayment` tests fail.

### 4. Low: a receipt's linked order skipped the validity check (sst-ans.113)

**Confirmed.** `readPaymentObjects` checked the root and the held agreement, but not the order
that a receipt links through `schema:about`. The payee's `receiptOrder` (`src/runtime/agent.ts`)
rebuilt that order from the receipt dataset without checking it.

**Change.**
- `readPaymentObjects` also checks the linked order's `validUntil`.
- `receiptOrder` refuses an order whose `validUntil` lacks an offset. It uses the
  `offsetInstants` helper, now exported from `src/wire/payment.ts`, and the change is a
  one-line condition.

**Test.** `test/body-instants.test.ts`, "a provider receipt's linked order validity":
- Reading a receipt document whose linked order has no offset is refused as malformed; `Z` and
  `+01:00` are read.
- On the payee path, with the held agreement stubbed, `receiptOrder` returns no order for the
  offset-less receipt and returns the order for `Z` and `+01:00`.
- **Before the fix:** both tests fail.

### Follow-up validation

- Compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
  `npx tsc -p tsconfig.json --noEmit` is clean.
- The `--maxWorkers=1` runs all passed:
  - `test/body-instants.test.ts` (21 tests), `principal-stop`, `implementation-statement`,
    `labels`, `fixtures-jsonld`, `runtime-graph-ingress`, `settlement/payment-checks`,
    `settlement/receipt-admission`, `settlement/payment-journeys`, `durable-capabilities` and
    `meaning-reliance-adversarial`: 150 tests in 11 files.
  - `test/engine.test.ts -t "data contracts"`: 5 tests.
  - `test/engine.test.ts -t "loads every declared case"`: every scenario matches its manifest.
- `node scripts/check-no-trace-change.mjs` passed (295 runs, 0 disagree, 5 blocked; traces,
  outlines and manifest rows preserved).
- Biome at error level on the eight changed TypeScript files and `git diff --check` are clean.
