<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38d) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38c) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-38) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
<!-- AUTHORED-BY Codex GPT-6 (Brief 60-39c) -->
# Identity

Draft 0.5, 13 November 2026. Layer: plumbing.

Revised 14 December 2026: ID-8 says what a request with no named requester may carry. Under
`pinned-key`, a paragraph says which things are keyed by the party's address and which by
the key's thumbprint; it is a clarification and adds no requirement to version 0.1. The
paragraph on public requests in `anonymous` is version 0.2 of that profile, as its section
says. The draft number is unchanged because the configurations and the layer versions
published in the registry name it.

Revised 28 December 2026: ID-1 gives the code for a form of name that is not accepted. The
paragraph on approval pins lets the pin serve a reply to the sender it was approved for, and a
key accepted by hand with no expiry gets a default lifetime. Both are version 0.2 of
`pinned-key`.

Revised 30 December 2026: ID-4 asks a profile to say who may change the keys of a name and how long
an ended key can still be used, because a mandate can now name an agent and not its key (AU-3).
`pinned-key` answers both in its version 0.2. A profile version published before is not affected
(CORE-L-15).

The [trust roots draft](21-trust-roots.md) proposes a revision to key discovery.

**Question: what names a party, and how is its key found?**

## What this layer decides

Before a signature can be checked, the receiver needs the signer's key from somewhere other
than the message (CORE-IN-1). An identity profile says what kind of name a party goes by and
how a key is found for that name. It answers nothing else. Knowing whose key signed a message
does not say whether to accept the signer (trust framework), whether it may act for anyone
(delegated authority), or whether what it says is so (reliance).

An exchange has several names in it, and they are kept apart: the agent, the principal it
acts for, and the operator that runs it. A profile says how each is named.

## What an identity profile must define

- **ID-1. Names.** The form of identifier for agents, principals and operators. A message that
  names a party in a form the configuration does not accept is refused with
  `unsupported-configuration`. `sender-key-mismatch` is for a name in an accepted form whose
  key is another party's.
- **ID-2. Key discovery.** How a verifier gets the key for a name, from where, and what it
  trusts in doing so.
- **ID-3. Control.** What shows that a party controls a name, and what control does not show.
- **ID-4. Change.** How keys are rotated, how long a key may live, and how a lost or stolen
  key is replaced. Keys MUST have a stated lifetime. A blocked key MUST fail verification.
  A profile MUST say who may add, replace or end a key of a name, and what shows a verifier that
  they did. A signature with one of an agent's own signing keys MUST NOT be enough to add or
  replace a key of that agent. A thief could otherwise bring in another key and outlast the end of
  the stolen one. A profile MUST also state the longest time for which a verifier that has not
  learned that a key has ended can go on using it, on every route by which the profile accepts a
  key. A verifier that has learned of the end uses it from that moment, also when an older answer
  that says otherwise has not expired (CORE-S-2).
- **ID-5. Past signatures.** Which key was valid when the verifier first received or recorded
  the exact item. The verifier uses its own record of that instant and uses the current time
  for a new item.
- **ID-6. Linkability.** Whether the same name is seen by every party the holder deals with,
  and whether per-relationship names are possible.
- **ID-7. Who must be named.** Whether a requester must be named at all.
- **ID-8. A requester with no name.** A profile under which a requester is not named MUST
  say what such a request may carry and what the receiver may conclude from it. A request
  with no name has no key. The receiver MUST NOT take a name for the requester from the
  carriage, such as a network address, for any decision except the rate limit of
  CORE-E-12.

## Which checks draw on it

Inbound integrity (whose key signed it). Outbound recipient (is the other side the party
named). Inbound mandate, to tie the key of a message to the agent that the mandate names.

## Profiles

<!-- generated:profiles-12 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `pinned-key` | Web address with a pinned key | Baseline | JWK thumbprints (RFC 7638) | Standard | `https://answerableagents.org/ns/profile/identity/pinned-key` |
| `webid` | WebID | Defined | WebID, Controlled Identifiers 1.0 | Community draft, standard | `https://answerableagents.org/ns/profile/identity/webid` |
| `did` | Decentralized identifier | Defined | Decentralized Identifiers 1.0 | Standard | `https://answerableagents.org/ns/profile/identity/did` |
| `email-endpoint` | Email address as an endpoint | Defined | `mailto` identifiers | This work | `https://answerableagents.org/ns/profile/identity/email-endpoint` |
| `anonymous` | No identifier | Defined | | This work | `https://answerableagents.org/ns/profile/identity/anonymous` |
<!-- /generated:profiles-12 -->

### `pinned-key`

*Versions.* The use of an approval pin by the recipient check of a reply, and the default
lifetime of a key accepted by hand, added on 28 and 29 December 2026, and the paragraph on who
may change an agent's keys, added on 30 December 2026, are version 0.2 of
`pinned-key`. Version 0.1 is the text its registry entry pins
(`ans:definedAt`), and it is unchanged (CORE-L-15): a configuration that selects version 0.1 is
not bound by them. Version 0.2 has no description in the registry on 30 December 2026, so it
cannot yet be selected.

A party is named by a web address. Its key is identified by its thumbprint and is looked up
only in what the verifier already holds: its principal's own list, or an answer it obtained
through the trust framework profile, which carries the key for the party it names. A key
offered by the message itself, or a link in the message to a key, MUST be refused.

The two identifiers are kept apart everywhere. The party's web address names the party, and
it keys everything that has to survive a change of key: an entry in the principal's own
list or in a register (which binds a party to a key for a period), an agreement and its
parties, the counterparty of a mandate, the configuration remembered for a party (BL-9) and
the rate limit for a sender. The thumbprint names one key, and it keys only what is about
that key: the pin and its validity window, the block list, and the key identifier in a
proof. Rotating a key gives the same party a new thumbprint. It does not make a new party,
and nothing keyed by the party's address is lost or has to be agreed again. An approval pin
is bound to both the party and the exact key, as the paragraphs below say. This paragraph
is a clarification and adds no requirement to version 0.1 of this profile.

Nothing is fetched at verification time, so a party cannot be impersonated by taking over a
web page. The cost is that keys must be obtained beforehand or through a register. In the
baseline configuration, the register answer that says "North Bank is an authorized lender"
also carries North Bank's key, so one lookup serves both purposes.

Every entry in the principal's own list that accepts a key has an end (ID-4). A key that the
principal accepts by hand may state none. The entry then ends after a default lifetime that the
principal sets when they accept the key. The principal MAY set one default for all such keys,
and it then also applies to entries accepted before that have no end, counted from the day it
is first set. It never moves an end that an entry already has, and never revives an entry that
has ended. Until a default is set, an entry with no end accepts nothing. An agent under version
0.2 MUST NOT add an entry that accepts a key and has no end. A block needs no end.

Keys are rotated by publishing a new register entry or a new signed entry for the
principal's list. The old entry's end and the new entry's start are the same instant. The
start is inclusive and the end exclusive (ID-4). The verifier judges a key against the
first receipt or recording of the exact item in its own ledger or local record. It uses
the current time for a new item (ID-5). A signer's `issuedAt` or `createdAt` cannot
backdate a receipt or make a key valid before the start of its window. The reliance and age
checks still apply. The principal records lost or stolen keys in its block list. A
blocked key MUST fail every verification, including verification of previously admitted
items and verification with keys fetched from identity documents. A local pin's window
and block take precedence when the same key is fetched through WebID or DID.

When the principal approves a held message verified with a WebID or DID key, the verifier MUST
bind the approval to the exact key fingerprint, sender, purpose and expiry. The pin's validity
begins at local receipt of the held message. Only the purpose check, the retry of the held
message, and the recipient check of a reply to that sender for the approved purpose may use the
approval pin. The pin expires at the earlier of the expiry shown to the principal and the
expiry of the signed approval. The retry MUST try the saved key before consulting discovery and
MUST consume the approval and hold only once it accepts the message. A rejected retry leaves
both available while they remain valid. Record anchors, agreements, payments and other
verifiers use the general trust store, which contains only independently installed keys.

**Who may change an agent's keys.** The signing keys of an agent change in the two ways above, and in
no other: a register that the configuration accepts for the agent's identifier publishes a new entry,
or the verifier's own principal signs one. A register is accepted for this only when its stated policy
is to change an entry for whoever controls the identifier, and not on a signature by a key of the
agent alone (ID-4). An approval pin adds no signing key, serves only the uses stated above, and
cannot extend the life of the evidence under it. A block stops every use of it. An end of the key that
the verifier has learned of is applied at the first recorded receipt for the exact held message, and at
the current time for a new reply.

A configuration that selects this version MUST set the longest time for ID-4. A verifier MUST use an
answer from a register only until just before the earlier of the time it expires and the time it was
issued plus that longest time. An entry for an agent that the principal made by hand is allowed, and
MUST end no later than that longest time after the principal approved it. Copying or loading an answer
or an entry again does not start its time again.

Where the configuration has a register, a verifier that refuses a message with `unknown-key`, from a
sender whose name it knows, SHOULD ask it again, within the limits of CORE-IN-18, so that the message
can be accepted when it is sent again. It takes the address of the register from its principal's
roots, and not from the message. A key that the principal has blocked stays blocked, whatever the
register answers.

The verifier MUST keep the local provisioning time with each record-key delegation
and check the signer’s key window at that time on subsequent loads. A delegation
provisioned while its signer’s key was valid survives that key’s retirement. The
signer’s block status and the delegation’s own validity and claim scope still apply.
Existing Turtle and JSON trust stores may contain undated delegations. The verifier checks
their signers at local load time and logs a setup warning. Newly written trust files MUST
include the provisioning time.

### `webid`

A party is named by the address of a WebID profile document it controls, and the key is published
in that document as a verification method. The verifier fetches the document. Control of the
document is control of the name, so the security of this profile is the security of the web
server and of the name's registration. The fetch MUST be made safely: no private addresses,
bounded size, no redirects to other sites without re-checking.

This profile does not yet say who may change an agent's keys, or state the longest time that ID-4 asks
for, so it cannot be selected together with a mandate that names the agent by its identifier (AU-3).
With such a mandate, whoever controls the document, its server or its domain name could use the
mandate.

### `did`

A party is named by a decentralized identifier and the key is found by resolving it. The
profile parameter names the methods accepted. Each method has its own answers to ID-3 to ID-5,
and a configuration MUST list the methods it accepts instead of accepting all of them.

### `email-endpoint`

A party is reached at an email address. The address names a mailbox, not a person. This profile
MUST be combined with separate evidence of who controls the mailbox and for what: a prior
exchange, a challenge sent to the address, or a statement from a register. Control of a
mailbox shows control of a mailbox. It does not show that the sender may bind an
organization. Forwarding, shared mailboxes and reassignment are expected.

### `anonymous`

*Versions.* The paragraph on public requests added on 14 December 2026 is version 0.2 of
`anonymous`. Version 0.1 is the text its registry entry pins (`ans:definedAt`), and it is
unchanged (CORE-L-15): a configuration that selects version 0.1 is not bound by it. A
public request under it is still bound by CORE-M-13 and CORE-E-1a of Answerable Core, which
that paragraph restates for this profile. Version 0.2 has no description in the registry on
17 December 2026, so it cannot yet be selected.

The requester gives no name. This is the normal case for a public read: asking an index for
product records, or a register whether a lender is authorized. Answers are still signed by
the service. A service MUST NOT treat the absence of a name as a grant of anything beyond
what it offers to everyone.

A request under this profile is a public request (CORE-M-13). It names no sender, principal
or operator and carries no proof, because there is no name for a key to belong to. The
service checks it as CORE-E-1a says and records the result under Answerable Core §9. A request
that names a sender, a principal or an operator for the requester, or carries a proof, is not made under this profile: it is an ordinary message
and is checked as one under the identity profile the service uses for named parties.
Naming the service that is asked, as the audience, or naming an organization or a product
the question is about, is not naming the requester and does not take a request out of
this profile. The
profile's answers to ID-1 to ID-7 for the requester are therefore: no name, no key, no
control shown, nothing to rotate, no past signatures, nothing to link beyond what the
carriage shows, and no requirement to be named. The service itself is named, and its
answers are signed, under the identity profile it uses for named parties.

## Two identities people confuse

The agent's identity in this layer is the identity it signs messages with. The software that
runs the agent has a second identity inside its operator's systems, used to obtain its keys
and reach its stores. Work on workload identity (WIMSE, SPIFFE) covers that second one. It is
outside this layer, and CORE-L-13 is where the two meet: the signed statement of what an
agent runs.

## Open questions

- Per-relationship names, so that two lenders cannot tell they are dealing with the same
  person's agent. Possible with `did` and with pseudonyms in some credential formats. Not
  drafted.
- A profile for identifiers issued under a national wallet scheme.
