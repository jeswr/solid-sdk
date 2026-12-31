<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
# Delegated authority

Draft 0.5, 13 November 2026. Layer 2 of the paper's seven gaps.

Revised 15 December 2026 after the review of 12 December 2026: AU-7a states how fresh a
status answer must be, and `mandate-signed` and `mandate-credential` say what a status
answer is. The draft number is unchanged because the published profile versions are
pinned to it.

Revised 17 December 2026: the changes of 15 December 2026 to `mandate-signed` and
`mandate-credential` are version 0.2 of each profile, as each section now says. Version 0.1,
the pinned text, is unchanged.

Revised 28 December 2026: under version 0.2 of `mandate-signed`, a mandate can name a status
key, which signs its status answers so that the principal's own key need not. It also says how
a status answer is fetched, how its dates are read against the checker's clock, and which
mandate a later message in a conversation rests on. Version 0.2 had not been registered, so its
number is unchanged. Version 0.1 is not affected.

Revised 29 December 2026: `mandate-signed` 0.2 says what a date with no time zone means.

Revised 30 December 2026: `mandate-signed` 0.2 says that a receipt is not judged by a status
answer.

Revised 30 December 2026: AU-3 ties a mandate that a principal signs to the agent's identifier, and
not to its key. Under version 0.2 of `mandate-signed` and of `mandate-credential`, a mandate
outlives an ordinary change of the agent's key. Version 0.1 of each is not affected (CORE-L-15).

Revised 30 December 2026: `mandate-signed` 0.2 says that an `invoke` sent again with a stronger
approval also carries the challenge binding of CORE-M-15.

**Question: may this agent do this for this person?**

## What this layer decides

An agent says it acts for Sam. A delegated authority profile says how that is shown: what Sam
signed, what it allows, how a receiver follows it back to Sam, how sure the receiver can be
that Sam really approved it, and how it is withdrawn.

The core keeps four things apart that are often run together (CORE-D-3). Representation:
this agent acts for Sam. Authorization: Sam allows this action. Trust: the receiver's view of
Sam or the agent. Competence: whether Sam is someone who can do this at all, such as a
company officer who can bind the company. A profile in this layer covers the first two. The
trust framework layer covers the third, and a domain profile states the fourth.

## What a delegated authority profile must define

- **AU-1. The mandate.** What is signed: which actions, for which purposes, with which
  parties or kinds of party, within which limits, from when until when, which actions
  need approval first, and who may give it: the principal, or a designated approver named
  as a person or as a role in an organization. In ODRL's words the principal is the assigner and the
  agent is the assignee.
- **AU-2. Who can grant.** Whose signature makes a mandate effective, and how the receiver
  ties that signature to the principal.
- **AU-3. Binding to the agent.** How the mandate is tied to the agent, so that a copied
  mandate is useless to another agent. A mandate that a principal signs MUST name the agent by its
  identifier, and not by a key. The identity profile in force says which keys that identifier
  has, and when (ID-2, ID-4). A grant that a server issues again for each new key MAY be bound to
  the key instead. A profile MUST say what stops a stolen key of the agent from being used with a
  mandate, and how soon.
- **AU-4. Approval and its strength.** How the mandate records the way the principal
  approved it, and the levels of approval the profile can express.
- **AU-5. Asking for more.** How a receiver states the level it requires for an action, and
  how an agent obtains and presents a stronger approval.
- **AU-6. Passing it on.** Whether an agent can delegate further, and the rule that what is
  passed on is never wider than what is held (CORE-S-3). Each link in a chain is named.
- **AU-7. Status.** How a mandate is suspended or withdrawn, how a receiver checks, and how
  fresh the answer must be (CORE-S-1).
- **AU-7a. How fresh.** A status answer states the time it was made. Unless a profile
  states a stricter rule, these hold. For an action with lasting effect, a status answer
  is fresh only when it was made at or after the time the checker began to decide that
  action: for a receiver, the time it received the message; for an agent's own gate, the
  time the action was proposed. An earlier answer MUST NOT be used for it (CORE-S-2). It
  is also used only while it is valid: the action MUST be decided before the time the
  answer states it expires. When an action is held, for an approval or for any other
  reason, the status MUST be fetched again when the action resumes, and the answer used
  is one made at or after the time it resumed. For
  anything else, an answer MAY be used again until the earliest of the time it states it
  expires, the end of the mandate, and the end of the conversation it was fetched in.
  Every status answer MUST be verified and MUST state when it expires (CORE-K-2). An
  answer that states no expiry, or whose expiry has passed, is not used for any
  decision: it gives `indeterminate` (`lookup-failed`). A status that cannot be fetched
  or verified when a fresh answer is needed gives `indeterminate` (`lookup-failed`),
  never a pass. A status of withdrawn gives a failure with `mandate-withdrawn`, and so
  does a status of suspended for as long as it lasts.
- **AU-8. What it reveals.** What a receiver learns about the principal from the mandate
  beyond what the action needs.

## Which checks draw on it

The inbound mandate check verifies the sender's mandate. The outbound mandate check
enforces permissions and limits, and determines when the gate must hold an action for
step-up authorization.

## Profiles

<!-- generated:profiles-14 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `mandate-signed` | Signed mandate, stronger approval on request | Baseline | ODRL 2.2 in a JWS; RFC 9470; WebAuthn | Standard | `https://answerableagents.org/ns/profile/authority/mandate-signed` |
| `mandate-credential` | Mandate as a verifiable credential | Defined | Verifiable Credentials 2.0; Bitstring Status List | Standard | `https://answerableagents.org/ns/profile/authority/mandate-credential` |
| `authorization-server` | Grant from an authorization server | Sketch | RFC 9396, RFC 8693, or GNAP (RFC 9635) | Standard | `https://answerableagents.org/ns/profile/authority/authorization-server` |
| `agent-registry` | Agent registry | Sketch | Agent registries | Draft | `https://answerableagents.org/ns/profile/authority/agent-registry` |
<!-- /generated:profiles-14 -->

### `mandate-signed`

*Versions.* The form of a status answer, and the rule for a mandate that names no place to check
status, added on 15 December 2026, the status key, added on 28 December 2026, the rule that
every date and time states its time zone, added on 29 December 2026, and the binding to the
agent's identifier and the CORE-M-15 challenge binding for an `invoke` retried with stronger
approval, both added on 30 December 2026, are version 0.2 of `mandate-signed`. Version 0.1 is
the text its registry entry pins (`ans:definedAt`) and it is unchanged (CORE-L-15). CORE-M-15
applies to configurations governed by the Core revision of 30 December 2026, including those
that select `mandate-signed` 0.1. Version 0.2 has no description in the registry on 30 December
2026, so it cannot yet be selected.

The mandate is an ODRL policy, signed as a JWS with a key the principal controls. It names the
agent by its identifier (AU-3), lists permissions and prohibitions, and marks the actions
that need approval first. (Version 0.1 names the agent by its key thumbprint (AU-3).) It has a start and an end. Each of them, and every date and time in a
limit, states its time zone. One that does not cannot be read. Where it is the start or the
end, the whole mandate permits nothing. Where it is in a permission, that permission permits
nothing. Where it is in a prohibition or a duty, every action that the rule could cover is not
decided. The check then gives `indeterminate` (`unsupported-term`), except where another
permission that can be read allows the action and no such prohibition or duty could cover it.

A permission is read as written. A permission to use something does not let the agent
disclose it, pay for it, accept an offer about it or pass authority on: each of those has
to be permitted by name (CORE-OUT-2a). A person who writes "may use my payslip for this
application" has not said "may send my payslip to anyone".

**The agent and its keys.** The mandate says who the agent is. The identity profile in force says
which keys the agent has. These rules hold.

- *One agent, by its identifier.* The expanded signed policy MUST have exactly one `odrl:assignee`, an
  IRI, stated for the whole policy: the agent's identifier. No rule in it may add or replace an
  assignee. The policy MUST NOT state or limit the key the agent signs messages with. A checker
  refuses any other policy with `representation-invalid`. The status key and the key named in the
  policy's own proof have other roles, and do not count.
- *Which messages it covers.* The integrity check comes first. It says whether the key that signed
  the message was the sender's, judged at the time ID-5 gives. Then the checker looks at the binding,
  the dates and the status, in this order. The binding holds only when the assignee and that sender
  are the same string. Otherwise the mandate check fails with `representation-invalid`. A mandate is
  in force from its start until just before its end. The mandate MUST be in force when
  the decision relies on it. On a retry under CORE-C-7, this check is required even if the mandate was
  in force when the run started.
- *A change of key.* An ordinary change of the agent's key ends neither the mandate nor a
  conversation or an agreement. Every other check still applies to each message. A message signed
  with the old key, and first received at or after the end of that key, fails its integrity check,
  also when the receiver learns of the end only before it decides. The agent can send the request
  again as a new message, with a new identifier, signed with the new key. An approval that is bound to
  one message or one key covers only that one.
- *Held messages.* An ordinary change of key while a message is held does not undo the check of its
  key. When the message is taken up again, every check runs again, for blocks, dates and status as
  they are then (CORE-C-7).
- *Whoever can sign.* Anyone who can use a key that the identity profile gives for the agent can use
  the mandate, and so can anyone who can change those keys. A receiver cannot tell two holders of
  one key apart. An agent's signing keys MUST NOT be shared with anyone who is not to have the
  mandate.
- *One identifier, one agent.* An identifier MUST NOT pass to another agent. A successor gets an
  identifier of its own. This rule cannot stop somebody who takes over an address against the will of
  its owner. That person can use the mandates in force that name it, if the identity profile
  accepts a signing key that they control.
- *Which identity profile.* A configuration that selects this version MUST select an identity
  profile version that says who may change an agent's keys, and the longest time for which an ended
  key can still be used, on every route it accepts (ID-4).

**A stolen key.** When an operator learns that somebody else may be able to use a key of the agent, or
to change its keys:

- The operator MUST stop using the affected signing setup, including when the suspected compromise is
  in the way its keys are changed. It MUST tell, without delay,
  whoever may change the agent's keys, so that the keys are ended or blocked, and every principal and
  issuer it knows of whose mandate names the agent.
- A principal that learns of it SHOULD withdraw each of those mandates at once, also one that has not
  started yet.
- A principal or issuer that learns of it MUST issue or release a new mandate only for a new
  identifier, whose signing keys, and the ways to change them, were not exposed. It MUST NOT name the
  old identifier in a new mandate again. A false alarm does not undo this, or a withdrawal.

*What stops the thief.* The stolen key is not a key of the new identifier, so it gives no use of the
new mandate, whatever a receiver still believes about the old one. For the old mandate, three things
count. A verified withdrawal ends the mandate's authority, except that CORE-E-11 still allows the agent
to end access it granted under that mandate. A block of the key stops every use of
that key, also for a message that was received earlier and is not decided. The end of the key, once
learned, excludes it for messages first received at or after that end. If the thief can
establish another accepted key for the old identifier, a receiver can still accept it under an otherwise
valid mandate whose withdrawal it has yet to verify.

*What it costs.* The principal signs again. The others have to get to know the agent under its new
identifier, which cannot continue conversations of the old one. Those conversations and their
agreements end under their own rules, and the change itself neither transfers nor ends an agreement.
Principals, issuers and receivers that never learn of the theft may go on issuing or accepting mandates
for the old identifier.

**Approval levels.** The mandate carries an approval statement saying how the principal
approved it. Three levels are defined:

| Level | Meaning | Evidence |
|---|---|---|
| `declared` | The principal's key signed it. Nothing shows how the key was unlocked. | The signature |
| `user-verified` | The principal unlocked the key with something only they have or are, on their own device | A passkey assertion with user verification |
| `attested` | An identity provider the receiver accepts attests that this person approved this mandate, by a stated method such as a certified face check | The provider's signed attestation, naming the mandate by digest, the method and the time |

The three levels stay a list in this profile. They are not published as a concept scheme:
their order is one of strength, not of broader and narrower meaning, and `attested` is not
a kind of `user-verified`.

**Asking for more.** A receiver sets the level it needs for each kind of action. When the level
presented is too low, the mandate verdict is `ask-more` with reason `assurance-insufficient`,
and the receiver sends a `challenge` naming the level and the methods it accepts. When the
receiver asks for stronger approval of the mandate itself (CORE-IN-8), the outbound gate asks
the principal to approve the same mandate at that level. The gate builds the request. The agent
attaches the new approval statement and sends the request with a new identifier and the same
content, adding the challenge binding where CORE-M-15 requires it. When the receiver asks for
stronger approval of the action, the gate asks the approver the mandate authorizes for that
action (CORE-OUT-7, CORE-OUT-8).

The receiver checks the identity provider through its trust framework profile, like any other
source: is this provider accepted for attesting approvals at this level.

**Status.** A mandate ends at its end date. To end it sooner the principal withdraws it with a
signed withdrawal, which the agent's own gate obeys at once and which is
published where the mandate says status can be checked. The mandate names that place. A status
answer is a signed statement. It names the mandate by digest, says whether the mandate is
withdrawn, and states the time it was made and the time it expires. A withdrawal is a status
answer that says the mandate is withdrawn. A withdrawn mandate does not come back: the
principal signs a new one. A receiver checks status before any action with lasting
effect, and AU-7a says how fresh the answer must be. A mandate that names no place to
check status cannot be shown to be in force: for an action with lasting effect the check
gives `indeterminate` (`lookup-failed`).

- *Fetching.* The place comes from a mandate that another party shows, so the checker does not
  choose the address. It MUST fetch over HTTPS, and only from public addresses, checked after
  name resolution and after every redirect. A deployment for a closed network MAY list further
  addresses it allows. The request MUST carry no credentials. The checker MUST bound how long it
  waits for one answer. For mandates that other parties show, it MUST also bound how many fetches
  it makes for one principal and to one host in a stated period. A fetch that one of these rules
  prevents gives `indeterminate` (`lookup-failed`).
- *Dates.* An answer that says the mandate is in force is not used when its time of making is
  later than the checker's clock, because it could have been signed long before the action it is
  meant to cover. A withdrawal counts whatever time of making it states. AU-7a allows no
  difference between clocks, so a signer whose clock is behind gives answers that are not used:
  the action waits or stops, and never passes. A signer SHOULD state the time to the millisecond.
- *Withdrawals.* A withdrawal that is verified before it expires counts from that moment and
  for good, also when it was made before the check began, when the mandate has not started yet,
  and however it arrived. A receiver MUST accept one that is handed to it directly, together
  with the mandate if the receiver has not seen that mandate: the mandate names the keys that may sign the withdrawal. A receiver that
  bounds how many withdrawals it keeps MUST NOT let that bound bring a withdrawn mandate back, or
  stop a mandate for another agent.
- *Later messages.* A later message in a conversation rests on the mandate accepted earlier in
  it, unless the message shows another. Another mandate takes its place only when it is from the
  same principal, for the same agent, and passes the whole mandate check for this message: its
  operation, and any agreement it is sent under. Otherwise the earlier mandate still decides, so
  a mandate for something else never stands in for one that was withdrawn. An operation that
  asks for a mandate with each message still does: when the one shown does not cover it, the
  message fails, whatever the earlier mandate says. Either way, where CORE-IN-7 asks for a
  mandate, it MUST name the established sender of the message (AU-3). A notice exempt under
  CORE-E-1 needs no mandate.
- *Receipts.* A receipt, or another message with no lasting effect, is not judged by a status
  answer: its receiver need not ask for one, and an answer that has expired since does not
  matter. Only a verified withdrawal that the receiver has kept makes it fail, and that
  withdrawal counts for good.

**The status key.** AU-7a asks for a new answer for each action with lasting effect, and the
principal is not always there to sign one. A passkey, for example, signs only when its owner is
present. So the mandate SHOULD name a status key: a public key, given in full in the mandate,
that signs status answers for this mandate. The principal chooses who holds it, such as a
service that is always online. These rules hold.

- A status answer is verified with the status key that the mandate names, or with the key that
  the mandate's own signature verifies with. A statement signed with any other key is not a
  status answer for that mandate. A mandate that names no status key leaves only the second.
- The mandate is what makes the status key count. A checker takes the key from the mandate
  after verifying the mandate's signature, and from nowhere else. To change the key, the
  principal withdraws the mandate and signs a new one.
- A signature by the status key MUST NOT be accepted for anything except a status answer about
  a mandate that names it. It cannot sign, widen or extend a mandate, approve an action, or
  bring back a mandate that was withdrawn.
- A withdrawal signed with either key counts, whatever the other key signs afterwards.
- Every key that can answer for status, the mandate's own signing key included, MUST be kept apart
  from the agent's signing keys, because an agent that answered for itself could hide its own
  withdrawal. The agent's software and anyone authorized only to operate it MUST NOT be able to use or
  invoke a status-answer key. Anyone else who can sign as the agent is subject to the same prohibition
  unless they qualify for the direct-custody exception below. The same custody rule applies to keys
  authorized to sign a mandate credential's status list. It holds now and later. The principal may directly hold both, as distinct keys. For an
  organization this holds only for somebody with explicit authority to use the principal's powers over
  mandates and to sign as the agent. For the same reason any other holder of the status key SHOULD be
  independent of the agent's operator.
- At each mandate check, a checker MUST compare these keys with every key that it knows of for the
  agent, ended and blocked ones included. It refuses the mandate with `representation-invalid` when
  one is the same. This finds only a key that the checker knows of. It does not show who holds a key.

Whoever holds the status key can say that a mandate is in force after the principal asked for it
to be withdrawn, until the mandate's end date. The principal can still sign a withdrawal with
their own key and hand it to the agent and to receivers directly. The holder can also withdraw a
mandate unasked, which stops the agent and gives it no power, and it sees when a mandate's status
is checked. How the holder knows that a request to withdraw comes from the principal is
settled between the two. It should not need the principal's signing key, so that a principal who
has lost that key can still withdraw.

**What it reveals.** The whole mandate is shown to each receiver. A principal who does not
want a lender to see that the agent may also deal with other lenders needs one mandate per
relationship, or the credential profile with selective disclosure.

### `mandate-credential`

*Versions.* The form of a status answer added on 15 December 2026, and what this
section says from "The policy names the agent" on, added on 30 December 2026, are version 0.2 of
`mandate-credential`. Version 0.1 is the text its registry entry pins (`ans:definedAt`), and
it is unchanged (CORE-L-15): a configuration that selects version 0.1 is not bound by them.
Version 0.2 has no description in the registry on 30 December 2026, so it cannot yet be
selected.

The same ODRL policy is the subject of a verifiable credential issued by the principal, or
by an identity provider on the principal's instruction. Status uses a status list with
`suspension` and `revocation`, so a mandate can be paused and resumed. The credential
carries one status entry for each purpose. A status answer is the status list credential
the entry names, verified as any credential is, with the issuer of the mandate credential
as its issuer. The time it was made is the time from which the list says it is valid, and
it expires when the list says so. AU-7a applies to it. A set bit for `revocation` or for
`suspension` gives `mandate-withdrawn`. A receiver that cannot fetch or verify the list
gives `indeterminate` (`lookup-failed`). With a selective
disclosure profile in the authenticity layer, the agent shows a receiver only the permissions
that concern it. A delegation chain is a chain of credentials, each naming the one above it.

The policy names the agent as in `mandate-signed` 0.2, and all of the rules there under "The agent
and its keys" and "A stolen key" apply. A selective disclosure MUST establish, for the signed policy as
a whole, that it has exactly one assignee, who that is, and that it neither states nor limits the key
the agent signs with. Showing one assignee does not show that there is no other. A presentation that
cannot establish this is refused with `representation-invalid`.

In a chain, a checker verifies the authority, the scope, the dates and the status of every link that is
needed. It compares the established sender of the message with the assignee of the last link. Once it
has verified that a link is revoked, nothing below that link can be used through it.

The keys that may sign the status list of the credential are kept apart from the agent's signing keys
as "The status key" in `mandate-signed` 0.2 says.

After a theft, an issuer that learns of it MUST revoke each credential that names the agent, and MUST
NOT only suspend it. Revocation ends the whole credential, for every key of the agent. A new link for a
new identifier needs new links below it too.

### `authorization-server`

The principal approves at an authorization server they already use, such as their bank's or
their pod provider's. The server issues a grant that names the actions allowed in structured
form (rich authorization requests, or a GNAP access request), bound to the agent's key. A
chain of delegation uses the nested actor claim of token exchange. The agent acts for the
principal and is never issued a token that makes it appear to be the principal.

This is the route most organizations can adopt soonest, because they run such servers today.
Its limit is that the receiver must accept the server, so it suits exchanges inside one
trust domain better than exchanges between strangers. Sketch only.

### `agent-registry`

A registry links each registered agent to the person or organization behind it and states
what it is registered to do. The receiver looks the agent up and treats the entry as the
statement of authority. This moves the question to the trust framework layer: is this
registry accepted for this kind of agent. Registries of agents are at draft and vendor stage,
and this profile is a sketch that records where they would fit.

## Notes on approval by a person

Not normative. Approval fatigue is a known failure: a person asked too often approves
without reading. The mandate is the main defense, because it lets routine actions go without
asking. An implementation should group requests where the rule allows and rank them by
what is at stake. The gate builds the request shown to the approver the mandate authorizes.
The core never writes the request (CORE-OUT-7).

## Open questions

- The written form of a status answer, of the status key and of the status place under
  `mandate-signed`. This document says what each states and not how it is written, so two
  implementations cannot yet read each other's.
- What counts as an action with lasting effect. AU-7a rests on it, and each party decides today.
- A common way to write approval levels that lines up with national schemes (the levels of
  assurance in eIDAS, the UK trust framework's levels of confidence).
- How a grant of one exact action names the data it covers. Until a version of a profile says
  how, such a grant names none, and the checks on data apply in full (CORE-E-13).
- Whether a mandate should be opened as a set of constraints and closed as the final agreed
  terms, as payment protocols for agents now do. This sits between this layer and
  commitments.
