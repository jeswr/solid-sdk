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
