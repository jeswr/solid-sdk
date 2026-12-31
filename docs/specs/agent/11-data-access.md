<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-45) -->
<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29m) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29l) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29k) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29j) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29i) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29h) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29g) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29b) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29c) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29d) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29e) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29f) -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-28c) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
# Data access

Draft 0.5, 13 November 2026. Layer: plumbing.

Revised 14 December 2026: DA-17 lists the gate runs `by-reference-solid` shares with
`by-value` and the runs it adds (CF-18), and DA-18 lets a holder answer a public catalogue
query without a grant. Both are version 0.2 of their profiles, as each section says. The
draft number is unchanged because the configurations and the layer versions published in the
registry name it.

Revised 28 December 2026: in `aggregate-mpc`, the signed question names the kind of
completeness statement the receiver needs (DA-7), the holder's policy names its input kinds
(DA-8), and an attestation has a size limit (DA-9). DA-8 also states what accepting or refusing
an opening reveals. These are version 0.2 of `aggregate-mpc`, as its section says. In
`by-reference-solid`, three rules say that the pod vouches for nothing, who ends a grant the
pod cannot end itself, and that storing in one's own pod is not disclosure. They are part of
version 0.2 of that profile.

**Question: how does the content get there?**

## What this layer decides

A message can hand over data in more than one way. It can carry the data. It can carry a
pointer and a right to read. It can carry the answer to a question instead of the data the
answer came from, worked out by one holder or by several together. A data access profile
fixes which of these an exchange uses, and what each side must do.

An answer to a question is a derived statement. What one is, and how a receiver comes to
rely on it, is defined once in the derived data document. This layer supplies the ways of
getting one.

The choice changes what is disclosed, so it is the main lever of the outbound disclosure
check (CORE-OUT-4). It does not change who is believed. The evidence, terms of use and
provenance parts always describe the thing actually conveyed (CORE-M-9).

## What a data access profile must define

- **DA-1. Form.** Whether content travels by value or by reference, whether it can be a
  derived statement, and which kinds of assurance of a derivation it supplies (DER-10).
- **DA-2. What the receiver learns.** Exactly what the receiver ends up knowing, and what
  each other party involved learns.
- **DA-3. Evidence.** How the receiver checks the source of what it gets, given that it may
  never see the underlying data.
- **DA-4. Terms.** How terms of use attach to what is conveyed, and, for a pointer, how the
  terms and the access right stay in step.
- **DA-5. End of access.** How access ends: deletion, withdrawal of a grant, expiry of a
  session.
- **DA-6. Assumptions.** What must hold for the claimed privacy to hold, such as "no two of
  the computing parties share what they see".

## Which checks draw on it

Outbound disclosure and conditions of use. Inbound trust framework and reliance, for the evidence of what was
conveyed.

## Profiles

<!-- generated:profiles-11 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `by-value` | By value | Baseline | | This work | `https://answerableagents.org/ns/profile/data-access/by-value` |
| `by-reference-solid` | By reference on Solid | Defined | Solid access grants, Linked Web Storage | Community draft, working draft | `https://answerableagents.org/ns/profile/data-access/by-reference-solid` |
| `by-query` | By query | Defined | SPARQL, DCAT catalog records | Standard | `https://answerableagents.org/ns/profile/data-access/by-query` |
| `aggregate-mpc` | Joint computation | Defined | Additive secret sharing, signed input attestations | Research | `https://answerableagents.org/ns/profile/data-access/aggregate-mpc` |
<!-- /generated:profiles-11 -->

### `by-value`

The content part holds the data. The sender's disclosure check reduces it first: a figure
instead of a document, a summary instead of a list. What is sent is in the receiver's hands
from then on, and only the terms of use and the receiver's own gate govern it. This is the
simplest form and the one that discloses most, which is why the other profiles exist.

### `by-reference-solid`

*Versions.* DA-17 and the text added with it on 14 December 2026, and the rules on the pod's
word, the end of the period and the principal's own pod, added on 28 December 2026, are version
0.2 of `by-reference-solid`. Version 0.1 is the text its registry entry pins (`ans:definedAt`),
and it is unchanged (CORE-L-15): a configuration that selects version 0.1 is not bound by them.
Version 0.2 has no description in the registry on 28 December 2026, so it cannot yet be
selected.

The data stays in a pod. The sender does two things as one action: it grants
the receiver read access to the resource, and it sends a pointer with the terms of use.
What Answerable Core requires before an action (CORE-E-4) applies to "change who can read
this" exactly as it applies to "send this". Under Answerable Decision Semantics, the five
outbound checks run on both.

- The grant MUST be no wider than the terms: same resource, same party, same period.
- Where the pod's access language cannot express a period, the pointer MUST state the end of
  the period, the sender's agent MUST withdraw the grant by then, and the receiver MUST NOT
  read after it.
- The pod enforces the grant and vouches for nothing. What the read returns is admitted only as
  CORE-E-1 requires. Under Answerable Decision Semantics the five inbound checks run on the
  signed pointer, and on the signed statement the read returns, which MUST match the digest the
  pointer names. The pod's response is carriage.
- Placing an item in the principal's own pod is storage, not disclosure. The description of the
  configuration MUST say that the pod's operator can read what is stored (DA-2).
- Withdrawing the grant ends access to the source. It does not undo copies the receiver was
  permitted to make, so the terms of use MUST say whether copying is allowed.
- The pod's operator sees each read. The profile's description says so (DA-2).
- **DA-17. The gate runs this profile shares and adds.** A disclosure under `by-value` has
  two gate runs: the sender's outbound run that releases the message carrying the value,
  and the receiver's inbound run on that message. Under this profile the message carries
  a pointer in place of the value. Those two runs remain and are **shared** (CF-18): the
  sender's outbound run that releases the pointer, and the receiver's inbound run on the
  message that carries it. The profile adds the gate runs below, and a conforming run
  shows each of them. This list is the one CF-18 refers to.
  1. *The grant.* The sender's outbound gate evaluates "change who can read this resource"
     as an action, with the resource, the reader, the period and the terms as its
     parameters. It is one added outbound run at the sender, and a non-message segment.
     Where the grant and the pointer are released as one action, there is no added run
     for the grant: the shared run that releases the pointer covers both, and its
     disclosure and conditions of use verdicts cover the resource the
     pointer names. The entry that the grant makes in the record is then a non-message
     segment with no gate run of its own.
  2. *The request to the pod.* The receiver contacts the pod to read the resource. That
     is a message to another party (CORE-OUT-13). It is one added outbound run at the
     receiver, with the recipient, disclosure and accountability checks, before anything
     is fetched.
  3. *The read.* The receiver's inbound gate evaluates what the pod returns as content
     that arrived: integrity against the digest in the signed pointer and the pod's
     receipt, then the trust framework, mandate, conditions of use and reliance checks on
     the statement itself. Nothing read from the pod reaches the core or memory before
     this run admits it. It is one added inbound run at the receiver. Items 2 and 3
     together are one non-message segment, which ends with the decision of this run.
  4. *The receipt.* The receiver tells the sender that it read the resource, in a
     `receipt`. It is a message exchange of two added runs: the receiver's outbound run
     that releases the receipt, and the sender's inbound run on it.
  So the profile adds four gate runs when the grant shares the pointer's run, and five
  when it does not.
  The verdicts on the messages the scenario shares with `by-value` change only in the
  checks that look at the data disclosed (CF-18). A statement that travels by reference
  is judged for its source and its fitness when it is read, not when the pointer arrives.
  No other verdict changes (CORE-L-8).

### `by-query`

*Versions.* DA-18 and the exception to the grant rule added on 14 December 2026 are version
0.2 of `by-query`. Version 0.1 is the text its registry entry pins (`ans:definedAt`), and it
is unchanged (CORE-L-15): a configuration that selects version 0.1 is not bound by them. A
public request under it is still bound by CORE-M-13 and CORE-E-1a of Answerable Core.
Version 0.2 has no description in the registry on 17 December 2026, so it cannot yet be
selected.

The asker sends a rule and gets back a derived statement: only the answer, with its
derivation record. The rule is a query in the rule language of DER-5.

- Asked of the source of the data, such as a bank, a payroll provider or a register, the
  answer is assured `by-source`: the source ran the rule over its own records and signs the
  result. The asker trusts the source and the rule, as it would for any statement from that
  source.
- Asked of an index or a catalog, the answer is assured `recomputed`: each row is an
  original statement from the party it describes, and the index is only the route. Each row
  that the asker will rely on MUST be checkable against the source that signed it.
- Asked of a pod or another agent that holds statements from others, the answer is
  `proved` when the configuration's authenticity profile can prove it, and `attested`
  otherwise.

A holder answers a query only under a grant it has signed, with the one exception of
DA-18. There are two kinds, and a
grant is one or the other. The holder MUST use `rule-not-accepted` on the wire for
request-admission failures for either kind.

- **DA-11. Population grant.** A population grant names the dataset, the reader, the
  purpose, the rules, a way of selecting rows, a minimum number of people of at least
  two, a cap on related queries and an expiry. The holder MUST refuse an answer that
  covers fewer distinct people than the minimum. The holder MUST count only people
  whose records contribute to the calculation after applying the rule's input-kind,
  period and validity checks. A population grant MUST NOT name a subject, and its
  minimum MUST NOT be set below two by any party. The holder MUST also apply the
  DA-16 group check, which includes subject-scoped and co-consented releases. That
  check can refuse either a population or a subject-scoped answer with
  `rule-not-accepted`. The holder MUST recheck the population grant's expiry
  immediately before recording a release.
- **DA-12. Subject-scoped grant.** A subject-scoped grant lets a named reader ask a
  source about one named subject whom the source holds records about. It names the
  dataset, the reader, the purpose, the subject, the rules, a cap on related queries and
  an expiry, and it carries the subject's consent (DA-14). It has no way of selecting
  rows and no minimum. It is for represented source queries only: each rule MUST read
  only the holder's own records and be answered `by-source`.
- **DA-18. A public catalogue query.** A holder MAY answer a query that arrives as a
  public request (CORE-M-13) with no grant and no named reader. It MAY do so only where
  all of the following hold. The holder's signed description names the dataset as offered
  to everyone, and lists the rules that may be asked of it. The request names such a
  dataset and one of those rules. Every row the dataset holds is a statement the party it
  describes has published about itself, or the holder's own published statement, and
  none is about a natural person. The published offer takes the place of the grant: it
  fixes the dataset, the purpose and the rules, and DA-11 and DA-12 do not apply. The
  holder MUST NOT answer from any other dataset, and MUST NOT give a requester that names
  no one anything it does not offer to everyone (ID-8). A request that fails this clause
  is refused with `rule-not-accepted`. The answer is signed and assured as the list
  above says for an index or a catalog. A conformance test asserts that an unsigned
  query for a dataset the description does not offer to everyone is refused, and that no
  grant is looked up for one that it does.
- **DA-13. One subject, fixed by the holder and the subject.** Under a subject-scoped
  grant: the request MUST name the subject and the holder MUST refuse when it differs
  from the grant's; the request MUST NOT carry a selector, and the holder MUST refuse a
  request or a grant with any field it does not know; the holder selects the rows that
  its own records tie to the subject's identity, and no others; before release it MUST
  check that every row read is about that subject; and the answer is a statement about
  that subject which names the grant and the consent by digest. The reader's inbound
  gate MUST compare the signed answer's issuer, subject, grant digest and consent digest
  with a grant recorded in the reader's own state when it presented the grant to that
  holder for the same task, and MUST refuse if there is no match. A holder with no rows
  for the subject refuses. It never answers from other rows. On the wire, the holder
  MUST use `rule-not-accepted` for every subject-scoped query refusal. If it shares refusal
  events, it MUST use the same part, check and reason for every subject-scoped refusal,
  without exposing the preceding checks. It records the specific reason in its own ledger.
- **DA-14. Consent.** The subject's consent is a statement signed by the subject, or by
  the subject's agent under a mandate that allows it, with a key the holder already
  holds for that subject. It names the subject, the holder, the reader, the purpose, the
  rules by digest, the terms the answer must carry, the most answers allowed and an
  expiry. The holder MUST verify it when it signs the grant and again at each query, and
  MUST refuse when it is expired, withdrawn, signed by a key the holder does not hold for
  the subject, or names a different holder, reader, purpose or rule. The grant MUST NOT
  outlast the consent or allow more answers than it. Answers are counted against the
  consent, so two grants under one consent share one cap. The holder MUST key consent
  caps and withdrawals by the digest of the verified consent payload and restore them
  before accepting queries. The holder MUST spend the consent and grant caps only when
  it releases a subject-scoped answer, and MUST spend a co-consent's cap only when it
  relies on that co-consent to release the answer under DA-16.
- **DA-15. Terms of the answer.** The answer carries the terms stated in the consent, or
  stricter ones the holder adds. The holder MUST refuse a consent whose terms allow a use
  outside the consent's own purpose or sharing beyond the reader. The source's signature
  covers the terms (DER-22).
- **DA-16. Mixing the two.** An *input record* is one occurrence read by a rule,
  including through its dependencies. Every source record has exactly one input
  kind. The holder's dataset schema MUST state a stable source identifier for each kind.
  The holder MUST NOT expose a source record, or a copy or transformation of it,
  as a record of a second input kind. Another view of the same records MUST be a
  derived rule over that kind. Its dependencies carry the atoms of the underlying
  kind. An *atom* identifies the record by the person, the input kind, its numeric
  values for all fields of that kind that the holder's rule catalogue can
  aggregate, and its position among that person's records of the same kind with
  the same values in the evaluation.
  Positions start at one and give each duplicate its own atom. Dates, validity,
  units, strings and fields that no rule aggregates are outside the value vector.
  Filters determine which records enter each evaluation. Count uses the same
  atoms as the other aggregates and takes one from each. Sum, min, max and
  scaled sums take the selected numeric value from the vector before any scaling.

  For each reader across all its datasets, the holder MUST durably record the
  population evaluations, their input atoms and their minimums. When releasing
  a subject-scoped answer, it MUST record the person, the set of atoms and the
  aggregate and its field, if any, for the released value. It MUST also record
  the atoms covered by each co-consented release. For each input kind in a
  release, the holder MUST record the catalogue's aggregable field set or its
  digest with the reader's history. The holder MUST refuse population and
  subject-scoped queries that read a kind whose field set differs from the set
  in that reader's history.
  The holder MUST treat release history recorded without source bindings like a
  changed field set and refuse both population and subject-scoped queries.

  A *group* is a largest set of atoms with the same membership pattern across
  population evaluations, subject answers and co-consented releases to the
  reader. A group read by no population evaluation has no minimum. Otherwise,
  the group's minimum is the largest minimum of the population evaluations that
  read it. A group belonging to one person is known only when, for every
  population evaluation that reads it, a subject answer or an individual
  release under co-consent covers exactly the person's atoms in the group with
  the same aggregate and selected values. Two fields supply the same selected
  values when they agree on each atom in the group. Scaling a sum uses the same
  aggregate. A person is countable if their contribution is unknown and the
  holder has not excluded them for this reader. The holder MUST check the
  groups that would result from recording a population or subject-scoped
  answer. Every group read by a population evaluation MUST be known or meet
  its countable-person minimum,
  subject to the co-consent procedure below. The holder MUST refuse with
  `rule-not-accepted` when a group fails. A sum or count adds the contributions
  from the groups it reads. A min or max takes the extreme of those
  contributions. A scaled sum applies its factor to the sum.

  A subject-scoped query MAY carry co-consents from up to 16 distinct people other than
  the query's subject. Each co-consent is a consent statement as in DA-14 and requires
  no separate grant. The holder MUST verify every co-consent as in DA-14, including that
  it names the same holder, reader and purpose and includes the digest of every rule
  the answer evaluates. It MUST refuse if any of these checks fails. If the group check
  would otherwise refuse the answer, the holder MAY rely on co-consents that cover
  every unknown record in each failing group. A co-consent covers the person's current
  records of the input kinds read by the candidate's rules. The holder MUST refuse
  if any relied-on co-consent's terms differ from the subject consent's terms.

  When the unknown contribution in a failing group exposes one aggregate of a
  single countable co-consenter, the holder MUST record that aggregate and its
  exact set of atoms as a known release. For a joint value or a bound on an
  individual contribution, the holder MUST record the set of atoms
  in the co-consented release and exclude the relied-on co-consenters from the
  reader's countable people for later releases.
  The holder MUST apply these exclusions when checking the other groups for this
  release as well. It MUST spend one answer from each relied-on co-consent's cap in
  the same atomic step as the release check and record. The holder MUST recheck
  withdrawals, expiry and caps in that step.

  The holder MUST make this check and the record of the release in one atomic step. It
  MUST NOT remove a release record, including after a grant expires, a cap is spent or a
  consent is withdrawn.

  A holder SHOULD offer population selectors only from a fixed list of cohorts that do
  not overlap, and SHOULD change their membership only at stated times.

  The holder MUST keep one registry for all its datasets, including issued subject
  grants, caps, withdrawals and release records. All services for a holder party
  in one process MUST use the same registry. Separate processes serving the same
  holder MUST share one state file under the holder's file lock. The holder MUST
  record each subject-scoped grant before issuing it and accept queries only under
  grants it has recorded. It may prune expired grants when no release record depends
  on them. It may bound population release history by refusing further population
  releases when the bound is reached, while retaining the existing records.

  On upgrade from a registry without release history, the holder MUST exclude every
  person named in a recorded subject grant from every reader's population minimum.
  It MUST likewise exclude people from a reader's minimum if the reader's legacy
  subject release entries cannot identify individual input records. Exclusion establishes
  no known record. The holder MUST refuse subject-scoped answers to a reader until it has
  population release history for that reader if the old registry lacked release
  history. If any earlier population release to a reader may be missing or lacks
  recoverable input atoms, the holder MUST refuse both population and
  subject-scoped answers to that reader.

  Two readers who pool their answers can difference them. A value the reader learns
  elsewhere is outside the history. A reader who knows an exact transformation the
  holder applied to values between exports, such as adding one to every value, can
  cancel it. Changing any aggregable value between exports creates a different
  atom. The holder does not model the reader's external knowledge of how the
  values were transformed. The group rule addresses isolation through differences
  in which records the answers read. Aggregate values can still constrain individual values.
  A sum and maximum can reveal that two values are equal and what that value is. A
  maximum at a known domain's minimum fixes every value read by that rule. A refusal after
  an earlier answer can signal a small change in membership. A subject query refusal can
  reveal that the subject belongs to a cohort close to its minimum. A refused subject-scoped request costs the reader nothing, so
  the reader can try different subsets of co-consents and infer which people share the
  group. A co-consent refusal can signal that the co-consenter's records changed. A refusal
  carries no value. The holder accepts these disclosures. A family of threshold rules can map
  a distribution even when the input records stay the same.
  The holder controls this through the rules it approves. Split registries and
  undetected loss of release history defeat the history check.
  The reader relies on the holder's schema for source identity. A holder that
  gives one source two identifiers defeats the rule, just as it would by
  misreporting a record.

  Because release history persists, a small change in who contributes or in their
  input records can keep a cohort unanswerable for that reader until the change reaches
  the minimum.

  For DA-16 conformance, check the source declarations in the schema and verify
  that the holder refuses copies declared under the same source identifier for
  two input kinds, including across its datasets. Check that both query scopes
  are refused when release history has no source bindings and that a derived
  view releases under the same atoms as its dependencies.
  [Reference holder](../../../packages/agent-reference/src/mechanisms/dataset-query.ts) ·
  [Regression tests](../../../packages/agent-reference/test/dataset-query.test.ts)

The question itself can reveal things about the asker. A query to a public service MUST
carry no personal data, and the asker filters on its own side. The holder's outbound gate
treats an incoming rule as a request for the rule's declared outputs, and checks the actual
output before it leaves (DER-21).

### `aggregate-mpc`

*Versions.* The completeness kind in the question, the input kinds in the holder's policy, the
limit stated in DA-8 and the size limit of an attestation, added on 28 December 2026, are
version 0.2 of `aggregate-mpc`. Version 0.1 is the text its registry entry pins
(`ans:definedAt`), and it is unchanged (CORE-L-15): a configuration that selects version 0.1 is
not bound by them. Version 0.2 has no description in the registry on 28 December 2026, so it
cannot yet be selected.

Several holders work out one answer together, such as a total across accounts. This is a
derivation assured `joint`: the rule is the sum, and no party sees another's input. Each holder
splits its input into random shares, one per computing party. Each computing party adds the
shares it holds and sends only that partial sum to the receiver. The receiver adds the
partial sums and gets the total. No share and no partial sum says anything on its own.

- **DA-7. Signed opening.** The requester MUST sign an opening message that fixes the
  session, the computing parties, the rule digest and the **question**. The question
  states: the rule; the receiver, which is the one party that will learn the output; the
  purpose; the subject, which is the person, organization or named population that every
  input is about (DER-26); the item, which is the kind of claim each holder commits a
  value of; the kind of completeness statement the receiver needs from each holder for that
  item (DER-25), or that it needs none; and, where the receiver sets one, the earliest
  observation time it will accept. An opening with no question, or a question missing one of
  these, is not an opening.
- **DA-8. Admitting an opening.** A holder MUST admit the opening through its inbound gate
  before it contributes, and whether it admits is decided by the holder's own policy, never by
  how the exchange is labelled. The holder MUST refuse unless: its policy accepts this rule,
  method and purpose for joint computation; the receiver is one its policy accepts for them;
  the session's stated minimums are at least its own; and every input it would commit is a
  statement it holds about the question's subject, of the kind its policy maps to the
  question's item. The policy MUST name those kinds in every entry that accepts a joint
  computation: for each item, the kinds of the holder's own statements that can supply its
  value. An entry that names none for the question's item accepts nothing for it, and the
  holder refuses. Where the question names a kind of completeness statement, the holder also
  refuses unless it holds one of that kind that DA-9 lets it refer to. A party that only
  computes checks the first three. The refusal sent to the requester MUST NOT show which test
  failed, because the difference would tell the requester whether the holder has records about
  the subject. The holder records the failed test in its own record. *Limit.* One reason for
  every refusal does not hide the answer itself. A requester whose openings a holder accepts
  for one subject and refuses for another can infer that the holder has no records about the
  second. This version does not prevent that, and it is part of what the requester learns
  (DA-2). A later version is expected to require the subject's authorization, checked before
  the holder looks for records, so that a requester without it learns nothing.
- **DA-9. Input attestation.** Each holder that commits an input MUST sign, with the key
  that identifies it to the receiver, an input attestation for the session. It states:
  the session; a digest of the question (DA-7); the item and the subject, which MUST be
  the question's; the observation time, which is the time of the oldest statement the
  committed value was read from; the method of the weakest such statement; the earliest
  expiry among those statements, where any has one; the currency or unit, where the item
  has one; a reference to the holder's statement of completeness for that item and
  subject, with that statement's kind, method, observation time and any expiry, where the
  holder makes one (DER-25); the terms the output must carry on account of this input
  (DER-22); and a digest of the holder's signed commitment in the computation. It does not
  state the value. The attestation as sent MUST NOT be larger than 4,096 bytes, and a party
  that receives a larger one MUST treat it as failed (DA-10). A party that only computes signs
  no attestation. The holder MUST NOT commit a statement past its expiry or observed before the
  question's `notBefore`, and MUST refer only to a statement of completeness that is fit under
  its reliance rules for that kind, within the same floor and not past its expiry. The weakest
  method is read from the holder's reliance rules for the item, where unlisted methods rank
  below listed ones; if two different methods cannot be ranked against each other, the holder
  MUST refuse to attest rather than choose one.
- **DA-10. Attestations reach the receiver.** Each holder sends its attestation with its
  commitment to every computing party. A computing party MUST NOT release a partial
  result unless it holds a valid attestation from every holder on the roster, each naming
  the same question digest. The party that sends the output to the receiver sends every
  attestation with it. Each holder sends only its own attestation. When an attestation is
  missing or fails, the party at fault in the record is the party that sent it, or that
  sent the message missing it, never the party the attestation names.
- The result MUST NOT be sent back to the holders when that would let one work out another's
  input. With two holders and a sum, it would.
- Assumptions (DA-6): the parties follow the protocol, and no two computing parties share
  what they hold. The registered version resists curious parties, not malicious ones. A
  version that resists malicious parties is future work with the engine's own computation
  library.

The receiver learns one number. Each holder learns nothing about the others. That is the
difference from `by-value`, where the receiver would see every statement.

## Proofs are in another layer

Showing part of a signed statement, and proving a query result without showing the
statements, are profiles of the authenticity layer, because what they change is how a
statement is tied to its source. They supply the `proved` assurance. A configuration that
uses them pairs `by-value` or `by-query` here with that authenticity profile.

## Open questions

- Private lookup, where even the index does not learn the question. Oblivious HTTP hides who
  is asking. Private information retrieval hides what is asked. Neither is drafted here.
- Whether `by-reference` needs a second profile for stores that are not Solid pods.
