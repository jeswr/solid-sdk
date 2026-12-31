<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-45) -->
# Answerable Decision Semantics

Draft 0.1, 2 December 2026, revised 14, 17, 24, 28, 29 and 30 December 2026. Optional. Normative for an
implementation that claims it. The revisions are listed at the end.

[Answerable Core](01-core.md) says what an agent must establish before it admits content or
acts, and what its record must show. It does not say how. This document defines one standard
way: a decision engine with ten checks, and an eleventh from version 0.2 of the list of checks,
a fixed order, a fixed set of verdicts, and rules for turning verdicts into outcomes. It stands to Answerable Core as the ODRL Formal
Semantics stands to the ODRL Information Model. One says what a policy means. The other
defines an evaluator.

## 1. Scope

This document defines an engine that could run inside an agent. It covers the verdicts a
check can give, how verdicts combine into an outcome, the five numbered inbound checks and
`conversation`, the five outbound checks, the order they run in, and what each check must do.

It does not say where the engine runs, what surrounds it, or how the rest of the agent is
built. The [reference architecture](02-reference-architecture.md) describes one way to build
an agent around this engine. It is not normative.

## 2. How this document relates to Answerable Core

An agent can conform to Answerable Core with any engine. Answerable Core judges an agent on
the messages it sends and accepts, on its refusals and their reason codes, and on its record.
It does not look inside.

Conforming to this document is one way to meet the obligations in section 5 of Answerable
Core. It is the way the reference implementation takes, and the only way that is tested
today. Each of those obligations is carried by one or more checks (section 4). Running the
checks is not by itself evidence that the obligations are met: section 6 says what a claim
to this document needs.

An implementation that does not claim this document owes nothing here. The requirement
identifiers below keep the `CORE-` prefix they had when this text was part of Answerable
Core, because traces and conformance files cite them. The prefix does not make them
requirements of Answerable Core.

This document uses the terms of Answerable Core, its message parts (section 4), its rules on
status and freshness (section 5.4), its record (section 7) and its reason codes (section 9).

## 3. The evaluation model

**Engine.** The code that runs the checks.

**Gate.** The engine at one of its two points of use. The **inbound gate** evaluates a
message that has arrived. The **outbound gate** evaluates an action that has been proposed.

**Core.** The part of the agent that plans and proposes, as in section 1 of Answerable Core.
The engine treats it as a black box.

**Evaluation.** One run of the checks at one gate on one subject.

An evaluation takes these inputs.

| Input | What it is |
|---|---|
| Subject | A received message with its signed parts, or a proposed action as it would be carried out |
| Policies | The mandate, the principal's own rules, agreements with other parties, and the domain profile in force |
| Trust state | The principal's own list, the roots they accept, and lookup answers that have not expired |
| Agent state | The current time, what is already admitted, the identifiers already seen, and the counts that limits are measured against |
| Configuration | One profile for each layer, which supplies the mechanism each check uses |

An evaluation gives these results.

| Result | What it is |
|---|---|
| Verdicts | One or more per check (CORE-C-1b), in the order the checks ran, each with a reason code and the rule that decided it (CORE-C-5) |
| Outcome | One per evaluation, worked out from the verdicts (CORE-C-2, CORE-C-3), or a hold while a person decides (CORE-C-7) |
| Record entries | One per verdict and one for the outcome, as Answerable Core requires (CORE-R-1, CORE-R-2) |

The results depend on the inputs and on nothing else. That is what lets a third party, given
the same rules and inputs, reach the same verdicts (CORE-R-5), and what lets a trace be
compared with an expected outline (section 6).

## 4. How the checks carry the obligations of Answerable Core

Not normative. The table shows which checks and clauses of this document carry each
obligation in section 5 of Answerable Core.

| Obligation in Answerable Core | Carried here by |
|---|---|
| CORE-E-1. What is established before content is admitted | The five inbound checks: CORE-IN-1 to CORE-IN-15 |
| CORE-E-1a. Public requests | CORE-IN-1, CORE-IN-9 |
| CORE-E-2. Content that is not admitted has no effect, and the one exception | CORE-IN-3, CORE-IN-16, CORE-IN-17, CORE-IN-20, and RL-8 in the reliance document |
| CORE-E-3. Data that arrives without terms | CORE-IN-11 |
| CORE-E-10. Every kind of claim an operation needs is covered | CORE-IN-21 |
| CORE-E-12. Bounds on what is read | CORE-IN-18 |
| CORE-E-4. What is established before an action is taken | The five outbound checks: CORE-OUT-2 to CORE-OUT-5, CORE-OUT-9 |
| CORE-E-13. How a grant is read | CORE-OUT-2a, CORE-OUT-14 |
| CORE-E-11. Limits and the principal's stop | CORE-OUT-6, CORE-OUT-10 |
| CORE-E-5. Every action, whatever proposed it, and the public read | CORE-OUT-1, CORE-OUT-2, CORE-OUT-12, CORE-OUT-13, CORE-IN-9 |
| CORE-E-6. What an outgoing message carries | CORE-OUT-5, CORE-OUT-11, the accountability check |
| CORE-E-7. Approval of an exact action | CORE-OUT-6, CORE-OUT-7, CORE-OUT-8 |
| CORE-E-8. A question that is not decided | CORE-C-2, CORE-C-3, CORE-C-4 |
| CORE-E-14. Holds | CORE-C-7, CORE-IN-19, CORE-IN-22, CORE-OUT-7, CORE-OUT-15 |
| CORE-E-9. What the other party is told | CORE-C-5, CORE-IN-3, CORE-IN-8, CORE-IN-20, CORE-IN-21 |

The verdicts map to the three results Answerable Core distinguishes (its section 5.3).

| Verdict here | Result in Answerable Core |
|---|---|
| `pass` | Established |
| `not-applicable` | The question does not arise, and the agent has established that |
| `fail` | Not established |
| `ask-more`, `ask-principal` | Not established yet. The sender, or an approver, can supply what is missing |
| `indeterminate` | Not decided |

## 5. The checks

**Inbound checks** govern admission of messages. **Outbound checks** govern proposed actions.

### 5.1 Verdicts and outcomes

Each verdict a check gives is one of the following. A check can give more than one verdict
in an evaluation (CORE-C-1b), and each is recorded as its own entry.

| Verdict | Meaning |
|---|---|
| `pass` | The check's question is answered yes, with support |
| `fail` | The question is answered no |
| `ask-more` | The question could be answered yes if another party supplied something more. Inbound, that party is the sender. Outbound, the verdict is given only by the support part of the mandate check (CORE-OUT-15) |
| `ask-principal` | The agent's own principal, or a designated approver, can decide. Outbound, the action is allowed only with step-up authorization (CORE-OUT-7, and CORE-OUT-15 for a claim a person may choose to rely on). Inbound, the verdict is given only where CORE-IN-19 or CORE-IN-22 lets the gate hold the message |
| `indeterminate` | The question could not be decided: a term was not understood, a lookup failed, a required fact was missing |
| `not-applicable` | The question does not arise for this message or action, and the check says why |

The verdicts are the concept scheme `https://answerableagents.org/ns/verdicts`. Each is
`skos:broader` one result of Answerable Core in `https://answerableagents.org/ns/results`,
as the table in section 4 shows. The checks are the scheme
`https://answerableagents.org/ns/checks`. Neither list is open to additions: an engine that
claims this document runs these checks and gives these verdicts. Another engine MAY define
its own verdicts, each narrower than one result of Answerable Core.

A run of inbound checks ends in one of three outcomes: **admit**, **ask for more**, or
**refuse**. A run of outbound checks ends in one of three outcomes: **go**, **step-up
authorization**, or **stop**. For step-up authorization, the gate holds the action and asks
the principal, or a designated approver, to approve that exact action.

A gate run can also end in a **hold**: the evaluation is suspended while the agent's own
principal, or a designated approver, decides. A hold is not a fourth outcome. Step-up
authorization is the hold of an action. Answerable Core counts it among the outcomes of an
evaluation, and it is never the last outcome for the action: the action ends in go or in
stop (CORE-E-14, CORE-C-7). The hold of a message is new in this revision and is not an
outcome for the message. The table lists every value the
`outcome` field of a `decision` event can take, by gate. It is version 0.2 of the outcome
table. A value that the table does not list for a gate is a defect.

<!-- generated:outcomes from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Gate | Name | `outcome` | `verdict` on the decision | What it is | Allowed by |
|---|---|---|---|---|---|
| Inbound | Admit | `admit` | `pass` | Final | CORE-C-2 |
| Inbound | Ask for more | `ask-more` | `ask-more` | Final for this message. The reply is a `challenge`. The answer is a new message and a new gate run | CORE-C-3, CORE-IN-8, CORE-IN-10, CORE-IN-20, CORE-IN-21 |
| Inbound | Refuse | `refuse` | `fail` | Final for this gate run. A competing acceptance can receive a provisional reply under Commitments §4 | CORE-C-3, and any `fail`. §5.2 also allows this outcome when `conversation` gives `indeterminate` |
| Inbound | Hold for the principal | `ask-principal` | `ask-principal` | A hold (CORE-C-7) | CORE-IN-19 and CORE-IN-22 only |
| Outbound | Go | `go` | `pass` | Final | CORE-C-2 |
| Outbound | Step-up authorization | `ask-principal` | `ask-principal` | A hold (CORE-C-7). It is the outcome of this gate run and is not final for the action | CORE-C-3, CORE-OUT-7, CORE-OUT-8, CORE-OUT-15 |
| Outbound | Stop | `stop` | `fail` | Final | CORE-C-3, and any `fail` |
| Outbound | Stop and ask for more | `ask-more` | `ask-more` | Final for this action. It is a stop for Answerable Core, with a request to a named party | CORE-OUT-15 only |
<!-- /generated:outcomes -->

A wait for the record (CORE-OUT-9a) is neither an outcome nor a hold. It has no row,
because the gate records no `decision` and no verdict for it.

- **CORE-C-1.** Checks MUST run in the order given in sections 5.2 and 5.3, as CORE-C-1a
  to CORE-C-1c make precise. The outbound mandate check runs in two parts, as section 5.3
  states: its limits part runs after the conditions of use check and before the
  accountability check. A later check MUST NOT run on a message whose integrity check did
  not pass.
- **CORE-C-1a. The two stages of an outbound evaluation.** An outbound evaluation has an
  **action stage** and a **message stage**. The action stage evaluates the action as
  proposed: mandate, recipient, disclosure, conditions of use, then the limits part of the
  mandate check. The message stage evaluates the message the gate has built to carry the
  action out: disclosure and conditions of use on what that message actually carries, then
  accountability. The message stage MUST NOT run unless every verdict of the action stage
  is `pass` or `not-applicable`. It MUST evaluate the content that will be signed, not a
  description of it. In the message stage the disclosure and conditions of use checks give
  a verdict for each item the built message carries that the action stage did not evaluate
  as that item, and for the payload as a whole when the action stage could not see it.
  Where there is no such item, they MAY give no further verdict, and their action-stage
  verdicts stand. An action that sends no message has a message stage of the accountability
  check alone. Both stages belong to one evaluation and end in one outcome.
- **CORE-C-1b. More than one verdict from one check.** A check MAY give more than one
  verdict in one evaluation: one for each item it evaluates, and, outbound, one in each
  stage. A message-stage verdict is recorded under the same check id as the action-stage
  verdict of that check. Every verdict is recorded with its own reason code (CORE-C-5). For
  CORE-C-2 and CORE-C-3 every verdict counts, subject inbound to the rules for an item and
  the message in section 5.2. Within one stage the disclosure and conditions of use checks
  MAY alternate item by item.
- **CORE-C-1c. The ordering assertion.** A **gate run** is the verdicts that one gate of
  one agent gives in one evaluation, ended by the outcome or the hold of that evaluation
  (CORE-C-7). Every `check` and `decision` event of a gate run carries the same `gateRun`
  identifier (CORE-C-1d). Each verdict, except those of the inbound check `conversation`,
  belongs to one phase in the table below. Within a gate run the phase number MUST NOT decrease
  from one verdict to the next. A run MAY end at any phase, once a verdict has decided the
  outcome. An evaluation of the same subject that starts again, after an approval, a hold or an
  answer to a challenge, is a new gate run and starts at phase 1. A check that a profile adds
  under its own check id (the settlement checks `P1` to `P8` and `receipt` are the cases today)
  has no phase here. The profile says where it runs, and it is left out before the assertion is
  applied. The inbound check `conversation` (section 5.2) comes between phases 1 and 2.

  | Phase | Inbound check ids | Outbound check ids |
  |---|---|---|
  | 1 | `integrity` | `mandate`, and `fitness` for the support part (CORE-OUT-15, branches 4 to 6) |
  | 2 | `source` | `recipient` |
  | 3 | `authority` | `disclosure`, `data-terms` (action stage) |
  | 4 | `terms` | `limits-approval` |
  | 5 | `fitness` | `disclosure`, `data-terms` (message stage) |
  | 6 | | `evidence` |

  An outbound `disclosure` or `data-terms` verdict is in phase 3 when no `limits-approval`
  verdict precedes it in the run, and in phase 5 otherwise. A conformance test asserts,
  for every gate run of every required trace, that the sequence of check ids matches
  `integrity* conversation* source* authority* terms* fitness*` inbound, and
  `(mandate|fitness)* recipient* (disclosure|data-terms)* limits-approval* (disclosure|data-terms)* evidence*`
  outbound. The assertion is about order. Which checks must give a verdict is CORE-C-4.
- **CORE-C-1d. The gate run identifier.** A gate gives each gate run an identifier that is
  unique for that agent and that gate, in its record and so in a trace. A `message-out`
  that the run releases MAY carry it too. The run starts with the first verdict
  the gate gives on a subject, or, for a run that holds one decision and no verdict
  (CORE-C-7), with that decision. It ends with the one `decision` of that evaluation: an
  outcome or a hold. A run that is suspended while the record cannot be written ends with
  no decision (CORE-OUT-9a). A gate MUST NOT add a verdict to a run that has ended. An
  evaluation of the same subject after an approval, after the answer to a hold, after an
  answer to a challenge or after a wait for the record has a new identifier. The record
  entry for every verdict and decision carries the identifier, beside the fields of
  CORE-R-2, and a trace
  carries it as `gateRun` ([40](40-conformance.md), section 1). A conformance test asserts
  that each identifier of an agent and gate has at most one `decision`, and that no
  `check` with that identifier comes after it.
- **CORE-C-2.** The outcome is admit, or go, only when every check gave `pass` or
  `not-applicable`. The verdicts that count are those of the gate run that ends in the
  outcome. A verdict of an earlier gate run on the same subject does not count, so the
  `ask-principal` that started a hold does not prevent a later go. After an approval the
  subject is evaluated in a new gate run (CORE-C-7), and in that run the check that asked
  gives `pass` with `approval-given` when the approval covers the exact action
  (CORE-OUT-7). A gate run that holds an `ask-principal` verdict and ends in go, or in
  admit, does not meet this clause. A conformance test asserts that for every gate run.
- **CORE-C-3.** `indeterminate` MUST NOT be treated as `pass`. Inbound, an indeterminate
  verdict leads to ask for more when the sender could resolve it and to refuse otherwise.
  Outbound, it leads to stop, or to step-up authorization when the mandate allows the
  principal, or a designated approver, to decide such cases.
- **CORE-C-3a. Mixed verdicts.** Each verdict that counts gives one outcome: the one that
  the outcome table, CORE-C-2, CORE-C-3 and, inbound, the rules of section 5.2 give for it
  alone. Where the verdicts of a gate run give different outcomes, the gate MUST take the
  first of these that any of them gives. Inbound: refuse, then the hold for the principal
  (CORE-C-7), then ask for more, then admit. Outbound: stop, then stop and ask for more
  (CORE-OUT-15), then step-up authorization, then go. A `fail` that the sender can cure
  gives ask for more, so it comes after a hold. A gate MUST NOT ask a person to approve
  something that the same run already refuses or stops. Inbound, the verdicts on the items and
  on what the message carries as a whole are combined first, as section 5.2 says and in its
  order. That result is then ranked with the other verdicts. The order applies to the verdicts
  the run gave. A hold under CORE-IN-19 or CORE-IN-22 ends the run, so the checks after it give
  no verdict until the message is evaluated again after a yes. The reason code is that of the
  verdict that decided. Where several verdicts give the outcome, it is that of the first in
  check order, unless section 5.2 names another. A conformance test asserts, for every gate
  run, that no verdict of the run gives an outcome that comes before the recorded one in this
  order.
- **CORE-C-4.** A `not-applicable` verdict MUST carry a reason. A check MUST NOT be skipped
  silently.
- **CORE-C-7. Holds.** A gate MUST hold only in the cases the outcome table names. While a
  message is held, none of it reaches the core or memory, and it has no effect (CORE-E-2).
  While an action is held, it is not taken. The gate builds the question it puts to the
  principal or approver from the subject and the rule that requires the decision. The question
  MUST NOT be text written by the core, and MUST NOT present words taken from a held message as
  anything but what the sender says. The record MUST show the hold, its reason code, the
  question, who was asked and the answer. After a yes the subject is evaluated again from the
  start, in a new gate run, and that run decides the outcome. Everything is judged as it stands
  when that run starts, the time window of a held message included: a held message whose
  window has closed by then is refused with `expired` unless CORE-IN-2 permits its late
  admission, and an approval or mandate that has lapsed no longer passes (CORE-S-2). After a
  no the gate records a `decision` with the outcome refuse for a message and stop for an
  action, with `approval-denied`, in a new gate run that holds that one decision. A hold MUST
  end: when no answer arrives in the time the rule or the mandate allows, the outcome is the
  same as after a no. Two other things end a hold before an answer. When the principal stops
  the agent, every hold that is waiting ends, with `stopped-by-principal`. When the other
  party validly withdraws the offer that the question is about, the hold ends with
  `status-withdrawn`. In both cases the gate records the same single `decision`, refuse for a
  message or stop for an action, in a new gate run, and the entry names the question it
  closes. A withdrawal that the gate has not admitted closes nothing. After a stop, no reply
  to the held message is sent (CORE-E-11). An answer that arrives later is not an approval and
  MUST NOT be used as one, even after the principal starts the agent again. If the same
  subject is evaluated again, that is a new evaluation, and it needs a new approval where one
  is required. So a held action has two decisions over its life: the step-up authorization,
  then go or stop. A held message has the hold, then admit, ask for more or refuse. (CORE-C-6
  is a recommendation in the reference architecture. The number is not reused.)
- **CORE-C-5.** Every verdict MUST carry a reason code from the registry in section 9 of
  Answerable Core and MUST identify the rule that decided it, when a rule did. A code that
  a profile adds is carried as CORE-X-2a says: the verdict carries the code the message
  context lists, and the record MAY carry the added code beside it.

### 5.2 Inbound checks

<!-- generated:inbound-checks from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| # | Check | Question |
|---|---|---|
| 1 | Integrity | Is the message intact, in its time window or admissible late under CORE-IN-2, not a changed copy of one seen before, meant for me, and whose key signed it? |
| 2 | Trust framework | Do I accept this source for this kind of claim, for the task in hand? |
| 3 | Mandate | Is the sending agent acting for who it says, and may that party deal with me in this context? |
| 4 | Conditions of use | Can I keep the terms attached to this data, and are they compatible with what I need it for? |
| 5 | Reliance | Is this data good enough for the task: fresh enough, produced in an acceptable way, sure enough, and consistent with what I already hold? |
<!-- /generated:inbound-checks -->

The numbered table gives the five original inbound checks. Under checks 0.2, `conversation`
runs between integrity and the trust framework.

In the words of the W3C Verifiable Credentials Data Model, integrity is *verification*: is
this authentic and current. The later inbound checks are *validation*: does it meet this
receiver's rules. Deciding to accept an issuer is validation, not verification.

**Conversation.** Under checks 0.2, `conversation` runs in ordinary inbound evaluation after
integrity passes and before the trust framework check. It decides whether the message may come
next in the exchange.

- *Pass.* A message that fits gives `pass` with `fits-conversation`. A permitted opening can
  start an exchange. Otherwise the message must come from the peer and be a permitted next step.
  An `inReplyTo` field must name an earlier message in the exchange. The rules for each kind
  govern its body references, operation and terms digest. The receiver offers any operation the
  message asks it to perform, and a `deliver` names the operation that CORE-M-11 requires.

  The commitments profile governs when a final answer to a retained, unsettled acceptance fits
  after the exchange ends. It also governs when a withdrawal may cross an acceptance. A named
  approval request goes to the approver's inbox without requiring an open exchange with the
  requester.

- *Fail.* A message that neither fits nor waits gives `fail` and ends the run with `refuse`. Use
  the first applicable code in this list.

  1. `capacity` applies when the message or an otherwise eligible reply needs a new exchange and
     there is no room.
  2. `protocol-violation` applies when a non-opening message names no exchange of its sender or
     when an opening names an exchange of another peer.
  3. `conversation-closed` applies when the exchange has ended for this message, including when
     an acceptance names an offer whose signed record alone remains.
  4. `unsupported-operation` applies when the receiver cannot handle the requested invocation or
     proposal.
  5. `terms-digest-mismatch` applies when a proposal's digest differs from its terms or an
     acceptance's digest differs from the open offer.
  6. `no-agreement` applies when an invocation names an agreement absent from or different
     from the one in the exchange. The absence of an agreement in effect does not fail this
     check for an otherwise fitting request for a step under either agreement in a pending
     replacement or early end. Apply the waiting and reevaluation rule in Commitments §4.
  7. `protocol-violation` applies to any other misfit, including exceeding the per-conversation
     message limit.

  After items 1 through 6 and the challenge-binding rules, and before item 7, an answer
  evaluated at or after the outstanding challenge's deadline gives `expired` where CORE-M-15
  applies. Apply the same order when evaluation resumes after a hold.

  For a proposal whose link and round otherwise fit, apply the profile's round limit before the
  per-conversation message limit.

  Apply the commitments rules for a settled offer before this list. An invalid withdrawal gives
  `protocol-violation` before the closed-exchange test. Once the peer, closure and digest checks
  pass, an acceptance naming the expired open offer gives `expired` before the remaining fit
  checks.

- *Indeterminate.* Under `signed-offer-acceptance` 0.2, after integrity passes and before the
  fit-failure list is applied, a different acceptance from the verified offeree gives
  `indeterminate` with `missing-context` while a live decision on an acceptance of the same
  unsettled offer is pending, including at or after the offer's deadline. This ends the new
  acceptance's run with `refuse`. Commitments §4 governs the provisional reply.

- *Replies.* An otherwise reply-eligible signed opening under a free identifier may receive a
  reply even when it fails to fit. An opening under another peer's identifier receives no reply.
  Use unpredictable conversation identifiers. In an existing exchange, an unsupported invocation
  or proposal can receive `unsupported` only if it can otherwise take its place in that
  exchange. A proposal with a wrong terms digest can receive `refuse` on the same condition.
  CORE-E-9 and the outbound gate govern release of these replies.

- *Other checks.* Integrity, replay, unsupported kinds or configurations, step-down and the
  round limit have separate rules.

- *Versions.* Checks 0.2 requires core reason codes 0.2, which defines `fits-conversation`. It
  also requires profile reason codes 0.1, which contains `capacity`. Checks 0.1 and
  configurations without a check-list pin have ten checks. They give no `conversation` verdict
  and omit no required check under CORE-C-4.

**Integrity.**

- **CORE-IN-1.** The receiver MUST verify the proof with key material obtained through the
  identity profile in force, and MUST NOT accept key material supplied only by the message
  itself. A public request has no proof (CORE-M-13). Its integrity check establishes what
  CORE-E-1a lists and nothing else. It gives `pass` with `unsigned-public-request` when
  all of that holds. Otherwise it gives `fail` with the code CORE-E-1a's order of
  precedence gives: a reading error first, then `unsigned-not-allowed`, then
  `wrong-audience`, then `expired`, then `replay-conflict`. It never gives
  `intact`. The rule the verdict cites is the configuration's rule for public requests,
  not its rule for signed messages.
- **CORE-IN-2.** The receiver MUST refuse a message outside its time window, a message whose
  identifier it has already seen with different content, and a message addressed to someone
  else. After its time window closes, an otherwise admissible final answer from the verified
  offeror to the exact recorded `accept` may be admitted where the commitments profile permits
  it.
- **CORE-IN-2a. A message identifier seen before.** A receiver keeps the replay key, message
  digest and reply for each evaluated message at least until its time window closes.
  [Commitments §4](18-commitments.md#signed-offer-acceptance) governs retention for competing
  acceptances under `signed-offer-acceptance` 0.2, and fresh evaluation of one that has no
  final answer. The **replay key** is the pair of the sender the proof establishes and the
  message identifier (CORE-M-2). A public request has no sender, and its replay key is the
  identifier alone, in a space kept apart from every named sender's. The digest is the digest
  of the message as a structured document (MW-18): over the signed bytes without the proof
  under `jws`, and over the canonical graph without the proof graph under `data-integrity`.
  For a public request it is the digest of the whole document in the canonical form of the
  configuration's authenticity profile. Two deliveries are identical when the replay key and
  that digest are equal. The proof value is not compared, and a copy written out again in a
  form MW-16 allows is identical. The proof is checked first where there is one, then the
  audience, then the time window, then the replay key: a delivery whose proof does not verify
  fails as any message does and is not a retry, and a delivery meant for another agent fails
  with `wrong-audience`. For a signed delivery, apply the opening and closing rules of MW-13a,
  with the late-final-answer exception in CORE-IN-2. Apply the replay check after this
  time-window decision. There are three cases.
  1. *First delivery.* The identifier has not been seen. The message is evaluated.
  2. *Identical retry.* The replay key has been seen and the digest is the same. The
     message is not evaluated again. The inbound gate gives no verdict and no outcome for
     it, and nothing it asked for is done a second time. The reply the receiver gave the
     first time MAY be sent again, unchanged and under the same identifier. Sending it
     again is a dispatch, and CORE-OUT-12 governs it like any other: the outbound gate
     establishes, as things stand now, that the agent has not been stopped, that the
     mandate the reply was sent under has not expired or been withdrawn, and that the
     recipient and disclosure checks still pass for it. Where they do, the reply is
     sent and the gate run is recorded. Where they do not, nothing is sent and the record
     shows the stop and its reason. Where the first evaluation has not finished or is
     held, there is no reply to send yet. A trace shows the `message-in` event, no event
     at the inbound gate, core or memory after it, and then either nothing or the
     outbound gate run for the stored reply with its `message-out` when it ends in go.
  3. *Conflicting reuse.* The replay key has been seen and the digest differs. Integrity
     fails with `replay-conflict` and the message is refused. The first message, its
     outcome and its reply stand.
  A redelivery is subject to the same time-window rule, including the exception in CORE-IN-2.
  An `accept` outside its own time window cannot be newly admitted. If the commitments profile
  requires an answer, the offeror handles the verified delivery under the profile's final-answer
  rules without running the conversation check. A stored final answer is released only for the
  exact acceptance.
  A value that a profile issues to be used once, such as a nonce in a challenge
  or the key of a payment order, is a different thing: any second use of it fails with
  `replay-conflict`.
- **CORE-IN-3.** A message that fails integrity MUST NOT be shown to the core, stored in
  memory, or answered in a way that reveals anything beyond a reason code.

**Trust framework.**

- **CORE-IN-4.** For each claim the receiver intends to rely on, it MUST decide whether the
  claim's source is accepted as an authority for that kind of claim, about that subject, for
  the current purpose. The decision is made under the trust framework profile in force and the
  applicable domain profile.
- **CORE-IN-5.** Acceptance of a source for one kind of claim MUST NOT carry over to another
  kind. A bank accepted for balances is not thereby accepted for income.
- **CORE-IN-6.** When the decision rests on a lookup, the receiver MUST keep the path of the
  lookup with the decision: who was asked, what each said, and how fresh each answer was.

**Mandate.**

- **CORE-IN-7.** When the sender acts for a principal, the receiver MUST verify the mandate or
  other statement of authority back to the principal who made it, MUST check that it covers
  the requested action, purpose and recipient, and MUST check its status under the delegated
  authority profile in force.
- **CORE-IN-8.** A receiver MAY require a stronger approval of the mandate for some actions
  than for others. When the approval presented is weaker than the receiver requires, the
  verdict is `ask-more`, and the receiver sends a `challenge` that states the level it needs.
- **CORE-IN-9.** A request made on no one's behalf, such as a public read, has a mandate verdict
  of `not-applicable`, with that reason. A public request (CORE-E-1a) always has this verdict
  with `no-principal`, and its trust framework, conditions of use and reliance verdicts are
  `not-applicable` with `no-claims`, `no-data` and `no-claims`. A notice exempt under CORE-E-1
  has the mandate verdict `not-applicable` with `no-action`, also when its mandate is missing,
  expired, withdrawn or names another key. Integrity still applies. Under checks 0.2,
  `conversation` also applies when inbound evaluation reaches it. A `refuse` that withdraws an
  offer is not such a notice, and CORE-IN-7 applies to it.

**Conditions of use.**

- **CORE-IN-10.** The receiver MUST read the terms attached to incoming data before admitting
  it, MUST decide whether it can keep every prohibition and every duty, and MUST refuse or
  ask for different terms when it cannot. A term the receiver does not understand gives
  `indeterminate`.
- **CORE-IN-11.** When data that needs terms arrives with none, the receiver MUST apply the
  default set by the domain profile. When the domain profile sets none, the default is:
  use for the purpose of the current interaction only, no onward sharing, delete when
  that purpose ends.
- **CORE-IN-12.** Terms admitted with data MUST stay attached to that data in memory and to
  anything derived from it, under the propagation rules of the usage control profile in force
  (DER-22).

**Reliance.**

- **CORE-IN-13.** The receiver MUST decide whether each item is fit for the task, using the
  quality information in the message and its own rules: age, method of production, the
  source's stated confidence, and completeness.
- **CORE-IN-14.** When an admitted item conflicts with one already held, the receiver MUST
  apply a stated precedence rule, record which item prevails and why, and keep the other
  marked as superseded for that purpose. It MUST NOT silently overwrite.
- **CORE-IN-15.** A principal MAY state how sure they are of an item they supply and which
  kind of source should prevail over it. Receivers of such an item MUST keep that statement
  with it.

**After the checks.**

- **CORE-IN-16.** Content reaches the core only through the inbound gate, in one of two ways.
  Admitted content is labeled with its source, terms and quality. Unstructured content that is
  not admitted as evidence, such as a page from an unknown site (CORE-E-5), MAY reach the core
  only labeled as unstructured (UNS-2). It supports no action and is not kept as a fact
  (CORE-E-2).
- **CORE-IN-17.** Nothing enters the agent's memory except through the inbound checks.
- **CORE-IN-18.** An agent MUST limit the size of messages it will read and the rate at which
  it will accept them from one sender, and MUST refuse beyond those limits before doing any
  costly work.
- **CORE-IN-19.** Where no register covers a sender, a domain profile MAY let the principal decide.
  The trust framework check then gives `ask-principal` with `source-unknown`, and the run
  ends in a hold (CORE-C-7).
  The gate then holds the message, shows none of it to the core, and asks the principal
  whether to add the sender's key to their own list. The request is built by the gate: the
  key, how the message arrived, and what the sender says it is. The record shows
  `source-unknown` and the question. A yes adds an entry limited to that party and purpose,
  with an expiry, and the message is checked again from the start. A no refuses it. An entry
  made this way is never treated as more than the principal's own word.
- **CORE-IN-20. A statement that fails, and the message that carried it.** A statement that
  fails the trust framework or the reliance check is not admitted and stays out of memory,
  whatever happens to the rest of the message. When the operation the message belongs to
  needs a claim of that kind, and the sender could cure the failure with another statement
  (from a source the receiver accepts, made by an accepted method, fresher, or complete), the outcome
  for the message is ask for more: the receiver names the kind of claim and what it would
  accept, and gives the reason the statement failed. When nothing the sender could supply
  would cure it, the outcome is refuse. An action proposed later that depends on a claim
  that was not admitted MUST stop, with the reason that claim failed for.
- **CORE-IN-21. A message that lacks a claim its operation needs.** When the operation a
  message belongs to declares the kinds of claim it needs, the reliance check on the message
  MUST establish that each kind is covered: by a statement admitted from this message, or by
  one already held for this task about the same subject and still fit. Where a kind is not
  covered, the outcome for the message is ask for more, with the reason `evidence-missing`,
  unless no statement the sender could supply would cover the kind. Then the outcome is
  refuse (the curability rule below).
  The receiver names each kind that is missing and what it would accept. Statements in the
  message that passed stay admitted. The operation does not go ahead, and the core is not
  handed the message as a request to act on.

- **CORE-IN-22. A message that a rule sends to the receiver's own principal.** A rule in
  force at the receiver MAY name a person or a role who decides whether a message of some
  kind is admitted. There are two cases today. The first is every case in which BL-9 requires the principal to
  be asked before a message that opens a new conversation is accepted: the configuration
  offered is weaker than the party's remembered floor, it is unordered with that floor,
  or the party's floor is not known because its entry was evicted and not retained. BL-9
  is the statement of those conditions and of the floor, and this clause adds none. The
  second: the authority register records an objection by another
  holder of authority over the same subject, and names the role that decides. The mandate
  check then gives `ask-principal` with `approval-required`, and the gate holds the message
  under CORE-C-7. The approver is established as CORE-OUT-7 requires. Without such a rule
  the inbound gate MUST NOT give `ask-principal`: a question it cannot decide is answered
  under CORE-C-3.

CORE-IN-20 and CORE-IN-21 are read together, and with RL-8 of the
[reliance document](16b-reliance.md), as follows. This reading is part of this document.

- **Curability comes first.** No rule below gives ask for more until the gate has
  established that the sender can cure what holds the message up (CORE-E-9). That holds
  for a replaceable failure, for a configured case, for a kind that is not covered
  (CORE-IN-21) and for any mixture of them. The gate establishes it for each needed kind
  that is held up, from the rules in force for that kind, subject and purpose, as the
  next bullet says. Where one such kind cannot be cured, the outcome for the message is
  refuse, whatever the other kinds would give. The reason is the reason the statement of
  that kind failed for or, where no statement of the kind arrived, the code the coverage
  rule below would give. A conformance test gives a message with a needed kind whose list
  of accepted sources is empty, in each of the four situations, and asserts refuse.

- **An item and the message.** A statement in a message is an item. When an item fails the
  trust framework, the conditions of use or the reliance check, the check records that
  failure against the item,
  with its reason. Whether the failure also decides the outcome for the message depends on
  its class, which the next bullets give. For CORE-C-2, the verdict of a check on the
  message is the verdict that results after those rules are applied. An item's recorded
  failure that does not hold the message up, under these rules, does not stop the outcome
  from being admit. The failed item is still not admitted.
- **Replaceable failures.** Here a failure is any verdict on an item that failed or was not
  decided. It is a **candidate** for replacement when the reason it failed for is one of
  `source-unknown`, `source-not-authoritative`, `method-not-accepted`, `stale-data`,
  `confidence-too-low`, `completeness-not-established`, `superseded-by-better-source`,
  `representation-out-of-scope`, `assurance-insufficient` and `missing-context`. A candidate is
  **replaceable** only when the gate also establishes, from the rules in force for this kind of
  claim, subject and purpose, that some statement the sender could supply would pass: the rules
  accept at least one source for the kind, at least one method, and an age, a confidence and a
  completeness that a statement could have. The gate decides this from its rules and not from
  the reason code. Where no statement could pass, as when the list of accepted sources for a
  needed kind is empty, the failure is not replaceable. The outcome for the message is then
  refuse, with the reason the statement failed for (CORE-E-9), and this takes precedence over
  the configured cases and over the coverage rule below. A list that names a source which no
  one the agent trusts has registered yet is not empty: the failure, with `source-unknown`, is
  replaceable, because the other side may be able to get that source registered. Replaceable
  failures are the cases CORE-IN-20 describes: another statement, from an accepted source, made
  by an accepted method, fresher, or complete, could cure them. The last one,
  `missing-context`, is a candidate only where the reliance check gives it, for a statement
  without a qualifier that its kind needs, such as the period an income covers. The reply to
  that message asks for a complete statement and says which qualifier is missing. The
  conditions of use check gives the same code for terms it cannot evaluate, and that is not a
  candidate. A replaceable failure of a kind the operation needs holds the operation up under
  CORE-IN-20, and its reason decides the reply, even when another statement of that kind passed
  or is already held. Conflicting evidence is never resolved silently. The outcome is ask for
  more. The passing statement stays admitted. Answerable Core allows an agent to go ahead on
  the passing statement instead (CORE-E-10). This document does not: it takes the stricter of
  the two courses.
- **Configured cases.** A gate's configuration can name cases that hold a message up
  before the rule above is applied, and whatever kinds of claim the operation declares.
  The reference engine has three. A statement whose stated confidence is below the floor,
  or has no accepted calibration method, holds the message up with `confidence-too-low`,
  whether or not its kind is one the operation needs. A statement of the kind
  `income.gross.monthly-series` that lacks corroboration holds it up with
  `evidence-missing`. A statement of that same kind with a term whose registry meaning is
  not accepted holds it up with `unsupported-term`. In each case the outcome is ask for
  more, and the reply says what is needed, unless the curability rule above gives refuse.
- **Other failures of an item.** Any other failure of an item, such as `malformed` on an
  ordinary statement of evidence, is recorded as that item's failure. The item is not
  admitted and stays out of memory. By itself the failure does not hold the operation up
  and gives no reason to the reply. For CORE-IN-21 the item counts as a statement that did
  not arrive. So when another statement of its kind passed or is held, the operation goes
  ahead on that one. When it was the only evidence of its kind, the kind is not covered.
- **Failures of what the message carries as a whole.** Some statements are not evidence
  for one kind among several. The message carries them as a precondition, and it cannot be
  admitted without them. A payment receipt is the case in the reference engine. When such a
  statement fails for any reason, replaceable or not, the outcome for the message is
  refuse, with the reason the statement failed for. This holds even when every kind the
  operation declares is covered. The coverage rule below comes first: when a needed kind is
  not covered, the reply is the ask for more that rule gives, and that reply does not decide
  the receipt. An item whose terms use a term the receiver cannot read is handled the same
  way: the receiver cannot keep terms it cannot read, and the outcome for the message is
  refuse with `unsupported-term` (UC-4b).
- **A kind that is not covered.** When a needed kind is not covered, the outcome is ask for
  more in one reply with one reason code, unless no statement could cover the kind under
  the rules in force. In that case the outcome is refuse, as for a failure that is not
  replaceable. The reason is `source-not-authoritative` when a
  source rule blocks the statements of any kind that is not covered. Otherwise it is
  `structured-form-required` when a kind arrived only as unstructured content from a source
  accepted for it (UNS-5). Otherwise it is `evidence-missing`. The detail of the reply
  names every kind that is not covered and what would be accepted for each, including a
  request for structured evidence where that applies, whichever code the reply carries.
  So `evidence-missing` in CORE-IN-21 is for a kind of which no statement arrived, or of
  which the only statements failed in a way that is not replaceable.
- **A failure and an absence together.** When a statement of one needed kind failed in a
  replaceable way and another needed kind is not covered, there is one reply. It keeps the
  failed statement's reason and also names every kind that is not covered.
- A statement that an approver chose to rely on under RL-8 is still not admitted. It covers
  its kind for the one action the approver approved. The stop that CORE-IN-20 requires for
  an action that depends on a claim that was not admitted does not apply to that action.
  It applies to every other action that depends on the statement.

### 5.3 Outbound checks

An **action** is anything that has an effect outside the agent: sending a message, calling a
tool, changing who can read something, making a payment, accepting an offer.

<!-- generated:outbound-checks from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| # | Check | Question |
|---|---|---|
| 1 | Mandate | Does the principal's mandate allow this action, for this purpose, with this party, and is it within the spending, rate and step limits? |
| 2 | Recipient | Is the other side who it claims to be, and accepted for this? |
| 3 | Disclosure | Is this the least data that does the job? |
| 4 | Conditions of use | Do the terms on every item being sent allow this use and this recipient, and are the right terms attached for the receiver? |
| 5 | Accountability | Is everything the receiver will need to check attached, and is the decision written to the record? |
<!-- /generated:outbound-checks -->

The mandate check runs in two parts. Its first part, at row 1, asks whether the mandate
allows the action. Its second part applies the limits in CORE-OUT-6 and runs after the
conditions of use check and before the accountability check. A trace records the two parts
under the check ids `mandate` and `limits-approval`.

The table gives the checks in the order of their first verdict. Disclosure and conditions
of use run twice, once in each stage (CORE-C-1a). In the action stage they ask their
question of the action as proposed and of the items it names. In the message stage they
ask it of the message as built, after the limits part and after any approval the action
needed. The second look is what ties the approval of an action to the bytes that leave:
a message that carries more than the action that was evaluated does not go. So a gate run
that goes reads `mandate`, `recipient`, `disclosure`, `data-terms`, `limits-approval`, then
`disclosure` and `data-terms` again where CORE-C-1a calls for them, then `evidence`.

Where the mandate permits an exception
or requires exact-action approval, the gate holds the action for step-up authorization under
CORE-OUT-7. A prohibition still stops the action.

- **CORE-OUT-1.** Every action the core proposes MUST pass the outbound checks. There MUST be
  no other way for the core to cause an effect outside the agent.
- **CORE-OUT-2.** The mandate check MUST evaluate the action as proposed, not as described by
  the core. An action the mandate does not allow gives `fail`. An action the mandate
  prohibits gives `fail` whatever else allows it.
- **CORE-OUT-2a. General permissions.** A permission for a general action grants the more
  specific actions it includes only where they have no effect outside the agent. An action
  that discloses data to another party, moves or pays money, accepts or makes an offer,
  deletes, or passes authority on MUST be permitted by name. A prohibition on a general
  action still prohibits every action it includes. The same reading applies to the terms
  attached to data: terms that permit use do not permit passing the data on.
- **CORE-OUT-3.** The recipient check MUST establish the recipient under the identity and
  trust framework profiles in force, and MUST keep the lookup path as in CORE-IN-6. When the
  trust framework states what a recipient is registered to ask for, the check MUST also
  establish that the data requested is within that registration.
- **CORE-OUT-4.** The disclosure check MUST compare what is to be sent with what the purpose
  needs, and MUST prefer, among the ways the configuration allows and the recipient accepts,
  the one that reveals least: a derived statement before the statements it came from, and
  among derived statements the one that shows the fewest parties the least (DER-21).
- **CORE-OUT-5.** The conditions of use check MUST evaluate the terms attached to each item to be
  sent, including items derived from data received from others, and MUST attach to the
  outgoing message terms at least as strict as those the sender is itself bound by.
- **CORE-OUT-6.** An agent MUST enforce limits on spend, on the rate of actions and on the
  number of steps in one task. Loops of asking for more MUST be bounded. If the mandate
  allows a task-budget exception for a payment, the signed approval MUST cover the task and
  the current step limit, action limit and action-window duration.
- **CORE-OUT-7.** Step-up authorization is approval, by the principal or by a designated
  approver, of an action that the mandate does not permit outright. The approval MUST come from
  the approver the mandate authorizes for that action. This can be the principal, a person the
  mandate names, or the holder of a role it names. For a role, the gate MUST verify who holds
  it at approval time through the trust framework, using the organization's records. The
  checking code MUST build the request shown to the approver from the action and the rule that
  requires approval. It MUST NOT be text written by the core. The approver MUST NOT be asked to
  approve an action that the action stage already stops (CORE-C-1a), or one that rests on a
  statement the agent's own record does not support. Whether other parts of the accountability
  check also run before the question is left open, because that would change the order of
  CORE-C-1c. The approval MUST be bound to the exact action by digest, MUST expire, and MUST be
  usable once. One approval covers both accepting an offer and delivering what it needs only
  where the request showed both (CORE-E-7). An offer that leaves the other party a choice from
  a closed list, such as several times for a meeting, is one action. Approving it approves any
  one of the listed choices, taken once, unless the offer says that more than one may be taken
  and the request shows that. The request MUST show every choice, and the record of the release
  MUST keep the approved list. The gate MUST check the choice that comes back against that
  list, and a choice that is not on it is a new action that this approval does not cover. A
  payment approval request that includes a task-budget exception MUST state that the exception
  covers this exact payment once in any action window until the approval expires.
- **CORE-OUT-8.** A receiver of an action MAY ask for a stronger form of approval than the one
  presented. The agent then asks the approver the mandate authorizes for the action to
  approve it in that form (CORE-OUT-7).
- **CORE-OUT-9.** The accountability check MUST write the decision to the record before the action
  is taken, and the result after. If the record cannot be written, the action MUST NOT be
  taken.
- **CORE-OUT-9a. Waiting for the record.** When the record cannot be written, the action
  is not taken. A write that fails is an attempt, not a verdict: the accountability check
  gives no verdict for it. The gate MAY wait and try the write again, for a time the
  accountability profile bounds. Where the profile gives no bound there is no wait. The
  wait MUST also end no later than the first of these: the end of the action's time
  window, and the expiry of any approval, mandate or freshness limit that a verdict of
  this run relied on. There are three ways it comes out.
  1. *The first attempt succeeds.* The accountability check gives `pass` and the run ends
     in go, as CORE-OUT-9 says. This is the ordinary case and involves no wait.
  2. *A later attempt succeeds.* The gate MUST NOT release the action on the verdicts it
     gave before the wait. The suspended run ends with no accountability verdict and no
     `decision` (CORE-C-1d). The gate evaluates the action again from the start, in a
     new gate run, so that the mandate, any approval and the freshness of each claim
     relied on are established as they stand at release (CORE-S-2, UNS-1). That run
     writes the decision and ends in go, in a hold or in stop on its own verdicts. Its
     record entry names the suspended run, the number of failed attempts and how long
     the wait lasted.
  3. *No attempt succeeds in the time allowed.* The accountability check gives its one
     verdict, `indeterminate` with `record-unavailable`, and the outcome is stop
     (CORE-C-3).
  An approval already given for the action stays bound to it and is not used up by the
  wait. It is used in the new run only if it has not expired or been withdrawn. Nobody is
  asked anything during the wait. A `decision` with the outcome `ask-more` for a wait is
  a defect, and so is a gate run that holds `indeterminate` from the accountability check
  and ends in go. A conformance test makes the record fail once and then succeed, lets
  an approval expire during the wait, and asserts a new gate run that does not end in go.
- **CORE-OUT-10.** The principal MUST be able to stop the agent. A stopped agent takes no
  action, and says so in its record. The one exception is ending access that the agent gave
  itself, as CORE-E-11 states it. That is an action like any other: it has a gate run of its
  own. The first part of the mandate check gives `pass` on the mandate the grant was made
  under, also when it has expired or been withdrawn, and the limits part gives `pass`. Both
  cite CORE-E-11. Every
  other action of a stopped agent gives `fail` with `stopped-by-principal`.
- **CORE-OUT-11.** A claim sent to another party MUST carry its quality information. A claim
  that was derived, estimated or reported by the principal MUST NOT be presented as a
  first-hand statement from an authority.
- **CORE-OUT-12.** Sending a message is itself an action. The recipient, disclosure and
  accountability checks MUST run on every message that leaves, whether or not it asks for
  anything. The disclosure and conditions of use checks may give `not-applicable` only when the
  gate itself has established that the message carries no data of the principal's, not
  because the core says so. Free text written by the core is treated as in UNS-8 to UNS-13.
- **CORE-OUT-13.** A read that contacts another party is a message to that party. Fetching a
  page, querying a provider and following a link all pass the recipient and disclosure
  checks. A request to a party that is not established MAY go only when it carries nothing
  of the principal's, including in its address, and what comes back is content, not
  instruction.
- **CORE-OUT-14.** A grant in a mandate covers an action only as far as it names it: the
  kind of action, its object, its counterparty, its amount and the data it carries. Whatever
  a grant leaves unnamed is not granted by it. "May delete files" does not follow from "may
  delete this file", and "may write to this person" does not cover everything that could be
  written. The data is the one exception: a grant of one exact action that does not name its
  data still permits that action, but it is no authority for any item of data, and the
  disclosure and conditions of use checks MUST run as for any other action (CORE-E-13).

- **CORE-OUT-15. Support, and asking for it.** The mandate check has a support part. It
  asks whether every claim the action depends on is admitted, or is covered for this action
  under RL-8. It runs with the first part of the mandate check. A trace records the
  verdicts of branches 4 to 6 below under the check id `fitness` at the outbound gate, in
  phase 1 of CORE-C-1c. The verdicts of branches 2 and 3 turn on a person's approval, and
  a trace records them under `limits-approval`, with the step-up authorization of
  CORE-OUT-7, in phase 4. Branch 1 MAY give no recorded verdict. For each claim the action
  depends on, the support part takes the first of these branches that applies.
  1. *Admitted.* The claim is admitted and still fit. The verdict is `pass`.
  2. *Approved under RL-8.* The claim is not admitted, and an approval that CORE-OUT-7
     accepts covers this exact action and names the statement. The verdict is `pass`
     with `approval-given`. The statement stays unadmitted and covers no other action
     (CORE-E-2).
  3. *Eligible under RL-8.* The claim is not admitted, a statement of it arrived, the
     domain profile names its kind as one a person may choose to rely on, and the mandate
     names someone who decides. The verdict is `ask-principal` with
     `method-not-accepted`, and the run ends in step-up authorization (RL-8). The gate
     shows the approver what RL-8 requires. After a yes the action is evaluated in a new
     gate run and branch 2 applies. After a no, or no answer, the action is stopped.
  4. *Unstructured only.* A statement of the claim arrived only as unstructured content
     from a source accepted for it, and the action needs it in structured form (UNS-5).
     The verdict is `ask-more` with `structured-form-required`.
  5. *Failed.* A statement of the claim arrived and was not admitted, and no branch above
     applies. The verdict is `fail` with the reason that claim failed for, and the
     outcome is stop (CORE-IN-20).
  6. *Absent.* No statement of the claim arrived at all. The verdict is `fail` with
     `evidence-missing`, and the outcome is stop. RL-8 does not apply: there is nothing
     for a person to rely on.
  In branch 4 the outcome is stop and ask
  for more: the action is not taken, and the gate names the kind of claim and the party to
  ask. The request to that party is a new action and passes the outbound checks itself.
  When the claim arrives, the core proposes the action again and it is evaluated in a new
  gate run. No other outbound check gives `ask-more`, and no other outbound run ends in
  it. A conformance test asserts branch 3 then branch 2 for a claim of an RL-8 kind, and
  branch 5 for the same statement where the profile does not name the kind. A record that cannot be written is handled under CORE-OUT-9a. An acknowledgement
  that does not arrive for an action already taken is recorded as that action's result,
  with `result-uncertain` (CORE-OUT-9). It is not an outcome of a gate run.

## 6. Engine conformance

An implementation conforms to this document under a named configuration when both of the
following hold.

1. It conforms to Answerable Core under that configuration (section 11 of Answerable Core).
2. For each scenario the [conformance document](40-conformance.md) requires for that
   configuration, its trace matches the expected outline: the same checks, in the same
   order, with the same verdicts and reason codes (CF-7). Every gate run in the trace
   keeps the order of CORE-C-1c, and every `decision` has an outcome the table in section
   5.1 allows for its gate.

Conformance to this document is conformance to Answerable Core plus the second condition.
The second condition is the **engine part** of the claim. It does not show the first. An
outline holds six fields of each event. It leaves out the outcome of each decision, what
each message carried, what an approver was shown and the record, so two runs that differ in
any of these have the same outline. Until the Core projections exist (section 2.1 of the
conformance document), a match with the outlines is evidence for the engine part only, and
a claim that rests on it says so (CF-10).

A trace names each check by a protocol identifier. The
[reference architecture](02-reference-architecture.md#trace-check-ids) lists them.

## 7. What this document leaves to the builder

Not normative. This document fixes what the engine decides. It does not fix how the engine
is protected from the rest of the agent. The clauses above speak of a core and a gate, and
several depend on the core having no other way to act (CORE-OUT-1) and no other way to
receive content (CORE-IN-16, CORE-IN-17). How to build an agent in which that holds is the
subject of the [reference architecture](02-reference-architecture.md). It carries the
recommendations that were CORE-C-6 and CORE-K-5, and describes what an agent keeps.

## Open questions

- Where the reference engine diverges: a replacement that cannot succeed. CORE-IN-20 and
  CORE-E-9 say the outcome is refuse when nothing the sender could supply would cure a
  failure, and section 5.2 now reads the same way: a listed reason code makes a failure a
  candidate, and the rules in force decide whether it is replaceable. The reference engine
  decides by the reason code alone. With an empty list of accepted sources for a needed
  kind, it asks for more with `source-not-authoritative`, although no replacement could
  pass. The engine does not meet the clauses in this case. Tracked as sst-ans.348.
- Whether the three configured cases of section 5.2 belong in this document or in a domain
  profile. They are described here as the reference engine has them.
- A formal statement of each check as a function of its inputs, in the manner of the ODRL
  Formal Semantics, so that two engines can be compared check by check without a trace.

## Revisions of 14 December 2026

The draft number stays at 0.1 until the configurations that name this document
(`dcterms:conformsTo`) are republished against the next draft.

- CORE-C-1a, CORE-C-1b and CORE-C-1c are new. They state the two stages of an outbound
  evaluation, that a check can give more than one verdict, and the ordering assertion for a
  gate run. CORE-C-1 now points to them. The engine's behaviour did not change: the text
  described one disclosure verdict where the published outlines have had two.
- The outcome table of section 5.1 is at version 0.2. It names the hold of a message
  (CORE-C-7, CORE-IN-19, CORE-IN-22) and the outbound stop and ask for more (CORE-OUT-15).
  CORE-OUT-9a says how a gate waits for a record store without recording an outcome.
  `ask-more` is no longer inbound only and `ask-principal` is no longer outbound only: each
  is allowed in the other direction in the cases those clauses name, and nowhere else.
  The SKOS definitions of the two verdicts and of the gate outcomes in the registry still
  say "inbound only" and "outbound only" and have to follow.
- CORE-IN-1 and CORE-IN-9 say what the checks give for a public request (CORE-E-1a): a
  pass with `unsigned-public-request`, never `intact`.
- Section 5.2 treats the listed reason codes as candidates for replacement and requires a
  separate finding that some replacement could pass. Where none could, the outcome is
  refuse.
- CORE-IN-2a is new. It defines first delivery, identical retry and conflicting reuse of a
  message identifier.
- Section 6 defines conformance to this document as conformance to Answerable Core plus the
  engine part (CF-7, CORE-C-1c and the outcome table). The text said that a match with the
  outlines included Core conformance. It does not.

## Revisions of 17 December 2026

These revisions make the text say what the reference engine does and what the published
traces show. They add no requirement that the engine does not meet.

- CORE-IN-2a gives the order of the integrity sub-checks the inbound gate runs: the proof,
  then the audience, then the time window, then the replay key. The earlier text put the
  time window first.
- CORE-OUT-15 says where a trace records each branch of the support part. Branches 4 to 6
  are recorded under `fitness`; branches 2 and 3, which turn on a person's approval under
  RL-8, under `limits-approval` (as `introduction--branch-1--baseline.json` shows, events
  21 to 23). Branch 1 may give no recorded verdict. The phase table follows.
- The outcome table names CORE-IN-10 among the clauses that allow an inbound ask for more.
  No outcome is added.
- In section 5.2 the rules for an item and the message cover the conditions of use check
  as well as the trust framework and reliance checks (as `expenses--baseline.json` shows),
  and an item whose terms use a term the receiver cannot read refuses the message with
  `unsupported-term` (as `no-training-terms--branch-1--baseline.json` shows). UC-4b of the
  usage control layer now defers to section 5.2 for terms on an item.
- CORE-C-1d says where a run that holds only a decision starts (CORE-C-7).

## Revisions of 24 December 2026

The draft number stays at 0.1, for the reason given under 14 December.

- CORE-C-3a is new. It says what a gate run gives when its verdicts differ. The open question
  about a table for combining verdicts is closed.
- CORE-IN-1 puts the audience before the time window for a public request, as CORE-E-1a
  and CORE-IN-2a have done since 17 December and as the reference engine does.
- The registry definitions of the verdicts `ask-more` and `ask-principal` now say what the
  table in section 5.1 says. The definitions of the outcomes already covered both
  directions and did not change. Version 0.1 of the list of verdicts is unchanged: it is
  the text at the revision its entry pins. The new text is version 0.2 of that list, which
  is described when the configurations are republished.

## Revisions of 28 December 2026

The draft number stays at 0.1, for the reason given under 14 December. These changes bind a
configuration published after them (CORE-L-15).

- CORE-C-3a puts the hold of a message before an ask for more. The text of 24 December had
  them the other way round. The clause now also says which reason holds when several verdicts
  give the outcome, that section 5.2 combines the verdicts on items first, and that a hold ends
  the run.
- CORE-OUT-10 lets a stopped agent end access that it gave itself (CORE-E-11).
- CORE-OUT-7 says what an approval of an offer with several choices covers, and that nobody is
  asked to approve an action that the action stage already stops, or that the agent's own
  record does not support.
- In section 5.2, a derived statement assured in a weaker way than the receiver accepts is a
  replaceable failure (DER-13a).
- In section 5.2, a statement that lacks a qualifier its kind needs is a replaceable failure, so
  the sender is asked for a complete one at once.

## Revisions of 29 December 2026

The draft number stays at 0.1, for the reason given under 14 December. These changes bind a
configuration published after them (CORE-L-15). On this date the reference engine does not yet
meet CORE-C-7, CORE-OUT-7, CORE-OUT-14 and the last rule on section 5.2 as revised here, and it
does not have the check `conversation`, and the published traces do not show them.

- CORE-OUT-14 says that a grant of one exact action does not switch off the checks on its data.
- CORE-OUT-7 points to CORE-E-7 for an approval that covers accepting an offer and delivering
  what it needs.
- CORE-C-7 ends a hold when the principal stops the agent, and when the offer it is about is
  withdrawn. The question stayed open in the record before.
- Section 5.2 adds the named check `conversation`, which asks whether a message fits its
  conversation. It takes effect with the next version of the list of checks. CORE-C-1c gives
  its place in the order.
- Section 5.2 says that a needed kind whose only accepted source is not registered yet can
  still be cured, so the gate asks for more.
- CORE-IN-9 gives the mandate verdict of a notice that only ends the exchange (CORE-E-1).

## Revisions of 30 December 2026

The draft number stays at 0.1, for the reason given under 14 December. These changes bind
configuration versions first published after this revision. Previously published configuration
versions keep their prior rules (CORE-L-15).

- Section 5.2 says from which versions the check `conversation` applies: version 0.2 of the list
  of checks and version 0.2 of the reason codes, which are published with this revision. The
  published configurations still pin version 0.1 of both lists. The reference engine changes how
  it handles late traffic during a pending agreement and malformed counteroffers. It no longer
  emits a `conversation` verdict for the message-count limit under checks 0.1. It also records
  signed configuration answers when no record policy is configured.
- The reference engine runs the check under a configuration that fixes version 0.2 of the list
  of checks. It does not start such a configuration together with trust roots, and it takes no
  message under one on its settlement path.
- Section 5.2 also gives `no-agreement` and `capacity` as codes of this check, and
  `indeterminate` with `missing-context` for a second `accept` while the first one waits.
- Under checks 0.2, the first applicable fit finding can change the reply or make a refusal
  silent. The reference engine routes named approval requests to the approver's inbox under
  either check list. Under either list, Direct HTTP can carry the provisional reply to a
  competing acceptance in the same exchange. When `signed-offer-acceptance` 0.2 runs under either
  check list, a retained acceptance holds back a competing acceptance only while a live decision
  on it is pending. Under `signed-offer-acceptance` 0.2 the reference engine retains the replay
  identity of a competing acceptance under either check list, and under configurations without a
  check-list pin. If the competing `accept` has no final answer, evaluate an identical
  redelivery afresh and give the answer then due. If it has a final answer, resend it or
  reproduce the same refusal under the settled-offer rule, without a new inbound verdict or
  outcome.
- The reference engine does not yet follow the Core revision of 30 December 2026 for a later
  `describe`, for notices about one, for an exchange that both sides open at once, and for an
  exchange that has only been silent.
- CORE-IN-2a says that the exception for a late final answer in CORE-IN-2 applies before the replay
  check. It also points to the replay rules for competing acceptances under
  `signed-offer-acceptance` 0.2, and it says how an `accept` outside its own time window is
  handled.
- CORE-IN-16 says how unstructured content that is not admitted as evidence may reach the core.
  It said before that only admitted content does, which UNS-2 and CORE-E-5 contradict.
