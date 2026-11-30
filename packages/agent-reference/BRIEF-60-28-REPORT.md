<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28) -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-28c) -->
# Brief 60-28 report

## sst-ans.126

A strict signed question binds the rule, receiver, purpose, subject, item and optional
observation floor. The engine fills the question on every opening. The holder gate uses its
own policy and facts before admitting the opening, records the failed test locally, and sends
`rule-not-accepted` for a policy refusal. The holder rechecks the facts it reads immediately
before contributing. The receiver checks the result's fixed question and subject under DER-14d.
Durable sessions fixed under the old format require a new opening under a new session ID.

`test/joint.test.ts` covers missing and malformed openings, individual question mismatches,
local policy and authorized receivers, changed input subjects, the observation floor, a
compute-only participant, replay, a split-subject session and mismatched derived records.
`test/minimum-contributors.test.ts` covers the holder's own minimum at opening and release.
`test/mortgage-suite-scenarios.test.ts` checks every recorded joint opening's signed evidence
and its following integrity pass. Both banks refuse in the wrong-subject branch before any
contribution.

## sst-ans.122

Each holder signs the digest of its exact contribution and the fixed question with the
identity key that binds it to the roster. The attestation carries the oldest observation time,
weakest method, currency or unit, completeness reference and inherited terms. A compute-only
slot contributes no input attestation. Local partials and outcomes require the complete
verified attestation set. The receiver verifies the attestations, source authority and the
recomputed quality. A required completeness claim that is missing fails with
`completeness-not-established`. The per-attestation allowance is 3,072 bytes. The mortgage
attestations with two sets of inherited terms required up to 2,818 bytes in the live run.

`test/joint-attestation.test.ts` covers identity attribution, session, item, party, subject and
commitment binding, missing attestations at computation and intake, compute-only exclusions,
currency, age, method, completeness, source authority, false metadata, size and privacy.
The recorded mortgage test checks DER-14, DER-14c and DER-14d, the older balance timestamp,
and the new completeness refusal. The missing-attestation recording still stops the
computation agent's partial with `derivation-not-verified`. The DA-3 note distinguishes that
recorded stop from the new intake test where a dishonest finisher drops an attestation.

Three targeted regressions were run before implementation. The old schema accepted a missing
question and accepted an outcome without attestations. The targeted re-recording test also
failed because the explicit replacement path did not exist. The remaining regressions were
first run with the implementation in place.

## Specs and authored data

The changes follow design sections 1–3. The subject-scoped grant is deferred under
sst-ans.123. The mortgage fixtures use the handbook's `deposit.balance` and
`accounts.complete` names with the existing protocol encoding. Scoped vocabulary
properties, the pinned and embedded context, JSON Schemas and eight fixture digests were
updated. New evidence uses the existing joint record payloads. The RDF pipeline retires
one legacy JSON signature allowance.

### 11-data-access.md

> - **DA-7. Signed opening.** The requester MUST sign an opening message that fixes the
>   session, the computing parties, the rule digest and the **question**. The question
>   states: the rule; the receiver, which is the one party that will learn the output; the
>   purpose; the subject, which is the person, organization or named population that every
>   input is about (DER-26); the item, which is the kind of claim each holder commits a
>   value of; and, where the receiver sets one, the earliest observation time it will
>   accept. An opening with no question, or a question missing one of these, is not an
>   opening.

> - **DA-8. Admitting an opening.** A holder MUST admit the opening through its inbound
>   gate before it contributes, and whether it admits is decided by the holder's own
>   policy, never by how the exchange is labelled. The holder MUST refuse unless: its
>   policy accepts this rule, method and purpose for joint computation; the receiver is
>   one its policy accepts for them; the session's stated minimums are at least its own;
>   and every input it would commit is a statement it holds about the question's subject,
>   of the kind its policy maps to the question's item. A party that only computes checks
>   the first three. The refusal sent to the requester MUST NOT show which test failed,
>   because the difference would tell the requester whether the holder has records about
>   the subject. The holder records the failed test in its own record.

> - **DA-9. Input attestation.** Each holder that commits an input MUST sign, with the key
>   that identifies it to the receiver, an input attestation for the session. It states:
>   the session; a digest of the question (DA-7); the item and the subject, which MUST be
>   the question's; the observation time, which is the time of the oldest statement the
>   committed value was read from; the method of the weakest such statement; the currency
>   or unit, where the item has one; a reference to the holder's statement of completeness
>   for that item and subject, where the holder makes one (DER-25); the terms the output
>   must carry on account of this input (DER-22); and a digest of the holder's signed
>   commitment in the computation. It does not state the value. A party that only computes
>   signs no attestation.

> - **DA-10. Attestations reach the receiver.** Each holder sends its attestation with its
>   commitment to every computing party. A computing party MUST NOT release a partial
>   result unless it holds a valid attestation from every holder on the roster, each naming
>   the same question digest. The party that sends the output to the receiver sends every
>   attestation with it.

### 03-derived-data.md

> - **DER-14. `joint`.** Each holder MUST sign an input attestation as the data access
>   layer defines (DA-9). The record names the computing parties and the assumption, and
>   carries the attestations and the question. The receiver MUST verify every attestation:
>   its signature, that its signer is the roster party it names, that it names this session
>   and this question, and that its commitment digest matches that party's commitment in
>   the verified computation. The receiver MUST treat a missing or failing attestation as a
>   failed derivation, never as a smaller total.

> - **DER-14c. Quality comes from the attestations.** For a `joint` derivation the record's
>   inputs are the attested inputs: one per holder, with the holder as issuer, the item as
>   the kind of claim, the attested method and observation time, and the commitment as the
>   reference. The receiver MUST run the source check on each holder for the item and the
>   subject (DER-18), and MUST take the output's quality from these inputs under DER-20:
>   its time is the oldest attested observation time and its basis is the weakest attested
>   method. Attested currencies or units MUST all be the same, and the output states that
>   one; otherwise the derivation fails. Where the rule needs complete inputs, each holder's
>   attestation MUST refer to its statement of completeness; if one does not, the output is
>   `partial`. The receiver MUST recompute these values from the attestations and refuse a
>   record whose stated inputs, time, basis, currency or completeness differ from them.

> - **DER-14d. The question travels with the result.** A `joint` derivation record MUST
>   carry the signed question. The output's subject is the question's subject. The
>   receiver MUST check that the question in the record is the one it fixed for the
>   session, and that the output is stated about that subject; otherwise
>   `derivation-not-verified`.

### 30-profile-mortgage.md

> When `deposit-total` is assured `joint`, each bank's input attestation names the item
> `deposit.balance`, Sam as the subject, the time of its oldest balance, its currency, and
> its `accounts.complete` statement. The lender dates the total from the oldest of those
> times, refuses a total whose banks state different currencies, and refuses the total for
> `mortgage-application` when any bank's attestation has no `accounts.complete`.

## Recordings

I reviewed each outline against its deciding events and checked which paths admitted a total.

| Trace file | Outcome or change |
| --- | --- |
| `mortgage-deposit--baseline.json` | Admits Sam's GBP 56,610 total with the older Lantern observation, two holders and completeness. |
| `mortgage-deposit--wrong-subject--baseline.json` | New branch. Both banks refuse the opening before committing. |
| `mortgage-deposit--missing-completeness--baseline.json` | New branch. The lender refuses when Lantern has no `accounts.complete`. |
| `mortgage-deposit-missing-attestation--baseline.json` | The computation agent stops before releasing its partial. |
| `platform-income--baseline.json` | Admits the attested total about the worker. |
| `platform-income--branch-1--baseline.json` | Re-recorded after the fixture changed. The by-value path still asks for complete evidence. |
| `cohort-count--baseline.json` | Admits the attested population count. |
| `cohort-count--branch-1--baseline.json` | Keeps the minimum-group suppression. |
| `cohort-count--branch-2--baseline.json` | Stops before a partial leaves because a holder has no attestation. |
| `salary-benchmark--baseline.json` | Admits the attested population count and sum. |
| `salary-benchmark--branch-1--baseline.json` | Both employers stop at the contributor minimum. |

The same names identify the refreshed outlines and the Explorer imports. The affected baseline
groups also have shared RDF tables under `traces/linked/`. The Explorer importer and bundler
use a 15 MB limit for the cohort table, which is 14.18 MB after compaction. Other tables keep the
12 MB limit. The walkthrough test found no shot-list changes.

The manifest has 297 runnable paths, zero disagreements and five blocked paths. It authenticates
ten aggregate recordings. Its unrelated rows match the base commit in order and content.
The trace index preserves the base order, with updated event counts and two new entries.
The oracle contains 175 paths, with only the targeted paths refreshed.

## Validation

- TypeScript compilation, package typecheck, the generated asset copy, schema export check,
  embedded-context check, 154 fixture digests and the RDF pipeline check passed.
- Eight focused Vitest files passed all 122 tests, including both bead regressions, mortgage
  paths, derivation, conformance, fixture JSON-LD, label and recording checks.
- With `ANSWERABLE_SPARQ_AGGREGATE` pointing to an empty directory, the oracle and recording
  tests passed all six tests. The oracle treats an explicitly empty directory as an absent
  optional package at the test boundary.
- Explorer imported all 297 traces and passed all 87 tests. The ignored Explorer data was
  cleaned after the tests.
- The untouched-trace check reproduced `mortgage-core` and `pay-an-invoice` with no changes
  to their traces, outlines or manifest rows.
- Biome checked all changed paths it supports and reported 13 formatting differences in
  generated artifacts. The schema exporter and recorders retain their generated formats and
  hashes. The same Biome check with the formatter disabled passed.
- The native aggregation, minimum-contributor and seam suites passed all 35 tests.
  The selected data-contract suite passed all five tests.
- The record corpus passed with a 2 GiB Node heap in 17 minutes. Its untyped-record
  ratchet accepted the existing joint payload types, so generated model shapes needed no refresh.
- The live-adapter oracle passed both tests and reproduced all 175 executable paths.
- The recorder rejected both incomplete flag combinations before writing any artifacts.

## Review follow-ups (60-28b)

F4. DER-14c, DER-20, DER-25 and the mortgage profile now describe the joint-policy
completeness requirement. When the receiver requires a claim kind for this rule and
purpose, each holder must attest a reference of that kind. The receiver refuses with
`completeness-not-established` if a reference is missing or of the wrong kind. A lender
that accepts a joint estimate for product search needs a separate policy entry for that
purpose without a completeness requirement. `jointResult` signs the actual references
and omits `partial`. The receiver applies its policy on intake.

F7. Joint policy lookup treats a restored session without a question as having no
matching policy. The outbound gate returns `derivation-not-verified` and records the
failed DER-23 evidence check.

F9. Outcome intake rechecks the stored outcome after verification and the state reload.
Two concurrent deliveries from different senders produce one acceptance, one
`replay-conflict`, and one outcome record.

### Guard-removal results

The tests ran with one guard removed per run and with the original source restored after
each run. All ten F1/F2 cases failed with their guard removed.

| Finding | Guard removed | Failure in the targeted test |
|---|---|---|
| F1 | Observation floor in `attestationMatches` | Intake admitted the rebuilt record with an observation below the fixed floor. |
| F1 | Commitment digest in `attestationMatches` | Intake admitted the rebuilt record with a mismatched commitment. |
| F2 | Receiver in DER-14d | A holder admitted the derived total. |
| F2 | Receiver in the inbound outcome gate | A holder passed the outcome source check. |
| F2 | Receiver in the finisher's outbound gate | The finisher emitted the outcome to the holder. |
| F2 | Verified attestation set in `JointParty.finish` | Finishing succeeded with a holder attestation missing from durable state. |
| F2 | Verified attestation set in `JointParty.receive` | The party accepted the outcome with an empty attestation set. |
| F2 | Roster binding key in `checkInputAttestations` | The real roster accepted a second pinned party key for the same holder. |
| F2 | Question digest in `openingFailure` | Both changed openings were accepted, one with a policy-allowed receiver and one with a different observation floor. |

The F1 tests rebuild the signed result's age, currency, terms, inputs, basis and
completeness from the fixture attestations. With the guards restored they assert the
DER-14 attestation failure event as well as the refusal.

Removing the F7 guard reproduced the `TypeError` in policy lookup. Removing the F9
guard let both senders' outcomes be accepted. Both guards were restored.

### Verification

- The prescribed TypeScript compilation and generated asset copy passed. Package
  typechecking and the error-level Biome check on changed files also passed.
- All 117 tests passed across `joint`, `joint-attestation`, `minimum-contributors`,
  `mortgage-suite-scenarios`, `sparq-aggregate`, `labels` and `fixtures-jsonld`.
  All five selected `engine.test.ts` data-contract tests passed.
- `check-no-trace-change.mjs` reproduced the `mortgage-core` and `pay-an-invoice` paths
  with 297 runnable paths, zero disagreements and five blocked paths in the manifest.
  The live mortgage deposit tests matched the recorded decisions and outlines, including
  the lender's completeness refusal. No traces were regenerated.

### For the lead to file

- F3. A holder's accept/refuse decision can reveal whether it holds records about a subject.
- F5. DA-8 describes a policy mapping from the question item to input kinds that the engine does not enforce.
- F6. The per-attestation allowance has limited headroom for longer terms, IRIs or session identifiers.
- F8. The signed question omits the required completeness kind, so holder and receiver policies can disagree.

## Fable review fix (60-28c)

Review: `reviews/729-joint-fable-review.md` (FAIL on M1; L1 to L4 low).

M1. The completeness reference is now checked like every other input. The holder
refers only to a statement that is fit now: `AgentRuntime.jointCompleteness` requires the
question's subject, item and kind, a time at or after `notBefore`, no passed `validUntil`,
and a passing fitness check under the holder's reliance profile for the kind. A kind with
no reliance rule gives no reference (fail-closed). The reference now attests the
statement's `method` (and its `validUntil` when it has one) beside `claimType` and `asOf`.
The receiver, after the kind and source checks, refuses a reference observed before the
question's floor with `stale-data`, then runs `fitnessOf` on its method, time and expiry
and refuses with that check's reason. No reliance rule for the kind, or no clock, refuses
with `completeness-not-established` (fail-closed). A 2025 `accounts.complete` under the
31-day profile and a `notBefore` floor is refused with `stale-data`; a fresh one is admitted.

DER-14c, old wording:

> Where the receiver's joint policy requires a completeness claim for the rule and
> purpose, each holder's attestation MUST refer to a statement of that kind. If any
> required reference is missing or names another kind, the receiver MUST refuse with
> `completeness-not-established`. Joint result records omit `partial`. The receiver MUST
> recompute these values from the attestations and refuse a record whose stated inputs,
> time, basis, currency or completeness differ from them.

New wording:

> Where the receiver's joint policy requires a completeness claim for the rule and
> purpose, each holder's attestation MUST refer to a statement of that kind. If any
> required reference is missing or names another kind, or the holder is not an accepted
> source for that kind, the receiver MUST refuse with `completeness-not-established`. The
> reference states its method and observation time, and is checked as any input is: the
> receiver MUST refuse a reference observed before the question's `notBefore`, and MUST
> run the fitness check for the reference's kind on its method, time and any expiry,
> refusing with the check's reason (`stale-data` when it is too old or below the floor).
> A reference the profile has no rule for is refused. Joint result records omit
> `partial`. The output expires at the earliest expiry among the attested inputs and the
> completeness references, and states none when none has one. The receiver MUST recompute
> these values from the attestations and refuse a record whose stated inputs, time,
> expiry, basis, currency or completeness differ from them.

DA-9 and DA-10 say the same from the holder's side.

L1. `checkInputAttestations` takes the senders: each token's sender for contribute
messages (the holder's per-sender store) or the one sender of an outcome message. A token
whose issuer is not its sender fails, and every failure names the sender as the party at
fault. A missing attestation names the holder that sent none, or the outcome's sender.
Without senders (the receiver's check of a total record) no party is named, never the
token's issuer.

L2. The suite has no normative default method ordering: `METHOD_RANK` in
`src/trace/types.ts` is an unused memory-display precedence and omits methods such as
`reported-by-subject`. So the fail-closed option was taken. The holder ranks by its own
reliance order for the item, unlisted methods below listed ones, and refuses to attest
when two different methods tie at the weakest rank. A single method is attested as is.
The receiver's basis computation is unchanged.

L3. The holder refuses an input whose `validUntil` has passed, at opening (failed test
`validUntil`) and again at contribution; an expiry that is not an offset instant always
fails. The attestation carries the earliest input `validUntil`. The recomputed quality
gives each attested input its `validUntil` and the output the earliest expiry among
attestations and completeness references; `jointResult` signs it and DER-14c compares it.
An expired total fails the ordinary fitness check with `stale-data`.

L4. New tests fail without their guards: the completeness source check (holder not an
accepted source for `accounts.complete`) and the outbound DA-8 subject check (a real
holder runtime releases a contribution with an input about another subject). The engine
split-subject test now asserts only the opening refusal, and a new test runs a real split:
holder 1 fixes and attests the same session under another subject, as an accepted source
for both subjects. The control set makes a partial; the split set is refused at the
partial with holder 1 at fault, and the total record carrying it is refused at intake.

### Mutations (each run once, then reverted)

| Guard removed | Result |
|---|---|
| Receiver floor on the reference | "a fit reference below the floor" failed |
| Receiver fitness on the reference | "past the 31-day profile" and "method the profile does not accept" failed |
| Holder fitness in `jointCompleteness` | holder completeness test failed |
| Holder floor and expiry in `jointCompleteness` | holder completeness test failed |
| Method in the attested reference | holder completeness test failed |
| Sender equals issuer | "resends B's genuine token" failed |
| Blame the token's issuer | both sender-blame tests failed |
| Blame the missing holder on an outcome | outcome-sender test failed |
| Strict weakest method | the empty-order case failed |
| Holder expiry check | the expired-input test failed |
| Attested `validUntil` | four expiry tests failed |
| DER-14c `validUntil` comparison | "omits" and "extends" failed |
| Completeness source loop | the completeness source test failed |
| Outbound DA-8 subject check | the outbound subject test failed |
| Subject and question binding in `attestationMatches` | the real split test failed |
| Question digest alone, or subject checks alone | the split test passed: each guard backs the other |

### Traces

`check-no-trace-change.mjs` reproduced `mortgage-core` and `pay-an-invoice` before and
after with 297 runs, 0 disagreements and 5 blocked. The joint recordings changed because
every signed attestation with a completeness reference now states its method, and the
derivation's completeness list carries it: the main and missing-completeness paths of
`mortgage-deposit` and `mortgage-deposit-missing-attestation`. They were re-recorded with
the installed adapter (`--record-outlines --rerecord-joint`). `wrong-subject` is
re-recorded with them because the three paths share one linked table. Event counts,
outlines, decisions and reasons are unchanged; the only event-level difference is the
derived-terms policy id, a digest over the new session's commitments. The runner's re-recording
stamp in `scripts/run-scenarios.mjs` now names this brief, so the four traces and the
manifest carry the marker. Scenario files, outlines (stamp only) and the trace index were
restored after the runner rewrote them with otherwise identical content. The
Explorer import refreshed exactly those traces, linked tables and the manifest copy.

### Verification

- TypeScript compilation and generated asset copy, package typecheck, and Biome at error
  level on changed source, test and conformance files passed.
- Vitest, one file at a time with `--maxWorkers=1`: joint (54), joint-attestation (43),
  after-refusal (7), mortgage-suite-scenarios (12), conformance-matrix (16),
  recorded-joint (4), labels (5), minimum-contributors (5), sparq-aggregate (10),
  scenario-runs (18 and 1 expected fail), trace-linked (7), oracle (2), oracle-snapshot (1)
  and traces (16) passed.
- Explorer tests passed (96); its ignored bundle data was removed afterwards.

## GPT re-review fix (60-28d)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28d) -->

- The old digest stub came from the trace projection's `partial` field check. Brief
  60-28b removed `partial` from signed joint result statements, so 60-28c exposed the
  full statement when it re-recorded the branch. The packet projection now looks up
  the fixed session and its completeness policy and emits the digest stub if the
  required holder references are missing. The computation agent applies the same
  projection to its joint derivation log entry. The test checks both packet
  directions in the published trace and in the live run with the aggregate adapter.
- Holders and receivers compare observation floors and earliest expiries at
  nanosecond precision across UTC offsets. The holder chooses the newest locally
  qualifying completeness reference by exact observation time.
- Before core admission, the receiver passes the sender bound to the verified
  message key to the attestation verifier and records its `partyAtFault` on failure.
  The record identifies the authenticated party when the key binds one and otherwise
  identifies the authenticated actor. DA-10 retains its sender attribution rule.

### Recordings

Re-recorded the three `mortgage-deposit` baseline paths and the
`mortgage-deposit-missing-attestation` baseline with the installed aggregate adapter
using `--record-outlines --rerecord-joint`. All four recordings preserve their
event counts, outline entries, verdicts and reasons. Fresh sessions change protocol
and packet bytes, linked views and trace hashes. Both packet directions in the
missing-completeness trace carry the digest stub for the second evidence entry.
Restored content-equivalent scenario, outline and trace-index rewrites from the
runner. The runner's existing authorship stamp remains on the generated recordings.

Explorer imported all 297 traces. The import refreshed the four named traces, their
two linked tables and the manifest copy. The imported missing-completeness packet
views carry the same digest stubs as the package trace. Removed the ignored bundle data.

### Mutation checks

Each mutation ran once against its targeted test and was reverted.

| Mutation | Failure observed |
| --- | --- |
| Disable the completeness-based redaction | A live packet exposed the full statement where the test expected the digest stub. |
| Round the expiry minimum to a millisecond clock tick | The holder attested the later of two expiries in the same tick. |
| Compare the holder floor with `Date.parse` | The holder returned a reference observed just below the floor. |
| Compare the receiver floor with `Date.parse` | The receiver admitted a reference observed just below the floor. |
| Keep the first qualifying reference | The holder selected the older observation. |
| Omit the authenticated sender from the outcome check | The intake audit record lacked attribution for the dropped attestation. |

### Verification

- TypeScript compilation and generated asset copy, package typecheck and lint,
  and the agent layer guard passed. The RDF pipeline guard reported zero failures.
- The unchanged trace guard reproduced `mortgage-core` and `pay-an-invoice` with
  297 runs, zero disagreements and five blocked paths.
- Vitest ran each file individually with `--maxWorkers=1` and a 2 GB heap.
  Joint (56), joint-attestation (46), mortgage-suite-scenarios (12), recorded-joint
  (4), trace-linked (7), traces (16), labels (5), conformance-matrix (16),
  minimum-contributors (5) and sparq-aggregate (10) passed.
- Explorer passed all 96 tests.
