<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28) -->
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
