<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29) -->
# Brief 60-29 report

## Implementation

- **Spec and conformance.** Added DA-11 through DA-16, the ODRL treatment of consent and
  the mortgage variant. Updated the conformance evidence and removed the plain-invocation
  caveats from DA-1 and CORE-L-5. DA-14 remains partly met because this engine verifies
  direct subject signatures. The specification also permits agent signatures under a mandate.
- **Engine.** The holder verifies signatures using its existing subject pins. It checks
  grant, representation, consent, scope and terms, uses only rows with the matching person
  key, and signs the result with the grant and compact consent digests. It persists the
  consent counter and the grant counter together before release. The grant registry is
  saved before issuance so DA-16 applies even if the reader has never queried the subject.
  The population floor remains two and the old population grant keeps its original signed
  byte order.
- **Refusals and intake.** The holder returns `rule-not-accepted` for subject query
  refusals and records the specific reason privately. Initial request-admission failures
  also use that reason when the request cannot be routed safely. The design expected an
  existing source rule to compare the requested subject. The regression test showed that
  a source authorized for both people passed that check, so statement admission now
  compares the signed answer with the reader's expected subject explicitly.
- **Authoring and records.** Added scoped JSON-LD terms and explicit dataset
  `subjectPins`, updated the pinned context digest, and regenerated the scenario JSON
  Schema. Added the generated `SubjectQueryRecord` for private consent checks. The signed
  consent accepts an optional `approvalLevel` so the engine can record the subject's
  stated level, as the design describes. This field does not enforce or independently
  attest the level. The generator admitted the shape after two ontology property
  definitions were supplied. Its existing full-model admission report stayed unchanged.

## Regression tests

All 13 new tests in `test/dataset-query.test.ts` failed on the starting implementation
and passed after the changes. The five existing dataset-query tests passed in both runs.

| # | Regression covered |
|---|---|
| 1 | Signed `by-source` answer binds the subject, both digests and the consent terms. Both holder checks produce typed records. |
| 2 | The request must repeat the subject. Missing subjects, selectors and unknown keys fail. |
| 3 | A different subject's key, the reader's key and an unpinned key cannot sign for the subject. |
| 4 | The holder, reader, purpose, rule digests, expiry and cap are bound by consent. |
| 5 | Withdrawal prevents a further answer and leaves the earlier signed answer intact. |
| 6 | The holder saves the counter before release. It remains in force across a restart and two grants. |
| 7 | Only the named subject's rows contribute to the private commitment. An unrelated malformed input does not enter evaluation. |
| 8 | A holder with no row for the subject refuses without fallback. |
| 9 | The population floor and the two grant schemas and signature types stay distinct. |
| 10 | Four live subject grants leave one countable person in a five-person cohort. The same cohort answers in the control and after one withdrawal. |
| 11 | North Bank's inbound gate refuses a Paywell answer about Alex when the query named Sam, even with Paywell trusted for both. |
| 12 | Consent terms permitting another purpose or wider sharing fail at issuance and query time. |
| 13 | Concurrent subject queries under a one-answer cap release exactly one answer. |

The mortgage scenario tests also check deterministic reruns, the admitted annual figure
of 90,000, both signed digests, the absence of monthly amounts in lender events and
linked evidence, the non-source refusal and Paywell's generic refusal for Alex.

## Traces and explorer

- `mortgage-income-answer--baseline.json` now runs through Paywell's dataset query and
  North Bank's inbound check. The old scripted invocation and delivery stages are gone.
- `mortgage-income-answer--answer-from-non-source--baseline.json` uses the real Paywell
  result as the basis for Harbour Bank's statement. North Bank still refuses it with
  `deriver-not-accepted`.
- The new `mortgage-income-answer--query-about-second-person--baseline.json` shows Paywell
  refusing a query about Alex on Sam's grant. North Bank receives `rule-not-accepted`.
- The two revised traces and the new trace have corresponding outlines. They share one
  linked table. The index preserves the starting worktree's file order and inserts the
  new path after the non-source branch. The explorer imports the three paths and the
  shared linked table. The generated manifest has 298 runs, 0 disagreements and 5
  existing blocked paths.
- The trace comparison passed before recording and again after the change. A separate
  linked replay of all three `research-data-access` paths matched their recorded events,
  linked views, outlines and manifest rows after ignoring the source revision field.
  The initial replay caught a population grant field-order change that altered signed
  bytes and digests. Restoring the original signing order resolved those differences.
  The worktree changes no other scenario's traces or outlines.

## Verification

| Check | Result |
|---|---|
| Reference compile via `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` and package typecheck | Passed |
| Dataset query, mortgage suite, labels, fixture JSON-LD, codegen drift and conformance matrix (Vitest, one worker) | 62 passed |
| `test/engine.test.ts -t "data contracts"` (Vitest, one worker) | 5 passed |
| `test/record-corpus.test.ts` (one worker, `NODE_OPTIONS=--max-old-space-size=2048`) | Passed in 9m 40s |
| Scenario schema export check and RDF pipeline guard | Passed. The moved private input projection retains its existing allowance, and the finding count stays at 215. |
| Linked recordings, trace comparisons and explorer import | Passed. Explorer tests passed 87 of 87, and ignored explorer data was cleaned. |
| Biome at error level and `git diff --check` | Passed |

The deferred work is mandate-based agent signatures and enforcement of consent approval
levels. Holder deployments serving multiple datasets need to share the holder's state
store across their dataset services to apply DA-16 and consent caps across those datasets.

## Spec wording

### 11-data-access.md additions

> A holder answers a query only under a grant it has signed. There are two kinds, and a
> grant is one or the other.
>
> - **DA-11. Population grant.** A population grant names the dataset, the reader, the
>   purpose, the rules, a way of selecting rows, a minimum number of people of at least
>   two, a cap on related queries and an expiry. The holder MUST refuse an answer that
>   covers fewer distinct people than the minimum. A population grant MUST NOT name a
>   subject, and its minimum MUST NOT be set below two by any party.
> - **DA-12. Subject-scoped grant.** A subject-scoped grant lets a named reader ask a
>   source about one named subject whom the source holds records about. It names the
>   dataset, the reader, the purpose, the subject, the rules, a cap on related queries and
>   an expiry, and it carries the subject's consent (DA-14). It has no way of selecting
>   rows and no minimum. It is for represented source queries only: each rule MUST read
>   only the holder's own records and be answered `by-source`.
> - **DA-13. One subject, fixed by the holder and the subject.** Under a subject-scoped
>   grant: the request MUST name the subject and the holder MUST refuse when it differs
>   from the grant's; the request MUST NOT carry a selector, and the holder MUST refuse a
>   request or a grant with any field it does not know; the holder selects the rows that
>   its own records tie to the subject's identity, and no others; before release it MUST
>   check that every row read is about that subject; and the answer is a statement about
>   that subject which names the grant and the consent by digest. The reader's inbound
>   gate MUST refuse an answer about any other subject. A holder with no rows for the
>   subject refuses; it never answers from other rows. On the wire, the holder MUST use
>   `rule-not-accepted` for every subject-scoped query refusal. It records the specific
>   reason in its own ledger.
> - **DA-14. Consent.** The subject's consent is a statement signed by the subject, or by
>   the subject's agent under a mandate that allows it, with a key the holder already
>   holds for that subject. It names the subject, the holder, the reader, the purpose, the
>   rules by digest, the terms the answer must carry, the most answers allowed and an
>   expiry. The holder MUST verify it when it signs the grant and again at each query, and
>   MUST refuse when it is expired, withdrawn, signed by a key the holder does not hold for
>   the subject, or names a different holder, reader, purpose or rule. The grant MUST NOT
>   outlast the consent or allow more answers than it. Answers are counted against the
>   consent, so two grants under one consent share one cap.
> - **DA-15. Terms of the answer.** The answer carries the terms stated in the consent, or
>   stricter ones the holder adds. The holder MUST refuse a consent whose terms allow a use
>   outside the consent's own purpose or sharing beyond the reader. The source's signature
>   covers the terms (DER-22).
> - **DA-16. Mixing the two.** When a holder answers a population query, people about whom
>   the same reader holds a live subject-scoped grant from that holder do not count toward
>   the minimum. The holder MUST record each subject-scoped grant before issuing it and
>   accept queries only under grants it has recorded.

### 17-usage-control.md addition

> A subject's consent to a subject-scoped query (DA-14) is a permission to `derive`: the
> subject is the assigner, the reader the assignee, the holder's records about the subject
> the target, with the rule, the purpose, a count and an expiry as constraints, and the
> terms the output carries stated in it.

### 30-profile-mortgage.md addition

> | Payroll answer by query (`mortgage-income-answer`) | North Bank asks Paywell for `income-annual` about Sam under a subject-scoped grant resting on Sam’s signed consent. Sam’s agent may also ask Paywell on Sam’s behalf under a grant naming Sam as reader | Paywell signs the annual answer and North Bank checks it against the requested subject and source |

### 40-conformance.md replacement

Previous row

> | `by-query` | `mortgage-income-answer`: the payroll provider answers the rule `income-annual` over its own records and signs the result (`by-source`) |

Revised row

> | `by-query` | `mortgage-income-answer`: Paywell answers `income-annual` about Sam under a subject-scoped grant backed by Sam’s consent and signs the result (`by-source`) |

### Conformance notes replacing the L5 caveats

Previous DA-1 note

> The named aggregate-mpc mortgage paths run with the documented research-grade aggregation assumptions. The named by-query income path runs as a plain invocation with a scripted source derivation, not the dataset-query capability and its minimum-cohort safeguard (bead sst-ans.123). The two proved deposits still await sparq.

Revised DA-1 note

> The named aggregate-mpc mortgage paths run with the documented research-grade aggregation assumptions. The two proved deposits still await sparq.

Previous CORE-L-5 note

> The named mortgage aggregate and regulator claim paths run. The named income query runs as a plain invocation with a scripted source derivation, not the dataset-query capability, because that capability requires a cohort of at least two people (bead sst-ans.123). The two named zk-query-proof deposit scenarios still await sparq.

Revised CORE-L-5 note

> The named mortgage query, aggregate and regulator claim paths run. The two named zk-query-proof deposit scenarios still await sparq.

## Review fix (60-29b)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29b) -->

### Findings and verification

| Review findings | Change and test |
|---|---|
| GPT 1 | The population gate shares the evaluator's input expiry and period rules and checks the input kind and source. The expiry test uses two usable people, one already disclosed to the reader, and one expired third record. The control receives the count of two. Removing expiry from the population count makes the protected query pass. |
| GPT 2 and Fable 1 | The holder saves subject releases and population contributor sets per reader. Test 10 now requires refusal after withdrawal, expiry, and reopening holder state after pruning. The reverse-order test permits a subject release from a population of three at minimum two, then refuses a second release. Removing either the population exclusion filter or the reverse-order check fails its corresponding test. |
| GPT 3 and Fable 3 | Withdrawal writes the compact consent digest to the holder registry. The file-store test closes and reopens the store after withdrawing a two-answer consent with one answer still unused. The existing signed answer retains its original terms. |
| GPT 4 and Fable 8 | All services take an explicit `DatasetHolderState` owned by the holder's party. The runner shares one instance across its dataset services and routes each request to the named holder's dataset. The two-dataset test checks a shared one-answer cap and population exclusion across services. |
| GPT 5 and Fable 4 | The runtime saves the presented grant at dispatch from its own signed request. The inbound gate compares the signed answer's issuer, subject, grant digest, and consent digest against that state and still checks the source rules. The tests forward literal compact JWS values covering a different subject, grant, consent, and an otherwise valid answer with no presentation. Removing the reader binding check fails these tests. |
| GPT 6 and Fable 5 | Subject selection uses a person index. The holder buffers the shared events and emits one generic refusal decision on every refused subject query. The test compares the entire shared output for subject mismatch, missing rows, and withdrawal, then verifies the distinct private ledger reasons. Emitting the buffered checks on refusal fails the test. This is event masking and indexed selection. Signature and other checks can still take different amounts of time. |
| GPT 7 and Fable 2 and 6 | The barrier table below records the isolated mutations. The consent-pin test first registers a valid grant and removes the subject's pin before querying. The foreign-row test substitutes a selection result containing a foreign row with an unrelated input kind, so the row check must catch it independently of the minimum check. |
| Fable 7 | The holder reserves both subject counters synchronously, saves them only on release, and returns the reservation on refusal. Test 8 checks that the empty dataset leaves the cap unused and a subsequent answer can use it. The concurrency test starts the second request during the first signature and verifies that only one enters row selection. Population caps continue to count attempts. |
| Fable 9 | The strict signed consent and its authoring context drop `approvalLevel`. The holder prunes expired grants independently of permanent release history. Population queries no longer re-verify every subject consent or append consent checks to the ledger. DA-14 remains partly met for direct signatures under J2. Consent rules still match the entire protocol by digest, and each rule must support `by-source`. The population request-admission wire code is now explicit in the spec. |

### Barrier mutations

Each row changes one condition, runs the complete dataset-query test file, and restores the source before the next change.

| Mutated condition | Test that failed |
|---|---|
| Use the decoded consent when query-time signature verification fails | Reverifies consent with the current pin even for a registered grant |
| Remove subject request binding | Binds the subject grant to the reader actor, reader party and dataset |
| Remove the grant actor comparison | Binds the subject grant to the reader actor, reader party and dataset |
| Remove the reader party comparison | Binds the subject grant to the reader actor, reader party and dataset |
| Remove the dataset comparison | Binds the subject grant to the reader actor, reader party and dataset |
| Remove the consent's `acceptsProtocol` check | Checks that subject grants authorize only holder inputs and by-source rules |
| Remove the post-selection foreign row check | Rejects a foreign row even when subject selection returns it |
| Ignore withdrawal after subject answer signing | Rechecks subject withdrawal after signing |
| Ignore expiry after subject answer signing | Rechecks subject expiry after signing |
| Skip the population path's registry recheck after signing | Rechecks the subject release registry after signing a population answer |
| Skip the subject path's population history recheck after signing | Rechecks prior population releases after signing a subject answer |
| Count previously disclosed subjects in the population minimum | Permanently excludes released subjects after withdrawal, expiry and a holder restart |
| Remove the reverse-order population protection | Refuses a subject release that would let the reader isolate a tight population |
| Count expired inputs before evaluating the population answer | Counts only usable records toward the population minimum, including expiry |
| Ignore the protected JWS `typ` | Checks the protected typ with an otherwise valid population grant payload |
| Publish buffered check events on subject refusal | Emits one generic sink event for subject refusals while keeping private checks |
| Skip the reader's presented-grant comparison | Refuses a forwarded compact answer with a mismatched subject, grant, consent, or no presented grant |
| Omit the synchronous reservation | Releases just one answer for simultaneous queries using the same consent |

### Specification changes

The DA-16 revision narrows J5 and is for Jesse's decision.

**Previous DA-16**

> - **DA-16. Mixing the two.** When a holder answers a population query, people about whom
>   the same reader holds a live subject-scoped grant from that holder do not count toward
>   the minimum. The holder MUST record each subject-scoped grant before issuing it and
>   accept queries only under grants it has recorded.

**Revised DA-16**

> - **DA-16. Mixing the two.** A holder MUST durably record, for each reader, every
>   person it releases a subject-scoped answer about and the contributors and minimum of
>   every population answer it releases. A person the holder has released a subject-scoped
>   answer about to that reader never counts toward the reader's population minimum,
>   even after withdrawal, expiry or exhaustion of the grant. The holder MUST refuse a
>   subject-scoped answer with `rule-not-accepted` if its release would leave an earlier
>   population answer to that reader with fewer countable contributors than its minimum.
>   This includes a first release about a contributor to an earlier population answer
>   with fewer than the minimum plus one contributors. The holder MUST keep one registry
>   for all its datasets, including issued subject grants, caps, withdrawals and release
>   records. It MUST record each subject-scoped grant before issuing it and accept
>   queries only under grants it has recorded. It may prune expired grants when no release
>   record depends on them.

**Revised grant introduction**

> A holder answers a query only under a grant it has signed. There are two kinds, and a
> grant is one or the other. The holder MUST use `rule-not-accepted` on the wire for
> request-admission failures for either kind.

**Revised DA-11**

> - **DA-11. Population grant.** A population grant names the dataset, the reader, the
>   purpose, the rules, a way of selecting rows, a minimum number of people of at least
>   two, a cap on related queries and an expiry. The holder MUST refuse an answer that
>   covers fewer distinct people than the minimum. The holder MUST count only people
>   whose records contribute to the calculation after applying the rule's input-kind,
>   period and validity checks. A population grant MUST NOT name a subject, and its
>   minimum MUST NOT be set below two by any party.

**Revised DA-13**

> - **DA-13. One subject, fixed by the holder and the subject.** Under a subject-scoped
>   grant: the request MUST name the subject and the holder MUST refuse when it differs
>   from the grant's; the request MUST NOT carry a selector, and the holder MUST refuse a
>   request or a grant with any field it does not know; the holder selects the rows that
>   its own records tie to the subject's identity, and no others; before release it MUST
>   check that every row read is about that subject; and the answer is a statement about
>   that subject which names the grant and the consent by digest. The reader's inbound
>   gate MUST compare the signed answer's subject, grant digest and consent digest with
>   a grant recorded in the reader's own state when it presented the grant to that holder,
>   and MUST refuse if there is no match. A holder with no rows for the subject refuses;
>   it never answers from other rows. On the wire, the holder MUST use `rule-not-accepted`
>   for every subject-scoped query refusal. If it shares refusal events, it MUST use the
>   same part, check and reason for every subject-scoped refusal, without exposing the
>   preceding checks. It records the specific reason in its own ledger.

**Revised DA-14**

> - **DA-14. Consent.** The subject's consent is a statement signed by the subject, or by
>   the subject's agent under a mandate that allows it, with a key the holder already
>   holds for that subject. It names the subject, the holder, the reader, the purpose, the
>   rules by digest, the terms the answer must carry, the most answers allowed and an
>   expiry. The holder MUST verify it when it signs the grant and again at each query, and
>   MUST refuse when it is expired, withdrawn, signed by a key the holder does not hold for
>   the subject, or names a different holder, reader, purpose or rule. The grant MUST NOT
>   outlast the consent or allow more answers than it. Answers are counted against the
>   consent, so two grants under one consent share one cap. The holder MUST save
>   withdrawals by consent digest and restore them before accepting queries. Only a
>   released subject-scoped answer spends the consent and grant caps.

### Recordings and compatibility

The lead reverted this lane's change to `scripts/check-no-trace-change.mjs`: the guard is
shared and out of scope here, and the guard as it is on main passes on this branch (manifest
298 runs, zero disagreements, five blocked). The published invoice, mortgage core and
research recordings kept their bytes.

Re-recording changed the three mortgage income-answer paths and their shared linked
table. The second-person branch has one Paywell refusal decision carrying the generic
check. The scenario comparison recognizes that combined decision as its witness. The
manifest remains at 298 runs, zero disagreements and five existing blocked paths. Only
the mortgage income-answer recordings were copied back from the isolated explorer import.

The public JWS consent schema, scenario context and mortgage fixture drop the approval
field. The fixture digest check still verifies all 154 fixtures, with one updated digest
for the mortgage income-answer scenario. Existing ledger records can still be read.
Holder snapshots created before this change contain counters and issued grants but lack
the contributor history needed to reconstruct prior releases. The new registry records
that history at release. Mandate-based agent signing stays deferred under J2.

### Final checks

| Check | Result |
|---|---|
| Reference compile with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`, schema export check and package typecheck | Passed |
| Dataset query, mortgage, conformance, labels, fixture JSON-LD, derivation and branch comparison tests | 241 passed across seven files |
| Engine tests selected by `-t "data contracts"` | Seven passed |
| Barrier mutations | All 18 caught and reverted. The reverse-order test uses distinct consent identifiers so the cap cannot mask that barrier. |
| Linked trace guard and explorer import | Passed. Three mortgage paths re-recorded with the manifest at 298 runs, zero disagreements and five existing blocked paths. |
| Agent Explorer Node tests | 87 passed. Ignored explorer data cleaned. |
| Changed-file Biome check at error level, RDF pipeline and `git diff --check` | Passed |


## Re-review fix (60-29c)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29c) -->

### Findings

| Review | Change and regression coverage |
|---|---|
| GPT 2 and Fable 2, 4 | The holder keys withdrawals and caps by the verified consent payload digest. The tests issue grants using both re-encodings before withdrawal, then refuse both after reopen. A second grant using an equivalent encoding shares the cap. Two subjects using the same consent id can each spend their own cap. A legacy cap still applies when its stored payload digest matches. Legacy compact-only withdrawal records lack a reliable payload mapping, so the holder refuses subject consents when it encounters them. The digest in the signed answer still binds to the grant's embedded consent bytes. |
| GPT 3 and Fable 6 | Legacy grant subjects are excluded for every reader, including after expired registrations are pruned. An upgrade without release history requires a population record for the reader. When a legacy query attempt could have produced a population release, the holder keeps refusing subject answers even after a new population release. A new record cannot recover the old cohort. |
| GPT 4 | Service startup rejects a registry for another party. Services for one party use the same active registry and store, even when independently configured. The test exercises independent backing stores. The runner releases its fictional holders at the end of each path. Separate processes serving one holder must use the same locked state file. |
| GPT 5 | The holder appends `query-answer` before saving the subject cap, replay record and release history. The failure-injection test makes the ledger unavailable from that append onwards. The holder returns the generic refusal, its durable snapshot is unchanged and the same request can subsequently succeed. Population caps retain their attempt semantics. |
| Fable 5 | Dispatch durably associates a presented grant with the originating task. The inbound gate checks that association, the issuer and the signed bindings for compact and relayed origin-hosted claims. Tests refuse a valid compact answer in a different task and independently exercise issuer and task checks on the relayed path. |
| GPT 6 and Fable 8 | The scenario runner supports `withdraw-subject-consent`. A unit scenario reads the new step through the pinned JSON-LD context and confirms the subsequent holder refusal. |
| Fable 7 | Successful subject answers retain the highest released query number, including when an earlier in-flight signing attempt fails. The population history limit is 256 releases per reader. The holder checks the limit before selection and again after signing. The earlier `src/engine/compare.ts` witness relaxation stays limited to refused inbound decisions carrying a failed check and the exact expected reason. |
| Fable 3 | DA-16 states the holder accepts the tight-cohort membership disclosure that a subject refusal or answer can reveal. |
| GPT 1 and Fable 1 | Differencing across overlapping population answers remains for the separate design decision. |

### Specification changes

**DA-13**

> - **DA-13. One subject, fixed by the holder and the subject.** Under a subject-scoped
>   grant: the request MUST name the subject and the holder MUST refuse when it differs
>   from the grant's; the request MUST NOT carry a selector, and the holder MUST refuse a
>   request or a grant with any field it does not know; the holder selects the rows that
>   its own records tie to the subject's identity, and no others; before release it MUST
>   check that every row read is about that subject; and the answer is a statement about
>   that subject which names the grant and the consent by digest. The reader's inbound
>   gate MUST compare the signed answer's issuer, subject, grant digest and consent digest
>   with a grant recorded in the reader's own state when it presented the grant to that
>   holder for the same task, and MUST refuse if there is no match. A holder with no rows
>   for the subject refuses. It never answers from other rows. On the wire, the holder
>   MUST use `rule-not-accepted` for every subject-scoped query refusal. If it shares refusal
>   events, it MUST use the same part, check and reason for every subject-scoped refusal,
>   without exposing the preceding checks. It records the specific reason in its own ledger.

**DA-14**

> - **DA-14. Consent.** The subject's consent is a statement signed by the subject, or by
>   the subject's agent under a mandate that allows it, with a key the holder already
>   holds for that subject. It names the subject, the holder, the reader, the purpose, the
>   rules by digest, the terms the answer must carry, the most answers allowed and an
>   expiry. The holder MUST verify it when it signs the grant and again at each query, and
>   MUST refuse when it is expired, withdrawn, signed by a key the holder does not hold for
>   the subject, or names a different holder, reader, purpose or rule. The grant MUST NOT
>   outlast the consent or allow more answers than it. Answers are counted against the
>   consent, so two grants under one consent share one cap. The holder MUST key consent
>   caps and withdrawals by the digest of the verified consent payload and restore them
>   before accepting queries. Only a released subject-scoped answer spends the consent
>   and grant caps.

**DA-16**

> - **DA-16. Mixing the two.** A holder MUST durably record, for each reader, every
>   person it releases a subject-scoped answer about and the contributors and minimum of
>   every population answer it releases. A person the holder has released a subject-scoped
>   answer about to that reader never counts toward the reader's population minimum,
>   even after withdrawal, expiry or exhaustion of the grant. The holder MUST refuse a
>   subject-scoped answer with `rule-not-accepted` if its release would leave an earlier
>   population answer to that reader with fewer countable contributors than its minimum.
>   This includes a first release about a contributor to an earlier population answer
>   with fewer than the minimum plus one contributors. Whether the holder refuses or
>   answers a subject query can reveal that the subject belongs to a cohort close to
>   its minimum. The holder accepts this disclosure.
>
>   The holder MUST keep one registry for all its datasets, including issued subject
>   grants, caps, withdrawals and release records. All services for a holder party
>   in one process MUST use the same registry. Separate processes serving the same
>   holder MUST share one state file under the holder's file lock. The holder MUST
>   record each subject-scoped grant before issuing it and accept queries only under
>   grants it has recorded. It may prune expired grants when no release record depends
>   on them. It may bound population release history by refusing further population
>   releases when the bound is reached, while retaining the existing records.
>
>   On upgrade from a registry without release history, the holder MUST exclude every
>   person named in a recorded subject grant from every reader's population minimum.
>   It MUST refuse subject-scoped answers to a reader until it has population release
>   history for that reader. If an earlier population release may still be missing from
>   that history, the holder MUST continue to refuse subject-scoped answers.

**Scenario authoring context**

> A `withdraw-subject-consent` step names the holder and the consent by their
> fixture slugs. An `admit-derived` step can name an earlier dataset query in
> `queryStep` to submit a forwarded answer to that query's task. A direct
> `steps.<slug>.jws` reference to a subject query uses the query's task by default.


### Validation

| Check | Result |
|---|---|
| Reference compile, generated-file copy, schema export check and package typecheck | Passed |
| Dataset query, mortgage scenarios, conformance, labels, fixture JSON-LD, derivation, branch comparison, origin-hosted proofs and full engine suite | 271 Vitest tests passed, with one worker and a 2 GB Node heap |
| Agent Explorer Node tests | 96 passed. Ignored explorer data cleaned. |
| Changed-code Biome check, JSON lint, RDF pipeline and `git diff --check` | Passed. The exported schema keeps the generator's byte formatting. |
| Main trace guard | Ran unchanged on the merged upstream scripts and 295-run baseline in a temporary copy. It preserved traces, outlines and manifest rows. Using the upstream guard against the branch inventory reports the branch's existing 298-run count. |
| Branch trace guard and mortgage income-answer replay | The existing branch guard passed at 298 runs, zero disagreements and five existing blocked paths. All seven income-answer trace, outline and linked-table files matched in a temporary replay, apart from the generated commit field. |

### Barrier mutations

All 20 mutations caused their intended regression test to fail. Each ran the full
dataset-query suite and the source was restored before the next mutation.

| Mutated behavior | Regression that failed |
|---|---|
| Withdraw using the compact token digest | Re-encoded consent refused after restart |
| Key the cap by compact token digest | One cap across equivalent encodings |
| Key the cap by consent id alone | Two subjects can independently spend caps with the same id |
| Include legacy grant subjects in the minimum | Legacy exclusions across readers and after pruning |
| Allow a reader with no population records to receive a subject answer | Reader history required for legacy subject grants |
| Clear unknown legacy population history after a fresh release | Earlier unknown population release remains a barrier |
| Forget a legacy cap | Spent cap survives a history-preserving upgrade |
| Forget a compact-only legacy withdrawal | Unknown legacy withdrawals fail closed |
| Save subject release state before appending the answer | Ledger failure leaves the snapshot unchanged |
| Throw again when the ledger is still unavailable | Ledger failure returns the masked refusal |
| Accept a registry owned by another party | Service startup checks holder identity |
| Use each service's separately supplied registry | Independently configured holder services share caps and history |
| Skip the task comparison | Forwarded compact answer refused in the wrong task |
| Enter the admitted answer in the generic task context | The valid answer enters only the query task context |
| Skip the issuer comparison | Relayed origin-hosted answer from a different issuer is refused |
| Skip the relayed-claim binding check | Relayed origin-hosted grant binding is enforced |
| Skip the scenario withdrawal call | Withdrawal step causes the next query to be refused |
| Derive the query number from the committed count and pending size | Earlier concurrent refusal cannot cause a repeat |
| Skip the history bound before population selection | A request at the bound cannot start another attempt |
| Skip the history bound after signing | Concurrent population releases cannot exceed the bound |


## Group rule (60-29d)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29d) -->

Jesse chose the DA-16 group rule on 30 Nov 2026 at 18:35Z. This addresses finding 1
in both re-reviews. The holder groups each reader's contributors across all of its
datasets by which released rule sets contain them. It excludes people about whom the
reader has a subject answer and applies the largest minimum of the rules that counted
each group. A group with no countable members is allowed. DA-11 still requires the
population answer to cover its own minimum number of actual contributors.

The holder checks prospective releases before signing and checks them again against the
latest registry in the same synchronous step that saves the release. Both grant kinds
use `rule-not-accepted` on the wire for a DA-16 violation. The history bound refuses
additional population releases when full, retaining all records including identical
repeats. The check reads existing registry snapshots directly.

### Specification changes

**DA-11 before**

> - **DA-11. Population grant.** A population grant names the dataset, the reader, the
>   purpose, the rules, a way of selecting rows, a minimum number of people of at least
>   two, a cap on related queries and an expiry. The holder MUST refuse an answer that
>   covers fewer distinct people than the minimum. The holder MUST count only people
>   whose records contribute to the calculation after applying the rule's input-kind,
>   period and validity checks. A population grant MUST NOT name a subject, and its
>   minimum MUST NOT be set below two by any party.

**DA-11 after**

> - **DA-11. Population grant.** A population grant names the dataset, the reader, the
>   purpose, the rules, a way of selecting rows, a minimum number of people of at least
>   two, a cap on related queries and an expiry. The holder MUST refuse an answer that
>   covers fewer distinct people than the minimum. The holder MUST count only people
>   whose records contribute to the calculation after applying the rule's input-kind,
>   period and validity checks. A population grant MUST NOT name a subject, and its
>   minimum MUST NOT be set below two by any party. The minimum is also enforced across a
>   reader's answers (DA-16).

**DA-16 before**

> - **DA-16. Mixing the two.** A holder MUST durably record, for each reader, every
>   person it releases a subject-scoped answer about and the contributors and minimum of
>   every population answer it releases. A person the holder has released a subject-scoped
>   answer about to that reader never counts toward the reader's population minimum,
>   even after withdrawal, expiry or exhaustion of the grant. The holder MUST refuse a
>   subject-scoped answer with `rule-not-accepted` if its release would leave an earlier
>   population answer to that reader with fewer countable contributors than its minimum.
>   This includes a first release about a contributor to an earlier population answer
>   with fewer than the minimum plus one contributors. Whether the holder refuses or
>   answers a subject query can reveal that the subject belongs to a cohort close to
>   its minimum. The holder accepts this disclosure.
>
>   The holder MUST keep one registry for all its datasets, including issued subject
>   grants, caps, withdrawals and release records. All services for a holder party
>   in one process MUST use the same registry. Separate processes serving the same
>   holder MUST share one state file under the holder's file lock. The holder MUST
>   record each subject-scoped grant before issuing it and accept queries only under
>   grants it has recorded. It may prune expired grants when no release record depends
>   on them. It may bound population release history by refusing further population
>   releases when the bound is reached, while retaining the existing records.
>
>   On upgrade from a registry without release history, the holder MUST exclude every
>   person named in a recorded subject grant from every reader's population minimum.
>   It MUST refuse subject-scoped answers to a reader until it has population release
>   history for that reader. If an earlier population release may still be missing from
>   that history, the holder MUST continue to refuse subject-scoped answers.

**DA-16 after**

> - **DA-16. Mixing the two.** A holder MUST durably record, for each reader, every
>   person it releases a subject-scoped answer about and the contributors and minimum of
>   every population answer it releases. For each reader, across all the holder's datasets,
>   a *group* is a largest set of people such that every population answer released to
>   that reader counted either all of them as contributors or none of them, and at least
>   one counted them. A group's minimum is the largest minimum of the answers that counted
>   it. Its countable members are those about whom the holder has released no subject-scoped
>   answer to that reader.
>
>   The holder MUST NOT release a population answer or a subject-scoped answer to a reader
>   if, once that release is recorded, any group would have at least one and fewer than its
>   minimum countable members. It MUST refuse with `rule-not-accepted`. Where one answer
>   evaluates several rules, each rule's contributors count as a separate answer.
>
>   The holder MUST make this check and the record of the release in one atomic step. It
>   MUST NOT remove a release record, including after a grant expires, a cap is spent or a
>   consent is withdrawn.
>
>   A holder SHOULD offer population selectors only from a fixed list of cohorts that do
>   not overlap, and SHOULD change their membership only at stated times.
>
>   The holder MUST keep one registry for all its datasets, including issued subject
>   grants, caps, withdrawals and release records. All services for a holder party
>   in one process MUST use the same registry. Separate processes serving the same
>   holder MUST share one state file under the holder's file lock. The holder MUST
>   record each subject-scoped grant before issuing it and accept queries only under
>   grants it has recorded. It may prune expired grants when no release record depends
>   on them. It may bound population release history by refusing further population
>   releases when the bound is reached, while retaining the existing records.
>
>   On upgrade from a registry without release history, the holder MUST exclude every
>   person named in a recorded subject grant from every reader's population minimum.
>   It MUST refuse subject-scoped answers to a reader until it has population release
>   history for that reader. If an earlier population release may still be missing from
>   that history, the holder MUST continue to refuse subject-scoped answers.
>
>   Two readers who pool their answers can difference them. A value the reader learns
>   elsewhere is outside the history. The group rule addresses exact isolation of small
>   groups. A large maximum or a total close to zero can still narrow the range of possible
>   values. A refusal after an earlier answer can signal a small change in membership, and
>   whether a subject query is refused can reveal that the subject belongs to a cohort
>   close to its minimum. The holder accepts these disclosures. The refusal carries no
>   aggregate value. A family of threshold rules can map a distribution even when the
>   contributors stay the same. The holder controls this through the rules it approves.
>   Split registries and release history lost during an upgrade defeat the history check.
>
>   Because release history persists, a cohort whose membership changes by a small number
>   can stay unanswerable for that reader until the change reaches the minimum.

The DA-11 and DA-16 conformance rows now identify the history check and its evidence.
The signed-query tests exercise both review examples in both orders, expiry between
two uses of one grant, the Fano-plane family, dataset boundaries, mixed minimums,
identical and disjoint cohorts, groups covered by subject answers, compound rules,
reopen and races. The property test tries every cohort subset of universes of one to
six people in seeded random order and uses exact rational rank to check every possible
support of a linear combination of the allowed sums.

### Validation

| Check | Result |
|---|---|
| Reference compile with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`, schema export check and package typecheck | Passed |
| Focused dataset-query and release-rule tests | 69 passed. The exact rational property test took 23 ms. |
| Dataset query, mortgage scenarios, conformance, labels, fixture JSON-LD, derivation, branch comparison, origin-hosted proofs and full engine suite | 292 passed across 10 Vitest files on the restored source, with one worker and a 2 GB Node heap. |
| Agent Explorer Node tests | 96 passed. Ignored explorer data cleaned. |
| Changed-code and conformance JSON Biome check, RDF pipeline and `git diff --check` | Passed |
| Main and branch trace guards | Ran the unedited upstream guard against its 295-run baseline and the unedited branch guard against its 298-run baseline. Both preserved traces, outlines and manifest rows with zero disagreements and five existing blocked paths. |
| Mortgage income-answer and research data access replays, and Explorer import | All 14 trace, outline and linked-table files matched after excluding the generated commit field. The isolated Explorer import accepted all 298 traces. |

### Barrier mutations

Each mutation ran the full dataset-query suite once. The source was restored after
each run.

| Mutated behavior | Regression that failed |
|---|---|
| Drop the post-signing check | All three signing races, including both orders of the subject and population release |
| Count people already covered by a subject answer | A below-minimum group fully covered by subject answers was refused, and the nested-cohort regressions failed |
| Use the smallest minimum | The mixed-minimum regression released a group below the earlier grant's minimum |

## Co-consent (60-29e)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29e) -->

The holder verifies up to 16 signed co-consents for distinct people. The group check
first considers the subject answer on its own. If that check refuses the answer, the
holder can release it when treating the co-consenting people as already answered
clears the group check. Before saving, the holder checks the latest release history,
withdrawals, expiries and caps. In the same save as the subject release, it records
the people whose co-consents it relied on and charges their verified payload digests.
Subject refusals stay masked on the wire, with the reason kept in the holder ledger.

The scenario runner resolves co-consent slugs to signed statements. The authoring
schema and pinned JSON-LD context accept the ordered list. DA-14 and DA-16 cite the
signed-query tests for verification, group coverage, cap spending, and signing races.

### Specification changes

**DA-14 before**

> - **DA-14. Consent.** The subject's consent is a statement signed by the subject, or by
>   the subject's agent under a mandate that allows it, with a key the holder already
>   holds for that subject. It names the subject, the holder, the reader, the purpose, the
>   rules by digest, the terms the answer must carry, the most answers allowed and an
>   expiry. The holder MUST verify it when it signs the grant and again at each query, and
>   MUST refuse when it is expired, withdrawn, signed by a key the holder does not hold for
>   the subject, or names a different holder, reader, purpose or rule. The grant MUST NOT
>   outlast the consent or allow more answers than it. Answers are counted against the
>   consent, so two grants under one consent share one cap. The holder MUST key consent
>   caps and withdrawals by the digest of the verified consent payload and restore them
>   before accepting queries. Only a released subject-scoped answer spends the consent
>   and grant caps.

**DA-14 after**

> - **DA-14. Consent.** The subject's consent is a statement signed by the subject, or by
>   the subject's agent under a mandate that allows it, with a key the holder already
>   holds for that subject. It names the subject, the holder, the reader, the purpose, the
>   rules by digest, the terms the answer must carry, the most answers allowed and an
>   expiry. The holder MUST verify it when it signs the grant and again at each query, and
>   MUST refuse when it is expired, withdrawn, signed by a key the holder does not hold for
>   the subject, or names a different holder, reader, purpose or rule. The grant MUST NOT
>   outlast the consent or allow more answers than it. Answers are counted against the
>   consent, so two grants under one consent share one cap. The holder MUST key consent
>   caps and withdrawals by the digest of the verified consent payload and restore them
>   before accepting queries. The holder MUST spend the consent and grant caps only when
>   it releases a subject-scoped answer, and MUST spend a co-consent's cap only when it
>   relies on that co-consent to release the answer under DA-16.

**DA-16 before**

> - **DA-16. Mixing the two.** A holder MUST durably record, for each reader, every
>   person it releases a subject-scoped answer about and the contributors and minimum of
>   every population answer it releases. For each reader, across all the holder's datasets,
>   a *group* is a largest set of people such that every population answer released to
>   that reader counted either all of them as contributors or none of them, and at least
>   one counted them. A group's minimum is the largest minimum of the answers that counted
>   it. Its countable members are those about whom the holder has released no subject-scoped
>   answer to that reader.
>
>   The holder MUST NOT release a population answer or a subject-scoped answer to a reader
>   if, once that release is recorded, any group would have at least one and fewer than its
>   minimum countable members. It MUST refuse with `rule-not-accepted`. Where one answer
>   evaluates several rules, each rule's contributors count as a separate answer.
>
>   The holder MUST make this check and the record of the release in one atomic step. It
>   MUST NOT remove a release record, including after a grant expires, a cap is spent or a
>   consent is withdrawn.
>
>   A holder SHOULD offer population selectors only from a fixed list of cohorts that do
>   not overlap, and SHOULD change their membership only at stated times.
>
>   The holder MUST keep one registry for all its datasets, including issued subject
>   grants, caps, withdrawals and release records. All services for a holder party
>   in one process MUST use the same registry. Separate processes serving the same
>   holder MUST share one state file under the holder's file lock. The holder MUST
>   record each subject-scoped grant before issuing it and accept queries only under
>   grants it has recorded. It may prune expired grants when no release record depends
>   on them. It may bound population release history by refusing further population
>   releases when the bound is reached, while retaining the existing records.
>
>   On upgrade from a registry without release history, the holder MUST exclude every
>   person named in a recorded subject grant from every reader's population minimum.
>   It MUST refuse subject-scoped answers to a reader until it has population release
>   history for that reader. If an earlier population release may still be missing from
>   that history, the holder MUST continue to refuse subject-scoped answers.
>
>   Two readers who pool their answers can difference them. A value the reader learns
>   elsewhere is outside the history. The group rule addresses exact isolation of small
>   groups. A large maximum or a total close to zero can still narrow the range of possible
>   values. A refusal after an earlier answer can signal a small change in membership, and
>   whether a subject query is refused can reveal that the subject belongs to a cohort
>   close to its minimum. The holder accepts these disclosures. The refusal carries no
>   aggregate value. A family of threshold rules can map a distribution even when the
>   contributors stay the same. The holder controls this through the rules it approves.
>   Split registries and release history lost during an upgrade defeat the history check.
>
>   Because release history persists, a cohort whose membership changes by a small number
>   can stay unanswerable for that reader until the change reaches the minimum.

**DA-16 after**

> - **DA-16. Mixing the two.** A holder MUST durably record, for each reader, every
>   person it releases a subject-scoped answer about and the contributors and minimum of
>   every population answer it releases. For each reader, across all the holder's datasets,
>   a *group* is a largest set of people such that every population answer released to
>   that reader counted either all of them as contributors or none of them, and at least
>   one counted them. A group's minimum is the largest minimum of the answers that counted
>   it. Its countable members are those about whom the holder has released no subject-scoped
>   answer to that reader.
>
>   The holder MUST NOT release a population answer or a subject-scoped answer to a reader
>   if, once that release is recorded, any group would have at least one and fewer than its
>   minimum countable members. It MUST refuse with `rule-not-accepted`. Where one answer
>   evaluates several rules, each rule's contributors count as a separate answer.
>
>   A subject-scoped query MAY carry co-consents from up to 16 distinct people other than
>   the query's subject. Each co-consent is a consent statement as in DA-14 and requires
>   no separate grant. The holder MUST verify every co-consent as in DA-14, including that
>   it names the same holder, reader and purpose and includes the digest of every rule
>   the answer evaluates. It MUST refuse the request if any of these checks fails. If the
>   group check would otherwise refuse the answer, the holder MAY repeat the check treating
>   the co-consenting people as people it has already answered about for that reader. If
>   it releases an answer on that basis, it MUST durably record each co-consenting person
>   as a person it has answered about for that reader and spend one answer from each
>   co-consent's cap in the same atomic step as the release check and record. The holder
>   MUST recheck withdrawals, expiry and caps in that step. If the group check already
>   allows the release, the holder MUST leave the co-consents' caps and release history
>   untouched by their presentation.
>
>   The holder MUST make this check and the record of the release in one atomic step. It
>   MUST NOT remove a release record, including after a grant expires, a cap is spent or a
>   consent is withdrawn.
>
>   A holder SHOULD offer population selectors only from a fixed list of cohorts that do
>   not overlap, and SHOULD change their membership only at stated times.
>
>   The holder MUST keep one registry for all its datasets, including issued subject
>   grants, caps, withdrawals and release records. All services for a holder party
>   in one process MUST use the same registry. Separate processes serving the same
>   holder MUST share one state file under the holder's file lock. The holder MUST
>   record each subject-scoped grant before issuing it and accept queries only under
>   grants it has recorded. It may prune expired grants when no release record depends
>   on them. It may bound population release history by refusing further population
>   releases when the bound is reached, while retaining the existing records.
>
>   On upgrade from a registry without release history, the holder MUST exclude every
>   person named in a recorded subject grant from every reader's population minimum.
>   It MUST refuse subject-scoped answers to a reader until it has population release
>   history for that reader. If an earlier population release may still be missing from
>   that history, the holder MUST continue to refuse subject-scoped answers.
>
>   Two readers who pool their answers can difference them. A value the reader learns
>   elsewhere is outside the history. The group rule addresses exact isolation of small
>   groups. A large maximum or a total close to zero can still narrow the range of possible
>   values. A refusal after an earlier answer can signal a small change in membership, and
>   whether a subject query is refused can reveal that the subject belongs to a cohort
>   close to its minimum. The holder accepts these disclosures. The refusal carries no
>   aggregate value. A family of threshold rules can map a distribution even when the
>   contributors stay the same. The holder controls this through the rules it approves.
>   Split registries and release history lost during an upgrade defeat the history check.
>
>   Because release history persists, a cohort whose membership changes by a small number
>   can stay unanswerable for that reader until the change reaches the minimum.

### Barrier mutations

Each mutation ran the signed dataset-query suite once. The source was restored after
each run.

| Mutated behavior | Regression that failed |
|---|---|
| Skip verification and trust the decoded co-consent payloads | The wrong-reader, wrong-purpose, wrong-holder, pinned-signer and corrupted-signature cases failed. |
| Skip recording the co-consenting people | The two- and three-person group tests failed their release-history assertions. |
| Skip spending the co-consents' caps | The two- and three-person group tests failed their cap assertions. |
| Rely on co-consents even when the group check already passes | Both tests for unneeded co-consents failed, including the case where a concurrent release makes one unnecessary. |

### Validation

| Check | Result |
|---|---|
| Reference compile with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`, `pnpm run -s typecheck`, schema export and embedded-asset drift checks | Passed |
| Biome at error level on changed source and JSON | Passed. The exported schema keeps the generator's formatting. |
| Agent layer guard, RDF pipeline guard and `git diff --check` | Passed. The RDF pipeline retains 215 existing findings. |
| Unedited trace guard | Passed. Both replays preserved traces, outlines and manifest rows with 298 runs, zero disagreements and five existing blocked paths. |
| Signed dataset queries, group-rule property test, mortgage scenarios, conformance, labels, fixture JSON-LD, derivation, branch comparison, origin-hosted proofs, engine, embedded assets and browser scenarios | 325 passed across 12 Vitest files. Each file ran separately with one worker and a 2 GB Node heap. |


## Contributions (60-29f)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29f) -->

The holder stores the person, rule digest and digest of the contributing records for
each rule. The record digest preserves duplicate claims, ignores claim order and
uses the evaluator's period filtering. A subject answer makes its exact contributions known.
Co-consent makes known only the contributions needed to clear a failing group.
The holder charges each relied-on consent once, atomically with the release, and
refuses if its terms differ from the subject's. The pre-save check uses the latest
registry and rechecks the grant, consent and co-consent liveness.

The requested January case needs an additional check. January and January–February
have different rule digests, so an exact-contribution group has two people in each
period and both groups satisfy the contribution rule. The holder also compares
source sums of the same input kind and field across rule digests and refuses when
the difference touches too few non-excluded people. This is a pairwise check.
The per-input check for compound answers remains in place so an answer with
different direct-input coverage still refuses a below-minimum group.

Registry version 3 retains legacy population records. A reader with incomplete
contribution history cannot receive either kind of answer. Legacy subject records
exclude people from minima and do not establish any known contributions.
The upgrade test that previously expected a population answer with unknown legacy
history now expects both grant kinds to refuse. Existing history assertions and
the history-limit fixture now use the contribution format.

Population grant binding and verification failures use `rule-not-accepted` on the
wire and retain private ledger details. Trace sink failures are recorded in the
holder ledger and the holder returns the committed signed answer. The conformance
rows for DA-11 and DA-14 through DA-16 reflect the updated behavior.

### Specification changes

**DA-11 before**

> - **DA-11. Population grant.** A population grant names the dataset, the reader, the
>   purpose, the rules, a way of selecting rows, a minimum number of people of at least
>   two, a cap on related queries and an expiry. The holder MUST refuse an answer that
>   covers fewer distinct people than the minimum. The holder MUST count only people
>   whose records contribute to the calculation after applying the rule's input-kind,
>   period and validity checks. A population grant MUST NOT name a subject, and its
>   minimum MUST NOT be set below two by any party. The minimum is also enforced across a
>   reader's answers (DA-16).

**DA-11 after**

> - **DA-11. Population grant.** A population grant names the dataset, the reader, the
>   purpose, the rules, a way of selecting rows, a minimum number of people of at least
>   two, a cap on related queries and an expiry. The holder MUST refuse an answer that
>   covers fewer distinct people than the minimum. The holder MUST count only people
>   whose records contribute to the calculation after applying the rule's input-kind,
>   period and validity checks. A population grant MUST NOT name a subject, and its
>   minimum MUST NOT be set below two by any party. The holder MUST also apply the
>   contribution checks in DA-16 and recheck the grant's expiry immediately before
>   recording a release.

**DA-16 before**

> - **DA-16. Mixing the two.** A holder MUST durably record, for each reader, every
>   person it releases a subject-scoped answer about and the contributors and minimum of
>   every population answer it releases. For each reader, across all the holder's datasets,
>   a *group* is a largest set of people such that every population answer released to
>   that reader counted either all of them as contributors or none of them, and at least
>   one counted them. A group's minimum is the largest minimum of the answers that counted
>   it. Its countable members are those about whom the holder has released no subject-scoped
>   answer to that reader.
>
>   The holder MUST NOT release a population answer or a subject-scoped answer to a reader
>   if, once that release is recorded, any group would have at least one and fewer than its
>   minimum countable members. It MUST refuse with `rule-not-accepted`. Where one answer
>   evaluates several rules, each rule's contributors count as a separate answer.
>
>   A subject-scoped query MAY carry co-consents from up to 16 distinct people other than
>   the query's subject. Each co-consent is a consent statement as in DA-14 and requires
>   no separate grant. The holder MUST verify every co-consent as in DA-14, including that
>   it names the same holder, reader and purpose and includes the digest of every rule
>   the answer evaluates. It MUST refuse the request if any of these checks fails. If the
>   group check would otherwise refuse the answer, the holder MAY repeat the check treating
>   the co-consenting people as people it has already answered about for that reader. If
>   it releases an answer on that basis, it MUST durably record each co-consenting person
>   as a person it has answered about for that reader and spend one answer from each
>   co-consent's cap in the same atomic step as the release check and record. The holder
>   MUST recheck withdrawals, expiry and caps in that step. If the group check already
>   allows the release, the holder MUST leave the co-consents' caps and release history
>   untouched by their presentation.
>
>   The holder MUST make this check and the record of the release in one atomic step. It
>   MUST NOT remove a release record, including after a grant expires, a cap is spent or a
>   consent is withdrawn.
>
>   A holder SHOULD offer population selectors only from a fixed list of cohorts that do
>   not overlap, and SHOULD change their membership only at stated times.
>
>   The holder MUST keep one registry for all its datasets, including issued subject
>   grants, caps, withdrawals and release records. All services for a holder party
>   in one process MUST use the same registry. Separate processes serving the same
>   holder MUST share one state file under the holder's file lock. The holder MUST
>   record each subject-scoped grant before issuing it and accept queries only under
>   grants it has recorded. It may prune expired grants when no release record depends
>   on them. It may bound population release history by refusing further population
>   releases when the bound is reached, while retaining the existing records.
>
>   On upgrade from a registry without release history, the holder MUST exclude every
>   person named in a recorded subject grant from every reader's population minimum.
>   It MUST refuse subject-scoped answers to a reader until it has population release
>   history for that reader. If an earlier population release may still be missing from
>   that history, the holder MUST continue to refuse subject-scoped answers.
>
>   Two readers who pool their answers can difference them. A value the reader learns
>   elsewhere is outside the history. The group rule addresses exact isolation of small
>   groups. A large maximum or a total close to zero can still narrow the range of possible
>   values. A refusal after an earlier answer can signal a small change in membership, and
>   whether a subject query is refused can reveal that the subject belongs to a cohort
>   close to its minimum. The holder accepts these disclosures. The refusal carries no
>   aggregate value. A family of threshold rules can map a distribution even when the
>   contributors stay the same. The holder controls this through the rules it approves.
>   Split registries and release history lost during an upgrade defeat the history check.
>
>   Because release history persists, a cohort whose membership changes by a small number
>   can stay unanswerable for that reader until the change reaches the minimum.

**DA-16 after**

> - **DA-16. Mixing the two.** A *contribution* is one person's input records for one
>   rule. It is identified by the person, the digest of the rule and a digest of the
>   exact records that contributed to the calculation, including inputs to any rules it
>   depends on. For each reader, across all its datasets, the holder MUST durably record
>   the contributions that each rule counted in a population answer and its minimum.
>   For a subject-scoped answer it MUST record the subject's contribution to every rule
>   it evaluated. A contribution is *known* to that reader when the holder records it as
>   released by a subject-scoped answer or as covered by a co-consent it relied on.
>   A different rule or different input records are a different contribution.
>
>   A *group* is a largest set of contributions such that each recorded population rule
>   evaluation counted all of them or counted none of them, and at least one counted
>   them. Its minimum is the largest minimum of the evaluations that counted it. A
>   contribution is countable if it is neither known nor from a person excluded on
>   upgrade. The holder MUST refuse either kind of answer with `rule-not-accepted` if
>   recording it would leave any group with an unknown contribution and fewer countable
>   contributions than its minimum. This includes groups with no countable contributions.
>   A group consisting entirely of known contributions satisfies the check.
>
>   For a population answer that combines several inputs, the holder MUST also check
>   groups of people across the direct source inputs in that answer. A group consists of
>   people counted by exactly the same inputs after removing known contributions. Each
>   such group MUST contain at least the grant minimum of people who are not excluded.
>   Before releasing a source sum, the holder MUST also compare it with each earlier sum
>   to that reader of the same input kind and field under a different rule. If the input
>   records differ, the holder MUST refuse with `rule-not-accepted` unless the number of
>   non-excluded people with different input records reaches the larger of the two
>   minima. This also applies to sums evaluated in a compound population answer.
>
>   A subject-scoped query MAY carry co-consents from up to 16 distinct people other than
>   the query's subject. Each co-consent is a consent statement as in DA-14 and requires
>   no separate grant. The holder MUST verify every co-consent as in DA-14, including that
>   it names the same holder, reader and purpose and includes the digest of every rule
>   the answer evaluates. It MUST refuse if any of these checks fails. If the group check
>   would otherwise refuse the answer, the holder MAY rely on co-consents to cover the
>   remaining unknown contributions in the failing groups. A co-consent can cover only
>   that person's contribution for a rule it names, using the records that currently
>   contribute to that rule. The holder MUST refuse if any relied-on co-consent's terms
>   differ from the subject consent's terms. On release, the holder MUST record as known
>   only the co-consented contributions it relied on and spend one answer from each
>   relied-on co-consent's cap, in the same atomic step as the release check and record.
>   The holder MUST recheck withdrawals, expiry and caps in that step.
>
>   The holder MUST make this check and the record of the release in one atomic step. It
>   MUST NOT remove a release record, including after a grant expires, a cap is spent or a
>   consent is withdrawn.
>
>   A holder SHOULD offer population selectors only from a fixed list of cohorts that do
>   not overlap, and SHOULD change their membership only at stated times.
>
>   The holder MUST keep one registry for all its datasets, including issued subject
>   grants, caps, withdrawals and release records. All services for a holder party
>   in one process MUST use the same registry. Separate processes serving the same
>   holder MUST share one state file under the holder's file lock. The holder MUST
>   record each subject-scoped grant before issuing it and accept queries only under
>   grants it has recorded. It may prune expired grants when no release record depends
>   on them. It may bound population release history by refusing further population
>   releases when the bound is reached, while retaining the existing records.
>
>   On upgrade from a registry without release history, the holder MUST exclude every
>   person named in a recorded subject grant from every reader's population minimum.
>   It MUST likewise exclude people from a reader's minimum if the reader's legacy
>   subject release entries identify people alone. Exclusion establishes no known
>   contribution. The holder MUST refuse subject-scoped answers to a reader until it has
>   population release history for that reader if the old registry lacked release
>   history. If any earlier population release to a reader may be missing or lacks its
>   exact contributions, the holder MUST refuse both population and subject-scoped answers
>   to that reader.
>
>   Two readers who pool their answers can difference them. A value the reader learns
>   elsewhere is outside the history. The group rule addresses exact isolation of small
>   groups. A large maximum or a total close to zero can still narrow the range of possible
>   values. A refusal after an earlier answer can signal a small change in membership, and
>   whether a subject query is refused can reveal that the subject belongs to a cohort
>   close to its minimum. A refused subject-scoped request costs the reader nothing, so
>   the reader can try different subsets of co-consents and infer which people share the
>   group. A refusal carries no value. The holder accepts these disclosures. A family of
>   threshold rules can map a distribution even when the contributions stay the same.
>   The holder controls this through the rules it approves. Split registries and
>   undetected loss of release history defeat the history check.
>
>   Because release history persists, a small change in who contributes or in their
>   input records can keep a cohort unanswerable for that reader until the change reaches
>   the minimum.

### Barrier mutations

Each mutation ran the signed dataset-query test file once. The source was restored
after each run.

| Mutated behavior | Regression that failed | Failures |
|---|---|---|
| Group by person | The 37-to-30 repeat after a record expires and both rule-specific knowledge cases | 3 |
| Treat a person as known for every rule | The two rule-specific subject and co-consent cases | 2 |
| Allow every zero-countable group | The nested population release that isolates the excluded legacy subject | 1 |
| Charge every presented co-consent when any is used | The unrelated co-consenter's cap was spent | 1 |

### Validation

| Check | Result |
|---|---|
| `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` and `pnpm run -s typecheck` | Passed |
| `pnpm run -s lint` | Passed. The RDF pipeline reported zero failures and 215 allowlisted findings. |
| `node scripts/check-agent-layers.mjs`, schema export check, and `git diff --check` | Passed |
| `node scripts/check-no-trace-change.mjs` | Passed. Both replays preserved traces, outlines and manifest rows. Each reported 298 runs, zero disagreements and five blocked paths. |
| Vitest | 369 tests passed across 13 files. The run covered signed dataset queries, the contribution oracle, mortgage scenarios, both conformance suites, labels, JSON-LD fixtures, derivation, branch comparison, origin-hosted proofs, the engine catalogue, embedded assets and browser-platform scenarios. Each file ran separately with one worker and a 2 GB heap. |

The full workspace gate invokes the trace-generating package build and was skipped
under the brief's build restriction.

## Input records (60-29g)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29g) -->

The holder now records which input records each population rule read. It groups records
that occur together in every recorded population evaluation and counts distinct people
with unknown, non-excluded records. Rule IDs, datasets and unrelated metadata leave
record identity unchanged. Dependencies share the same input records as their callers.
Sum, count, min, max and scaling decompose over record groups and share one check.

A subject release records the subject's inputs as known. A relied-on co-consent can cover
current records of kinds the candidate reads. A single countable co-consenter can make
their records in that group known. A joint disclosure excludes the co-consenters and
keeps those records unknown. The holder applies those exclusions to its other groups
before release. It charges each relied-on co-consent once. The registry upgrade retains
legacy releases and excludes people from older subject entries. Both grant kinds are
refused when older population history cannot identify the individual records.

The signed probes check the refusal that prevents disclosure in each sequence. The
first subject period after a two-period total can pass while the second is refused.
The three-person probe at minimum two likewise permits the first subject answer.
The metadata-only population repeat passes. In the joint co-consent probe, one
co-consent is insufficient, both permit the subject answer, and the later two-person
population answer is refused.

The independent oracle solves sum combinations by exact rational rank and enumerates
all assignments on a six-value domain for max in mixed sum and max histories. The
random histories use distinct actual values and include subject answers. A separate
test shows that an allowed maximum at a known domain floor can fix individual input
values. A sum and maximum over two equal values can also reveal both values.
DA-16 describes these limits.

### Earlier dataset-query expectations revised

| Earlier test | Updated expectation |
|---|---|
| `requires both other consents to release one member of a three-person group at minimum three` | Both co-consents still permit the subject release. The two co-consenters are excluded and their records remain unknown. A later two-person total is refused. |
| `checks individual rule contributors in a compound answer (allowed = false)` | A primary input read from three people and a separate input kind read from two both meet minimum two. The prior check grouped people by which input kinds they supplied. A one-person input kind still fails. |
| `checks individual rule contributors in a compound answer (allowed = true)` and `requires the digests of the root and every dependency rule in a co-consent` | The stored-history assertions now check input record keys. Authorization and rule-digest verification are unchanged. |

### Previous DA-16

> - **DA-16. Mixing the two.** A *contribution* is one person's input records for one
>   rule. It is identified by the person, the digest of the rule and a digest of the
>   exact records that contributed to the calculation, including inputs to any rules it
>   depends on. For each reader, across all its datasets, the holder MUST durably record
>   the contributions that each rule counted in a population answer and its minimum.
>   For a subject-scoped answer it MUST record the subject's contribution to every rule
>   it evaluated. A contribution is *known* to that reader when the holder records it as
>   released by a subject-scoped answer or as covered by a co-consent it relied on.
>   A different rule or different input records are a different contribution.
>
>   A *group* is a largest set of contributions such that each recorded population rule
>   evaluation counted all of them or counted none of them, and at least one counted
>   them. Its minimum is the largest minimum of the evaluations that counted it. A
>   contribution is countable if it is neither known nor from a person excluded on
>   upgrade. The holder MUST refuse either kind of answer with `rule-not-accepted` if
>   recording it would leave any group with an unknown contribution and fewer countable
>   contributions than its minimum. This includes groups with no countable contributions.
>   A group consisting entirely of known contributions satisfies the check.
>
>   For a population answer that combines several inputs, the holder MUST also check
>   groups of people across the direct source inputs in that answer. A group consists of
>   people counted by exactly the same inputs after removing known contributions. Each
>   such group MUST contain at least the grant minimum of people who are not excluded.
>   Before releasing a source sum, the holder MUST also compare it with each earlier sum
>   to that reader of the same input kind and field under a different rule. If the input
>   records differ, the holder MUST refuse with `rule-not-accepted` unless the number of
>   non-excluded people with different input records reaches the larger of the two
>   minima. This also applies to sums evaluated in a compound population answer.
>
>   A subject-scoped query MAY carry co-consents from up to 16 distinct people other than
>   the query's subject. Each co-consent is a consent statement as in DA-14 and requires
>   no separate grant. The holder MUST verify every co-consent as in DA-14, including that
>   it names the same holder, reader and purpose and includes the digest of every rule
>   the answer evaluates. It MUST refuse if any of these checks fails. If the group check
>   would otherwise refuse the answer, the holder MAY rely on co-consents to cover the
>   remaining unknown contributions in the failing groups. A co-consent can cover only
>   that person's contribution for a rule it names, using the records that currently
>   contribute to that rule. The holder MUST refuse if any relied-on co-consent's terms
>   differ from the subject consent's terms. On release, the holder MUST record as known
>   only the co-consented contributions it relied on and spend one answer from each
>   relied-on co-consent's cap, in the same atomic step as the release check and record.
>   The holder MUST recheck withdrawals, expiry and caps in that step.
>
>   The holder MUST make this check and the record of the release in one atomic step. It
>   MUST NOT remove a release record, including after a grant expires, a cap is spent or a
>   consent is withdrawn.
>
>   A holder SHOULD offer population selectors only from a fixed list of cohorts that do
>   not overlap, and SHOULD change their membership only at stated times.
>
>   The holder MUST keep one registry for all its datasets, including issued subject
>   grants, caps, withdrawals and release records. All services for a holder party
>   in one process MUST use the same registry. Separate processes serving the same
>   holder MUST share one state file under the holder's file lock. The holder MUST
>   record each subject-scoped grant before issuing it and accept queries only under
>   grants it has recorded. It may prune expired grants when no release record depends
>   on them. It may bound population release history by refusing further population
>   releases when the bound is reached, while retaining the existing records.
>
>   On upgrade from a registry without release history, the holder MUST exclude every
>   person named in a recorded subject grant from every reader's population minimum.
>   It MUST likewise exclude people from a reader's minimum if the reader's legacy
>   subject release entries identify people alone. Exclusion establishes no known
>   contribution. The holder MUST refuse subject-scoped answers to a reader until it has
>   population release history for that reader if the old registry lacked release
>   history. If any earlier population release to a reader may be missing or lacks its
>   exact contributions, the holder MUST refuse both population and subject-scoped answers
>   to that reader.
>
>   Two readers who pool their answers can difference them. A value the reader learns
>   elsewhere is outside the history. The group rule addresses exact isolation of small
>   groups. A large maximum or a total close to zero can still narrow the range of possible
>   values. A refusal after an earlier answer can signal a small change in membership, and
>   whether a subject query is refused can reveal that the subject belongs to a cohort
>   close to its minimum. A refused subject-scoped request costs the reader nothing, so
>   the reader can try different subsets of co-consents and infer which people share the
>   group. A refusal carries no value. The holder accepts these disclosures. A family of
>   threshold rules can map a distribution even when the contributions stay the same.
>   The holder controls this through the rules it approves. Split registries and
>   undetected loss of release history defeat the history check.
>
>   Because release history persists, a small change in who contributes or in their
>   input records can keep a cohort unanswerable for that reader until the change reaches
>   the minimum.

### Revised DA-16

> - **DA-16. Mixing the two.** An *input record* is one record of one person that a
>   rule reads, including records read through its dependencies. For the same person
>   and input kind, two records are the same when the fields the calculation uses
>   are equal, including the value, unit, period or as-of instant, and validity.
>   Rule names and unrelated record metadata do not affect identity. For each reader,
>   across all its datasets, the holder MUST durably record the set of input records
>   read by each rule evaluated in a population answer, with the answer's minimum.
>   When releasing a subject-scoped answer, it MUST record the input records read
>   by every rule in that answer as *known* to that reader.
>
>   A *group* is a largest set of input records such that every recorded population
>   rule evaluation read all of them or read none of them, and at least one read them.
>   A group's people are the distinct people among its records. Its minimum is the
>   largest minimum of the evaluations that read it. A person is countable in a
>   group if they have at least one record in that group that the reader does not
>   know and the holder has not excluded that person for the reader. After recording
>   a candidate, every group MUST have all its records known or at least its minimum
>   of countable people. The holder MUST refuse with `rule-not-accepted` when a group
>   fails this check, subject to the co-consent procedure below. Sum, count, min, max
>   and scaling decompose over the record groups and use this same check.
>
>   A subject-scoped query MAY carry co-consents from up to 16 distinct people other than
>   the query's subject. Each co-consent is a consent statement as in DA-14 and requires
>   no separate grant. The holder MUST verify every co-consent as in DA-14, including that
>   it names the same holder, reader and purpose and includes the digest of every rule
>   the answer evaluates. It MUST refuse if any of these checks fails. If the group check
>   would otherwise refuse the answer, the holder MAY rely on co-consents that cover
>   every unknown record in each failing group. A co-consent covers the person's current
>   records of the input kinds read by the candidate's rules. The holder MUST refuse
>   if any relied-on co-consent's terms differ from the subject consent's terms.
>
>   When the unknown records in a failing group belong to a single countable
>   co-consenter, the holder MUST record those records as known. If the release
>   exposes a joint value, the holder MUST exclude the relied-on co-consenters from
>   the reader's countable people for later releases, leaving those records unknown.
>   The holder MUST apply these exclusions when checking the other groups for this
>   release as well. It MUST spend one answer from each relied-on co-consent's cap in
>   the same atomic step as the release check and record. The holder MUST recheck
>   withdrawals, expiry and caps in that step.
>
>   The holder MUST make this check and the record of the release in one atomic step. It
>   MUST NOT remove a release record, including after a grant expires, a cap is spent or a
>   consent is withdrawn.
>
>   A holder SHOULD offer population selectors only from a fixed list of cohorts that do
>   not overlap, and SHOULD change their membership only at stated times.
>
>   The holder MUST keep one registry for all its datasets, including issued subject
>   grants, caps, withdrawals and release records. All services for a holder party
>   in one process MUST use the same registry. Separate processes serving the same
>   holder MUST share one state file under the holder's file lock. The holder MUST
>   record each subject-scoped grant before issuing it and accept queries only under
>   grants it has recorded. It may prune expired grants when no release record depends
>   on them. It may bound population release history by refusing further population
>   releases when the bound is reached, while retaining the existing records.
>
>   On upgrade from a registry without release history, the holder MUST exclude every
>   person named in a recorded subject grant from every reader's population minimum.
>   It MUST likewise exclude people from a reader's minimum if the reader's legacy
>   subject release entries cannot identify individual input records. Exclusion establishes
>   no known record. The holder MUST refuse subject-scoped answers to a reader until it has
>   population release history for that reader if the old registry lacked release
>   history. If any earlier population release to a reader may be missing or lacks its
>   individual input records, the holder MUST refuse both population and subject-scoped answers
>   to that reader.
>
>   Two readers who pool their answers can difference them. A value the reader learns
>   elsewhere is outside the history. The group rule addresses isolation through differences
>   in which records the answers read. Aggregate values can still constrain individual values.
>   A sum and maximum can reveal that two values are equal and what that value is. A
>   maximum at a known domain's minimum fixes every value read by that rule. A refusal after
>   an earlier answer can signal a small change in membership. A subject query refusal can
>   reveal that the subject belongs to a cohort close to its minimum. A refused subject-scoped request costs the reader nothing, so
>   the reader can try different subsets of co-consents and infer which people share the
>   group. A co-consent refusal can signal that the co-consenter's records changed. A refusal
>   carries no value. The holder accepts these disclosures. A family of threshold rules can map
>   a distribution even when the input records stay the same.
>   The holder controls this through the rules it approves. Split registries and
>   undetected loss of release history defeat the history check.
>
>   Because release history persists, a small change in who contributes or in their
>   input records can keep a cohort unanswerable for that reader until the change reaches
>   the minimum.

### Barrier mutations

Each mutation ran the signed dataset-query test file once. The source was restored
after each run.

| Mutated behavior | Example regression that failed | Failures |
|---|---|---|
| Key records by rule | Both orders of the renamed-rule probe | 12 |
| Include ignored metadata in the digest | Metadata-only differences between datasets | 2 |
| Mark joint co-consenters known | The three-person co-consent and later two-person total | 2 |
| Allow zero-countable groups regardless of knowledge | The group containing only an excluded legacy subject | 2 |

### Validation

| Check | Result |
|---|---|
| Package compile with `tsc -p tsconfig.build.json` and `copy-generated.mjs`, plus package typecheck and lint | Passed. The RDF pipeline reported zero failures and 215 allowlisted findings. |
| Agent layer guard, schema export check and `git diff --check` | Passed. |
| No-trace-change replay | Passed. Both runs preserved traces, outlines and manifest rows. Each reported 298 runs, zero disagreements and five blocked paths. |
| Trace generation | Exited zero. The worktree's Git index was read-only, so the requested path-scoped checkout used a temporary index copy. The generated changes were restored and the published trace paths are clean. |
| Vitest | 379 tests passed across 13 files, run one file at a time with one worker and a 2 GB heap. This included 119 signed dataset-query tests, three record-oracle tests, and the mortgage, conformance, label, JSON-LD, derivation, branch-comparison, origin-proof, catalogue, embedded-asset and browser-platform suites. |

The full Turbo gate invokes the package build that regenerates traces and was skipped
under the brief's build restriction.


## Multiplicity and projection (60-29h)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29h) -->

### DA-16 input-record text

**Previous**

> - **DA-16. Mixing the two.** An *input record* is one record of one person that a
> rule reads, including records read through its dependencies. For the same person
> and input kind, two records are the same when the fields the calculation uses
> are equal, including the value, unit, period or as-of instant, and validity.
> Rule names and unrelated record metadata do not affect identity. For each reader,
> across all its datasets, the holder MUST durably record the set of input records
> read by each rule evaluated in a population answer, with the answer's minimum.
> When releasing a subject-scoped answer, it MUST record the input records read
> by every rule in that answer as *known* to that reader.

**Updated**

> - **DA-16. Mixing the two.** An *input record* is one occurrence of a record of
>   one person that a rule reads, including records read through its dependencies.
>   Each rule evaluation compares records under its own projection. The projection
>   contains the aggregated field when read, the time used to filter the record, and
>   the fields read by other filters or validity checks. The inputs to a count need
>   no value field unless the calculation checks that field. Rule names and unread
>   fields do not affect identity. An occurrence key contains the person, input
>   kind, named field digests for the projection, and a stable ordinal starting at
>   one among identical projected records of that person and kind. Duplicate records
>   count separately. For each reader across all its datasets, the holder MUST
>   durably record the population evaluations, their input occurrences with
>   per-field digests, and their minimums. The current records carry digests for
>   fields used by the current or earlier releases for that input kind, so that
>   the holder can compare them under those projections. When releasing a
>   subject-scoped answer, it MUST record the person, the set of occurrence keys,
>   the aggregate and its field for the released value.
>
>   Before grouping, the holder MUST merge keys of the same person and kind that
>   have matching field digests and ordinals under a projection of an earlier or
>   candidate release. It MUST take the transitive closure of these matches. Each
>   class belongs to one person. The holder MUST preserve differences visible to
>   evaluations sharing a projection when a narrower projection links distinct
>   keys under that shared projection.

Each evaluation retains its physical occurrences. A record-key class belongs to one
person, and the population membership pattern assigns each class to one group. Each
evaluation's occurrences therefore partition into disjoint bags by group, including
multiple occurrences from the same class if present. Summing the group sums or counts,
or taking the least group minimum or greatest group maximum, gives the aggregate.
Annualisation scales the sum by the same factor. A compound calculation consumes its
dependency results, each reconstructed from its own groups. The evaluator keeps its
existing floating-point order.

The ledger checks knowledge against the population evaluation's aggregate, field and
whole released record set. A subject release of a compound result stores that result's
coverage without granting knowledge of intermediate aggregates. A single co-consenter's
entry records the exact residual aggregate established by a direct additive answer.
Joint values and non-additive answers that establish only a bound leave the
co-consenters excluded from the minimum. The holder retains older
history on upgrade to version 5 and fails closed when older population entries lack
occurrence ordinals and field digests. Older subject entries confer exclusions.

DA-16 now states that a reader with external knowledge of an exact value transformation
can cancel it, including a uniform increment between exports.


### Barrier mutations

Each mutation ran the signed dataset-query test file once. The original source was
restored after each run.

| Mutated behavior | Regression coverage | Failures |
|---|---|---|
| Drop the occurrence ordinal | Duplicate sum and count in both export orders | 5 |
| Digest all fields | Unit relabel plus an extra record under sum, count, minimum and maximum | 13 |
| Skip the class merge | Count and numeric projections over overlapping cohorts, and mixed value and unit sums | 2 |

The generated oracle assigns a separate unknown to each physical occurrence and varies
the number of occurrences and unread unit labels between exports. It treats each
subject sum as one equation, checks linear isolation by exact rational rank, and
enumerates value assignments for maximum-only histories. The signed probes cover
mixed calculations where subject knowledge is scoped by field, aggregate and record set.

### Validation

| Check | Result |
|---|---|
| Package compile, typecheck and lint | Passed. The RDF pipeline reported zero failures and 215 allowlisted findings. |
| Agent layer guard, schema export check and `git diff --check` | Passed. |
| No-trace-change replay | Passed. Both runs preserved traces, outlines and manifest rows. Each reported 298 runs, zero disagreements and five blocked paths. |
| Trace generation | Exited zero with the 3 GB heap and wrote five traces. The requested checkout used a temporary copy of the read-only index. The checkout and trace cleanup restored both published paths. |
| Vitest | 399 tests passed across 14 files, run one file at a time with one worker and a 2 GB heap. The signed dataset-query file passed 136 tests and the multiset oracle passed three. |

The full workspace gate invokes the trace-generating package build and was skipped
under the brief's build restriction.

## Subject releases in groups (60-29i)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29i) -->

The holder groups input occurrences by membership across population evaluations,
subject answers and co-consented releases to the same reader. It applies the
largest applicable population minimum to each group. A group read only by
subject releases has no minimum. A singleton population group needs an exact
occurrence-set, aggregate and field match for each population evaluation that
reads it, or sufficient co-consent under DA-16. The holder rechecks the
candidate and any co-consented releases before saving the answer and spending
consent caps. Joint values and bounds retain their coverage and still exclude
the relied-on co-consenters from the count.

DA-11, DA-16 and the conformance matrix now state that the group check can
refuse a subject-scoped answer. Both grants use `rule-not-accepted` on the wire
for group failures. This is the existing population reason and the generic
subject refusal reason required by DA-13.

The signed tests cover the January and February totals and combined subject sum
in both orders. They also cover a two-person total after one person's answer,
an answer with no population history, and a ten-person average at minimum nine
followed by a subject answer. The average uses the existing ratio rule with
unit weights. Sam's answer after the Sam/Alex total still requires Alex's
co-consent. The oracle uses one aggregate constraint per accepted subject
answer, including sums over several records.

Removing subject and co-consent coverage from grouping made both monthly
regressions fail. Restoring grouping made both pass.

| Check | Result |
|---|---|
| Package compile, typecheck and lint | Passed. The RDF pipeline reported zero failures and 215 allowlisted findings. |
| Agent layer guard, schema export and `git diff --check` | Passed. |
| No-trace-change replay | Both replays reported 298 runs, zero disagreements and five blocked paths. All six mortgage-income and research paths also matched their recorded events. |
| Trace generation | Exited zero with the 3 GB heap and wrote five traces. The requested checkout used a temporary copy of the read-only index. Checkout and cleanup restored the trace and manifest paths. No scenario needed re-recording. |
| Vitest | 406 tests passed across 14 files, run one file at a time with one worker and a 2 GB heap. The signed dataset-query suite passed 141 tests and the aggregate oracle passed four. |

The full workspace gate would invoke the trace-generating package build, so
validation used the package compile command specified in the brief.


## Contribution atoms (60-29j)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29j) -->

The holder records one atom per input occurrence. The atom consists of the person,
input kind, numeric contribution and ordinal among equal contributions in that
person and kind. The ordinal runs from one to the number of such inputs selected
by the release. Exchange any two equal contributions and the evaluation still
reads one copy of each ordinal with the same value. Two releases may therefore
share those atoms regardless of which identical-valued physical records fill their
slots. The atom set retains multiplicity and keeps different contributions distinct.
The holder keeps a field selector on a population evaluation to check a co-consenter's
current records of that kind against its historical atoms. Nonnumeric operands of
compound rules retain one opaque operand identity.

The membership partition puts each atom in exactly one group. An evaluation reads
all the atoms in every group it intersects. Sum and count combine the group sums,
with each count contribution equal to one. Min and max combine group extrema.
Scaling applies a fixed factor to the sum. A compound calculation uses its leaf
results. Dataset sums accumulate binary64 contributions exactly before rounding,
so metadata or input ordering cannot change the numerical answer through rounding.
The holder applies the largest relevant minimum to each population group, with the
existing exceptions for exact known aggregates and relied-on co-consent. Subject
answers and co-consented releases participate in the membership partition.

Version 6 retains earlier release entries. Version 5 field-digest history cannot
in general recover the consumed numbers. Readers with that population history fail
closed. Earlier subject and co-consent entries still exclude their people from the
minimum. DA-16 and its conformance entry reflect the new identity and the matching
rule for known sets. DA-16 retains its limits for known value transformations and
information conveyed by aggregate bounds.

### DA-16 text before this change

> - **DA-16. Mixing the two.** An *input record* is one occurrence of a record of
>   one person that a rule reads, including records read through its dependencies.
>   Each rule evaluation compares records under its own projection. The projection
>   contains the aggregated field when read, the time used to filter the record, and
>   the fields read by other filters or validity checks. The inputs to a count need
>   no value field unless the calculation checks that field. Rule names and unread
>   fields do not affect identity. An occurrence key contains the person, input
>   kind, named field digests for the projection, and a stable ordinal starting at
>   one among identical projected records of that person and kind. Duplicate records
>   count separately. For each reader across all its datasets, the holder MUST
>   durably record the population evaluations, their input occurrences with
>   per-field digests, and their minimums. The current records carry digests for
>   fields used by the current or earlier releases for that input kind, so that
>   the holder can compare them under those projections. When releasing a
>   subject-scoped answer, it MUST record the person, the set of occurrence keys,
>   the aggregate and its field for the released value. It MUST also record the
>   occurrences covered by each co-consented release.
>
>   Before grouping, the holder MUST merge keys of the same person and kind that
>   have matching field digests and ordinals under a projection of an earlier or
>   candidate release. It MUST take the transitive closure of these matches. Each
>   class belongs to one person. The holder MUST preserve differences visible to
>   evaluations sharing a projection when a narrower projection links distinct
>   keys under that shared projection.

### DA-16 text after this change

> - **DA-16. Mixing the two.** An *input record* is one occurrence read by a rule,
>   including through its dependencies. Its *contribution* is the number the
>   calculation takes from the record. Count takes one. Sum, min, max and scaled
>   sums take the selected numeric value before any scaling. The holder identifies
>   each occurrence by an *atom* containing the person, the input kind, the
>   contribution and its position among that person's records of that kind with
>   the same contribution in the evaluation, numbered from one in canonical order.
>   Filters determine which records enter an evaluation. Field names, dates,
>   validity, units, identifiers and other metadata do not affect atom identity.
>   Every duplicate still has its own position. The same atoms can occur in any
>   release, including in both a count and a sum of ones. A nonnumeric operand of
>   a compound rule uses the opaque identity of the operand in place of a number.
>
>   For each reader across all its datasets, the holder MUST durably record the
>   population evaluations, their input atoms and their minimums. When releasing
>   a subject-scoped answer, it MUST record the person, the set of atoms and the
>   aggregate for the released value. It MUST also record the atoms covered by
>   each co-consented release.

### Regression coverage

- Five versus nine records with different future expiries, dates inside one period,
  currencies or units. Each variant tests both release orders.
- A January sum followed by January–February after a prior count. Both a January
  count and a January–February count permit the January sum and block the extension.
- Count versus sum of ones over nested and overlapping cohorts. Other signed tests
  cover matching known atoms across field names, co-consent checked with the historic
  operand, order-independent sums and fail-closed version 5 history.
- A seeded oracle generated 64 mixed count, sum and max histories with random date,
  validity and currency filters. It enumerated alternative record multiplicities and
  checked that the observed answers left each participating person's exact total and
  count ambiguous in those histories. The fixtures give each batch at least two
  records so alternatives preserve the contributor set. This tests membership-based
  isolation within DA-16's limits. For example, a maximum at a known value floor or
  a count of two with exactly two known contributors can disclose individual values
  or counts through the bound alone.

The earlier release outcomes from 60-29h and 60-29i still pass. These fixtures and
assertions changed with the record model.

- “Uses previously read fields to match two numeric projections” now checks that
  equal contributions produce identical stored atoms across two fields. The old
  assertion inspected the field digests on each occurrence.
- “Checks each rule's input records in a compound answer” still checks both input
  kinds and now compares their numerical atoms. Its old assertions required a
  projection and four field digests per record.
- “Merges mixed projections under count occurrence ordinals” now describes the
  shared atoms of count and sum of ones. Its release assertions still pass.
- The earlier generated oracle constructs atoms in place of field-digest fixtures.
  The legacy rule-era history test expects registry version 6.

| Temporary mutation | Signed test result |
|---|---|
| Add claim expiry to atom identity | The second count succeeded and failed the refusal assertion. |
| Restore transitive matching through a count projection | The January–February regression failed at the expected January acceptance. The merge split the earlier count's group. |
| Add a per-field discriminator to count identity | Both count-versus-sum-of-ones tests failed their refusal assertions. |

Each mutation ran once and the source was restored after it.

### Validation

| Check | Result |
|---|---|
| Package compile, typecheck and lint | Passed. The RDF pipeline reported zero failures and 215 allowlisted findings. |
| Agent layer guard, schema export and `git diff --check` | Passed. |
| No-trace-change replay | Passed. Both replays preserved traces, outlines and manifest rows and reported 298 runs, zero disagreements and five blocked paths. |
| Trace generation | Exited zero with a 3 GB heap and wrote five traces. The trace and manifest paths were restored with the requested checkout and cleanup using a temporary copy of the read-only git index. |
| Vitest | 421 tests passed across 14 files, one file at a time with one worker and a 2 GB heap. The signed dataset-query suite passed 152 tests and the release oracle passed five. |

The full workspace gate invokes the trace-generating build. Validation used the
package compile and checks specified in the brief.

## Aggregable vectors (60-29k)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29k) -->

Each atom records the person, input kind, numeric values for all fields that the
holder's rule catalogue aggregates for that kind, and an ordinal among equal
vectors. Counts use the same atoms and contribute one per occurrence. Other
numeric aggregates select a field from the vector. Changing dates, validity,
units or unaggregated numeric fields can change which records a rule selects
while leaving their vectors intact. Changing an aggregable value creates a new
atom, so DA-16 retains its limit for known transformations between exports.

The scenario runner supplies every dataset service with the holder's installed
rule sets across its datasets. Registry version 7 saves the sorted field-set
digest per input kind in each reader's release history. Population and subject
queries over a changed kind fail closed. The holder checks the digest again
before saving a signed answer. Version 6 population records remain in legacy
history and block both query scopes because the original vectors cannot be
recovered. Known subject and individual co-consented releases record the
selected field so a group with the same atoms and a different set of values
still needs protection.

The signed regression allows the first answer and refuses the second in both
orders for the count of five over A and B and the sum of eighteen over A, B and C
with a fixed weight of two. A temporary mutation using only the queried
contribution for identity and ordinals caused both refusal assertions to fail.
The mutation was reverted. The annotation tests now include an unaggregated
numeric field. The generated oracle checks 64 mixed histories with fixed weights
of two, three or four and searches for alternative individual counts and totals.

The 60-29j suites pass with these updates to contribution-based fixtures and
expectations.

- A count through February now blocks the January-only sum because it would
  split off one person's February record. The two-month sum still passes after
  that refusal. A January count still allows the January sum and blocks the
  two-month extension.
- The compound-answer test and the test comparing two aggregate fields now
  inspect stored vectors. The latter uses two fields with unequal values and
  verifies that the stored atoms match across both sums. The known-subject
  tests distinguish equal selected values from different selected values on
  those atoms.
- The generated oracle now builds vectors for all releases. The history tests
  expect version 7 and verify that version 6 records are retained.

### Validation

| Check | Result |
|---|---|
| Package compile, typecheck and lint | Passed. The RDF pipeline reported zero failures and 215 allowlisted findings. |
| Agent layer guard and schema export | Passed. |
| No-trace-change replay | Both replays preserved the traces, outlines and manifest rows. Each reported 298 runs, zero disagreements and five blocked paths. |
| Vitest | 428 tests passed across 14 files, one file at a time with one worker and a 2 GB heap. The signed dataset-query suite passed 159 tests and the release oracle passed five. |
| Trace generation | Exited zero with a 3 GB heap and wrote five traces. The requested checkout and cleanup restored the trace and manifest paths using a temporary copy of the Git index. |

## One input kind per source record (60-29l)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29l) -->

DA-16 requires the holder to declare a stable source for each raw input kind and
offer additional views as derived rules over that kind. Dataset rows had no
source record IDs, so the reference validates the dataset's `inputSources` map
at load. It fails with `rule-not-accepted` on an undeclared kind or a source
declared under two kinds. The holder persists the bindings across datasets and
restarts in a separate entry in its state store to preserve legacy release
history recovery. This check relies on the holder's source declarations.

The regressions cover overlapping cohorts over copied rows, missing
declarations, and a signed derived average whose dependencies share the atoms of
the direct population sum. The atom definition stays as specified in 60-29k.

The research and mortgage income world fixtures now declare their sources. The
scenario schema, pinned JSON-LD context and fixture digests were updated. All six
paths replayed with their recorded events and outcomes. Trace regeneration was
skipped.

The requested compile, typecheck and lint gate passed. All 162 signed
dataset-query tests and five release-oracle tests passed. The 14 fixture
JSON-LD and vocabulary tests, agent layer guard, schema export check,
embedded-context check and fixture digest check also passed.

## Release history without source bindings (60-29m)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29m) -->

The holder initializes a missing source map only when it has no recorded
releases. With existing release history and no map, it keeps that history and
refuses population and subject-scoped queries with `rule-not-accepted`, the same
reason as for a changed field set. It checks for bindings again before saving a
release. Registry version 7 covers snapshots with and without a source map, so
the persisted map determines whether bindings are available.

The signed-query regressions reopen saved version 7 history without the source
map, once after an A+B population release and once after a subject release.
Both scopes refuse access to the same source under a different input kind. A
fresh holder with that declaration serves both queries.

DA-16 and its conformance entry state that readers rely on the holder's schema
for source identity. Giving one source two identifiers defeats the check, just
as misreporting a record would. Conformance checks the schema and verifies that
the holder refuses copies declared under the same identifier for two kinds.

The requested compile, generated-file copy, typecheck and lint passed. The
dataset-query and release suites passed all 169 tests, and the conformance
matrix passed all 16 tests.

## Merge main #761 (60-29n)

<!-- AUTHORED-BY Codex GPT-6 -->

Merged the refusal schema and decision witnesses with the subject-grant and
dataset input-source additions. Preserved both sides’ authorship, regenerated
the embedded assets, and recalculated the pinned context digest.

The manifest contains every row from both parents, with 328 paths, 323 runs,
206 baseline runs, and 5 blocked paths. The decision oracle retains main’s
200 paths. Its two existing payroll entries now reflect the subject-grant
traces. The mortgage suite covers the new second-person refusal branch.

Compile, generated-file copy, typecheck, lint, and the agent layer guard passed.
Schema export, embedded assets, and all 161 fixture digests passed their drift
checks. Vitest passed 431 tests across 17 files, plus 11 browser-platform tests.
The 3 decision-oracle tests passed using SHA-verified aggregate recordings.
The isolated trace check passed for both selected scenarios.

All seven worktree conflicts are resolved. Staging and committing remain with
the lead.

## Merge main #745 (60-29o)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29o) -->

Merged main’s offer withdrawal, mirrored release ordering, saved-state
principal check, and receipt-time key history with the subject-grant admission
checks and dataset input-source bindings. Preserved both parent versions’
authorship and regenerated the RDF model and embedded package files.

The package and explorer manifests contain the same 339 paths, with 334
runnable paths, 213 runnable baseline paths, zero disagreements and five
blocked paths. The explorer catalogue now includes seven previously omitted
mortgage scenarios. Its import added 25 existing recordings and their seven
linked tables. The 207-path decision oracle includes both refreshed payroll
entries, and the separate mortgage scenario test covers the second-person
refusal. The fixture migration snapshot contains 163 digests.

The requested compile, generated-file copy, typecheck, lint, and agent layer
guard passed. Schema export, embedded assets, and fixture digests passed their
drift checks, and all 163 JSON-LD fixtures parsed. The isolated trace check
preserved the recordings, outlines and manifest rows for both selected
replays. Vitest passed all 376 tests across 18 reference files, including the
decision oracle, subject-grant and withdrawal scenarios, and record and trust
round trips. All 105 explorer tests passed. The Errand Stop retry regression
passed with temporary test aliases for the workspace packages, which were
missing from the app’s local dependency links.

All ten worktree conflicts are resolved. Staging and committing remain with
the lead under the brief’s read-only Git constraint.
