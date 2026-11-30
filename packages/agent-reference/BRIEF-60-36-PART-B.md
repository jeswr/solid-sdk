<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-36) -->
# Brief 60-36 part B: published refusal evidence

Codex GPT-6.2 Sol wrote `mortgage-envelope-refusals` and started `mortgage-fee-refusals`.
Claude Opus 5.5 finished the fee file, assessed the conversation and approval files, and wrote
the tests and this report. All parties and data are fictional. Every path runs under the baseline
configuration and uses the `mortgage-in-principle` use case.

## Files

| File | Paths | Source of parties, trust and mandates |
|---|---|---|
| `scenarios/mortgage-envelope-refusals.json` | main + 6 branches | `mortgage-core` (same parties, trust, mandates, stores and handlers) |
| `scenarios/mortgage-fee-refusals.json` | main + 3 branches | `mortgage-main`'s valuation payment segment (see below) |
| `scenarios/mortgage-approval-refusals.json` | main + 2 branches | `mortgage-core` (same statements, parties, trust and mandates) |
| `scenarios/mortgage-conversation-refusals.json` | not created | see "Branches left out" |

Each scenario has new outlines, traces and a linked table
(`traces/linked/<id>--baseline.json`). Each one was run alone with
`node scripts/run-scenarios.mjs --scenario=<id> --record-outlines`, with linked output.
`traces/index.json` and `scenario-runs.json` only gained entries. Compared with `origin/main`,
there are 14 new entries in each, no entry is missing, the order of main's entries is unchanged,
and the manifest metadata is unchanged. No existing trace, outline or linked table changed.

**The fee file differs from the brief.** `mortgage-core` and `mortgage-replay` have no fee or
payment flow. So the fee file copies the four mortgage-core parties and adds the valuer, the
payment provider and their agents from `mortgage-main`. It uses the `mortgage-payment` profile
(where the payment operations and closed vocabulary live) and the trust entries, mandates and
payment provider accounts that the valuation segment needs. The main path is mortgage-main's
shortest successful fee segment: admit the payee account, offer, accept, invoice, pay, settle,
receipt. It leaves out the valuation register lookup.

I made these fixes to the GPT lane's draft before the first run:

- The terms target of `valuation-account` named `urn:scenario:mortgage-main:valuation-account`.
  It now names this scenario's statement, `urn:scenario:mortgage-fee-refusals:valuation-account`.
  Before the fix, the terms check failed with `purpose-not-permitted`.
- The offer window, invoice due date and order `validUntil` used times that are not in the
  profile's closed vocabulary (`09:10`, `09:05`). They were free text, so the valuer's gate
  stopped the offer with `structured-form-required`. They now use the profile's closed values:
  offer `2026-11-13T09:00Z` to `2026-11-20T09:00Z`, due `2026-11-20T09:03Z`, order
  `validUntil` `2026-11-13T10:00Z`.
- `agreement-expired` now advances the clock past the agreement's end: 7 days and 1 minute
  (604,860,000 ms).

## Branches: expected and observed

Each expectation was written by hand from the brief's table before the first recorded run.

| Scenario / branch | How | Expected (table) | Observed check, verdict, reason, outcome |
|---|---|---|---|
| envelope / `wrong-audience` | `to.actor` set to another lender agent, re-signed | lender inbound integrity, fail `wrong-audience` | lender `integrity` fail `wrong-audience`, refuse |
| envelope / `expired` | window 07:00 to 08:00, re-signed | integrity fail `expired` | lender `integrity` fail `expired`, refuse |
| envelope / `not-yet-valid` | window starts 10:00, re-signed | integrity fail `not-yet-valid` | lender `integrity` fail `not-yet-valid`, refuse |
| envelope / `lifetime-too-long` | window of two days, re-signed | integrity fail `lifetime-too-long` | lender `integrity` fail `lifetime-too-long`, refuse |
| envelope / `malformed` | wire JSON-LD truncated, not re-signed | integrity fail `malformed` | lender `integrity` fail `malformed`, refuse |
| envelope / `too-many-items` | 17 evidence items, re-signed | integrity fail `bounds-exceeded` | lender `integrity` fail `bounds-exceeded`, refuse |
| fee / `agreement-expired` | payment proposed after the agreement's end | payment check, the reason `payment-checks.test.ts` pins: P1 `expired` | Sam's agent `P1` fail `expired`, stop |
| fee / `order-repeated` | Sam's agent sends the same order a second time | payment check, the reason the tests pin: P7 `replay-conflict` (see note) | Sam's agent `P7` fail `replay-conflict`, stop |
| fee / `receipt-differs` | provider signs a receipt for 451.00 USD against a 450.00 USD order | inbound receipt, fail `receipt-mismatch` | Sam's agent inbound `receipt` fail `receipt-mismatch`, refuse |
| approval / `mandate-invalid` | clock moved 60 days and 1 minute, past the mandate's end, before Sam's agent applies | Sam's outbound mandate, stop `mandate-invalid` | Sam's agent `mandate` fail `mandate-invalid`, stop |
| approval / `representation-expired` | Sam's agent sends one minute before the mandate ends, and North Bank receives two minutes later | lender inbound authority, fail `representation-expired` | lender `authority` fail `representation-expired`, refuse |

**Note on `order-repeated`.** `test/settlement/replay.test.ts` pins only settlement-adapter
errors under x402 and MPP (`invalid-challenge`, `invalid_payload`). Neither is a registered
reason code, and neither applies to the baseline. The test that pins the baseline refusal of a
repeated order is `test/settlement/payment-checks.test.ts`: `P7 replay-conflict` (`ordered`), and
`onceKey` and instalment changes. So the expectation is P7 `replay-conflict`.

Every recorded outline was read entry by entry. Each one ends at the deciding check and decision
shown above.

`what` wording follows the honest-wording rule. Every `resign: true` branch says that Sam's agent
signed and sent the wrong value. `malformed` is the only `resign: false` branch, and it says
the bytes were damaged in transit. `receipt-differs` says the provider signed a receipt for
another amount. The two approval branches are clock effects, and they say so.

## CF-8 by hand (and in `test/refusal-scenarios.test.ts`)

- **Envelope.** No event follows the lender's refusal in any branch: no `message-out` and no
  `store`.
- **Fee.** `agreement-expired` and `order-repeated` end at Sam's agent's stop: no later
  `message-out`, `store` or effect release. In `receipt-differs`, Sam's agent does not store
  the receipt and sends nothing after it.
- **Approval.** `mandate-invalid` ends at the stop. In `representation-expired`, the lender's
  only later release is a signed `refuse` reply bound to the refused message, which CF-8
  allows. It stores nothing.

## Branches left out

| Branch | Table | Why it was not recorded |
|---|---|---|
| fee / `adapter-fails` | outbound evidence, `execution-failed` | An adapter that throws or times out is concluded as `uncertain` (`callAdapter` in `src/runtime/agent.ts`), not as `execution-failed`. The only gate event with `execution-failed` is `stopAccessRelease` (a pod-grant release, data-access suite, not baseline). Reaching the table's outcome needs a new runtime hook, so the brief's permitted omission applies. CORE-OUT-9 stays `partly`. |
| approval / `task-budget` | Sam's outbound, `budget-exceeded` | Lowering `maxStepsPerTask` needs a new scenario key that passes runtime limits. Every scenario key needs a term in the pinned `vocab/context/scenario-v1.jsonld`, so this is more than a closed enum option. The default budget (128 steps or 64 actions a minute) cannot be reached by a short script. CORE-OUT-6 stays `partly`. |
| approval / `approval-for-another-action` | Sam's outbound limits-approval, stop `approval-mismatch` | The engine gives no such check. `checkApprovalRelease` emits `limits-approval` / `approval-mismatch` only when the prepared message differs from the approved binding, and nothing in a scenario can cause that (the unit tests spy on `MessageNode.toNode`). An approval naming another digest is recorded, releases nothing, and emits no check. Not recorded under the stop rule. |
| approval / `accept-of-earlier-terms` | lender inbound, fail `terms-digest-mismatch` | The conversation state machine rejects it (`transition`, `src/core/conversation.ts`). `AgentRuntime.reject` then emits only an inbound **decision** with that reason, and **no check event**. A scenario expectation needs a named check, and `witnessCheck` needs a check event with that reason, so it cannot be expressed. Not recorded. |
| approval / `missing-context` | lender inbound fitness, fail `missing-context` | An undated Paywell income statement, injected and re-signed (in-memory run only), gives fitness **indeterminate** `missing-context` ("No reliance rule covers ..."). The message is then **admitted** with the statement withheld, not refused or asked for again, and the lender's later reply stops with data-terms `not-authorised`. The verdict and outcome differ from the table. Not recorded. Admitting the message instead of asking for more when a required claim is indeterminate may be a CORE-IN-20/21 gap worth a bead. |
| conversation / `after-close` | lender inbound, fail `conversation-closed` | Same as `accept-of-earlier-terms`: a decision-only refusal from `transition` or `reject`, with no check event. |
| conversation / `deliver-without-request` | lender inbound, fail `protocol-violation` | Same: `transition` fails with "delivery does not answer an outstanding peer request", and only a decision is emitted. |
| conversation / `operation-not-offered` | lender inbound, `unsupported-operation` | Checked with an in-memory run (inject `body.operation.id`, re-signed). The lender emits only `decision refuse unsupported-operation` (via `replyClose`), with no check event, so the expectation cannot be witnessed. |

Without any of its three branches, the conversation file would be a main path with no refusals,
so it was not created. All four decision-only cases (`conversation-closed`, `protocol-violation`,
`unsupported-operation`, `terms-digest-mismatch`) need one of two changes, both outside a closed
schema option:

- the inbound gate emits an interaction check event for state-machine refusals (a gate change,
  which this brief does not allow), or
- an expectation `check` becomes optional, with a decision-only witness in
  `src/engine/compare.ts` and `run.ts`.

## Schema additions

None. `node scripts/check-fixtures-jsonld.mjs` checked 157 fixtures with 0 failures.
`node scripts/migrate-fixtures-jsonld.mjs --check` verified 157 fixture digests.

## Totals changed

| Where | Old | New |
|---|---|---|
| `test/labels.test.ts` manifest paths | 300 | 314 |
| `test/labels.test.ts` traces | 295 | 309 |
| `test/labels.test.ts` baseline runs | 178 | 192 |
| `test/fixtures-jsonld.test.ts` `checkMigration()` | 154 | 157 (three digests added to `test/fixtures/fixture-digests.json`) |
| `scripts/check-no-trace-change.mjs` expected runner totals | `295 runs, 0 disagree, 5 blocked` | `309 runs, 0 disagree, 5 blocked` |
| `test/engine.test.ts`, `test/scenario-runs.test.ts` | no hardcoded declared-case totals (derived from the manifest and scenario files) | unchanged |

`test/conformance-matrix.test.ts`:

- `budget-exceeded` is removed from `unproduced`. The set now holds `form-not-available`,
  `insufficient-scope`, `partial-result`, `rule-unbounded` and `unsupported-kind`.
- A new test asserts that `wrong-audience`, `expired`, `not-yet-valid`, `lifetime-too-long`,
  `malformed`, `bounds-exceeded`, `representation-expired`, `mandate-invalid` and
  `receipt-mismatch` each appear in at least one committed outline. The codes of the branches
  left out are not in the list: `approval-mismatch`, `terms-digest-mismatch`, `missing-context`,
  `budget-exceeded`, `execution-failed`, `conversation-closed`, `protocol-violation` and
  `unsupported-operation`.

## Matrix rows that should cite the new traces (part A)

| Row | Add to `traces` | `reasons` with new trace evidence |
|---|---|---|
| CORE-IN-1 | `mortgage-envelope-refusals--malformed--baseline.json` | `malformed` |
| CORE-IN-2 | `mortgage-envelope-refusals--wrong-audience--baseline.json`, `--expired--baseline.json`, `--not-yet-valid--baseline.json`, `--lifetime-too-long--baseline.json` | `wrong-audience`, `expired`, `not-yet-valid`, `lifetime-too-long` (already listed) |
| CORE-IN-18 | `mortgage-envelope-refusals--too-many-items--baseline.json` | `bounds-exceeded` |
| CORE-IN-7 | `mortgage-approval-refusals--representation-expired--baseline.json` | `representation-expired` |
| CORE-OUT-2 | `mortgage-approval-refusals--mandate-invalid--baseline.json` | `mandate-invalid` |
| CM-10 | `mortgage-fee-refusals--agreement-expired--baseline.json` | `expired` (P1) |
| CM-13 | `mortgage-fee-refusals--order-repeated--baseline.json` | `replay-conflict` (P7) |
| CM-15 | `mortgage-fee-refusals--receipt-differs--baseline.json` | `receipt-mismatch` |

Rows that get no new trace and stay `partly` on this evidence:

- CORE-OUT-6 (`budget-exceeded`), CORE-OUT-7 (`approval-mismatch`) and CORE-OUT-9
  (`execution-failed`).
- CORE-M-7 (`terms-digest-mismatch`) and CORE-IN-13 (`missing-context`).
- The CORE-M and CORE-L rows for `conversation-closed`, `protocol-violation` and
  `unsupported-operation`.
