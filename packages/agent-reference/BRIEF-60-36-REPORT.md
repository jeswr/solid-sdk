<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-36) -->
# Brief 60-36 report: matrix truth pass and published refusal evidence

Part A (the truth pass) was done by four Claude Opus 5.5 reviewers, one per group of matrix
files, and checked by the lead against the evidence. Part B (the refusal scenarios) was started
by Codex GPT-6.2 Sol, whose provider stopped the run part way through, and finished by Claude
Opus 5.5. The part B detail, with every branch, totals and the CF-8 checks, is in
[`BRIEF-60-36-PART-B.md`](BRIEF-60-36-PART-B.md).

## Summary

- Matrix: 212 rows. Before: 62 met, 78 partly, 72 document-only. After: 75 met, 74 partly,
  63 document-only. Nothing is `not-met` or `blocked`.
- Published refusals: three new scenario files, 11 refusal branches, 9 reason codes that were in
  no committed outline before: `wrong-audience`, `expired`, `not-yet-valid`,
  `lifetime-too-long`, `malformed`, `bounds-exceeded`, `representation-expired`,
  `mandate-invalid`, `receipt-mismatch`. `budget-exceeded` left the `unproduced` set because
  CORE-OUT-6 now names it (it is produced and unit tested). The `unproduced` set now holds only
  `form-not-available`, `insufficient-scope`, `partial-result`, `rule-unbounded` and
  `unsupported-kind`, as the brief asked.
- Eight branches of the brief's table were not recorded. Two are permitted omissions; six hit the
  brief's stop rule. See "Branches not recorded" below. Their rows stay `partly`.
- No committed trace, outline or linked table changed (`node scripts/check-no-trace-change.mjs`).
  No schema change.

## Rows whose status changed

| Document | Row | Old | New | Evidence |
|---|---|---|---|---|
| 01-core.json | CORE-M-2 | partly | met | The signed envelope carries a per-sender identifier, creation and expiry times and the audience, a public delivery omits the audience, and the published replay run refuses a reused identifier with changed content as replay-conflict. |
| 01-core.json | CORE-IN-2 | partly | met | Time, audience and replay checks run, and published runs refuse a wrong audience, an expired, not-yet-valid or over-long window and changed content under a seen identifier. |
| 01-core.json | CORE-IN-7 | partly | met | Mandate coverage, key binding, status and the representation window are checked, and a published run refuses a message received after the mandate window ends. |
| 01-core.json | CORE-OUT-2 | partly | met | Actions are evaluated as proposed, prohibitions prevail, and a published run stops an action taken under a mandate that fails its own check with mandate-invalid. |
| 01-core.json | CORE-S-1 | partly | met | Mandates, credentials, register entries, single-use items and agreements each have a signed status check with a stated maximum age, unit tests exercise withdrawal and staleness, and the withdrawn-mandate, suspended-mandate and invoice-finance traces show the status refusals. |
| 01-core.json | CORE-L-12 | partly | met | The reference engine implements the baseline configuration, and all nine required baseline scenarios and the live direct HTTP run are published. |
| 10-transport.json | TR-2 | document-only | partly | The MIME, A2A and MCP readers refuse differing structured copies with conflicting-structured-copies in transport-bindings.test.ts, but no receiver-level test or committed trace shows that refusal. |
| 10-transport.json | TR-3 | document-only | met | The readable email copy is derived from the signed message, names the automated agent and its principal, states that the signed part is authoritative, and a differing copy fails integrity with human-parity-mismatch in receiver tests and the email branch trace. |
| 13-shared-meaning.json | SM-3 | document-only | met | An unknown decision-relevant term or code gives indeterminate with unsupported-term, which leads to a request for more in the meaning-registry branch and to a refusal in the no-training-terms branch. |
| 13-shared-meaning.json | SM-4 | document-only | partly | Exact mappings carry direction, table version and original provenance in the care-abroad and meaning-registry traces, and approximate mappings ask for more or lower standing in code-mapping.test.ts, but no committed trace shows an approximate mapping handled. |
| 13-shared-meaning.json | SM-5 | document-only | partly | Mortgage evidence schemas require an explicit currency and period and mappings keep qualifiers in provenance, but no test or trace shows a quantity without its unit, period or subject being refused. |
| 15-authenticity.json | AY-2 | document-only | partly | JWS verification refuses an alg outside the configuration or different from the pinned key, and Data Integrity refuses another cryptosuite in wire-proof-graphs.test.ts, but no test exercises the JWS alg refusal and no committed trace shows an algorithm refusal. |
| 15-authenticity.json | AY-7 | document-only | met | A statement that fails verification fails integrity with its reason and is never passed through, and an unknown suite is refused rather than replaced by a weaker one, as the selective-disclosure branch trace shows. |
| 17-usage-control.json | UC-8 | document-only | partly | With no terms the receiver allows use within the interaction and fails onward distribution in unit tests, but the published no-training-terms trace shows the outbound gate turning that default into an exact-text principal approval, and no trace shows the default refusing onward sharing. |
| 18-commitments.json | CM-1 | document-only | partly | Descriptions carry a notice that they bind no one, the decision in principle is marked binding false, and the conversation lets an accept name only an open propose, but no test or trace shows an accept of a description, product record or quote being refused. |
| 18-commitments.json | CM-10 | partly | met | Payment requires a verified current agreement, and a published run stops a fee collected after the agreement's end time at P1 with expired. |
| 18-commitments.json | CM-13 | partly | met | The gate derives a once-key from terms and instalment, and a published run stops the same order presented twice at P7 with replay-conflict. |
| 18-commitments.json | CM-15 | partly | met | Receipts are admitted through the inbound checks and compared with the agreement, and a published run refuses a provider-signed receipt for another amount with receipt-mismatch. |
| 20-baseline.json | BL-1 | partly | met | All nine required scenarios pass with published baseline traces, mortgage-core also runs over live direct HTTP with the same verdicts, and a baseline claim is accepted only when the manifest shows every required scenario passing. |


Rows the brief named as stale and that stay `partly`, with what is still missing:
CF-10 and CF-11 (no committed trace carries a conformance claim; every published description
has `"conformance": []`), CF-12 (same, and the scope for non-baseline configurations is
undecided, sst-ans.96; behaviour unchanged), CORE-L-13 (no trace shows an unlisted tool refused),
CORE-OUT-6 (no trace shows `budget-exceeded`), CORE-IN-13 (no trace shows `missing-context`),
CORE-IN-18 (no trace shows the rate refusal; daemon side open, sst-ans.28), CORE-R-3 and AC-2
(sst-ans.75 follow-ups open; no trace shows an altered ledger entry caught), CORE-L-11 (no
published trace of the new-conversation review).

Rows rewritten to "reference engine: met; daemon: <gap>": CORE-IN-4, CORE-IN-14, CORE-OUT-1,
TR-8, TF-3 to TF-7.

## Counts per document

| Document | Before | After |
|---|---|---|
| 01-core.json | 4 document-only, 41 met, 43 partly | 4 document-only, 47 met, 37 partly |
| 04-unstructured-content.json | 2 partly | 2 partly |
| 10-transport.json | 4 document-only, 4 partly | 2 document-only, 1 met, 5 partly |
| 11-data-access.json | 5 document-only, 1 partly | 5 document-only, 1 partly |
| 12-identity.json | 5 document-only, 2 partly | 5 document-only, 2 partly |
| 13-shared-meaning.json | 6 document-only | 3 document-only, 1 met, 2 partly |
| 14-delegated-authority.json | 8 document-only | 8 document-only |
| 15-authenticity.json | 6 document-only, 1 partly | 4 document-only, 1 met, 2 partly |
| 16-trust-framework.json | 4 document-only, 5 partly | 4 document-only, 5 partly |
| 16b-reliance.json | 6 document-only, 2 met | 6 document-only, 2 met |
| 17-usage-control.json | 9 document-only | 8 document-only, 1 partly |
| 18-commitments.json | 8 document-only, 3 met, 4 partly | 7 document-only, 6 met, 2 partly |
| 19-accountability.json | 7 document-only, 2 partly | 7 document-only, 2 partly |
| 20-baseline.json | 7 met, 6 partly | 8 met, 5 partly |
| 40-conformance.json | 9 met, 8 partly | 9 met, 8 partly |
| **All** | 72 document-only, 62 met, 78 partly | 63 document-only, 75 met, 74 partly |

## Part B branches

| File | Branch | Expected (table) | Observed | Row |
|---|---|---|---|---|
| envelope-refusals | wrong-audience | lender integrity fail `wrong-audience` | same | CORE-IN-2 |
| | expired | integrity fail `expired` | same | CORE-IN-2 |
| | not-yet-valid | integrity fail `not-yet-valid` | same | CORE-IN-2 |
| | lifetime-too-long | integrity fail `lifetime-too-long` | same | CORE-IN-2 |
| | malformed | integrity fail `malformed` | same | CORE-IN-1 |
| | too-many-items | integrity fail `bounds-exceeded` | same | CORE-IN-18 |
| fee-refusals | agreement-expired | payment check, reason pinned by `payment-checks.test.ts` (P1 `expired`) | Sam's agent P1 fail `expired`, stop | CM-10 |
| | order-repeated | reason pinned for a repeated order (P7 `replay-conflict`, see note) | Sam's agent P7 fail `replay-conflict`, stop | CM-13 |
| | receipt-differs | inbound receipt fail `receipt-mismatch` | same, refuse | CM-15 |
| | adapter-fails | `execution-failed` | not recorded | CORE-OUT-9 |
| approval-refusals | mandate-invalid | Sam's outbound mandate stop `mandate-invalid` | same | CORE-OUT-2 |
| | representation-expired | lender authority fail `representation-expired` | same, refuse | CORE-IN-7 |
| | approval-for-another-action | stop `approval-mismatch` | not recorded | CORE-OUT-7 |
| | accept-of-earlier-terms | fail `terms-digest-mismatch` | not recorded | CORE-M-7 |
| | missing-context | fitness fail `missing-context` | not recorded | CORE-IN-13 |
| | task-budget | `budget-exceeded` | not recorded | CORE-OUT-6 |
| conversation-refusals | after-close, deliver-without-request, operation-not-offered | `conversation-closed`, `protocol-violation`, `unsupported-operation` | file not created | CORE-M, CORE-L |

The brief's CM-13 cell names "the reason `test/settlement/replay.test.ts` pins". That test only
pins x402 and MPP adapter errors, which are not registered codes. `test/settlement/payment-checks.test.ts`
pins `replay-conflict` at P7 for a repeated order, so the branch expects that.

## Branches not recorded

Permitted omissions (the brief allows these three to be left out when a closed schema option is
not enough):

- `adapter-fails`: an adapter that throws or times out is concluded `uncertain`
  (`result-uncertain`), not `execution-failed`. Producing `execution-failed` from a scenario
  needs a runtime hook.
- `task-budget`: lowering `maxStepsPerTask` from a scenario needs a new scenario key, and every
  key needs a term in the pinned `scenario-v1.jsonld` context. That is more than a closed enum.

Stopped under the rule "if the engine gives a different check or reason from the table, stop and
report it":

- `approval-for-another-action`: `approval-mismatch` is emitted only when the prepared message
  differs from the approved binding, which a scenario cannot cause (the unit tests use spies).
  An approval naming another digest releases nothing and emits no check.
- `accept-of-earlier-terms`, `after-close`, `deliver-without-request`, `operation-not-offered`:
  the conversation core emits only an inbound decision with the reason and no check event. A
  branch expectation names a check, and the comparator witnesses it only from a matching check
  event. Recording them needs either a check event from the conversation core or a
  decision-only expectation in `src/engine/compare.ts` and `run.ts`. That is a decision for the
  lead, not this brief.
- `missing-context`: an undated income statement gives fitness `indeterminate` with
  `missing-context`, but the message is then admitted with the statement withheld (no ask for
  more and no refusal), and the lender's later reply stops with `not-authorised`. This may be a
  gap against CORE-IN-20 and CORE-IN-21 and needs a look before a branch can be recorded.

Codes still in no committed outline because of these: `approval-mismatch`,
`terms-digest-mismatch`, `missing-context`, `budget-exceeded`, `execution-failed`,
`conversation-closed`, `protocol-violation`, `unsupported-operation`. The new outline assertion
in `test/conformance-matrix.test.ts` lists only the nine published codes.

## Questions the reviewers raised

- CORE-K-3: `resolveSource` (`src/trust/resolver.ts`) applies a principal's block only in
  own-list-only mode. In register mode a blocked source may still be accepted through a
  register unless `assessSource` blocks it. Filed as sst-ans.275.
- CORE-M-12 needs its own branch (a refuse whose ref names a message the lender never sent);
  `deliver-without-request` produces `protocol-violation` for a different reason.
- CORE-IN-1 needs an envelope signed by an unpinned key to close the unknown-key half.
- CORE-L-13: the brief's `operation-not-offered` tests the lender's inbound list, not the
  outbound statement check, so it would not close CORE-L-13 either way.
- UC-8: the published `no-training-terms--baseline` run turns the default onward-distribution
  refusal into an exact-text principal approval. Whether that is "at least as strict as this
  exchange only" is a spec question; the row stays `partly`.
- CF-10: the matrix test would accept `met` without a trace, but no trace carries a claim, so it
  stays `partly`.
- BL-2 (not edited, owned by another lane): its note is stale, since the
  `unsupported-configuration` refusal now includes the accepted list
  (`src/runtime/agent.ts`, asserted in `test/no-step-down.test.ts`). It would stay `partly`
  because no outline contains that reason.
- CORE-R-1 (not edited): no change proposed.

## Tests

See the part B report for the per-file results and totals. Changed totals: `test/labels.test.ts`
manifest paths 300 to 314, traces 295 to 309, baseline runs 178 to 192;
`test/fixtures-jsonld.test.ts` fixtures 154 to 157 (three digests added to
`test/fixtures/fixture-digests.json`); `scripts/check-no-trace-change.mjs` 295 to 309 runs.
`test/engine.test.ts` and `test/scenario-runs.test.ts` read the manifest and hold no declared
totals, so they did not change.

## Follow-up beads

sst-ans.270 (decision-only refusals and the conversation file), .271 (approval-mismatch from a
scenario), .272 (execution-failed after a failed effect), .273 (scenario key for the step
budget), .274 (undated income statement admitted with the statement withheld), .275 (source
block in register mode, CORE-K-3), .276 (unknown-key and CORE-M-12 branches).
