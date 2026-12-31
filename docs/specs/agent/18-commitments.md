<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38d) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38c) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-38) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
# Commitments

Draft 0.6, 13 November 2026. Layer 6 of the paper's seven gaps.

Revised 15 December 2026 after the review of 12 December 2026: `signed-offer-acceptance`
says how an agreement ends and how its state is checked; `agreement-credential` and `x402`
are marked Sketch, each with what it fixes and what it leaves open. The draft number is
unchanged because the published profile versions are pinned to it.

Revised 17 December 2026: the changes of 15 December 2026 to `signed-offer-acceptance` are
version 0.2 of that profile, as its section now says. What `agreement-credential` and `x402`
fix is described as their next version, not as version 0.1, and the rule that a Sketch
cannot be selected is a rule about the profile's status.

Revised 28 December 2026: CM-15 and the receipt row of the terms table admit a receipt in two
parts where the settlement profile says so. This is the change `x402-onchain` asked for. It
does not apply to a settlement profile whose text does not name it. Version 0.2 of
`signed-offer-acceptance` also says which purpose a message under an agreement may declare, and
names a term for the agreement that a proposal replaces.

Revised 29 December 2026: `signed-offer-acceptance` 0.2 says what a refused `accept` leaves in
effect, what happens when both parties propose a change at once, and what a step that arrives
too early gets. It also gives every `accept` one signed answer, which counts whenever it
arrives, and says what tells two agreements on like terms apart.

Revised 30 December 2026: `signed-offer-acceptance` 0.2 says how rounds of offers are counted,
what a second `accept` of the same offer gets, and that a `refuse` of an `accept` voids only the
agreement of the `accept` it names. A retry of a pending replacement or early end follows the same
final-answer rule. For configuration versions first published after this revision, CM-4 requires a
new `propose` for different terms. Previously published configuration versions keep their prior
CM-4 rule.

**Question: what was agreed, and is it binding?**

## What this layer decides

Agents exchange many messages that commit no one: questions, descriptions, product records,
quotes "subject to checks". At some point one message does commit someone. A commitments
profile says how that point is marked, what exactly is agreed, who is bound, and what each
side holds afterwards to show it.

The profile does not decide whether a court would enforce the agreement. That depends on the
law that applies. It does make sure the facts a court or an ombudsman would ask for exist
and can be checked: the exact terms, who offered, who accepted, on whose authority, and
when.

## What a commitments profile must define

- **CM-1. What is not a commitment.** Which message kinds never bind. A description, a
  product record and an indicative quote MUST be marked as not binding, and a receiver MUST
  NOT treat them as offers.
- **CM-2. The offer.** What an offer contains: the terms in full, who makes it, to whom, and
  until when it can be accepted.
- **CM-3. The terms digest.** How the exact terms are identified, so that both sides can be
  shown to have agreed to the same thing (CORE-M-7).
- **CM-4. The acceptance.** How acceptance refers to the offer, who can accept, and what
  authority the acceptance carries with it. A party that wants different terms MUST send a new
  offer.
- **CM-5. Approval.** Which commitments need approval and which need the principal's own
  approval. How approval is bound to the terms digest (CORE-OUT-7). The mandate identifies
  the authorized approver.
- **CM-6. When it takes effect.** The moment from which both are bound, and what each side
  must hold at that moment.
- **CM-7. Change and withdrawal.** How an offer is withdrawn before acceptance, how an
  agreement is changed or ended afterwards, and how that is recorded. Any cooling-off right
  the law gives is stated in the terms.
- **CM-8. Performance.** How steps taken under the agreement refer to it, and how completion
  is acknowledged.
- **CM-9. Who is bound.** That the agent binds its principal within its mandate and only
  within it. An acceptance outside the mandate does not bind the principal, and the
  accountability layer says who answers for it.

## Which checks draw on it

Outbound mandate, including limits and any need for step-up authorization, for making or
accepting an offer. Inbound mandate, for checking that an acceptance was made with
authority to commit. Outbound accountability, for the record of what was agreed. Under checks
0.2, the inbound conversation check draws on this layer for offer, acceptance and withdrawal
rules.

## Profiles

| Profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `signed-offer-acceptance` | Signed offer and acceptance | Baseline | ODRL Offer and Agreement; JWS over the terms digest | Standard | `https://answerableagents.org/ns/profile/commitments/signed-offer-acceptance` |
| `agreement-credential` | Agreement credential | Sketch | Verifiable Credentials 2.0 with two proofs | Standard | `https://answerableagents.org/ns/profile/commitments/agreement-credential` |

### `signed-offer-acceptance`

*Versions.* The four ways an agreement ends, the rule to read the state of an agreement before
each step, and the pending rule, all added on 15 December 2026, and the rule on the purpose of
later messages and the `replaces` term, added on 28 December 2026, and the rules for a refused
`accept`, for its one answer, for like terms and for a step that arrives too early, added on
29 December 2026, and the rule on rounds and the changes to
the rules for an `accept`, made on 30 December 2026, are version 0.2 of
`signed-offer-acceptance`. Version 0.1 is the text its registry entry pins (`ans:definedAt`),
and it is unchanged (CORE-L-15): a configuration that selects version 0.1 is not bound by
them. As an exception to CORE-X-2, reason codes 0.2 extends `intact` to otherwise intact final
answers admitted late. A configuration that selects `signed-offer-acceptance` 0.2 MUST fix
core reason codes 0.2. Version 0.2 has no description in the registry on 29 December 2026, so
it cannot yet be selected.

Two messages make an agreement.

1. **`propose`** carries the offer: the terms in full as an ODRL Offer, the offeror, the
   offeree, and the time until which it stands. The offeror's proof covers it.
2. **`accept`** names the offer by the digest of its terms, and carries the accepting
   agent's mandate with the approval statement that covers this commitment. The acceptor's
   proof covers it.

From the moment the offeror admits the `accept`, both are bound. Each side holds both signed
messages, and each can show the agreement to a third party without the other's help. The
offeror answers the `accept` with a `receipt` so that the acceptor knows it arrived.

- The first offer of terms in a negotiation MUST have round 1 and no `counters`. A proposal to
  change or end an agreement starts a new negotiation unless it counters an offer in that
  negotiation. A counter-offer MUST name the other party's current offer in the same negotiation
  in `counters` and use its round plus one. An admitted counter-offer supersedes the offer it
  names. Refuse a wrong link or round with `protocol-violation` and a valid round above the
  applicable limit with `round-limit`. A counter-offer need not be about the same operation,
  unless the domain profile says so.
- Apply the competing-acceptance and settled-offer rules below first. Otherwise, an `accept`
  whose digest does not match the offer is refused with `terms-digest-mismatch`.
- For a settled offer, use the final-answer rule below. While a live decision on one acceptance
  is pending, the competing-acceptance rule below applies to a different acceptance that
  passes integrity, including at or after the offer's deadline. Otherwise, an `accept` of an
  unsettled offer at or after the offer's deadline is refused with `expired`. Under checks
  0.2, [Decision Semantics §5.2](06-decision-semantics.md#52-inbound-checks) determines which
  fit reason takes precedence.
- An `accept` has one final answer. The offeror answers every verified `accept` of its own offer,
  from the party it made the offer to, with a signed `receipt` when it admits it and with a
  signed `refuse` that names it when it does not, whatever the reason: also when the `accept`
  arrives after its own validity or the offer's, after a withdrawal, or after the exchange is
  closed. A final `receipt` MUST name the identifier of the `accept` in `inReplyTo` and its
  digest in `body.ref`. The activity reported as completed MUST be admission of that `accept`.
  The acceptor admits this answer whenever it arrives, also after the validity of the message
  that carries it. An `indeterminate` or a `challenge` is not a final answer: the state of the
  agreement stays as it was.
- The first final answer settles the offer, except for a final refusal that this section says
  leaves the offer unchanged. The offeror records its decision before it sends the answer. It
  keeps that one answer with the offer for as long as its record holds the offer, gives it to
  every repeat of that `accept`, and never changes it. Where the answer is a `refuse`, the
  exchange closes, unless it holds an agreement that is in effect or pending, and a new
  agreement needs a new `propose`. If the approver declines an acceptance or the approval
  deadline passes without an answer, the offeror gives that acceptance a final `refuse`.
- While a live decision on an acceptance is pending, a different acceptance of the same offer
  from its offeree that passes integrity gets a provisional `indeterminate` with
  `missing-context` that names the new acceptance and changes no offer, agreement or
  conversation. Where that different acceptance is verified but arrives after its own time
  window closes, the offeror refuses it with `expired`. That refusal is final for that
  acceptance only. It does not settle the offer, and it leaves the pending decision and the
  exchange as they are. Record and keep that refusal with the offer. On an exact repeat of
  that `accept`, give the same refusal under the final-answer dispatch rules before applying
  any rule for a different acceptance. For a competing acceptance, the offeror MUST keep the
  replay key and structured message digest until the message's time window closes. It MUST
  refuse conflicting reuse under CORE-IN-2a. If the competing `accept` has no final answer,
  evaluate an identical redelivery afresh and give the answer then due. If it has a final
  answer, resend it or reproduce the same refusal under the settled-offer rule, without a new
  inbound verdict or outcome. If the receiver cannot retain the replay identity of a new
  competing acceptance, it refuses the delivery at integrity with `capacity`. This delivery
  failure is an exception to the final-answer requirement. The receiver MUST NOT send a signed
  `refuse` for that acceptance on this ground. The delivery failure changes no offer,
  agreement or conversation.
- Any other `accept` of a settled offer is refused, with `protocol-violation` where an
  `accept` was admitted and with `conversation-closed` where none was. That refusal touches
  neither the agreement nor its exchange. The offeror MAY discard the provisional reply or
  regenerate the refusal of a competing acceptance of a settled offer. It MUST record the
  refusal under CORE-R-1.
- An answer that cannot go out yet waits and does not change. A stop by the principal, a blocked
  recipient and a limit on messages hold a final answer back as they hold back any other message.
  The offeror sends it when they no longer apply.
- An acceptor that holds no final answer sends the same `accept` again, unchanged and under the
  same identifier, until it has one, the agreement ends by its own terms or by a recorded end, or the principal
  stops the agent. The offeror may never
  have received the first one, and it answers one that arrives late.
- A verified `refuse` of an `accept` voids only an agreement recorded for the exact `accept`
  it names. If there is such an agreement, the acceptor records it as void, stops performance,
  and accounts for effects it already attempted or completed.
- An agreement is named by the digest of its terms, so the same two parties cannot hold two
  with the same digest. A `propose` whose terms have the digest of an agreement between them
  that is in effect or pending is refused with `protocol-violation`, and so is an `accept` that
  would make a second one. An agreement that both have performed in full still counts until it
  ends in one of the ways below. Two orders for the same thing state something that tells them
  apart, such as an order number.
- An agent MUST NOT send an `accept` for a commitment its mandate marks as needing approval
  until the approver the mandate authorizes has approved the terms by digest. Where the
  principal's own approval is required, the principal must approve. The approval request
  shows the terms themselves, in words the gate builds from them.
- The offeror may withdraw its open offer with a signed `refuse` whose `ref` names its
  `propose` and whose body carries the matching terms digest. The offeree MUST refuse an
  invalid withdrawal with `protocol-violation`, including one from anyone other than the
  offeror, with a different digest, or naming a superseded offer. The offer deadline
  governs new acceptances. The offeror refuses an acceptance of a withdrawn offer with
  `conversation-closed`. A withdrawal crosses an acceptance if the offeree has already
  sent its acceptance and has received no acknowledgement from the offeror. When the
  offeree sends an acceptance under this rule, it MUST persist `crossingEligible` on the
  agreement. After the offer deadline, the offeree MUST admit a crossing withdrawal only
  if that marker is present and the signed envelope is valid at receipt. The offeree MUST
  void the agreement, remove its duties and pending plans, and stop performance. Its
  `agreement-voided` record MUST account for effects it already attempted or completed.
  Both sides record the withdrawal. The offeree MUST refuse a withdrawal after an acknowledgement with
  `protocol-violation`. The same reason applies after the deadline when the offer was
  never accepted or the agreement predates the marker.
- A change after agreement is a new `propose` that names the agreement it replaces, and takes
  effect only on a new `accept`. The terms name it with `replaces`, so that both signatures
  cover it. Its value is the digest of the agreement, or the digests of both agreements where
  the state is pending (below). An early end by agreement (next item) uses the same term. A
  `propose` is refused with `protocol-violation` when a digest in `replaces` is not that of an
  agreement between the same two parties that is in effect or pending. Message context version
  1 does not define `replaces`, and MW-11 refuses an undefined name. So a `propose` that
  changes or ends an agreement MUST carry the term only under a configuration whose message
  context defines it. Under any other, the terms name the agreement by its digest in words.
- An agreement ends in one of four ways, and in no other (CM-7). It ends at the time or on
  the condition its own terms state. It ends when it is replaced, from the moment the
  offeror admits the `accept` of the replacement, and each side learns of that moment as
  the next item says. It ends early by agreement: a `propose`
  that names the agreement and whose terms state that nothing further is due under it,
  taking effect on its `accept`. It is void under the crossing rule above. This version
  defines no message by which one party ends an agreement alone. A right to do so that the
  terms give, such as a cooling-off right, is used by the third way, and a party that
  refuses the `accept` the terms oblige it to give is in breach on the record.
- The state of an agreement is checked in the holder's own record, because nothing outside
  the two parties can change it (CORE-S-1). Before each step of performance, and before
  any action with lasting effect that rests on the agreement, the gate MUST read from its
  record made durable whether the agreement is in effect, replaced, ended, expired or
  void, at the time of that step (CORE-S-2). The answer is never cached across steps. A
  step under an agreement that is not in effect stops with `no-agreement`, or with
  `expired` when its time has passed.
- A replacement or an early end is **pending** for the acceptor from the time its gate lets the
  `accept` go until it holds the offeror's verified final `receipt` or `refuse` for that
  `accept`. The acceptor's record states pending, with the digest of the `accept`. The offeror
  is never pending: its record changes when it admits the `accept`, and it sends the `receipt`.
  While pending, the acceptor MUST NOT perform a step under the old agreement or under the new
  one, and MUST NOT take an action with lasting effect that rests on either: such a step waits.
  On a verified final `receipt` that names the identifier of the `accept` in `inReplyTo` and
  its digest in `body.ref`, the acceptor records the old agreement as replaced or ended and
  the new one as in effect, from the time the receipt states. The acceptor and offeror follow
  the retry and final-answer rules above. A verified `receipt` resolves the state whenever it
  arrives, also after the offer's validity has ended, because it shows the offeror admitted
  the `accept` in time. A verified `refuse` from the offeror that names that `accept` resolves
  it the other way: the old agreement is still in effect and the new one was never made. The
  offeror MUST NOT refuse an `accept` it has admitted, and MUST NOT admit one it has refused.
  This version defines no other message that resolves it. Until one of the two arrives the
  state stays pending, nothing is performed under either agreement, and the acceptor's gate
  tells its principal. The two parties MAY leave the state by a new `propose` and `accept`
  that names both agreements. An offeror that holds the old agreement as replaced by the new
  one admits both digests, because it cannot know that its `receipt` was lost. The terms of
  the new agreement name the old one, so this holds also when the entries about the old one
  have been removed from its record.
- The offeror refuses an `accept` with `no-agreement` when the agreement it would replace
  or end is not in effect in its own record. So where each party has accepted the other's
  replacement of the same agreement, both are refused, and the old agreement stands.
- A message that asks for a step while the state is pending is answered `indeterminate`
  with `missing-context` and is not used up. The same message, delivered again once the
  state is resolved, is judged as if it had just arrived. The receiver MAY instead keep the
  message and judge it itself at that moment. A kept message whose validity has ended by then is
  refused with `expired`, and that does not touch the agreement or any other step.
- The digest of the terms names an agreement between the two parties of the message. The
  same terms agreed with someone else are another agreement, which a change does not touch.
- Every later message under the agreement names it by digest. The purpose it declares, if it
  declares one, MUST be the purpose the agreed terms state or one narrower than it (UC-11). A
  message that declares another, or that declares one where the terms state none, is refused
  with `purpose-not-permitted`. A new `propose` is the exception. It MAY declare the purpose
  that its own terms propose, and until it is accepted that purpose permits nothing.

**Example.** North Bank sends an offer: a loan of 380,000 at 4.6 percent fixed for five
years, a fee of 995, valid for 14 days. Sam's mandate says any credit agreement needs Sam's
approval. The outbound gate asks Sam, showing the amount, rate, term, fee and the lender's
name as established by lookup. Sam approves with a passkey. The agent sends `accept` with
the digest of those terms. If the offer had carried a fee the product record did not
mention, the gate would have shown the difference, because it compares the offer with the
record the agent admitted earlier.

### `agreement-credential`

The agreement is one document: a verifiable credential whose subject is the terms, carrying
a proof from each party. It is easier to store, to show and to check than a pair of
messages, and it can carry a status entry so that either side can see whether it has been
ended. Sketch only. Version 0.1 is the text its registry entry pins (CORE-L-15). The two
lists below describe the next version: what it fixes, and what it still leaves open. None
of it is part of version 0.1.

What the next version fixes:

- **The offer.** A credential that carries the offeror's proof and no other is an offer
  (CM-2). It travels in a `propose`. It is never recorded as an agreement, whoever holds
  it and however it arrived.
- **The acceptance.** The acceptor adds its own proof over the same credential and returns
  it in an `accept`, with its mandate and the approval that covers the commitment, as
  under `signed-offer-acceptance`. The terms digest (CM-3) is the digest of the terms
  that are the credential's subject, computed as under `signed-offer-acceptance`, and
  the `propose` and the `accept` both carry it. A credential whose subject, parties,
  issuer or status entry differ from the offer in any way does not accept it. A party that
  wants it so MUST send a new offer (CM-4).
- **When both are bound.** From the moment the offeror admits the `accept` that carries
  the credential with both proofs verified (CM-6). That is the same event as under
  `signed-offer-acceptance`. Each side then holds the one credential with both proofs.
- **The proofs.** Each is a Data Integrity proof with cryptosuite `eddsa-rdfc-2022` and
  proof purpose `assertionMethod`, made with the key of the party it names. Each is
  verified on its own, in any order. A proof copied from another credential, or made for
  another purpose, fails with `evidence-invalid`. These proofs are evidence inside the
  content. The message that carries the credential is signed under the authenticity
  profile the configuration selects, whichever that is (CORE-L-2).
- **Expiry, withdrawal and change.** As under `signed-offer-acceptance`, with the
  credential in place of the pair of messages.

The profile's status is Sketch while the choices below are open, and while it is, a
configuration MUST NOT select any version of it and no claim of conformance may name it.
That is a rule about the profile's status, recorded in the registry; it is not part of the
text of version 0.1, which stays as published (CORE-L-15). The choices are to be declared
or fixed in a later version. The published traces of this profile
(`mortgage-main--commitments-agreement-credential.json` and its branch) are runs of an
incomplete version under a configuration that cannot be claimed: they show the profile
running (CORE-L-5) and are not evidence of conformance.

What the next version still leaves open, so that it is not yet complete (CORE-L-1):

- Which party publishes the status the entry points to, the form of the signed status
  answer, and how fresh that answer must be (CORE-S-1). Until this is fixed, a receiver
  MUST fetch the status again before each step of performance, MUST treat an answer it
  cannot fetch or verify as `indeterminate` (`lookup-failed`), and MUST treat an answer
  that says the agreement is suspended or ended as a failure (`status-withdrawn`).
- How one party ends the agreement through the status entry, and what the other must
  then hold (CM-7).
- The rule that lets a configuration select one authenticity profile for the message and
  use Data Integrity proofs for evidence inside it. That rule belongs to the authenticity
  layer. The published trace of this profile selects `jws` and carries two Data Integrity
  proofs.
- Agreements with more than two parties, and what completes one.

## Payment

A payment is a contract: money in return for a service. It is the plainest commitment an
agent makes for a person, and the one most often made today with nothing to show what was
offered or that the person agreed. Under every profile in this layer:

> A payment settles an agreement. An agent may pay only what a signed offer, accepted with
> authority, says is due, to the party that offer names, once.

So a payment is never a message kind of its own. It is a step of performance (CM-8) under
an agreement made by one of the profiles above, and it adds requirements of its own.

- **CM-10. Nothing is paid without an agreement.** The order to pay names an agreement the
  agent holds, with both proofs verified, in effect and not past its time
  (`no-agreement`, `expired`). A sentence in a message is not an agreement, however it is
  worded.
- **CM-11. The amount and the payee are the agreement's.** The amount and currency equal
  what the agreement says is due (`amount-differs`). The payee is the party the agreement
  names (`payee-differs`), and the account or address paid is bound to that party by a
  source the agent accepts for that (`source-not-authoritative`). An account taken from an
  invoice, an email or a web page is never enough.
- **CM-12. Within the mandate, and approved where it says so.** The mandate permits paying
  for this purpose, within its limit for one payment and its limit for a period
  (`not-authorised`, `limit-exceeded`). Where it requires approval, the person approves
  these terms: the request is built by the gate from the agreement and names the service,
  the payee as established by lookup, the amount and the limit that applies. The approval
  is bound to the terms digest and to the order.
- **CM-13. Once.** An amount due is ordered once. The order carries a key derived from
  the terms digest and the instalment, and a second order with the same key is refused
  (`replay-conflict`).
- **CM-14. What leaves can pay this and nothing else.** The instruction that leaves the
  gate is usable for this payee, this amount and this currency, until a stated time. The
  part of the agent that thinks never holds anything that can pay.
- **CM-15. The receipt is evidence.** The payment provider's confirmation is a statement
  admitted through the inbound checks, with the provider as its source. It must name the
  same agreement, payee, amount and currency as the order (`receipt-mismatch`), and it is
  recorded beside the agreement.
  Where no provider signs a confirmation, a settlement profile MAY define a receipt in two
  parts, and its text MUST then say what each part contains, how the two are matched with the
  order and when the second part is final enough to accept. The parts are:
  1. *Which agreement was settled.* A statement signed by the payee, or by an agent with
     authority to act for the payee, admitted through the inbound checks. It names the
     agreement, the order, the payee, the amount, the currency and the one transfer it is about.
  2. *That the transfer happened.* Evidence of that transfer from the system that carried it
     out, such as the record of a chain. The payer's agent obtains it itself, from a source it
     accepts for that system (`source-not-authoritative` otherwise), and never from the payee's
     statement.
  Neither part is a receipt alone. The payee's word does not show that money moved, and the
  system's record does not say what a transfer was for. Until both are held and both agree with
  the order and with each other, the payment is not complete, and the agent MUST NOT treat it
  as complete or order it again (CM-13). It may order it again only when the profile says what
  evidence shows that the transfer can no longer happen, and the agent holds that evidence.
  Parts that disagree give `receipt-mismatch`. Both parts are recorded beside the agreement.

Refunds, disputes and reversals follow the rules of the payment scheme used. The scheme's
reference is recorded with the agreement so that the two can be tied together.

### Settlement profiles

How the payment is expressed and carried is a choice of its own, made at the point of
payment. A configuration names one settlement profile beside its commitments profile. Whatever
is chosen, the profile lifts its own objects to the same terms, and CM-10 to CM-15 are
checked on those terms. A protocol that cannot supply a fact a check needs is not thereby
excused: the profile says where that fact comes from instead.

| Profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `rdf-order` | Described in RDF | Baseline | ODRL `compensate` duties; schema.org `Invoice` and `PayAction` | Standard | `https://answerableagents.org/ns/profile/settlement/rdf-order` |
| `x402` | x402 | Sketch | x402 version 2, scheme `exact` with EIP-3009 | Industry specification | `https://answerableagents.org/ns/profile/settlement/x402` |
| `mpp` | Machine Payments Protocol | Defined | The "Payment" HTTP authentication scheme, draft 01; intent `charge` | Internet draft | `https://answerableagents.org/ns/profile/settlement/mpp` |
| `ap2` | Agent Payments Protocol | Defined | AP2 version 0.2 checkout and payment mandates | Industry specification | `https://answerableagents.org/ns/profile/settlement/ap2` |
| `acp` | Agentic Commerce Protocol | Defined | ACP version 2026-04-17 checkout sessions and delegated payment | Industry specification | `https://answerableagents.org/ns/profile/settlement/acp` |

One further profile is proposed. It uses the receipt in two parts that CM-15 now allows. It is
not a profile of this layer yet. No configuration may select it until two things exist: its
description in RDF as a profile of this layer, with a version whose fixed text includes CM-15 as
revised on 28 December 2026; and a trace that shows it running (CORE-L-5).

| Proposed profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `x402-onchain` | x402 with a payee receipt and chain evidence | Sketch | x402 version 2, scheme `exact` with EIP-3009; a signed `receipt` message; CAIP-2; Ethereum JSON-RPC | Industry specifications | `https://answerableagents.org/ns/profile/settlement/x402-onchain` |

The terms every profile lifts to:

| Fact | Terms |
|---|---|
| What is offered and what it costs | An ODRL Offer with a permission for the service and a duty to `compensate`: the amount, its unit, and the party to be paid |
| That it was agreed | An ODRL Agreement, named by its terms digest, with the proofs of both sides |
| The request for payment | A schema.org `Invoice`: total due, due date, the agreement it is for |
| The order to pay | A schema.org `PayAction`: payer, payee, price, currency, the invoice, the agreement settled, the payee's account, the once-only key, a time limit |
| The receipt | A statement from the payment provider about that `PayAction`: completed, the scheme's reference, amount, payee, the agreement settled. Under a profile with a receipt in two parts (CM-15): that it completed and the scheme's reference come from the system that carried out the transfer, the agreement settled comes from the payee's statement, and the amount and the payee have to agree in both |

#### `rdf-order`

Every object is a document in those terms, carried in ordinary verifiable messages. The
payee's agent sends the invoice. The payer's gate checks CM-10 to CM-14, signs the order
and sends it to the payer's payment provider. The provider moves the money and answers
with the receipt. The payer's agent admits the receipt and passes it to the payee's agent
under the agreement. This profile needs nothing but the message format and a payment
provider that runs an agent.

#### `x402`

The payee's agent answers a request for the paid resource with HTTP status 402 and its
payment requirements. The requirements are lifted as the request for payment; the address
to pay must be bound to the payee by an accepted source. The gate signs a transfer
authorisation for exactly that recipient and value, within a time window, and the request
is sent again with it. A facilitator verifies and settles. The protocol has no offer or
acceptance, so the agreement of this layer is made first and the requirements must say
the same; and it does not sign the settlement response, so the receipt is the
facilitator's own signed statement. Sketch only. Version 0.1 is the text its registry
entry pins (CORE-L-15). The two lists below describe the next version: what it fixes about
the lifting, and what it still leaves open. None of it is part of version 0.1.

What the next version fixes about the lifting:

- **Which agreement.** The payment requirements name no agreement. The agreement is the
  one the payer's own record holds for the resource requested, made before the request
  under the commitments profile in force. The payer's gate finds it by the resource and
  the payee. When its record holds none, or more than one in effect, the gate signs
  nothing (`no-agreement`). Nothing in the 402 answer can choose the agreement.
- **The invoice.** The request for payment is the payer's own record: the total due and
  the agreement come from the agreement, never from the 402 answer. The due date is the
  time until which the agreement says the amount may be paid. When the agreement states
  none, it is the end of the agreement. The upper time bound of the authorisation MUST
  NOT be later than the due date.
- **The amount.** The asset has a currency and a number of decimal places, `d`. The
  amount in the requirements is a whole number of the asset's smallest unit, written
  without a sign, a point or leading zeros. The agreed amount is a decimal number in that
  currency. They agree only when the agreed amount multiplied by ten to the power `d` is
  a whole number equal to the amount in the requirements. The comparison is made on whole
  numbers. There is no rounding: an agreed amount with more than `d` decimal places, a
  different currency, or any difference is `amount-differs` (CM-11).
- **The asset is not taken from a message.** The network, the token and `d` are fixed
  before the exchange and outside it. A requirement that names another network or token
  is not a request for what was agreed (`no-agreement`).

What the next version still leaves open, so that it is not yet complete (CORE-L-1, CORE-L-6):

- The asset: the network, the token contract, the currency the token stands for and its
  number of decimal places. Version 0.1 does not take these from the configuration: its
  description declares no parameter for them, so a configuration has nothing to fix. The
  reference implementation reads them from host settings and accepts one network only,
  `eip155:84532`. Two agents that name the same configuration can therefore disagree on
  them. `x402-onchain` fixes one asset for this reason.
- Which facilitators are accepted, and the form of the facilitator's signed statement.

A version with an open choice and no declared parameter is not complete (CORE-L-6), so
the profile's status is Sketch, and while it is, a configuration MUST NOT select any
version of it and no claim of conformance may name it. That is a rule about the profile's
status, recorded in the registry; it is not part of the text of version 0.1, which stays
as published (CORE-L-15). The open choices are to be declared in a later version, each as a
parameter with its allowed values under `ans:leavesOpen`, once the protocol questions
above are settled. The published traces of this profile (`mortgage-main--settlement-x402.json`
and its branches) are runs of an incomplete version under a configuration that cannot be
claimed: they show the profile running (CORE-L-5) and are not evidence of conformance.

#### `x402-onchain`

Proposed, version 0.1. A sketch, and not selectable (see above).

**Why.** Under `x402` the receipt is a statement the facilitator signs. A facilitator's
native settlement response is unsigned; `x402` is still met when the facilitator signs a
separate statement beside it. Some facilitators sign nothing. This profile is for those.
Its receipt has the two parts of CM-15: the payee's signed statement of which agreement a
transfer settles, and evidence from the chain that the transfer happened. The sections below
say what each contains, how they are matched with the order, and when the chain's evidence is
final enough.

**Scope.** Version 0.1 covers one asset on one chain: USDC on Base Sepolia, network
`eip155:84532`, token contract `0x036CbD53842c5426634e7929541eC2318f3dCF7e`. The chain and
the contract are fixed by this profile, not taken from a message. So is the domain the
authorisation is signed under (EIP-712): name `USDC`, version `2`, chain 84532, and that
contract. Another deployment is added only by a new version.

**Before signing.** The payment requirements sent with status 402 are not the request for
payment by themselves: they carry no agreement and no due date. The gate reads them
together with its own record of the agreement and of the invoice. CM-10 to CM-14 hold
before anything is signed:

- The agreement is held, verified and in effect (CM-10).
- The requirement chosen from the 402 answer is for the approved resource, uses scheme
  `exact` with EIP-3009, and names the pinned network and token. Anything else is not a
  request for what was agreed, and the gate signs nothing (`no-agreement`).
- The amount in the requirements is exactly the agreed amount in the token's smallest
  unit. A conversion that is not exact is `amount-differs`. The address to pay is bound to
  the payee by an accepted source (CM-11).
- The mandate, its limits and any approval are checked, and an approval is bound to this
  order (CM-12).
- The gate reserves the once-only key for this agreement and instalment before it signs,
  in one step that cannot succeed twice (CM-13). It then picks a random 32-byte nonce, as
  x402 requires, and stores it with the order. The nonce is not the once-only key. The
  contract refuses a nonce only for one wallet on one token, so it cannot stop a second
  order from another wallet.
- The authorisation the gate signs names this wallet, this address, this value and both
  time bounds (CM-14). It is signed under the pinned domain. The requirement also states a
  domain name and version; if either differs from the pinned values the gate refuses, and
  never signs under a domain a message supplied. The gate stores the authorisation with
  the order.

**Telling the payee which order.** The x402 payload has no place for an agreement or an
order. So the gate also sends the order to the payee's agent as an ordinary verifiable
message, before the paid request or with it, as `rdf-order` carries its objects. The
message names the order, the agreement and its terms digest, the resource, and the paying
wallet and the nonce of the authorisation. It cannot pay anything. A nonce belongs to one
wallet, and two wallets may use the same one. So the payee ties a payment it has verified
to that message by five things together: the network, the token contract, the paying
wallet, the nonce and the resource. Its statement repeats what the message said. A payee
that finds no such message, or more than one, has nothing to state, and sends no receipt.

**The payee's statement.** The standard `PAYMENT-RESPONSE` stays as x402 defines it. The
payee's statement is a separate message of kind `receipt`, signed and checked as any
message is: audience, expiry, configuration, and the sender's authority to act for the
payee the agreement names. It states the transaction hash, the network (CAIP-2), the
token contract, the paying wallet, the address paid, the amount, the nonce, the resource,
the agreement and its terms digest, the order it settles, and the time of issue.

**Matching the order.** The payer finds the one stored, approved order the statement
names. Ten fields must equal that order and its stored authorisation: the network, the
token contract, the paying wallet, the address paid, the amount, the nonce, the resource,
the agreement, the terms digest, and the order. A difference is `receipt-mismatch`. Two
fields are not compared with the order, because the order was made before they existed.
The transaction hash is what the payer looks up, and the time of issue is checked as the
time of any message is. From here on the payer uses the stored order, never the
statement, for what to look for on the chain.

**The chain.** The payer asks a node it accepts as authoritative for this chain, over an
authenticated connection (`source-not-authoritative` otherwise). It looks the transaction
up by the hash the payee signed. A hash from the facilitator is a hint and no more. All
of these must hold:

- The receipt the node returns is for that hash and has status `0x1`.
- The transaction is a call to the pinned token's `transferWithAuthorization` with the
  stored authorisation: from, to, value, both time bounds and the nonce. Who submitted it
  does not matter; it may be the facilitator.
- The pinned contract emitted `AuthorizationUsed` for the order's wallet and nonce, and
  `Transfer` from that wallet to the address paid for the value, both decoded and both
  from that call. A transaction that makes the call inside a batch is admitted only with
  evidence that ties both events to that one call. Without it the receipt is not accepted.
- The block that holds the transaction is on the canonical chain: its hash is the hash the
  node gives for that height, in the same view of the chain used to count depth.
- The depth is at least `min-confirmations`.

A reverted transaction, a different call, or events that do not match are
`receipt-mismatch`. A transaction not yet found, too shallow, or a node that cannot be
reached is none of these: the payer waits.

**One authorisation for one amount due.** The reservation made before signing is never
released: not while the payer waits, not when the order completes, and not after a
reorganisation. In version 0.1 the gate signs one authorisation for an amount due and
never a second. While that authorisation is within its time bounds, the same signed
authorisation may be sent again; the contract lets it move the money at most once.

Once the authorisation has passed its upper bound, the gate stops sending it. The order
has not failed yet. A transfer made just before the bound can reach the required depth
after it, or come back after a reorganisation. So the payer goes on waiting under the same
reservation, and evidence of a valid transfer made within the bounds is accepted whenever
it arrives and completes the order. The amount due may be settled again, by a new
agreement or by other means, only when final evidence shows the authorisation was never
used: the node's finalized block has a time at or after the upper bound, and at that
block the contract's `authorizationState` for the paying wallet and the nonce is false.
Until then nothing else is paid for that amount due.

**Depth.** `min-confirmations` is a parameter this profile leaves open. The allowed
values are 1, 3, 6, 12 and 32, and a configuration fixes exactly one (CORE-L-16). The
block that holds the transaction counts as one, so the depth is the head's height minus
that block's height, plus one. The head is the node's latest block. On Base Sepolia that
is the sequencer's head. Depth there measures how much the sequencer has built on the
block. It is not finality on the chain beneath, and version 0.1 does not ask for that
before it accepts a receipt. The finalized block is used only for the rule above.

**Accepting once.** Acceptance is recorded in one step, once for the order and once for
the chain, token, wallet and nonce together. The record holds the block hash and the head
observed. While that completion stands, the same evidence presented again changes
nothing, and a different receipt for the order is `replay-conflict`. If the block later
leaves the canonical chain, the completion is void and the payer is waiting again, under
the same reservation and the same authorisation. Both records are cleared together in
one step. The payee's statement already admitted stays with the order, so the payer does
not depend on it being sent again: while it waits, the payer checks the stored statement's
transfer against the canonical chain and the depth, and a transfer whose block returns
completes the order again. A statement that arrives later still passes the usual inbound
checks.

**Lifting.** The offer, the agreement and the invoice are the payer's own records, with
the payment requirements as the payee's request against them. The order to pay is the
stored order with its authorisation. The receipt is the payee's statement and the chain
evidence together: that the transfer completed, and its reference, come from the chain;
which agreement it settles comes from the payee; the amount and the address must agree
in both and with the order. The facilitator's settlement response is recorded as
supporting evidence, and nothing is decided on it.

Still open: whether one node is enough, or the payer should ask more than one.

#### `mpp`

As `x402` in shape, with the HTTP authentication framework: a challenge bound to its
parameters, a credential that echoes the challenge and carries the payment proof, and a
receipt header. The agreement's terms digest travels in the challenge. A challenge is
used once.

#### `ap2`

The payee's agent signs a checkout object stating what is bought and for how much. With
the person present, the gate's approval is the trusted surface, and on approval the gate
issues two closed mandates in the person's name: one for the checkout, to the merchant,
and one for the payment, to the credential provider, each bound to the checkout by its
hash. Without the person present, the person signs open mandates ahead of time, with
limits and the agent's key, and the gate closes them. An open mandate's limits and this
layer's mandate rules must say the same, and the profile shows that they do. The closed
payment mandate is what meets CM-14.

#### `acp`

The payer's agent opens a checkout session with the payee's agent, and the session is
lifted as the request for payment. The gate asks the payment provider for a delegated
payment token with an allowance: one use, a maximum amount, this merchant, this session,
an expiry. The session is completed with that token. The protocol makes message
signatures optional; this profile requires them. The allowance is what meets CM-14, and
the protocol's idempotency key carries CM-13.

**Example.** The lender's decision in principle says a valuation is needed. Sam's agent
finds a valuer on a register it accepts. The valuer's agent offers a valuation for 450,
valid for seven days. Sam's mandate allows payments only with approval. The gate asks
Sam, showing the service, the valuer's name as the register gives it, the fee and the
limit. Sam approves, the agent accepts, and the valuer's agent sends its invoice. If the
invoice asked for 495, the gate would stop and tell Sam the difference. If it named an
account that an accepted source binds to someone else, the gate would stop. If a message
merely said "pay the valuation fee now to keep this decision", there would be no
agreement behind it and nothing would be paid.

## Open questions

- Lining up the offer and acceptance messages with existing contract formation rules in the
  main jurisdictions, including notices a consumer must be given before being bound.
- Agreements among more than two parties.
- A term for a cooling-off right. CM-7 has the terms state one in words. A term is worth
  defining when a sector that needs it says what it has to hold.
- Whether an agent's acceptance should always name the person who approved it, or only show
  that an approval of the required strength exists.
