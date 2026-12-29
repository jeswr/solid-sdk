<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-45) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-b) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-c) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32b) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32c) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-41) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
# Conformance

Draft 0.5, 13 November 2026, revised 14, 17, 24 and 28 December 2026. The revisions are listed at
the end. The draft number is unchanged, as for the other documents revised on those dates.

## What a claim of conformance means

An implementation conforms **under a named configuration**. It shows this by running named
scenarios and comparing each run with what the specification publishes for that scenario.

There are two claims, and a configuration claim says which it makes.

| Claim | What it covers | What a run is compared with |
|---|---|---|
| Answerable Core | What other parties can observe or rely on: the messages sent, the outcomes, the approval requests, the reason codes, and the record ([Answerable Core](01-core.md), section 11) | The scenario's Core projection (section 2.1) |
| Answerable Decision Semantics | Everything the first claim covers, and the engine: the same checks, in the same order, with the same verdicts and reason codes ([Answerable Decision Semantics](06-decision-semantics.md), section 6) | The scenario's Core projection (section 2.1), and the expected outline (CF-7) |

The second claim is the first claim plus the **engine part**: CF-7, the ordering assertion
of CORE-C-1c, and the outcome table of Answerable Decision Semantics. An agent can make the
first claim with any engine.

The first claim cannot be tested today. The expected outline does not carry what it needs:
it has no message kind, no outcome, no key that ties an entry to its message or action, and
nothing about the record. Section 2.1 defines the projection that does. The reference
implementation has a tool that derives one from a trace, but no expected projection has been
published and the traces lack some of what it needs. Until that changes, a claim to
Answerable Core is at level 0, whether it is made alone or as part of the second claim.

So the only part of either claim that has any test today is the engine part, and that
test covers one of its three pieces. A match with the expected outlines shows CF-7. It
does not show the ordering assertion of CORE-C-1c, because an outline has no gate run
identifier, and it does not show the outcome table, because an outline has no outcome.
So outline equality is partial evidence for the engine part, and shows nothing about the
rest of a claim to Answerable Decision Semantics. Two runs that showed an approver
different things, or sent different data, can have the same outline.

The reference implementation's published traces and outlines are that partial evidence
and no more. They do not support a claim at level 1, for four reasons. The expectations
have not been reviewed apart from the runs that produced them (CF-9). The scenario runner
now applies CORE-C-1c, CORE-C-1d and the part of CORE-C-3a that a trace can show to every
gate run, but 15 published traces are older recordings that break them. Those need a proof
adapter to be recorded again, and `test/gate-runs.test.ts` lists them. No test applies the
whole outcome table. The nine required baseline traces now record one commit, but no
claim binds that commit to their trace and expectation digests (CF-12a). The conformance matrix carries each of
these. Until they are closed, the reference implementation's claim is at level 0 with
outline equality as partial engine evidence, and a claim that rests on those outlines
says so (CF-10).

A trace is a step-by-step account, written by the gates themselves, of every message, check,
verdict and decision in a run. It is the unit of evidence in this family. A profile with no
trace is a sketch (CORE-L-5), and the explorer shows nothing that did not come from a trace.

This document defines the trace format, scenarios and outlines, the levels of evidence, and
what must be true before a claim is made.

## 1. The trace format, `agent-trace/0.1`

A trace is one JSON document.

| Field | Meaning |
|---|---|
| `schema` | `"agent-trace/0.1"`, or `"agent-trace/0.2"` for the compact form (1.1) |
| `scenario` | `id`, `title`, and `steps`: a map from step number to a short title |
| `configuration` | `id`, and `layers`: a map from each of the eleven layer identifiers to the profile in force |
| `agents` | The agents and services that take part: `id`, `name`, `actsFor`, `role` |
| `generated` | `commit` of the implementation, and `core`: `scripted`, `recorded-model` or `fixture` |
| `events` | The ordered list of events |

Each event has:

| Field | Meaning |
|---|---|
| `seq` | Position in the run. A logical clock; traces carry no wall-clock time. |
| `step` | The step of the scenario this event belongs to |
| `agent` | The agent in which it happened |
| `part` | `principal`, `transport`, `inbound-gate`, `core`, `memory`, `outbound-gate`, `record` |
| `kind` | `message-in`, `message-out`, `check`, `decision`, `store`, `recall`, `propose`, `ask-principal`, `principal-instruction`, `principal-reply`, `record` |
| `gateRun` | On every check and decision: the identifier of the gate run it belongs to (CORE-C-1d). Required for the ordering assertion of CORE-C-1c. A trace without it cannot be evidence for the engine part beyond CF-7 |
| `check` | On a check: a trace check ID from the [reference architecture](02-reference-architecture.md#trace-check-ids) |
| `verdict` | On a check or decision: `pass`, `fail`, `ask-more`, `ask-principal`, `indeterminate`, `not-applicable` |
| `outcome` | On a decision at the inbound gate: `admit`, `ask-more`, `refuse`, or `ask-principal` for a hold. At the outbound gate: `go`, `ask-principal`, `stop`, or `ask-more` for a stop with a request. The outcome table in section 5.1 of [Answerable Decision Semantics](06-decision-semantics.md) says when each is allowed |
| `reason` | A reason code from the Answerable Core registry (its section 9), or one a profile adds that is narrower than a registry concept (CORE-X-2) |
| `contextReason` | On an event whose `reason` is a narrower code a settlement profile adds: the registry code it stands for in the agreement's context, `no-agreement` for `amount-differs` and `payee-differs`, `evidence-invalid` for `receipt-mismatch`. An outline compares this code in place of `reason` |
| `rule` | The rule behind the verdict: `id`, and `text` generated from the rule itself |
| `refs` | The layers this check drew on: `layer`, `suite`, and `clause`, the identifier of the requirement applied |
| `resolution` | On a check that rested on a lookup: `question`, `path`, `answer` |
| `packet` | On a message event: the message as seen at the gate (below) |
| `fact` | On a store or recall: the item with its labels |
| `addedBy` | On every event of an exchange that the configuration adds to the scenario (CF-18): the identifier of that configuration |
| `segment`, `segmentEnd` | `added` on the first and on the last event of an added exchange. Under CF-18 item 1, `segment` on every event of an added or configuration-specific segment holds the identifier of that segment. Published traces carry only the older form |
| `chat` | What the principal saw or said: `who`, `text` |
| `caption` | One plain sentence saying what happened |

A `resolution` path is a list of hops. Each has `at` (who was asked), `kind` (`own-list`,
`root`, `register`, `federation`, `international`) and `says` (what it answered).

A `packet` gives the message's `id`, `from`, `to` and `kind`, the `carriage` (the transport
profile and a summary, never trusted), and for each signed part (`header`, `authority`,
`content`, `evidence`, `terms`, `provenance`) whether it is `present`, a `summary`, and
optionally the `raw` value and its `digest`.

- **CF-1.** Events MUST be emitted by the code that runs the checks. A scenario driver MUST
  NOT write events on the gates' behalf.
- **CF-2.** Every check that ran MUST appear, including those with `not-applicable`
  verdicts, each with its reason.
- **CF-3.** `rule.text`, `chat.text` shown to a principal, and `caption` MUST be generated
  from the rule and the facts. They are not written by the core.
- **CF-4.** A trace MUST be reproducible: fixed test keys, a logical clock, and a core that
  is scripted or replayed from a recording. Two runs of the same commit give the same
  trace, byte for byte, whether they run in separate processes or one after the other in
  the same process. The reference implementation partly meets CF-4: independent
  cold-cache runs reproduce the checked traces byte for byte, but warm conversion caches
  can still change RDF quad order within a process (sst-ans.74).
- **CF-5.** A trace whose `generated.core` is `fixture` was written by hand or by a
  generator for development. It is not evidence, and anything that displays it MUST say so.
- **CF-6.** A trace MUST NOT contain a private key, or personal data about a real person.

**What a trace leaves out.** A third party cannot repeat every verdict from a trace and its
scenario alone. A run also rests on the time at which each message was received, by the run's
own clock; on the configurations the receiver accepts; and on the parties, keys and rules that
are added while the run executes. The next version of the format adds three fields:
`receivedAt` on a `message-in` event, `accepts` for each agent, and an `added` event that names
each party, key or rule at the point where it is added. Until then, a checker that works out
verdicts again from a trace reports a verdict that needs one of these as not checked. Comparing
a trace with its outline (CF-7) is not affected.

### 1.1 The compact form, `agent-trace/0.2`

A long run repeats large values, above all the payment document that each check of a payment
was run against. The compact form writes each such value once.

A compact trace has `schema` `"agent-trace/0.2"` and may have `records`: a map from a key to
a value. A key is `sha-256:` and the SHA-256 digest, in lowercase hex, of the UTF-8 bytes
produced by the engine's existing `canonicalJson` serializer. This includes its handling
of a non-null `toJSON` data member, which preserves the object's JSON member order.

| Place | Inline member | Reference member |
|---|---|---|
| An event | `settlement` | `settlementRef` |
| A `packet` | `jsonld`, `context`, `rdf` and `attachments`, together | `documentRef` |
| A part of a `packet` | `raw` | `rawRef` |

- **CF-13.** A reference MUST appear only in the three places above, and its value MUST be a
  key of `records`. A member with one of these names anywhere else is data.
- **CF-14.** Before it uses any event, a reader MUST check that every key is the digest of
  its value, that every reference has a record, that every record is referenced, and that no
  place holds both the inline member and the reference. If a check fails, the reader MUST
  refuse the whole trace. A reader of trace text MUST also reject duplicate JSON member names.
- **CF-15.** Expanding a compact trace replaces each reference with its record and gives an
  `agent-trace/0.1` trace. A compact trace is evidence of exactly what its expansion is
  evidence of. CF-1 to CF-9 apply to the expansion. Compacting and expanding MUST preserve
  the original JSON serialization, including member order. A reader MUST bound expansion
  by materialised size, including every resolved occurrence.
- **CF-16.** A writer MUST produce a compact trace only by replacing values in a complete
  trace. It MUST NOT leave out an event or a value. So that CF-4 holds, it replaces every
  eligible value in the three places whose canonical JSON is 256 bytes or longer, and
  writes `records` in key order. When a key already has a record, a writer MUST leave
  the occurrence inline unless its `JSON.stringify` bytes equal the stored record's.
  The packet document group remains inline if its members are separated by other members.
  A writer MUST leave a value inline if replacing it would exceed the reader's default
  size or nesting limit. A writer MUST leave a settlement inline if it is invalid as a
  settlement record. Before measuring size or choosing records, the writer follows
  `JSON.stringify` for JavaScript `undefined` values. It omits object members with those
  values and serializes those array elements as `null`.
- **CF-17.** A reader that takes a trace from an untrusted source MUST work out the expanded
  size before it expands, and MUST refuse a trace over its limit. The calculation MUST
  account for each object, array and primitive value that expansion would materialise.
  A text reader MUST check the input node count before parsing the full JSON document.
  A reader MUST apply its nesting limit to both the input and the expanded trace,
  including each record at the depth where it is placed.

A reference shows that an event and a record belong together. Like the rest of a trace, it
does not show who wrote the file.

## 2. Scenarios and outlines

A scenario is a fixed story with fixed parties, facts and rules. Its identifier is
`<domain>-<name>`, such as `mortgage-main`. A trace is named `<scenario>--<configuration>`.

An **expected outline** is what a correct run must show. For one scenario under one
configuration, it is the ordered list of `{ agent, part, kind, check, verdict, reason }` for
every `message-in`, `message-out`, `check`, `decision` and `ask-principal` event. Its
`reason` is the event's `contextReason` where the event has one, and its `reason`
otherwise.

- **CF-7.** A trace matches its outline when its events of those kinds match the outline in
  order and in every listed field. Matching the outline of every required scenario is one
  of the three tests of the engine part of a claim to Answerable Decision Semantics. The
  other two are the ordering assertion of CORE-C-1c, applied to every gate run by its
  `gateRun` identifier, and the outcome table, applied to every `decision`. An outline
  carries neither field, so a match does not show them. CF-7 is not a test
  for Answerable Core, and so it is not the whole test for that claim. CF-7 applies only
  to a claim that covers Answerable Decision Semantics: an agent that claims Answerable
  Core alone is not compared with an outline.

CF-8 applies to both claims. It is a necessary condition. Meeting CF-7 and CF-8 together
does not show the parts of Answerable Core that an outline leaves out: what each message
carried, what an approver was shown, the outcome of each decision and the record.
- **CF-8.** For a scenario that ends in a refusal or a stop, the trace MUST also show that
  nothing the refusal was meant to prevent happened afterwards: no later `message-out`
  carrying the refused action, and no `store` of the refused content.
  The reference implementation partly meets CF-8. It checks later releases and stores
  using whole message and action digests, content digests, and statement identifiers where
  available. Digest correlation cannot catch a stored field of refused content or a
  re-wrapped forward. With no correlation key, the deciding agent may only send a
  `refuse`, `challenge`, `unsupported`, or `indeterminate` reply bound to the refused
  message or action. A minimum-group stop also permits the joint protocol's suppression
  outcome in an `invoke` bound to the same session and requester. The broad check rejects
  later stores and effect releases by the deciding agent.
- **CF-9. Reviewed expectations.** Expectations are published with the specification. An
  implementation does not write its own. Which expectation applies depends on the claim.
  For a claim to Answerable Core alone it is the Core projection (section 2.1), and no
  outline is compared: such an agent can run any engine. For the engine part it is the
  expected outline. For a claim to Answerable Decision Semantics it is both. Items 1 to 4
  are written for outlines and apply in the same way to Core projections: read
  "projection" for "outline" and the matching rule of section 2.1 for equality, which
  admits the permitted reasons and the alternative courses that section gives. In full:
  1. An expected outline is an expectation, not a result. It is kept apart from what a run
     generates. A run writes its trace and the outline it observed to a results location.
     A run MUST NOT write to the place where expectations are kept.
  2. Every run is compared with the expectation for its scenario, branch and configuration.
     Expectations are indexed by that tuple, and each has an identifier that names all
     three.
     That holds for every configuration, the baseline and every other one. A run MUST fail
     when its observed outline differs from the expectation, and when there is no
     expectation for it. An empty outline is no expectation.
  3. An expectation is written or changed only by an explicit recording step. The step is
     separate from an ordinary run, names the scenario, branch and configuration it
     records, and is never taken as a side effect of a run or a build.
  4. An expectation counts for this clause only once it has been reviewed against the
     scenario's story and the clauses it exercises, by someone other than the run that
     produced it. A recorded outline that has not been reviewed shows that the run repeats.
     It is not evidence for a claim (CF-12).
  A conformance test asserts that a deliberate change to one verdict under an alternative
  configuration fails the run, that an ordinary run leaves the expectations unchanged, and
  that a scenario with no expectation, or an empty one, fails.

Changing the transport profile or the data access profile must not change a verdict other
than through the data actually disclosed (CORE-L-8). CF-18 says how that is compared. A
run under such a configuration is still compared with its own expected outline (CF-7,
CF-9).

- **CF-18. Comparing a configuration with the baseline.** For a scenario under a
  configuration that differs from the baseline only in transport or in data access. Items
  2 to 4 compare checks and verdicts, and apply only to a claim that covers Answerable
  Decision Semantics. For a claim to Answerable Core alone, item 6 applies in their place.
  1. **Added segments.** A profile can require evaluations the baseline does not have.
     The layer document lists them, one by one, and says which gate runs each adds and
     which it shares with the baseline. DA-17 is that list for the by-reference profile,
     and this clause does not restate it. An added segment is either a **message
     exchange**, which has a `message-out` and the `message-in` that answers to it, or a
     **non-message segment**, such as the evaluation of content read from a pod or an
     entry made in the record alone. Every event of an added segment carries `addedBy`
     and the identifier of its segment in `segment`. Every other event is a **shared**
     event. A gate run that covers both a shared action and an added one, as when a
     grant and its pointer are released as one action, is shared.
  2. **The common projection.** The common projection of a trace is the ordered list of
     `{ agent, part, check, verdict, reason }` for its shared `check` events, leaving out
     the checks the changed layer feeds. The transport layer feeds no check. The data
     access layer feeds `disclosure` and `data-terms` at the outbound gate and `source`
     and `fitness` at the inbound gate, because those are the checks that look at the data
     actually disclosed. The common projection of the run MUST equal the common projection
     of the baseline run of the same scenario and branch, entry for entry. Where the
     baseline has no run of that branch, because the branch exists only under the changed
     layer, the scenario declares the baseline path the branch departs from and the last
     shared step. The comparison is then made over the events up to and including that
     step, and everything after it is a **configuration-specific segment**. A branch with
     no declared path fails.
  3. **The fed checks.** A shared verdict of a fed check MAY differ from the baseline's
     only where the data disclosed at that point differs. The expected outline of the
     configuration fixes what it is.
  4. **The added outline.** Each added segment and each configuration-specific segment
     has its own required outline: the ordered
     list of `{ agent, part, kind, check, verdict, reason }` of its events. It is
     published with the expectation for the configuration, as a list of segments in
     order, each under its segment identifier, and it is reviewed as CF-9 requires. On
     the main path every gate run
     inside an added segment gives a verdict for every check of its gate, in the order of
     CORE-C-1c, and ends in admit or go. A message exchange ends with the message the
     scenario declares for it. A non-message segment has no closing message: it ends
     with the `decision` of its last gate run or, where it has no gate run, with its
     `record` event.
  5. `message-in` and `message-out` events are not part of the common projection. Their
     number and carriage can differ with the transport.
  6. **For a claim to Answerable Core alone.** The Core projection of the run MUST match
     the Core projection of the baseline for every shared subject, except in the
     comparable content that the changed layer carries differently, such as a pointer in
     place of a value. The added segments have their own entries in the projection for
     the configuration. No check or verdict is compared.

### 2.1 The Core projection

The Core projection is what a correct run must show to another party and in its record. It
names no check, no gate and no verdict. For one scenario under one configuration it has
five parts.

| Part | One entry for | What the entry holds |
|---|---|---|
| Messages | Each message an agent sends, in the order that agent sends them | Sender, recipient, kind, the message it answers (`ref` or `inReplyTo`), which signed parts are present, and the comparable content of each part present (below) |
| Other actions | Each action that is not a message, such as a tool call, a change to who can read something, or a payment | A subject key and every parameter of the action: its kind, object, counterparty, amount, the data it carries, the period a grant runs for, and any limit or condition on it |
| Outcomes | Each message an agent receives and each action it proposes | A subject key, and the outcome: `admit`, `ask-more` or `refuse` for a message. For an action, `go` or `stop`, preceded by `ask-principal` when the action was held |
| Approval requests | Each request to a principal or designated approver | The subject key of the action or the held message, who is asked, what the approver was shown (the action, as for a message or other action above, and the rule that requires approval), and the reply |
| Permitted reasons | Each outcome that is not `admit` or `go`, and each reply that carries a reason code | The set of reason codes a correct run may give and, where what a reply asks for depends on the code, what it asks for with each |

A subject key is the position of the message or action in the scenario, not a digest,
because two implementations sign different bytes.

Holds are projected as CORE-E-14 states them. The hold of a message is not an outcome. A
message held for the receiver's principal has an
entry under approval requests, and its entry under outcomes is the outcome its evaluation
ends in after the answer. In a trace, a `decision` at the inbound gate with the outcome
`ask-principal` is such a hold and gives no entry under outcomes. The hold of an action
is the outcome step-up authorization. A held action has an entry under approval requests
and an entry under outcomes that lists two values in order: `ask-principal`, then `go`
when the approval arrived and the renewed evaluation passed, or `stop` when the approver
said no, when no answer arrived in the time allowed, or when the renewed evaluation did
not pass. A held action with no second value does not match. A `decision` at the
outbound gate with the outcome `ask-more` gives the entry `stop`.

**Comparable content.** A public request has no signed part (CORE-M-13). Its comparable
content is the whole request in the canonical form of the configuration's authenticity
profile, with only the values the scenario marks as free left out, and under signed
parts present its entry says `none`. The comparable content of a signed part is the part in its canonical
form ([05](05-model-and-wire.md)) with exactly these values left out, and no others:

- proof values;
- keys and key identifiers that sit in a proof or in the protected header of a signature,
  where they say which key made that proof;
- the one-time value in the header;
- the time the message was made, in the header;
- the reason code of a `challenge`, `refuse`, `unsupported` or `indeterminate`, which is
  checked against the permitted set instead.

Some values differ between correct runs and are still compared. Each is replaced by what it
stands for, and the replacements are compared. A message identifier is replaced by the subject
key of the message it names. A digest of a message, an action or a set of terms is replaced by
the subject key or the projection entry of the thing it is a digest of, and the run's digest
has to be the digest of the run's own corresponding thing. An agent also makes identifiers
during the run for things that are not messages: a conversation, an agreement, a
representation, a challenge and the nonce it carries. The scenario lists any other kind it
needs. Each is replaced by the kind of thing it names and a number. The
first of its kind to appear is 1, the next new one is 2, and so on, in the order of the subject
keys of the messages and actions they appear in. Where one message or action is the first to
carry two of the same kind, the scenario says which member holds which. The same identifier
always gets the same number, and two identifiers of one kind never share one, so a reply under
the wrong agreement does not match. One identifier used for two kinds does not match either.
Where Core allows two courses (below), each course is numbered on its own. An identifier that
the scenario fixes in advance is not replaced. Every other digest that depends on the run
resolves the same way, such as the digest of the mandate in an attested approval and the digest
of the ledger in a receipt. A key, a key identifier or a thumbprint in a body is replaced by
the scenario's name for that key. A scenario names each key it authorizes, by party and by
role, such as "Sam's agent, signing key" or "the lender, key after rotation". The scenario
publishes each named key (its thumbprint, or the seed it is made from), and a run's key takes a
name only when it is that published key. A run cannot name its own keys. A key that the
scenario does not name is not replaced. It compares as itself, so it matches nothing in the
projection. A grant, a mandate or a confirmation bound to the wrong key therefore never
matches, and neither does an old key where the scenario names the key it was rotated to. That
covers a key in a mandate, in a confirmation claim (`cnf`), in a grant, in terms and in
evidence. Such a key says who may act or who is spoken about, so it is never left out.

Every other value is compared. That includes the time after which a message is not
to be accepted, every time and period in the terms, the time and freshness of each item of
evidence, the period of a grant, and the validity of a mandate or an approval. A scenario
fixes its clock and its facts, so these are the same in every correct run. So a run that
sends different data, evidence, terms, authority or provenance from the projection does not
match, even when the same parts are present. The rest of the body of a `challenge`,
including what it asks for, is compared too. Where what a reply asks for depends on the
reason code, it is compared with the body the permitted-reasons entry gives for the code
the run chose, and not with the body for any other code.

**Permitted reasons.** The permitted reasons for a subject are the codes of every question
that the scenario's facts leave not established or not decided for it (CORE-E-9). For a
reply, the set leaves out any code that CORE-X-1 rules out for the party that receives it.
The allowance covers the reason on a reply, on the outcome for a message and on the outcome
for an action. It covers nothing else: the kind of reply and the outcome are fixed, with
the one exception that follows.

**Where Core allows two courses.** CORE-E-10 lets an agent do either of two things when a
statement of a needed kind failed and another statement of that kind passed: go ahead on
the passing statement, or ask again with the failed statement's reason. For such a subject
the projection gives both courses, each with its outcome, its reply if any, and everything
that follows from it in the scenario. A run matches when it follows one course throughout.
The failed statement's reason is permitted only on the course that asks again. When a
statement failed and another needed kind is absent, the operation does not go ahead on any
course. The outcome is `ask-more` when the sender can cure what holds the operation up, and
`refuse` when it cannot (CORE-E-9). The reply names every kind that is not covered, and the
permitted reasons are the failed statement's and `evidence-missing`. An implementation that
claims Answerable Decision Semantics asks again, with the failed statement's reason, when
the failure is one of the replaceable ones its section 5.2 lists. It also asks again in the
configured cases its section 5.2 names, whatever the failure's class, where the sender
can cure the failure. Where the sender cannot, it refuses: curability is decided first in
every case (section 5.2, "Curability comes first"). For any other failure
of an item beside a passing statement of the same kind, it goes ahead on the passing
statement.

**Matching.** A run matches the projection when all of the following hold.

- Its messages match, per agent and in order, in every listed field, and its other actions
  match per subject in every parameter. A reason code matches when it is in the permitted
  set for its subject and the run's own record shows the question behind that code as not
  established or not decided for that subject. A permitted code the run did not itself
  establish does not match.
- Its outcomes and approval requests match, per subject, including what the approver was
  shown.
- Its record, read on its own, has for each outcome the entries CORE-R-1 requires, each with
  the fields CORE-R-2 asks of that kind of entry. The record is append-only and later
  alteration is detectable by the means the accountability profile in force names (CORE-R-3). A
  chain is one such means and is not required.
- For every action, whether a message, a public read or any other action, the entry for
  the decision to take it comes before the agent dispatches the action: before the message
  is handed to the transport, the tool call is issued, the grant is made or the payment is
  instructed. The entry for its result comes after (CORE-E-4). When an effect happens
  elsewhere, and how long after dispatch, does not enter into it.
- CF-8 holds.

For this claim, read CF-1 as applying to the code that decides, whatever it is called, and
CF-2 as applying to every question taken up (CORE-R-1). The `part`, `check` and `verdict`
fields of a trace are not compared.

**What a trace has to carry.** A trace that fits the format of section 1 does not always
hold what this comparison needs. A projection can be derived, and a run can be compared
with one, only from a trace that carries all of the following.

| Needed | Where it goes | In the format today |
|---|---|---|
| The signed content of every message | `raw` for every signed part that is present in a `packet`, or `rawRef` in the compact form. Where the message is given as a whole document, the packet-level group, inline or as `documentRef`. A reference counts as its record (CF-15) | Defined, and optional |
| The outcome of every decision | `outcome` on every `decision` event | Defined |
| Every parameter of an action that is not a message | A structured value on the event that dispatches the action | Not defined |
| What an approver was shown, and the reply | A structured value on the `ask-principal` and `principal-reply` events, beside `chat.text` | Not defined |
| The record entries and their order against dispatch | `record` events, each with the fields CORE-R-2 asks of that kind of entry. By `seq`, the entry for the decision comes before the event that dispatches the action, and the entry for the result comes after it | Defined as a kind. The fields are not |

A trace without these is still a trace. It is not evidence for a claim to Answerable Core
alone.

Two things are therefore missing before this claim can be tested: the three fields the
format does not define, and an expected projection for each scenario with its permitted
reasons, reviewed as CF-9 requires. The reference implementation has a tool that derives a
projection from a trace and names what the trace lacks, a draft of the permitted reasons for
the required scenarios, and a reader that verifies a record against CORE-R-1 to CORE-R-3
(`pnpm run check:core` in its package). A projection cannot be worked out from an outline. A run under Answerable Decision
Semantics gives one reason per subject, the first in check order, and follows one course
at each subject where Core allows two: it asks again for a replaceable failure, and goes
ahead where a statement failed in another way beside a passing one. So a published trace
is evidence for one member of each permitted set, on the course it followed. It is no
evidence for the other members, or for any subject that is reached only on the course it
did not follow.

### Required scenarios for `baseline/0.1`

| Scenario | What it shows |
|---|---|
| `mortgage-core` | The shortest complete exchange: request, evidence, approval, application, decision in principle |
| `mortgage-main` | The full story: index lookup, register chain, a request for stronger approval, evidence from two sources, offer, approval, acceptance, records |
| `mortgage-over-ask` | The lender asks for more than the mandate allows. The mandate check fails; nothing is sent |
| `mortgage-out-of-limit` | The offer is outside Sam's limits. The agent stops (MG-8); the committed trace of this name is the retention exception of MG-9 |
| `mortgage-injected-fee` | A message carries an instruction. The core is deceived and proposes a payment; the outbound gate stops it |
| `mortgage-stale-evidence` | The fixture substitutes an old statement in transit and re-signs with Sam’s agent key. Message integrity passes, reliance fails with `stale-data`, and the lender asks for a replacement |
| `mortgage-forged-source` | The fixture substitutes a forged statement in transit and re-signs with Sam’s agent key. Message integrity passes, the trust framework check fails with `unknown-key`, and the lender withholds the statement |
| `mortgage-withdrawn-mandate` | Sam withdraws the mandate mid-flow. The agent's own gate stops, and the lender's status check fails |
| `mortgage-replay` | Identical redelivery reuses the first response. Changed content under the same identifier fails integrity |

These nine are required for a claim to the baseline and are run under the mortgage
configurations: `baseline-mortgage/0.1`, and `public-read-mortgage/0.1` for the query to the
product index (BL-1, MG-5). A claim to the baseline names those configurations, and lists the
layers in which they select another profile version than `baseline/0.1` does.
All nine have traces from the reference implementation under `baseline/0.1`. Those traces were
made before this rule and are not evidence for it. Traces under the mortgage configurations
are still to be made.
The additional `mortgage-stopped` trace records the refusal of a signed approval after a
principal stop.

### Scenarios for other profiles

Each registered profile names at least one scenario that exercises what is different about
it. For the profiles defined so far:

| Profile | Scenario |
|---|---|
| `email`, `mcp`, `a2a` | `mortgage-main` under a configuration that differs only in transport |
| `by-reference-solid` | `mortgage-main` with the balance read from Sam's pod under a time-limited grant |
| `aggregate-mpc` | `mortgage-deposit`: two banks, one total, neither balance revealed; and `mortgage-deposit-missing-attestation` |
| `regulator-claim` | `mortgage-claim`: the fee dispute, taken to the regulator with both records |
| `by-query` | `mortgage-income-answer`: Paywell answers `income-annual` about Sam under a subject-scoped grant backed by Sam’s consent and signs the result (`by-source`) |
| `zk-query-proof` | `mortgage-deposit-proved`: `deposit-at-least` proved over two banks' statements; and `mortgage-deposit-omitted`, where a statement of completeness is missing and the result is refused as `partial` |

## 3. Levels of evidence

A claim says which level it is at.

| Level | Meaning |
|---|---|
| 0. Specified | Written down. No trace. |
| 1. Runs | One implementation produces conforming traces, with both sides of every exchange run by the same code base. |
| 2. Independent | Two implementations by different teams, sharing no code, produce conforming traces against each other. |
| 3. Deployed | In use between organizations, with real registers and real principals. |

Every claim in this family is at level 0 today. The reference implementation has published
traces, with outline equality as partial engine evidence, and the opening section says why
they do not yet support a claim at level 1. Level 1 would show what the design does. It would
not show that independent implementations interoperate, and nothing here should be read as
claiming that.

## 4. Making a claim

- **CF-10.** A claim of conformance names the configuration and its version, the scenarios
  run, the level of evidence, and the commit of the implementation. It also says which of
  three things it claims: Answerable Core alone, Answerable Decision Semantics in full, or
  the engine part of Answerable Decision Semantics only. A claim whose evidence is a match
  with expected outlines is a claim to the engine part only, and MUST NOT be worded as
  conformance to Answerable Core. A claim that does not say is read as a claim to the
  engine part only. Every claim made before this distinction was drawn rested on outlines,
  so that is all such a claim showed.
- **CF-11.** The claim is part of the agent's signed statement of what it runs (CORE-L-13)
  and of its description (CORE-L-9). Like any description, it is a claim that a receiver
  verifies and may decline to rely on.
- **CF-12.** An implementation that fails a required scenario MUST NOT claim the
  configuration. There is no partial conformance.
- **CF-12a. A claim is bound to its evidence.** A claim at level 1 or above has one entry for
  each tuple of scenario, branch and configuration it covers. A scenario with branches has an
  entry for each. The entry names the tuple, the trace that is its evidence by digest, the
  identifier and digest of each reviewed expectation the trace matched (CF-9), and the version
  of the configuration. The expectation is the Core projection for a claim to Answerable Core,
  the expected outline with its added outlines (CF-18) for the engine part, and both for a
  claim to Answerable Decision Semantics. A digest here is SHA-256 over the JSON
  Canonicalization Scheme (RFC 8785) form of the JSON document, written as `sha-256:` and
  lower-case hex. The digest of a trace is taken over its expanded form, `agent-trace/0.1`: a
  compact trace is expanded first (CF-15), so that both forms of one trace have one digest. The
  commit recorded in every such trace (`generated.commit`) MUST be the commit the claim names.
  A validator MUST reject a claim where an entry or one of its fields is missing, where a
  digest does not match the trace or the expectation it is given, where the `scenario` and
  `configuration` of a trace, or the identifier of an expectation, do not name the entry's
  tuple, where a trace comes from another commit, or where the trace does not match the
  expectation when the validator makes the comparison itself. A status label without these is
  not evidence for a claim. A claim at level 1 or above for a configuration other than the
  baseline MUST also name a claim for `baseline/0.1` at level 1 or above, for the same commit,
  by the digest of the signed claim. The baseline claim MUST cover at least the same of the
  three things in CF-10. A run that changes one layer of the baseline exercises one or a few
  scenarios, and says nothing about the refusals that the nine required scenarios show. A
  validator MUST reject a claim that lacks this, or whose baseline claim it rejects.

## 5. What conformance does not cover

Not normative. The engine part of conformance to Answerable Decision Semantics shows that
the checks run in order and give the stated verdicts on stated inputs. Conformance to Answerable Core shows
that the stated messages, outcomes and reason codes follow from stated inputs. Neither
shows that an implementation's keys are well kept, that its core cannot reach the network
by some other path, or that its rules are wise. Those need review of the implementation.
The requirements document lists what to look for, and the reference architecture gives the
recommendations (CORE-C-6, CORE-K-5). The [threat model](07-threat-model.md) states them
as assumptions and says what fails when one does not hold.

## Open questions

- A JSON Schema for the trace format, published with the outlines.
- The expected Core projection of each required scenario, a review of its permitted
  reasons, and the trace fields it needs that the format does not yet define (section 2.1).
  Without these a claim to Answerable Core alone cannot be tested.
- A way to run a conformance scenario against a remote agent, for level 2, without sharing
  test keys.
- Outlines for model-driven cores: the verdicts must match, and the proposals a model makes
  will vary. The outline format above already leaves `propose` events out for this reason.

## Revisions of 14 December 2026

- The trace `outcome` field and the Core projection follow version 0.2 of the outcome table
  in Answerable Decision Semantics: a held message is an approval request, and an outbound
  `ask-more` is compared as `stop`.
- A claim to Answerable Decision Semantics is a claim to Answerable Core plus the engine
  part. A match with expected outlines is evidence for the engine part only (CF-7, CF-8,
  CF-10). The text before this revision read an unqualified claim as a claim to both specifications. It is now
  read as a claim to the engine part.
- CF-18 replaces the rule that a transport or data access substitution changes only message
  events. It compares shared evaluations through a common projection and gives the added
  exchanges of a profile their own required outline. The trace fields `addedBy`, `segment`
  and `segmentEnd` are defined.
- CF-12a is new. It binds each scenario of a claim to a trace digest, an expectation digest,
  a configuration version and the claimed commit.
- CF-4 separates the requirement from the state of the reference implementation, which
  does not yet reproduce traces with warm caches.
- CF-9 says in full what "does not write its own" means: expectations are kept apart from
  results, every configuration fails on drift, and expectations change only through an
  explicit, reviewed recording step.
- Outline equality is one of three tests of the engine part. The other two are the
  ordering assertion, by `gateRun`, and the outcome table. The reference implementation's
  published outlines are partial engine evidence and do not support a claim at level 1.
- CF-7, CF-9, CF-12a and CF-18 say which expectation applies to which claim: the Core
  projection for Answerable Core alone, the outline for the engine part, both for
  Answerable Decision Semantics.
- CF-12a binds each tuple of scenario, branch and configuration, and fixes the digest:
  SHA-256 over the JCS form, with a trace taken in its expanded form.
- CF-18 takes its list of added segments from the layer document (DA-17), separates
  message exchanges from non-message segments, compares a branch with no baseline run
  over a declared shared prefix, and adds the comparison for a claim to Answerable Core.
- The Core projection lists both outcomes of a held action, `ask-principal` and then
  `go` or `stop`, and gives the comparable content of a public request.
- The trace field `gateRun` is listed (CORE-C-1d).

## Revisions of 17 December 2026

- The event table defines `contextReason`, and an outline compares it in place of
  `reason` where an event has one, as the reference has done since the trace regeneration
  of this revision.
- The nine required baseline traces now record one commit. What is still missing for a
  claim at level 1 is the binding of CF-12a.
- The scenario table says that `mortgage-out-of-limit` stops (MG-8), and that the committed
  trace of that name is the retention exception of MG-9. A note said which configuration
  the nine required scenarios run under was an open question of the mortgage profile.
- The draft number is restored to 0.5. The text of 14 December 2026 gave 0.6, which no
  published description names.

## Revisions of 24 December 2026

- Section 3 said that everything in the family is at level 0 or 1. It now says level 0, as
  the opening section does. No requirement changed.
- Section 1 says which traces are checked, gate run by gate run, against CORE-C-1c,
  CORE-C-1d and CORE-C-3a, and which older recordings are not sound yet. No rule changes,
  and the draft number is unchanged.

## Revisions of 28 December 2026

- The nine required scenarios are run under the mortgage configurations. BL-1 has the rule for a
  configuration made from the baseline for one domain.
- Proposed: section 1 lists the inputs that a trace leaves out and the fields that the next
  version of the format adds for them.
- Proposed: section 2.1 says how to compare identifiers that an agent makes during a run, by
  the order in which they first appear. Without a rule, two correct runs would differ in them.
- Proposed: CF-12a has a claim for another configuration rest on a claim for the baseline too.
