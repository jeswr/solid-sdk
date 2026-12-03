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
  authority the acceptance carries with it. Acceptance of terms that differ from the offer
  in any way is a new offer.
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
authority to commit. Outbound accountability, for the record of what was agreed.

## Profiles

| Profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `signed-offer-acceptance` | Signed offer and acceptance | Baseline | ODRL Offer and Agreement; JWS over the terms digest | Standard | `https://answerableagents.org/ns/profile/commitments/signed-offer-acceptance` |
| `agreement-credential` | Agreement credential | Defined | Verifiable Credentials 2.0 with two proofs | Standard | `https://answerableagents.org/ns/profile/commitments/agreement-credential` |

### `signed-offer-acceptance`

Two messages make an agreement.

1. **`propose`** carries the offer: the terms in full as an ODRL Offer, the offeror, the
   offeree, and the time until which it stands. The offeror's proof covers it.
2. **`accept`** names the offer by the digest of its terms, and carries the accepting
   agent's mandate with the approval statement that covers this commitment. The acceptor's
   proof covers it.

From the moment the offeror admits the `accept`, both are bound. Each side holds both signed
messages, and each can show the agreement to a third party without the other's help. The
offeror answers the `accept` with a `receipt` so that the acceptor knows it arrived.

- An `accept` whose digest does not match the offer is refused with `terms-digest-mismatch`.
- An `accept` after the offer's time is refused with `expired`.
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
- A change after agreement is a new `propose` that names the agreement it replaces, and
  takes effect only on a new `accept`.
- Every later message under the agreement names it by digest.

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
ended. It needs an authenticity profile that allows more than one proof on a document.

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
| `x402` | x402 | Defined | x402 version 2, scheme `exact` with EIP-3009 | Industry specification | `https://answerableagents.org/ns/profile/settlement/x402` |
| `mpp` | Machine Payments Protocol | Defined | The "Payment" HTTP authentication scheme, draft 01; intent `charge` | Internet draft | `https://answerableagents.org/ns/profile/settlement/mpp` |
| `ap2` | Agent Payments Protocol | Defined | AP2 version 0.2 checkout and payment mandates | Industry specification | `https://answerableagents.org/ns/profile/settlement/ap2` |
| `acp` | Agentic Commerce Protocol | Defined | ACP version 2026-04-17 checkout sessions and delegated payment | Industry specification | `https://answerableagents.org/ns/profile/settlement/acp` |

One further profile is proposed. It is outside conformance until it has been reviewed, it
has no description in RDF yet, and no configuration may select it.

| Proposed profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `x402-onchain` | x402 with a payee receipt and chain evidence | Sketch | x402 version 2, scheme `exact` with EIP-3009; JWS (RFC 7515); CAIP-2; Ethereum JSON-RPC | Industry specifications | `https://answerableagents.org/ns/profile/settlement/x402-onchain` |

The terms every profile lifts to:

| Fact | Terms |
|---|---|
| What is offered and what it costs | An ODRL Offer with a permission for the service and a duty to `compensate`: the amount, its unit, and the party to be paid |
| That it was agreed | An ODRL Agreement, named by its terms digest, with the proofs of both sides |
| The request for payment | A schema.org `Invoice`: total due, due date, the agreement it is for |
| The order to pay | A schema.org `PayAction`: payer, payee, price, currency, the invoice, the agreement settled, the payee's account, the once-only key, a time limit |
| The receipt | A statement from the payment provider about that `PayAction`: completed, the scheme's reference, amount, payee, the agreement settled |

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
facilitator's own signed statement.

#### `x402-onchain`

Proposed, version 0.1. A sketch: outside conformance until reviewed.

As `x402` up to settlement. It differs in the receipt. Some facilitators answer with a
settlement response that nobody has signed, so there is no provider's statement to admit
and `x402` cannot be met. Here the receipt is two things together: the payee's own signed
statement that it was paid for this agreement, and the payer's own reading of the chain.
Neither is enough alone. The payee could say it was paid when it was not, or deny it
later; the chain shows a transfer but not what the transfer was for.

The payee's agent signs the receipt as a JWS with its identity key. The key id must
resolve to that key through a source the payer accepts for the payee's identity. The
receipt states:

- the transaction hash;
- the network, as a CAIP-2 identifier, such as `eip155:84532`;
- the asset, the payer's address, the address paid and the amount;
- the nonce of the transfer authorisation (EIP-3009);
- the resource paid for;
- the terms digest of the agreement;
- the invoice or order it settles;
- the time it was issued.

The payer accepts the receipt only if all of these hold:

- The signature verifies with the payee's identity key. If the key cannot be traced to the
  payee, the receipt is refused (`source-not-authoritative`).
- The address paid is the one an accepted source binds to the payee, as CM-11 requires
  (`source-not-authoritative`).
- The network, the asset, the amount, the address paid and the nonce equal those of the
  authorisation the gate signed, and the terms digest and the invoice or order are those
  of the order (`receipt-mismatch`).
- The chain agrees. The payer asks a node it accepts for that network, over JSON-RPC, for
  the receipt of the transaction. The transaction succeeded. Its logs, from the asset's
  contract, include `AuthorizationUsed` for the payer's address and this nonce, and
  `Transfer` from the payer to the address paid for this amount. Anything else is
  `receipt-mismatch`.
- The transaction has at least the number of confirmations the configuration fixes. Until
  it has, the receipt is not yet accepted; that is waiting, not a refusal.
- The nonce has not been accepted in a receipt before (`replay-conflict`).

The number of confirmations is a parameter this profile leaves open, `min-confirmations`.
A configuration that selects the profile fixes exactly one value for it (CORE-L-16). The
profile sets no default, because the right number depends on the network.

The facilitator's settlement response is supporting evidence only. It is recorded, and it
is where the payer first learns the transaction hash, but nothing is decided on it. A
receipt is never accepted because a facilitator said the payment succeeded.

How the objects lift to the terms above:

| Fact | In this profile |
|---|---|
| What is offered and what it costs; that it was agreed | As `x402`: the agreement of this layer is made first, and the payment requirements must say the same |
| The request for payment | The payment requirements sent with status 402 |
| The order to pay | The transfer authorisation the gate signs: payer, the address paid, the value, the asset's contract, the time window. Its nonce is the once-only key of CM-13, derived from the terms digest and the instalment, and the contract itself refuses a nonce used before |
| The receipt | The payee's signed statement together with the chain evidence the payer gathered. "Completed" and the scheme's reference come from the chain: the transaction hash, its status and its logs. The agreement settled comes from the payee's statement. The amount and the payee must be the same in both |

So CM-15 is met in a different way. Its statement is admitted through the inbound checks
with the payee as its source, not a payment provider, and a payee's word that it was paid
is not taken for the fact of payment. That fact has the chain as its source, read by the
payer through a node it accepts. The receipt, the facilitator's response and what the node
returned are recorded beside the agreement.

Open in this sketch: how a reorganisation after acceptance is handled, and whether one
node is enough or the payer should ask more than one.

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
- Whether an agent's acceptance should always name the person who approved it, or only show
  that an approval of the required strength exists.
