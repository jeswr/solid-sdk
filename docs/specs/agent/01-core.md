<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-45) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39b) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38c) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-25b) -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-38) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
<!-- AUTHORED-BY Codex GPT-6 (Brief 60-39c) -->
# Answerable Core

Draft 0.7, 2 December 2026, revised 14, 17, 28, 29 and 30 December 2026. Normative unless
a section says otherwise. The revisions are listed at the end.

Answerable Core is the companion specification that ties the drafted specifications to
existing standards, with "Core" used as in DID Core.

It defines the terms, the verifiable message, what an agent must establish before it acts,
what its record must show, and how layers, profiles and configurations fit together. The
profiles in the layer documents specify the identifier methods, signature formats, policy
languages and transports.

It covers what another party can observe or rely on: the messages an agent sends and
accepts, its refusals and their reason codes, and its record. It does not specify the
engine that decides. [Answerable Decision Semantics](06-decision-semantics.md) is a
separate, optional specification of a standard engine, and the
[reference architecture](02-reference-architecture.md) is a guide to building one that is
not normative.

## 1. Scope

This document applies to a software agent that acts for a person or an organization and
exchanges messages with other agents or services. It covers what must be true of every
message the agent accepts and every action it takes, whatever technology carries them.

It does not say how an agent reasons. The part of an agent that plans and decides, which may
be a language model, a program or both, is called the core of the agent and is treated as a
black box. This document puts no requirement on how the core works, or on how the rest of
the agent is built around it. Its requirements are on what the agent admits, what it does,
what it sends and what it records.

## 2. Terms

**Party.** A person or an organization.

**Principal.** The party an agent acts for in an interaction.

**Agent.** Software that acts for a principal. One agent can act for different principals in
different interactions.

**Operator.** The party that runs an agent's software. The operator is often not the
principal.

**Service.** Software that offers operations and is not acting for a principal in the
interaction, such as an index or a register.

**Mandate.** A signed statement by a principal of what an agent may do for them: which
actions, for which purposes, with which parties, within which limits, until when, and which
actions need approval first, and who may give it.

**Designated approver.** A person, or a role in an organization, that the mandate names to
approve actions.

**Claim.** A statement about a subject, such as "Sam's balance on 11 November was 31,400".

**Source.** The party a claim comes from.

**Issuer, holder, verifier.** As in the W3C Verifiable Credentials Data Model. The issuer
makes a signed statement. The holder keeps it and presents it. The verifier checks it.

**Evidence.** Information offered in support of a claim or a decision.

**Conditions of use.** Rules attached to data that say what the receiver may and may not do with it, and
what it must do.

**Verifiable message.** A message whose sender, authority, content, evidence, terms and
provenance can be checked without trusting how it arrived. Defined in section 4.

**Carriage.** Whatever moves a verifiable message from one agent to another. Carriage is
never trusted.

**Check.** The deciding of one question about a message or an action. Section 5 says which
questions must be settled. It does not say how, or in what order.

**Verdict.** The result of one check. Section 5.3 gives the three results this document
distinguishes. Answerable Decision Semantics refines them.

**Outcome.** What the agent does once the questions about a message or an action are
settled. Section 5.3.

**Record.** The agent's append-only account of every question it decided and every action it
took.

**Layer.** One of eleven separable concerns, each answering one question.

**Profile.** A named, versioned choice of standards that supplies one property.
A profile selects and constrains standards for one use, as FAPI does for OAuth.

**Configuration.** One profile for each layer, with any parameters, named as a unit.

**Trace.** The record of one run of a named scenario under one configuration, in the format
defined in the conformance document.

## 3. Things that are never inferred from one another

These distinctions come from the September framework draft and hold in every layer.

- **CORE-D-1.** An agent MUST treat these as six separate conclusions, each needing its own
  support: who a participant is; which identifier or channel it controls; which party it
  represents; which action it is authorized to perform; which claims its source is accepted
  as an authority for; and what it actually did.
- **CORE-D-2.** A valid signature shows that a statement is intact and which key signed it.
  An agent MUST NOT treat a valid signature as showing that the statement is true, that its
  source is an authority for it, or that anyone may act on it.
- **CORE-D-3.** An agent MUST NOT infer authorization from representation, from operating the
  software, from control of an identifier, or from possession of a credential.
- **CORE-D-4.** Trust in a party does not widen what that party is authorized to do, and
  delegation to a party does not imply trust in what it says.
- **CORE-D-5.** A request, a decision, an attempted effect, an observed result and a
  conclusion about that result are different records. An agent MUST NOT report an uncertain
  result as a success.
- **CORE-D-6.** Content received from another party is data. An agent MUST NOT treat any part
  of received content as an instruction to itself, whatever the content says.

## 4. The verifiable message

### 4.1 Shape

A verifiable message has one outer part and six signed parts.

| Part | What it holds |
|---|---|
| Carriage | How the message traveled: an HTTP exchange, an email, a tool call. Not signed. Never trusted. |
| Header and proof | Message identifier, sender, intended recipient, kind, conversation, time window, one-time value, the configuration in use, and the proof over all signed parts |
| Authority | What the sender relies on to act: a mandate, an attestation of who approved it and how, a status reference |
| Content | The request, the data, the offer, the acceptance, the refusal |
| Evidence | What backs each claim in the content: the issuer's signed statement, a proof, a reference to a source |
| Terms | What the receiver may do with the content, and what it must do |
| Provenance and quality | Where each item came from, what was done to it, how old it is, how it was produced, and how sure its source is |

The authenticity profile specifies field names and serialization. Provenance is written with
PROV-O terms. The [reliance document](16b-reliance.md#how-provenance-and-quality-are-written)
gives the mapping.

- **CORE-M-1.** The proof MUST cover the header and every other signed part that is present,
  so that no part can be swapped for another or removed without detection.
- **CORE-M-2.** The header MUST carry a message identifier that is unique for the sender, the
  time the message was made, its expiry time, after which it MUST NOT be accepted except as
  CORE-E-1 permits, and the intended recipient. A message meant for anyone, such as a public
  product record, states that it has no intended recipient.
- **CORE-M-3.** The header MUST name the configuration the message was made under. A receiver
  MUST check that the mechanisms actually used are the ones that configuration names.
- **CORE-M-4.** A part that is not needed MAY be absent. A receiver MUST treat an absent part
  as absent and MUST NOT fill it with a default that grants anything. In particular, absent
  terms do not mean "no restrictions"; CORE-E-3 says what they mean.
- **CORE-M-5.** Each item in the content that the receiver is expected to rely on MUST be
  linked to the evidence, terms and provenance that apply to it. A statement about one item
  MUST NOT be read as applying to another.
- **CORE-M-6.** A relay MAY carry another party's signed statement inside its own message. The
  relay does not become the author of that statement and gains no authority from it.

### 4.2 Kinds of message

Every message has one kind. The kinds below are the common set. A domain profile MAY add kinds.
The common set is the concept scheme `https://answerableagents.org/ns/message-kinds`. A
receiver that does not implement a kind answers `unsupported-kind`. It does not fall back to
a broader kind, because a kind says what the message does.

<!-- generated:message-kinds from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Kind | Meaning |
|---|---|
| `describe` | Ask a party to describe itself: the configurations and operations it supports |
| `description` | The answer to `describe` |
| `propose` | Propose terms, a configuration, or a counter-offer |
| `accept` | Accept identified terms |
| `refuse` | Decline, with a reason code |
| `challenge` | Say what more is needed before a request can be admitted |
| `invoke` | Ask for an operation to be performed |
| `deliver` | Deliver data or a result |
| `receipt` | State what was received or done |
| `unsupported` | The request used something the receiver does not implement |
| `indeterminate` | The receiver could not decide, and says why |
<!-- /generated:message-kinds -->

- **CORE-M-7.** An `accept` MUST identify the exact terms it accepts by digest. Acceptance of
  terms that have since changed is not acceptance.
- **CORE-M-8.** A `challenge` MUST say what would satisfy it, in terms the sender can act on,
  such as "an approval of this mandate with a certified face check".

### 4.3 How content can travel

Two things are chosen for each item of content. Which choices are available is set by the
data access and authenticity layers.

**What is conveyed.** Either original statements, signed by the party that makes the
claims, or a **derived statement**: the result of applying a published rule to original
statements. A total, a yes or no, a summary and the answer to a query are all derived
statements. The derived data document defines them, the five ways a receiver can be assured
of one (`by-source`, `recomputed`, `proved`, `joint`, `attested`), and how each check
treats them.

**How it is conveyed.**

| Form | What the receiver gets |
|---|---|
| By value | The statement itself, in the message |
| By reference | A pointer and the right to read it, with terms; the data stays where it is |

- **CORE-M-9.** Whatever is conveyed, the evidence, terms and provenance parts MUST describe
  the thing actually conveyed. A derived statement that income is above a threshold states
  the rule, the threshold, the period and the currency, who issued the inputs, and how the
  derivation is assured (DER-7).
- **CORE-M-10.** A message sent by an agent MUST say that it was sent by an automated agent,
  and for whom, in the signed header and in any copy meant for a person to read. A public
  request is the exception: it has no signed header and names no one (CORE-M-13).
- **CORE-M-11.** A prose `deliver` (UNS-13a) MUST name the admitted peer message it answers in
  `inReplyTo` and identify the outstanding request and its basis in the body. The message and
  request MUST belong to the same conversation as the delivery. An answered request can receive
  a replacement only after a peer challenge reopens it, in which case `inReplyTo` MUST name that
  challenge. A structured `deliver` that answers a request MUST name the outstanding request in
  `ref` and match its recorded operation and basis under the applicable profile. A delivery due
  without a request MUST name the agreement in `ref` and identify the duty as the terms or
  profile requires. Unless it is a correction, `inReplyTo` MUST name the request or the offer
  that made the delivery due. A structured correction MUST identify the same request or duty and
  match its recorded operation and basis. Its `inReplyTo` MUST name the peer's outstanding
  challenge that declined the delivery or reopened the answered request. The receiver uses the
  nonce of the outstanding challenge named by `inReplyTo` for its single-use check. Each message
  reference MUST name the intended message in the same conversation.
- **CORE-M-12.** A `refuse`, `unsupported` or `indeterminate` MUST name in `ref` a message the
  recipient sent in the same conversation. That message can be the recipient's own `describe`: a
  `refuse` that names it is valid. If it passes the inbound checks, the recipient MUST accept
  it. An offeror's signed `refuse` carrying the matching terms digest may instead name its own
  offer as permitted by CM-7. If the reference fails this check, the recipient MUST reject the
  notice as `protocol-violation` and leave the conversation unchanged. An admitted notice closes
  the conversation unless the commitments profile gives it another effect. A notice naming a
  `describe` already answered has no effect. A notice answering a later `describe` ends only
  that question. A notice refusing an answer to a challenge ends only that attempt unless the
  commitments profile gives the notice another effect. A party MUST NOT send both a
  `description` and a notice in answer to the same `describe`.
- **CORE-M-13. A public request.** A configuration MAY name kinds of request that may be
  sent without a proof. A message of such a kind, sent without a proof under such a
  configuration, is a **public request**. It MUST carry the header fields of CORE-M-2 and
  CORE-M-3. It MUST NOT name a sender, a principal or an operator. It MUST NOT carry an
  authority part or evidence, or anything of a principal's. It asks only for what the
  receiver offers to everyone. No other message travels without a proof. A message of a
  listed kind that does carry a proof is an ordinary message, and CORE-M-1 applies to it.
- **CORE-M-14. Opening a conversation.** A `describe`, a `propose` or an `invoke` under a new
  conversation identifier opens a conversation, subject to the inbound checks. Either party MAY
  send a `describe` for as long as the conversation is open. A `description` MUST name the
  `describe` that it answers in `inReplyTo`. If first terms offers cross in the same
  negotiation, the opener's offer stands only if the sender of the same opening message is
  verified and each offer either is that message or links to it through signed `inReplyTo`
  fields. Otherwise neither offer can be accepted, and either party MAY make a new offer in a
  new conversation. An offer that does not stand has no effect and needs no reply. Its sender
  MAY counter the one that stands.
- **CORE-M-15. Answering a challenge.** A `challenge` to an `invoke` MUST give its `needs`
  node an IRI. An `invoke` answering a challenge MUST copy `needs.id` and `needs.nonce` into
  `body.challenge` from the receiver's outstanding challenge to that invocation in the same
  conversation. Apart from these, its operation, purpose, basis and input MUST stay the same,
  except for what the challenge asks to change. A challenge that asks for a stronger approval
  asks for new approval evidence and for no other change. The answer is a new message with its
  own identifier and time window. After checking integrity and handling any redelivery under
  the applicable rules, for a fresh answer that satisfies the applicable conversation and
  challenge-binding rules, the receiver MUST check the challenge deadline stated in `needs` on
  its own clock, both on evaluation and on resumption after a hold. At or after that deadline
  it MUST refuse the answer with `expired`. The same holds for a `deliver` that corrects
  another after a challenge.
- **CORE-M-16. What a receipt reports.** A `receipt` MUST identify one subject as its profile
  defines. It acknowledges an `accept` only if it is admitted as the verified offeror's answer
  to that exact `accept` under the commitments profile. A receipt for performance alone never
  acknowledges an `accept`.

## 5. What an agent must establish

This section says what must be true before an agent admits content or takes an action. It
states results. It does not say how an agent reaches them, in what order it asks its
questions, or which part of the agent asks them. The clauses below are not steps.

An agent can meet this section with any engine. [Answerable Decision
Semantics](06-decision-semantics.md) defines a standard one: ten checks, and an eleventh
from version 0.2 of the list of checks, in a fixed order, with fixed verdicts. It is optional, and it is the way the reference implementation meets
this section. The [reference architecture](02-reference-architecture.md) is a guide to
building an agent around such an engine. It is not normative.

### 5.1 Before content is admitted

To **admit** content is to let it be used: to inform a decision, to be kept, or to be passed
on.

- **CORE-E-1.** An agent MUST NOT admit content from a message unless all of the following are
  established. *Integrity:* the message is intact, is inside its time window, is meant for this
  agent or for anyone, and is not a changed copy of a message already seen, and the key that
  signed it was found through the identity profile in force and not taken from the message
  alone. After its time window closes, an otherwise admissible final answer from the verified
  offeror to the exact recorded `accept` may be admitted where the commitments profile permits
  it. *Source:* for each claim the agent will rely on, the source is accepted as an authority
  for that kind of claim, about that subject, for the current purpose. *Representation and
  authority:* where the sender acts for a principal, its authority traces back to that
  principal, covers the requested action, purpose and recipient, and has not expired or been
  withdrawn. A `refuse`, `unsupported` or `indeterminate` that carries no claim or data and
  withdraws no offer needs no authority and has only the effect CORE-M-12 allows. A mandate
  that comes with it gives no authority, and the agent MUST NOT keep it as one. *Terms:* the
  agent can keep every prohibition and every duty in the terms attached to the content, and
  those terms allow the use it intends. *Fitness:* each item is good enough for the task,
  which means fresh enough, produced in an acceptable way, sure enough and complete enough.
- **CORE-E-1a. Public requests.** A public request (CORE-M-13) is the one case in which an
  agent admits content from a message that has no proof. Before it does, it MUST establish
  that the configuration the header names allows a request of this kind without a proof,
  that the message meets CORE-M-13, that it is inside its time window, that it is meant for
  this agent or for anyone, and that it is not a changed copy of a message already seen.
  That is all the integrity of a public request means. Nothing is established about who
  sent it or whether it was altered on the way, and no key is involved. The result is
  recorded with the code `unsigned-public-request` and never with `intact`. What is
  admitted is a question and nothing else. The agent MUST NOT keep any of it as a fact,
  rely on it as a claim, or treat it as made on anyone's behalf, and MUST NOT give in
  answer anything it does not offer to everyone. The questions of source, terms and
  fitness do not arise, and neither does representation (CORE-E-8). The answer is a
  verifiable message with a proof, meant for anyone. A message without a proof that does
  not meet this clause is refused. The reason follows one order of precedence, and the
  first that applies is given. A message that cannot be read, or whose header lacks a
  field of CORE-M-2 or CORE-M-3, fails as any message does, with the code for that
  failure. A message that is not eligible, because the configuration does not list its
  kind or because it names or carries what CORE-M-13 forbids, is refused with
  `unsigned-not-allowed`. An eligible request meant for another agent is refused with
  `wrong-audience`. One outside its time window is refused with `expired`. One that
  reuses an identifier with different content is refused with `replay-conflict`. A
  conformance test asserts `expired` for a public request that is late and otherwise
  eligible, and `unsigned-not-allowed` for a late request of a kind that is not listed.
- **CORE-E-2.** Content that is not admitted has no effect. An agent MUST NOT keep it as a
  fact, rely on it, pass it on, or act on it as a request. An action that depends on a claim
  that was not admitted MUST NOT be taken. One statement in a message can fail while others
  in the same message are admitted. There is one exception. Where a domain profile names
  the kind of claim as one a person may choose to rely on (RL-8), and the mandate lets
  someone decide, the action MAY be taken after an approval that meets CORE-E-7, given by an
  approver who was shown the statement, who made it and that nobody vouches for it. The
  approval covers that action only. The statement is still not admitted.
- **CORE-E-3.** When data that needs terms arrives with none, the agent MUST treat it under
  the default set by the domain profile. When the domain profile sets none, the default is:
  use for the purpose of the current interaction only, no onward sharing, delete when that
  purpose ends.
- **CORE-E-10.** When the operation a message belongs to declares the kinds of claim it
  needs, the agent MUST NOT go ahead with the operation unless each kind is covered: by a
  statement admitted from this message, or by one already held for this task about the same
  subject and still fit. Where a kind is not covered, the agent asks for more with the
  reason `evidence-missing`, and names each kind that is missing and what it would accept.
  Statements in the message that were admitted stay admitted. The message is not acted on
  as a request. `evidence-missing` is for evidence that is absent. A statement that failed
  in a way no replacement request would answer, such as a malformed one, MAY be treated as
  absent. Where a statement of a needed kind arrived and failed in a way the sender can
  cure, that failure decides the reply and the reason under CORE-E-9: `stale-data` for one
  that is too old, `structured-form-required` for one that came only as unstructured
  content, and so on. When a statement failed and another kind is absent, the reply names
  every kind that is not covered, and its reason is the failed statement's or
  `evidence-missing`. As CORE-E-9 says, the agent asks for more only when the sender can
  cure what holds the operation up, and refuses otherwise. The agent never relies on a
  failed statement, except where an approver chooses to rely on it for one action under the
  exception in CORE-E-2. When a statement of a needed kind failed and another statement of the same
  kind was admitted or is held and still fit, the agent MAY go ahead on the passing
  statement, or MAY ask again and give the failed statement's reason. In both cases the
  passing statement stays admitted, and the record shows the failure. A kind is also
  covered, for one action only, by a statement an approver chose to rely on under the
  exception in CORE-E-2.
- **CORE-E-12.** An agent MUST limit the size of messages it will read and the rate at which
  it will accept them from one sender, and MUST refuse beyond those limits before doing any
  costly work.

### 5.2 Before an action is taken

An **action** is anything that has an effect outside the agent: sending a message, calling a
tool, changing who can read something, making a payment, accepting an offer.

- **CORE-E-4.** An agent MUST NOT take an action unless its principal's mandate allows that
  action for this purpose and party and within its limits, the recipient is established and
  accepted for it, no more data is disclosed than the task needs, and the terms on every
  item sent allow this use and recipient. Where the trust framework states what a recipient
  is registered to ask for, the data requested MUST be within that registration. Among the
  ways the configuration allows and the recipient accepts, the agent MUST use the one that
  reveals least: a derived statement before the statements it came from, and among derived
  statements the one that shows the fewest parties the least (DER-21). An action that needs
  exact-action approval is taken only after that approval. An action the mandate prohibits
  is not taken, whatever else allows it. No action is taken after the principal has stopped
  the agent, except to end access as CORE-E-11 allows. The decision to take an action MUST be
  written to the record before the action is taken, and the result after. If the record cannot
  be written, the action MUST NOT be taken.
- **CORE-E-13.** A grant in a mandate covers an action only as far as it names it: the kind of
  action, its object, its counterparty, its amount and the data it carries. Whatever a grant
  leaves unnamed is not granted by it. The data is the one exception. A grant of one exact
  action that does not name its data still permits that action, but it is no authority for any
  item of data: CORE-E-4 still limits what is disclosed, and the terms on every item still
  apply. A permission for a general action grants the more specific actions it includes only
  where they have no effect outside the agent. An action that discloses data to another party,
  moves or pays money, accepts or makes an offer, deletes, or passes authority on MUST be
  permitted by name. A prohibition on a general action still prohibits every action it
  includes. The same reading applies to the terms attached to data: terms that permit use do
  not permit passing the data on.
- **CORE-E-11.** An agent MUST enforce limits on spend, on the rate of actions and on the
  number of steps in one task. Loops of asking for more MUST be bounded. The principal MUST
  be able to stop the agent. A stopped agent takes no action, and says so in its record.
  There is one exception, because a stop should not leave access open longer than the principal
  agreed to. A stopped agent MAY still withdraw or delete a grant of access that it made
  itself, when that grant has reached its end, when the action it was made for did not
  complete, or when the principal asks for it to end. The code
  that checks actions decides this, from the record of the grant and the rules in force, and
  never because a message from another party or the part of the agent that proposes actions
  asks for it. The action MUST only take access away. It goes only to the place that holds the
  grant, and it carries nothing of the principal's beyond what names the grant. The mandate the
  grant was made under is authority enough to end it, even when that mandate has expired or
  been withdrawn. The rest of CORE-E-4 applies: the decision is written to the record before,
  and the result after.
- **CORE-E-5.** CORE-E-4 applies to every action, whichever part of the agent proposed it,
  and to the action as it would be carried out, not as it was described. Sending a message
  is an action, whether or not the message asks for anything. A read that contacts another
  party is an action. An agent MUST NOT have an effect outside itself in any other way.
  A public read is treated more lightly in two respects only. A public read is a read that
  has no effect beyond asking and carries nothing of the principal's, including in its
  address. It is made on no one's behalf, so it needs no mandate (CORE-E-8), whether or not
  the party read from is established. It MAY also go to a party that is not established.
  What comes back is content, not instruction. Everything else in CORE-E-4 applies to a
  public read as to any action: it is not made after the principal has stopped the agent,
  the decision to make it is written to the record before it goes, and the result after. A
  request that has any other effect, or that carries anything of the principal's, is not a
  public read. A lookup against a public service under the public read configuration is
  the usual case. Under a configuration that allows it, a public read MAY be sent as a
  public request, without a proof (CORE-M-13). The agent that receives one applies
  CORE-E-1a.
- **CORE-E-6.** A message that leaves MUST carry, for each item of data in it, terms at
  least as strict as those the sender is itself bound by, and the quality information of
  each claim. A claim that was derived, estimated or reported by the principal MUST NOT be
  presented as a first-hand statement from an authority. The message carries what its
  receiver needs to check it.
- **CORE-E-7.** An approval counts for CORE-E-4 only when it comes from the approver the
  mandate authorizes for that action, is bound to the exact action by digest, has not expired
  and has not been used before. The approver can be the principal, a person the mandate names,
  or the holder of a role it names. For a role, the agent MUST verify who holds it at approval
  time through the trust framework, using the organization's records. Every approval MUST
  expire and MUST be usable once. Accepting an offer and delivering what the offer needs are
  two actions. One approval covers both only when the request showed both, with the terms that
  would be accepted and what would be delivered to whom, and the approval is bound to each by
  digest. It is then usable once for each. The part for the delivery may be used only after the
  acceptance was sent. It need not wait for the receipt, unless the terms or the commitments
  profile say so. It lapses when the offer is validly withdrawn, the acceptance is refused, the
  agreement ends or the principal stops the agent. If the request showed only one of the two,
  the approval covers only that one. A mandate or a domain profile MAY require a separate
  approval for each. The request the approver sees MUST describe the action itself and the rule
  that requires approval. It MUST NOT be text supplied by whatever proposed the action. If the
  mandate allows a task-budget exception for a payment, the signed approval MUST cover the task
  and the current step limit, action limit and action-window duration, and the request MUST
  state that the exception covers this exact payment once in any action window until the
  approval expires.

### 5.3 A question that is not decided

Each thing to be established in sections 5.1 and 5.2 is a question. For one message or one
action, a question is **established**, **not established**, or **not decided**. A question
is not decided when a term was not understood, a lookup failed, or a required fact was
missing.

- **CORE-E-8.** A question that is not decided MUST NOT be treated as established. It never
  permits an admission or an action. An agent MAY treat a question as not arising only when
  the agent itself has established that it does not arise, and its record says why. A
  message sent on no one's behalf, for example, has no authority to trace.
- **CORE-E-9.** What an agent tells the other party about a message it did not admit is one
  of four things: what more would let it admit the message (a `challenge`, CORE-M-8), that
  it declines (a `refuse`), that it could not decide (an `indeterminate`), or that the
  message used something it does not implement (an `unsupported`). A message that fails
  integrity comes first and is a case of its own: the agent's reply, if it gives one, is a
  `refuse` that carries nothing beyond a reason code, even when a fresh message would cure
  the failure. For a message that is intact, when a statement or the message fails and the
  sender could cure the failure with something more, such as a statement from an accepted
  source, one made by an accepted method, a fresher or a complete one, or a stronger
  approval, the agent asks for more: it names what it would accept and gives the reason.
  When nothing the sender could supply would cure it, the agent refuses. A failed statement
  is answered under this clause, and an absent one under CORE-E-10. Each reply carries a
  reason code from section 9, or one that the message context in force lists (CORE-X-2). The code MUST be one for a question that this agent, in this
  run, found not established or not decided, and its record MUST show that finding. When
  there are several such questions, the agent MAY give the code for any one of them, except
  that a code CORE-X-1 rules out for this party is not sent. The same holds for the reason
  recorded for an action that is not taken, where CORE-X-1 does not limit the record.

What the agent then does is the **outcome**. For a message it is one of **admit**, **ask for
more** or **refuse**. For an action it is one of **go**, **step-up authorization** or
**stop**. Step-up authorization means the action is held until an approval that meets
CORE-E-7 arrives. It is the outcome of the evaluation that asks, and it is never the last
outcome for the action: the action ends in go or in stop (CORE-E-14).

- **CORE-E-14. Holds.** An agent MAY hold a message, as it may hold an action, while its
  own principal or an approver decides. It MAY do so only where a profile or a rule in
  force says that person decides. The hold of an action is the outcome step-up
  authorization. The hold of a message is not an outcome: a message has no outcome until
  its evaluation ends in admit, ask for more or refuse. A held message is not admitted
  and has no effect (CORE-E-2), and a held action is not taken. The question put to the
  person is built as CORE-E-7 requires of an approval request, and it counts as one. The
  record MUST show the hold, the question, who was asked and the answer. After a yes,
  everything CORE-E-1 or CORE-E-4 requires is established again before the message is
  admitted or the action is taken. That includes the time window of a held message, judged when the
  answer arrives. After a no, or when no answer arrives in the time
  allowed, the message is refused or the action is stopped. The same follows at once, with no
  answer, when the principal stops the agent, or when the offer the question is about is
  validly withdrawn. The record MUST then show that the question is closed, and why. So the
  outcomes recorded for a held action are step-up authorization and then go or stop, in that
  order, and the outcome recorded for a held message is the one its evaluation ends in after
  the answer. An action that is not taken because another party could supply what it lacks is
  stopped. The agent MAY then ask that party, and the request is a new action.

### 5.4 Status and freshness

- **CORE-S-1.** Mandates, credentials, register entries and agreements can be withdrawn. A
  profile that defines one of these MUST define how its status is checked and how fresh a
  status answer must be.
- **CORE-S-2.** A cached decision MUST NOT outlive the expiry, withdrawal or change of
  anything it rested on. Before an action with lasting effect, mutable conditions MUST be
  checked again.
- **CORE-S-3.** An agent can pass on only authority it holds, and only as narrow as or
  narrower than it holds it. A chain of delegation MUST name each link, so that a receiver
  can see who acted for whom. An agent MUST NOT act as its principal; it acts for them.
- **CORE-S-4.** Silence alone ends no conversation, offer, request or agreement. An agent MAY
  discard the state of a conversation that it can recover from its record or no longer needs. It
  MUST stay able to decide on a valid later message. So it keeps what it needs for open
  requests, challenges and offers, for holds and how they closed, for replies it owes, for an
  `accept` with no final answer and a withdrawal that can cross it, and for duties that remain.
  The applicable replay and CORE-R-6 retention rules still apply.

## 6. The principal's own list, lookups and separation

How an agent finds out who is accepted for what is set by the trust framework layer. An
agent starts with its principal's own list and, for everyone else, asks a register through a
root the principal accepts. Four things about this hold whatever the profile, because other
parties and the principal rely on them.

- **CORE-K-1.** Entries in the principal's own list MUST be scoped to tasks or kinds of claim.
  An unscoped entry MUST NOT be read as trust for everything.
- **CORE-K-2.** An answer obtained by lookup MUST be verified like any other message, MUST
  carry its own expiry, and MUST be kept with the path that produced it.
- **CORE-K-3.** A principal MAY block a party in their own list. A block prevails over any
  register.
- **CORE-K-4.** An agent that acts for more than one principal MUST keep each principal's
  memory, policies and record apart.

CORE-K-4 also applies when adopting saved state without an ownership marker. The
implementation MUST establish the actor and party through local signed evidence. A
verified description in the checkpointed ledger that names only the actor can establish
that actor as its own party. A different party requires independent proof, such as a
locally signed outgoing envelope in the saved state that names the party.

The [reference architecture](02-reference-architecture.md#8-what-an-agent-keeps) describes
what an agent keeps and how the reference engine keeps it. It is not normative.

## 7. The record

The record is what an auditor reads. It shows each question the agent took up and how it
came out, not the machinery that decided it. A question that was not decided has an entry
like any other. An agent that runs the checks of Answerable Decision
Semantics writes one entry for each verdict a check gives, and that meets CORE-R-1. A
check that gives several verdicts in one evaluation has several entries.

- **CORE-R-1.** Except as CORE-R-2 allows under a flood, the agent MUST write one entry for
  every question it takes up about a message or an action (section 5), whether the result is
  established, not established or not decided, and one for every outcome, every request to its
  principal and the reply, every action taken and every result observed. These
  entries form one record for each principal. The decisions on spending limits and on approvals
  are in it with the rest, so that a reader can follow one action from start to end.
- **CORE-R-2.** Each entry MUST state what kind of entry it is, the time, the message or action
  it concerns by identifier and digest, and the configuration in force. An entry for a question
  MUST also state the question, its result, the reason code and the rule applied. An entry for
  an outcome MUST also state the outcome, the reason code and the rule applied. The other
  entries of CORE-R-1 record something that happened, not something the agent decided: a
  request to the principal and the reply, an action taken, or a result observed. Each of them
  MUST identify, by code or digest, what was asked, answered, done or observed. A request also
  states who was asked, the rule that requires the approval and the reason code of the hold. A
  reply also states who gave it, and an observed result its reason code where it has one.
  The entry for an action taken by sending a message MUST name both the action and the message,
  each by identifier and digest. When that message refuses a request because the agent stopped an
  action of its own, the entry MUST also name the stopped action in the same way. A reader can
  then test the reason that was given (CORE-E-9). The message itself does not name the action,
  so the other party learns nothing more from it (CORE-X-1). Messages refused for the rate
  limit alone (CORE-E-12) are the one exception to an entry of their own. The agent MAY record
  a run of them in one entry, which MUST state how many there were, the times of the first and
  the last, the reason, and the digests of at least the most recent, up to a bound the agent
  sets, which is at least one. The entry says how many digests were left out, if any were. No
  message that passed the rate limit may be recorded this way.
- **CORE-R-3.** The record MUST be append-only and MUST make later alteration detectable, for
  example by chaining each entry to the one before it.
- **CORE-R-4.** The integrity of a record shows that its entries were not changed. It does
  not show that nothing was left out. A claim of completeness needs a profile in the
  accountability layer that supports it.
- **CORE-R-5.** The record MUST hold enough for a third party, given the same rules and
  inputs, to reach the same verdicts.
- **CORE-R-6.** The record itself holds personal data. The accountability profile in force MUST
  say who may read it, for how long it is kept, and what is kept after the underlying data
  has been deleted.

## 8. Layers, profiles and configurations

### 8.1 The eleven layers

<!-- generated:layers from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Layer | Identifier | Question |
|---|---|---|
| Identity | `identity` | What names a party, and how is its key found? |
| Shared meaning | `meaning` | Do both sides read the terms the same way? |
| Delegated authority | `authority` | May this agent do this for this person? |
| Authenticity | `authenticity` | Is this statement really from its source? |
| Trust framework | `trust` | Why should I accept this party or source at all? |
| Reliance | `reliance` | How far should I rely on this, for this task? |
| Usage control | `usage-control` | What may be done with the data, and who enforces it? |
| Commitments | `commitments` | What was agreed, and is it binding? |
| Accountability and redress | `accountability` | What happens when something goes wrong? |
| Transport | `transport` | How does a message get there? |
| Data access | `data-access` | How does the content get there? |
<!-- /generated:layers -->

The identifier is the one a trace uses for the layer. Each layer has the IRI
`https://answerableagents.org/ns/layer/<identifier>`.

### 8.2 Profiles

- **CORE-L-1.** A profile MUST have a stable identifier and a version, MUST name the layer it
  belongs to, and MUST define everything that layer's document requires of a profile.
- **CORE-L-2.** A profile MUST state what it depends on in other layers and which combinations
  it does not support. Support for two profiles in different layers does not imply support for
  them together.
- **CORE-L-3.** A profile MUST state what it protects and what it does not, what it reveals to
  whom, and what it assumes.
- **CORE-L-4.** A profile MUST state how each failure it can meet maps to a verdict and a reason
  code. A profile that cannot perform a required protection MUST fail; it MUST NOT fall back to
  a weaker one without the configuration saying so.
- **CORE-L-5.** A profile is registered only when at least one trace shows it running, as set
  out in the conformance document.

### 8.3 Configurations

- **CORE-L-6.** A configuration names exactly one profile for each of the eleven layers, or marks a
  layer "not applicable" with a reason, and fixes any parameters the profiles leave open. A
  configuration with any layer unresolved MUST NOT be used. The description of CORE-L-16
  carries what a configuration fixes in three ways: the version of each profile, the version
  of each vocabulary, and a value for each parameter that a selected profile version leaves
  to the configuration. Everything else about a profile is fixed by its version.
- **CORE-L-7.** A configuration has an identifier. Messages name it (CORE-M-3).
- **CORE-L-8.** Changing the transport profile or the data access profile MUST NOT change the
  verdict of any check other than through the data actually disclosed. A transport is
  carriage; nothing is trusted because of how it arrived.

### 8.4 Describing and choosing

- **CORE-L-9.** An agent MUST be able to describe itself: the configurations it implements,
  the ones it accepts, and the operations it offers. Implementing a configuration and
  accepting it are different; an agent MAY accept fewer than it implements. Section 8.5 says
  how a description names configurations.
- **CORE-L-10.** A description is a claim. It MUST be verified like any other message before
  it is relied on, and it grants nothing.
- **CORE-L-11.** Two agents choose a configuration both accept. Each side's acceptance policy
  decides; the weakest shared option is not automatically acceptable. The choice MUST be
  bound into the messages that follow, so that neither side can later be moved to a weaker
  one unnoticed.
- **CORE-L-12.** An implementation SHOULD implement the baseline configuration, so that any
  two implementations have one configuration in common.
- **CORE-L-13.** An agent MUST have a signed statement of what it runs: its configurations,
  the tools its core can call, and the model or program that is its core. Record entries
  MUST name the statement in force. A tool that is not in the statement MUST NOT be callable.
  An entry that names a statement shows which statement its writer attributed the entry to.
  It does not show that the statement was signed or is true; the accountability layer says
  what a reader of the record may conclude (AC-10 to AC-16).

### 8.5 Identifiers and descriptions in RDF

A layer, a profile and a configuration are each named by an IRI and described in RDF, so
that what an agent supports and what two agents chose can be read by a program in the same
way as the content of a message.

| Thing | IRI | Example |
|---|---|---|
| Layer | `https://answerableagents.org/ns/layer/<layer>` | `https://answerableagents.org/ns/layer/identity` |
| Profile | `https://answerableagents.org/ns/profile/<layer>/<profile>` | `https://answerableagents.org/ns/profile/identity/pinned-key` |
| One version of a profile | The profile's IRI, then `/<version>` | `https://answerableagents.org/ns/profile/identity/pinned-key/0.1` |
| One version of a vocabulary | `https://answerableagents.org/ns/vocab/<list>/<version>` | `https://answerableagents.org/ns/vocab/reason-codes/0.1` |
| Configuration | `https://answerableagents.org/ns/config/<configuration>/<version>` | `https://answerableagents.org/ns/config/baseline/0.1` |
| A version of a specification | `https://answerableagents.org/ns/spec/<document>/<version>` | `https://answerableagents.org/ns/spec/core/0.7` |

The descriptions of the profiles in the layer documents, and of the baseline, public read
and entry configurations, are published as
[`answerable-profiles.ttl`](../../../packages/agent-reference/vocab/answerable-profiles.ttl),
with shapes in
[`answerable-profiles.shacl.ttl`](../../../packages/agent-reference/vocab/answerable-profiles.shacl.ttl).

- **CORE-L-14.** A profile MUST have an IRI. The identifier of CORE-L-1 is the last part of
  that IRI. The profile is described as a `prof:Profile` of the W3C Profiles Vocabulary. The
  description states its layer, its status, its versions, the standards it selects
  (`prof:isProfileOf`, by their own IRIs where they have one), and its resources with their
  roles (`prof:hasResource`): at least the section that specifies it.
- **CORE-L-15.** A profile's IRI does not change. A change to what the profile requires is a
  new version. The IRI of one version is the profile's IRI followed by `/` and the version,
  and a description whose version IRI and stated version disagree MUST NOT be used. A
  published version MUST NOT change. The description of a version MUST name its fixed text
  exactly once (`ans:definedAt`): the specifying section, or the defining file, at the
  commit that published the version. The name is a link that holds the full commit, so the
  text it gives cannot change. A vocabulary that is a file of its own also states that
  file's SHA-256 digest (`ans:sha256`). Vocabularies that share a file do not, because the
  digest would change with any one of them.
- **CORE-L-16.** A configuration MUST have an IRI that ends with its version, and a
  description in RDF. The description is one instantiation of this specification. It names:
  the version of Answerable Core it is written for (`dcterms:conformsTo`), and the version
  of Answerable Decision Semantics when its outlines are compared check by check; exactly
  one version of a profile for each of the eleven layers, by the IRI of that version
  (`ans:selects`), or the layer marked not applicable with a reason (`ans:notApplicable`),
  as CORE-L-6 requires; the version of each vocabulary it fixes (`ans:vocabulary`): exactly
  one version of the message context, of the reason codes, results, outcomes, kinds of
  message, ways of assuring, methods, actions and purposes, and at most one version of any
  other vocabulary; and exactly one value for each parameter a selected profile version
  leaves open (`ans:parameter`), taken from the values the parameter allows. A
  configuration that fixes two versions of one vocabulary, two values of one parameter, or
  no value for a parameter left open is unresolved and MUST NOT be used. A configuration
  names at most one settlement profile beside its commitments profile. A profile IRI
  without a version MUST NOT be selected. A description that does not meet the
  configuration shape MUST NOT be used. The shape cannot compare the text of an IRI with a
  stated version, count the versions of a vocabulary it does not list, or follow a
  parameter it is not told by name. So three rules are checked apart from the shape, for
  every configuration, and bind all the same: each selected version has the IRI that
  CORE-L-15 gives it; no vocabulary is fixed at two versions; and every parameter that any
  selected profile version leaves open (`ans:leavesOpen`) has exactly one value, one the
  parameter allows (`ans:allowedValue`).
- **CORE-L-17.** A published version of a configuration MUST NOT change. A different choice
  in any layer, a different version of a profile or of a vocabulary, or a different value
  of a parameter is a different configuration or a new version. Two agents that name the
  same configuration therefore apply the same profile versions and read the same
  vocabulary versions (CORE-L-11).
- **CORE-L-18.** An agent's description (CORE-L-9) names each configuration it implements
  (`ans:implements`) and each it accepts (`ans:accepts`) by IRI, and names the versions of
  the specifications it claims (`dcterms:conformsTo`), including one version of Answerable
  Core. Every configuration it accepts is one it implements. A message names the
  configuration chosen (CORE-M-3, CORE-L-11) by its identifier. A description in RDF grants
  nothing more than any other description does (CORE-L-10).

Here `ans:` is `https://answerableagents.org/ns#`. A description of an agent, in Turtle:

```turtle
<https://sam.example/agent#description> a awp:ImplementationDescription ;
    ans:implements <https://answerableagents.org/ns/config/baseline/0.1>,
        <https://answerableagents.org/ns/config/entry-email/0.1> ;
    ans:accepts <https://answerableagents.org/ns/config/baseline/0.1> ;
    dcterms:conformsTo <https://answerableagents.org/ns/spec/core/0.7> .
```

The baseline configuration, in part:

```turtle
<https://answerableagents.org/ns/config/baseline/0.1> a awp:Configuration, prof:Profile ;
    dcterms:identifier "baseline/0.1" ;
    dcterms:conformsTo <https://answerableagents.org/ns/spec/core/0.7> ;
    ans:selects <https://answerableagents.org/ns/profile/identity/pinned-key/0.1>,
        <https://answerableagents.org/ns/profile/authenticity/jws/0.1>,
        <https://answerableagents.org/ns/profile/transport/direct-http/0.1> ;
    ans:vocabulary <https://w3id.org/jeswr/awp/context/v1>,
        <https://answerableagents.org/ns/vocab/reason-codes/0.1>,
        <https://answerableagents.org/ns/vocab/uses/0.1> ;
    ans:parameter <https://answerableagents.org/ns/config/baseline/0.1/parameter/signature-algorithm> .

<https://answerableagents.org/ns/config/baseline/0.1/parameter/signature-algorithm>
    a schema:PropertyValue ;
    schema:propertyID <https://answerableagents.org/ns/parameter/signature-algorithm> ;
    schema:value "EdDSA" .
```

The RDF carries one parameter for the baseline: the signature algorithm, which the `jws`
profile leaves to the configuration. The baseline's other choices are fixed by the versions
of its profiles and vocabularies.

The reference implementation writes configuration identifiers in the older form
`https://w3id.org/jeswr/awp#config/<name>/<version>` in the message header. The description
of a configuration links the two with `ans:carriedAs`. The identifiers under
`https://w3id.org/jeswr/awp#` are not renamed in this draft.

## 9. Reason codes

A reason code explains a verdict. It never grants anything. Reason codes are a shared
vocabulary: they appear in refusals and other replies on the wire (CORE-E-9) and in the
record (CORE-R-2). The Answerable Core registry follows.

The registry is a SKOS concept scheme, `https://answerableagents.org/ns/reason-codes`. Each
group in the table is a top concept of the scheme. Each code is a concept that is
`skos:broader` its group, with the code as its `skos:notation`, a label and a definition. It
is published as
[`answerable-registries.ttl`](../../../packages/agent-reference/vocab/answerable-registries.ttl).
The IRI of a code is the one the message context already gives it,
`https://w3id.org/jeswr/awp#reason/<code>`, or `https://w3id.org/jeswr/awp#result/<code>`
for a code in the last two groups. Those IRIs are the members of the scheme. They are not
renamed. A code listed in two groups is one concept with two broader groups.

| Group | Codes |
|---|---|
| Integrity | `malformed`, `bounds-exceeded`, `unsigned-not-allowed`, `unknown-key`, `bad-signature`, `configuration-mismatch`, `sender-key-mismatch`, `wrong-audience`, `expired`, `not-yet-valid`, `lifetime-too-long`, `replay-conflict` |
| Interaction | `unsupported-configuration`, `unsupported-operation`, `unsupported-kind`, `unsupported-term`, `protocol-violation`, `terms-digest-mismatch`, `round-limit`, `conversation-closed` |
| Trust framework | `source-accepted`, `source-not-authoritative`, `source-unknown`, `lookup-failed`, `status-withdrawn`, `rule-not-accepted`, `deriver-not-accepted` |
| Inbound mandate | `representation-missing`, `representation-invalid`, `representation-expired`, `representation-out-of-scope`, `mandate-invalid`, `mandate-withdrawn`, `assurance-insufficient` |
| Policy | `not-authorised`, `prohibited`, `purpose-not-permitted`, `insufficient-scope`, `missing-context`, `indeterminate-policy`, `terms-not-acceptable`, `no-agreement` |
| Reliance | `stale-data`, `method-not-accepted`, `confidence-too-low`, `superseded-by-better-source`, `partial-result`, `completeness-not-established`, `structured-form-required` |
| Disclosure | `excessive-scope`, `minimal-disclosure`, `form-not-available`, `rule-unbounded`, `context-not-clear` |
| Outbound mandate limits and step-up authorization | `approval-required`, `approval-denied`, `limit-exceeded`, `budget-exceeded`, `stopped-by-principal` |
| Accountability | `evidence-invalid`, `evidence-missing`, `record-unavailable`, `derivation-not-verified` |
| Execution | `execution-failed`, `result-uncertain` |
| Pass | `intact`, `fits-conversation`, `source-accepted`, `authority-valid`, `terms-acceptable`, `fit-for-use`, `within-mandate`, `recipient-established`, `minimal-disclosure`, `terms-allow`, `within-limits`, `approval-given`, `evidence-complete`, `established-earlier` |
| Not applicable | `no-action`, `no-claims`, `no-principal`, `no-data`, `no-personal-data` |

A check that fails because something it depends on was refused, or could not be established,
reports the reason of that earlier failure. A mandate check that needs a registered role gives
`source-unknown` when no accepted source establishes the role. An action that needs a refused
statement stops with the reason for which the statement was refused. This changes neither the
reason that a reply gives when a needed kind of claim is not covered (CORE-E-10) nor what may
be sent (CORE-X-1).

Two checks can give `assurance-insufficient`: the inbound mandate, when an approval is weaker
than the receiver needs, and reliance, when a derived statement is assured in a weaker way than
the receiver accepts (DER-13a). The code's published definition covers both. The next version
of the registry lists it under Reliance as well.

One code is defined by this revision and is not yet in the table or in the published
registry: `unsigned-public-request`, in the Pass group, with the IRI
`https://answerableagents.org/ns/reason-codes/unsigned-public-request` (MW-1a). It means that a message with
no proof was accepted as a public request under CORE-E-1a: its form, time window, audience
and identifier were checked, and nothing was established about its sender or about
alteration on the way. The published registry (`reason-codes/0.1`) and `public-read/0.1`
are fixed and are not edited. `unsigned-public-request` is outside the published registry
through reason codes 0.2. The recording requirement applies when a public-read configuration
fixes a registry version that lists it. Codes of the Pass group are recorded and never sent
(CORE-X-2a, CORE-X-4), so no version of the message context needs to define it: the message
context defines no Pass code today, and `intact` is recorded without it. The requirement of
CORE-E-1a to record this code binds under a configuration that pins a registry version that
lists it. Under `public-read/0.1` the pinned registry has no code that says what CORE-E-1a
requires, so no implementation can meet that part of CORE-E-1a under that version. An
implementation there records the nearest code its pinned registry gives, and its claim says
that the recording rule of CORE-E-1a is not met (CF-10). The rest of CORE-E-1a applies under
every version. The code's IRI sits beside the IRIs of the group concepts, such as
`https://answerableagents.org/ns/reason-codes/pass`; a code is never given a group's name.

A question that is established carries a code from the Pass group, so that every entry for a
question has a reason code (CORE-R-2). The codes in the last group are the only ones a
question that does not arise can carry (CORE-E-8): the message proposes no action; it
carries no claim to rely on; it is made on no one's behalf; it carries no data that needs
terms; it carries no personal data. A question never fails to arise because of the
configuration: every configuration answers every question. A question whose answer was
established earlier in the same conversation is established, and its entry names the earlier
one, subject to CORE-S-2. Answerable Decision Semantics says which of its verdicts carries
which group (CORE-C-4, CORE-C-5).

- **CORE-X-1.** A reason code sent to another party MUST NOT reveal more than that party needs
  to act on it. The full reason stays in the sender's record.
- **CORE-X-2.** A reason code names a concept. A layer profile or a domain profile MAY add
  a reason code. So may two agents, through the shared meaning profile in force (SM-7). An
  added code is a concept in a scheme of its own. It MUST be `skos:broader` at least one
  concept of the registry, directly or through other added codes. A group is not a code and
  cannot be sent. So an added code that can be a reason for refusing MUST have, among its
  broader concepts, a registry code outside the Pass and Not applicable groups, unless the
  message context in force lists the added code itself. An existing registry concept MUST
  NOT be changed. A broader concept is added to the registry only by a new version of this
  document.
- **CORE-X-2a.** On the wire, the `reason` of a reply is a short code that the message
  context in force defines. Context version 1 is fixed and is not edited. It defines every
  registry code that can be a reason for refusing, and the codes of the reference scheme
  below except `amount-differs`, `payee-differs` and `receipt-mismatch`. Its shape admits
  no other value. A code the context does not define is not sent. The sender sends, of the
  code's broader concepts, the nearest that is a code the context defines and that is
  outside the Pass and Not applicable groups, and keeps the added code in its own record
  beside the code it sent. A group is skipped: the search goes on to codes further away,
  and CORE-X-2 makes sure one exists. So `amount-differs` and `payee-differs` are sent as
  `no-agreement`, and `receipt-mismatch` as `evidence-invalid`. An added code whose only
  registry parent is a group, such as `capacity` under Interaction, is sent as itself,
  because CORE-X-2 lets it be added only where the context defines it. When several codes
  are equally near, the sender picks one, as CORE-E-9 allows for several questions. That is
  what "a reason code from section 9" means in CORE-E-9 and in CORE-C-5: the code sent, and
  the code a verdict is compared by, is one the context defines; an added code refines it
  in the record. A later context version MAY define more codes.
- **CORE-X-3.** An agent can still meet a code it does not know: in a record or a trace it
  is given, or under a context version that lists codes its engine does not implement. It
  reads the code as its nearest broader concepts that it does know and that are outside the
  Pass and Not applicable groups. It learns them from the scheme of the profile that added
  the code, at the version the configuration fixes, or through the shared meaning profile
  in force. When several are equally near, it acts on all of them, as if each had been
  given. An agent MUST NOT treat a code it does not know as a code from the Pass or Not
  applicable group, whatever the code's broader concepts say. When every broader concept
  it knows is in one of those two groups, or it knows none, the code is a term it does not
  understand: the result is not decided (`unsupported-term`, SM-3).
- **CORE-X-4.** A refusal MUST still be a refusal when read as CORE-X-2a and CORE-X-3 say.
  A code that can only be read as a pass is not a reason for refusing anything.

The reason codes that the layer profiles and the reference implementation add, such as
`capacity` (broader: Interaction) and `receipt-mismatch` (broader: `evidence-invalid`), are
the scheme `https://answerableagents.org/ns/reason-codes/reference` in the same file.

## 10. Security and privacy considerations

This section is not normative. The requirements document maps the design to published lists
of risks. The [threat model of the architecture](07-threat-model.md) names the
adversaries, the parts that have to be trusted, and what remains unprotected.

The design assumes that the core can be deceived. That is why CORE-E-5 applies to every
action whatever proposed it, and why CORE-D-6 makes received content data. The reference
architecture meets both by giving the core no keys and no direct way to act, and by putting
every decision that matters in code the core cannot change. Code the core writes or runs
stays inside the core's own boundary: it has no keys, and its only way to cause an effect is
to propose an action. This document does not require that shape. It requires the result.
What remains is the quality of the rules and of the inputs to them: a mandate that allows too
much, a register that lists a bad actor, a domain profile that accepts a weak source. Those are
governance questions, and the layers make them visible instead of hiding them in a model.

A verifiable message links its parts together, and a record links messages to decisions. Both
create data about people. Profiles are required to say what they reveal and to whom (CORE-L-3),
and the record's retention and access are required to be stated (CORE-R-6). Forms of content
that reveal less are preferred when available (CORE-E-4, and CORE-OUT-4 in Answerable
Decision Semantics).

## 11. Conformance

Conformance to this document is judged on what crosses the wire and on what the record
shows. It is not judged on how the agent decided.

An implementation conforms to Answerable Core under a configuration when, for each scenario
the [conformance document](40-conformance.md) requires for that configuration, its run
matches the scenario's Core projection: it sends the same messages, reaches the same
outcomes, makes the same approval requests, gives a permitted reason code for each reply
and each decision, and keeps a record that meets section 7. A claim of conformance to
Answerable Core always names a configuration. The conformance document defines the
projection. It also says what is still missing before this claim can be tested on its own.

The order in which an implementation settled its questions, and the names it gives its
checks, are not part of this claim. Conformance to
[Answerable Decision Semantics](06-decision-semantics.md) is this claim plus a match of the
trace with the expected outline, check by check (its section 6). A match with the outline
is not by itself evidence for this claim: an outline leaves out the outcomes, what the
messages carried, the approval requests and the record.

## Revisions of 14 December 2026

The draft number stays at 0.7 until the configurations that name this document
(`dcterms:conformsTo`) are republished against the next draft.

- CORE-E-14 is new. It says when a message or an action may be held for the agent's own
  principal or an approver. The hold of an action is the outcome step-up authorization,
  which is never the last outcome for the action. The hold of a message is not an outcome.
- CORE-M-13 and CORE-E-1a are new. They state the contract for a public request, the one
  message that travels without a proof, and give its result the code
  `unsigned-public-request`. CORE-E-5 points to them. The code has an IRI in the
  `https://answerableagents.org/ns/reason-codes` scheme and binds from the configuration
  version that pins it. CORE-E-1a gives the order of precedence among the codes for a
  public request that is refused.
- An agent that runs the checks of Answerable Decision Semantics writes one record entry
  for each verdict, not one for each check.
- Section 11 no longer says that a match with an expected outline shows conformance to this
  document.

## Revisions of 17 December 2026

- CORE-E-1a gives the order of precedence the reference engine follows for a public
  request that is refused: `unsigned-not-allowed`, then `wrong-audience`, then `expired`,
  then `replay-conflict`. The earlier text put the time window before the audience.
- Section 9 no longer ties `unsigned-public-request` to a new version of the message
  context. Pass codes are recorded and never sent, so the code waits only on a registry
  version that lists it, pinned by `public-read/0.2`.

## Revisions of 28 December 2026

These changes bind a configuration published after them (CORE-L-15).

- CORE-E-11 lets a stopped agent end access that it gave itself, and nothing else. CORE-E-4
  points to it.
- Section 9 says that reliance can give `assurance-insufficient` (DER-13a), and that a check
  which fails because of an earlier failure reports the earlier reason.
- CORE-R-2 says which facts each kind of entry states. It asked for a question, a result, a
  reason and a rule on every entry, and an entry for a reply or an observed result has none.
- CORE-R-2 lets messages refused under a flood share one entry in the record. CORE-R-1 asked
  for one entry each, which gives a flood a way to fill the record.
- CORE-M-12 says that an agent can decline to describe itself, and what follows.

## Revisions of 29 December 2026

These changes bind a configuration published after them (CORE-L-15). On this date the reference
engine does not yet meet CORE-E-7, CORE-E-13, CORE-E-14, CORE-R-1 and CORE-R-2 as revised here,
and the published traces do not show them.

- CORE-E-13 says that a grant of one exact action leaves the checks on its data in place.
- CORE-R-1 says that decisions on limits and approvals are in the same record as everything
  else.
- CORE-R-2 makes the entry for a refusal name the stopped action that it explains.
- CORE-R-2 makes the entry for a message name the action that the message carries out.
- CORE-E-7 says when one approval covers both accepting an offer and delivering what it needs.
- CORE-E-14 closes a waiting question when the principal stops the agent, and when the offer it
  is about is withdrawn.
- CORE-E-1 says that a notice which only ends the exchange needs no authority. The text asked
  for a valid mandate even on a refusal.

## Revisions of 30 December 2026

These changes bind configuration versions first published after this revision. Previously published
configuration versions keep their prior Core rules (CORE-L-15).

- Section 9 adds the pass code `fits-conversation`, for the inbound check `conversation` of
  Answerable Decision Semantics. It is in version 0.2 of the reason codes.
- As an exception to CORE-X-2, reason codes 0.2 extends `intact` to otherwise intact final
  answers admitted late. A configuration that selects `signed-offer-acceptance` 0.2 MUST fix
  core reason codes 0.2.
- CORE-M-14 is new. It says what opens a conversation, that a party can ask for a description
  later, and what happens when two first offers cross.
- CORE-M-15 is new. It says how an `invoke` answers a challenge and sets the deadline for that
  answer and for a `deliver` correcting an earlier delivery after a challenge.
- CORE-M-16 is new. It says that a receipt reports on one thing, and when it acknowledges an
  `accept`.
- CORE-M-2 points to CORE-E-1 for a message that still counts after its time. CORE-M-11 says
  what a structured `deliver` names.
- CORE-M-12 says which notices do not close the conversation. CORE-E-1 points to it, and says
  when a final answer to an `accept` still counts after its time window.
- CORE-S-4 is new. It says what an agent keeps of a conversation that has gone quiet.
