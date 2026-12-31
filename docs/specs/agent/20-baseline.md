<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39b) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11-c) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-34b) -->
# Baseline configuration

Draft 0.5, 13 November 2026.

Revised 14 December 2026, and 17 December 2026: the identity row and the limit on
unlinkability say that a party is named by a web address and its key by a thumbprint, as the
`pinned-key` section says; a query under `public-read/0.1` is a public catalogue query
(DA-18); BL-14 states which requests `public-read/0.1` lets travel without a proof and its
two known gaps. None of this changes what `baseline/0.1` or `public-read/0.1` selects. The
draft number is unchanged, as for the other documents revised on those dates.

Revised 28 December 2026: BL-1 says which configuration its scenarios are run under, and what a
configuration made from the baseline for one domain is. BL-9 has a representation verified
before the capacity of the configuration memory is checked, and gives the code for a step down.
The changes to BL-9 bind a configuration published after them, and `baseline/0.1` as published
is unchanged (CORE-L-15). BL-1 is a rule about claims, and applies to every claim to the
baseline made from this date.

## Why there is a baseline

The layers let communities choose. Choice alone does not let two agents talk: if every
implementation picks differently, none of them can talk to another. So this family
recommends one configuration that every implementation is asked to support (CORE-L-12). Two
agents that have nothing else in common have this.

The baseline is a floor to meet on. It is not the best choice in every layer, and the last
section says how to move up from it.

It was chosen by four rules.

1. Everything in it can be built today on published standards.
2. It has the fewest moving parts that still answer every check.
3. It needs no service that does not exist, except registers, which need an adapter.
4. Each profile in it can be swapped for a stronger one without touching the others.

## The Answerable baseline, `baseline/0.1`

| Layer | Profile | Why this one |
|---|---|---|
| Identity | `pinned-key` | A party is named by a web address, and its key by the key's thumbprint. The key is one the verifier already holds. No resolver to trust. |
| Shared meaning | `fixed-vocabulary` | Terms are agreed before the exchange, in a published domain profile. |
| Delegated authority | `mandate-signed` | One signed ODRL document. Stronger approval can be asked for when needed. |
| Authenticity | `jws` | The most widely implemented signature format. |
| Trust framework | `register-chain` | The principal's own list first, then a root and its registers. Strangers can be checked. |
| Reliance | `precedence-rules` | Age, method and an order of sources. No numbers to argue about. |
| Usage control | `odrl-rules` | Terms are decided by code alone, with three outcomes. |
| Commitments | `signed-offer-acceptance` | Two signed messages, tied by a digest. |
| Accountability | `local-ledger` | Each side keeps a signed chain of its own decisions. |
| Transport | `direct-http` | Every platform has it. The message is the body of a POST. |
| Data access | `by-value` | The data travels in the message. Nothing else has to be online. |

The IRI of the baseline is `https://answerableagents.org/ns/config/baseline/0.1`. Its
description in RDF names version 0.1 of each of these eleven profiles by IRI, `rdf-order`
for settlement, the versions of the vocabularies it fixes, and one parameter, the signature
algorithm EdDSA (CORE-L-16). The public read configuration is
`https://answerableagents.org/ns/config/public-read/0.1` and the entry configuration is
`https://answerableagents.org/ns/config/entry-email/0.1`.

The baseline supports derived statements with two kinds of assurance: `by-source`, where
the source answers a question over its own records and signs the answer, and `recomputed`,
where the inputs travel and the receiver runs the rule again. Neither needs anything beyond
signed statements.

Lookups against public services use the public read configuration, `public-read/0.1`: the
same profiles, with identity `anonymous` for the asker, data access `by-query`, and no
mandate, because the request is made on no one's behalf (CORE-IN-9). A query under this
configuration is a public catalogue query: it needs no grant and names no reader, and the
service answers it only from what its description offers to everyone (DA-18).

- **BL-14. Public requests under `public-read/0.1`.** The public read configuration lists
  two kinds of request that may travel without a proof: `describe` and `invoke`. A request
  of either kind with no proof is a public request (CORE-M-13) and is checked under
  CORE-E-1a. Record the integrity result under Answerable Core §9. The `jws` profile that the
  configuration selects applies to every message that carries a proof, which includes
  every answer the service gives. The asker verifies an answer with a key for the service
  that it has pinned or found through the register chain, as under the baseline. The
  baseline configuration lists no
  kind: under `baseline/0.1` every message carries a proof.
  Two things about `public-read/0.1` are known gaps, and a claim under it says so
  (CF-10). The registry version it pins does not list `unsigned-public-request`, so the
  recording rule of CORE-E-1a cannot be met under this version. The code is recorded and
  never sent, so it needs no new message context. Its use begins with a public-read
  configuration that fixes a registry version that lists it. `public-read/0.1` is not
  edited (Answerable Core, section 9). And the `direct-http` binding of the reference
  implementation rejects every message without a proof, so it does not yet carry a
  public request.

- **BL-1.** An implementation that claims to support the baseline MUST implement every profile
  in the table and the public read configuration, and MUST pass the conformance scenarios
  listed for the baseline in the conformance document. Those scenarios are about a mortgage, so
  they run under the mortgage domain's configurations (MG-5): `baseline-mortgage/0.1`, and
  `public-read-mortgage/0.1` for the product index.
  A **domain configuration** is one made from `baseline/0.1` or `public-read/0.1` by adding the
  versions of one domain's vocabularies, and by taking a later version of a profile the
  configuration already selects where the domain needs one. It adds no other profile and
  removes none. It is a configuration in its own right, with its own identifier and its own
  description in RDF (CORE-L-16), and its description MUST name the configuration it is made
  from and every profile whose version differs. A trace under a domain configuration is
  evidence for that configuration. It is evidence about the configuration it is made from only
  in the layers where both select the same profile version, and a claim that cites it for the
  baseline MUST list the layers where they differ.
- **BL-2.** An implementation that supports other configurations SHOULD also accept the
  baseline, unless its principal's policy forbids it for the task in hand. When it refuses,
  it says so with `unsupported-configuration` and lists what it does accept.

## What it needs around it

- A key for each agent's gate and a key each principal controls.
- A root and registers that answer in the form the trust framework layer defines, or an
  adapter in front of existing registers. For tests and closed groups the principal's own
  list is enough.
- A domain profile that names the vocabulary, the accepted kinds of source, the freshness
  limits and the approval levels for the task. The mortgage domain profile is the worked example.

## What it does not give

Stated plainly, so that nobody adopts it expecting more. The [threat model of the
baseline](22-baseline-threat-model.md) goes through the threats one by one.

- **No privacy beyond need-to-know.** Data is copied to the receiver. A whole signed
  statement is shown or none of it, unless its source will sign a narrower answer. The
  whole mandate is shown.
- **No unlinkability.** A party is named by a long-lived web address, and its key by a
  thumbprint that does not change while the key is in use. Receivers can compare notes.
- **No enforcement inside the receiver.** Terms are known and each honest agent enforces
  them; a dishonest receiver is dealt with after the fact.
- **No forum.** Each side holds evidence. Where to take it is left to the law that applies.
- **No proof of independent interoperation yet.** The conformance document says what
  evidence exists.

Alternative profiles include `mandate-credential` for authority, `selective-disclosure` and
`zk-query-proof` for authenticity, and `regulator-claim` for accountability. The two
authenticity profiles give derived statements the `proved` assurance. Other data access
profiles are `by-reference-solid`, `by-query` and `aggregate-mpc`.

## Starting from email

Most people and most organizations cannot adopt a new protocol in one step. They can receive
email. So the family defines an entry configuration that works over ordinary email, and a
way for two parties to move up from it one layer at a time.

### The entry configuration, `entry-email/0.1`

| Layer | Profile | Difference from the baseline |
|---|---|---|
| Identity | `email-endpoint` | A party is named by an address; its key is found from the domain. |
| Shared meaning | `plain-language-upgrade` | Prose can be read and answered. It cannot be evidence. |
| Delegated authority | `mandate-signed` | |
| Authenticity | `jws` | |
| Trust framework | `pinned-list` | Only parties the principal has listed. |
| Reliance | `precedence-rules` | |
| Usage control | `human-approval` | Anything the rules do not settle goes to the person. |
| Commitments | `signed-offer-acceptance` | |
| Accountability | `local-ledger` | |
| Transport | `email` | The verifiable message is an attachment. The body is prose. |
| Data access | `by-value` | |

A person with no agent reads the email and replies as they always have. A person with an
agent gets more: their agent verifies the attachment, knows who sent it and on whose
authority, and can answer in kind.

### The footer

An agent that sends a signed email under the entry configuration on behalf of a principal
adds a short footer to the body.

> Sent by Sam's agent, an automated assistant acting for Sam. It is an Answerable agent:
> this message is signed, says what the agent is allowed to do, and is recorded. You can
> reply as normal. If you use an agent of your own, it can check all of this for you. Get
> one that is Answerable too: *link*.

When the signed message carries no conformance claim it uses the neutral form: *Sent by Sam's
agent, an automated assistant acting for Sam. I use an agent that supports signed messages:
a signed copy of this message is attached. You can reply as normal. If you use an agent of
your own, it can check the signed copy for you. What this means, and how to get such an
agent:* link.

- **BL-3.** The footer MUST say that the message was sent by an automated agent and name
  whom it acts for (CORE-M-10).
- **BL-4.** The footer MUST NOT appear on a message that does not carry a verifiable
  message, and MUST NOT use the name Answerable unless the sender's signed statement of
  what it runs carries a claim of conformance (CF-10). It describes what is attached, not
  what the sender hopes to be.
- **BL-5.** The footer MUST NOT claim that the message is safe, verified or trustworthy.
  Those are conclusions for the receiver's own checks.
- **BL-6.** When the sender has a configured agent description address, the message MUST carry it in
  the `Agent-Description` header as one `https` address. Otherwise the sender MUST omit the header.
  The header is an unverified hint.
  Any description used for negotiation MUST be verified as a claim (CORE-L-10). The reference
  engine and pilot use the signed description exchange. They do not resolve the address, and
  the header never selects or upgrades a configuration. A receiver MUST NOT act on the footer
  text or follow its link.
- **BL-7.** The link leads to a page that explains what the footer means and how to get an
  agent that supports the same thing. The page MUST offer more than one route and MUST NOT
  require an account with the sender's own provider.

The page behind the link describes deployment options. The intended routes are adding an
adapter to an assistant the person already uses or using a hosted agent. Builders can also
run the reference agent.

### Moving up

- **BL-8.** When both sides have agents, selection uses the sender's verified description
  (CORE-L-10) and chooses the strongest configuration both accept (CORE-L-11). The reference
  engine and pilot discover capabilities through signed `describe` and `description` messages.
  If selection differs from the configuration used for discovery, they refuse it with
  `unsupported-configuration`.
- **BL-9.** Once two parties have exchanged messages under a configuration, an agent MUST NOT
  accept a message under a weaker one in the same conversation, and MUST ask its principal
  before accepting one in a new conversation with a party whose stronger configuration it
  remembers. An offer unordered with a remembered configuration also requires approval in a new
  conversation. A message refused because its configuration is weaker than the one in force in
  the conversation, or unordered with it, is refused with `configuration-mismatch`. An approval
  applies to the offered message and does not lower the party's remembered floor. The per-party
  memory survives restarts and uses the configured replay-set capacity as its size limit. The
  reference engine requires this capacity to be a positive safe integer. Time alone never
  expires an entry. When the memory is full and a new verified party needs an entry, the agent
  evicts only the least recently seen entry older than the replay window (the maximum message
  lifetime plus two clock-skew allowances). If no entry qualifies, the agent refuses with
  `capacity` before asking for configuration approval. The agent records each eviction with the
  party, its configuration floor, its last-seen time and the eviction time. It separately
  retains the most recent evicted parties and their floors across restarts, up to the
  replay-set capacity. A party with neither an active entry nor a retained eviction has no
  remembered floor. A retained eviction supplies the same floor as an active entry. An eviction
  without a configuration supplies an unknown floor. An offer from a key bound to that party
  requires approval in a new conversation while the floor is unknown. The first approved offer
  eligible to update the memory establishes the party's floor. When a party returns to the
  active memory, the agent carries its known floor forward and removes the eviction from the
  list. The agent leaves the configuration field absent when recording an eviction of an
  unknown floor. It records when an eviction supplied the floor for an approval request. On
  upgrade, the reference engine seeds a missing list from retained eviction records. If ledger
  verification fails, it warns before saving the migration. A record with no trusted head of
  its own restores floors and seeds any missing eviction budget from the self-consistent rows
  before the first failing row. Under a trusted head no row counts as verified, because the
  head authenticates only the whole chain. The remaining rows may supply unknown floors for
  identifiable parties only in spare slots. These floors leave active floors, verified
  evictions and the eviction budget intact. The agent discards them first when later evictions
  need room.

  The agent caps evictions in a rolling replay window and records an alert when the configured
  burst threshold is reached. The configured cap MUST be a positive integer below the
  replay-set capacity. The reference engine defaults to one quarter of that capacity, rounded
  down and bounded between 1 and 32, with evictions disabled when the capacity is at most 1. If
  the cap prevents an eviction known to be required, the agent refuses with `capacity` before
  requesting configuration approval. For an unbound signer whose representation would update
  configuration memory, the agent MUST verify the representation first. If it does not verify,
  the agent refuses the offer for that reason, whatever the memory holds. Only then does it
  check the capacity that would apply to the represented party, before requesting approval. So
  `capacity` never tells a signer that cannot show it acts for a party whether that party has
  an entry. If a held offer hits this capacity check on replay, the hold and unused approval
  remain available for retry while valid.

  When a new conversation starts through a verified key without a party binding, the agent
  requires approval if the host accepts a configuration declared stronger than the offer.
  The agent applies this rule even if the key claims to act for a party with a remembered
  floor. A key binding or a verified representation can identify the party for memory
  updates, which preserve its floor.
  A refusal based on a remembered floor advertises only accepted configurations that meet
  that floor, excluding the refused offer. An explicitly empty list closes the conversation
  without advertising alternatives.
- **BL-10.** Moving up changes profiles, never the checks. A record made under the entry
  configuration and one made under the baseline are read the same way.
- **BL-11.** The footer supplies no evidence of identity, authority or capability. Readable-copy
  parity checks the footer's exact wording and presence after signature verification. Mail with
  no structured part yields `no-structured-content`. An invalid signature yields `bad-signature`
  even if the footer was also altered.
- **BL-12.** The footer is part of the readable copy (TR-3). A sender derives it from the signed message
  alone, and a receiver's agent checks it with the rest of the readable copy. The named variant
  requires a conformance claim in the sender's own description carried in that signed message.
  Other signed messages use the neutral variant when they name a represented principal.
- **BL-13.** The link in the footer MUST be the same for every recipient and every message. It MUST NOT carry
  a query, an identifier or a redirect, and the message MUST NOT contain remote images or other content
  fetched when it is opened.

The same path continues above the baseline. A sector adopts a domain profile, then swaps in the
profiles its risks call for: selective disclosure where data is sensitive, a claim route where
there is a regulator, a joint computation where several parties each hold part of the
answer.

## Open questions

- Whether the entry configuration should allow `register-chain`, so that an email from a
  bank can be checked against a register on first contact.
