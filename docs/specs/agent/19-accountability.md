<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-40) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
# Accountability and redress

Draft 0.6, 15 November 2026. Layer 7 of the paper's seven gaps.

Revised 15 December 2026 after the review of 12 December 2026: AC-4a states the record
policy every profile needs, and `local-ledger` and `pod-mirror` apply it. The draft number
is unchanged because the published profile versions are pinned to it.

Revised 17 December 2026: the record policies added on 15 December 2026 to `local-ledger`
and `pod-mirror` are version 0.2 of each profile, as each section now says. Version 0.1, the
pinned text, is unchanged.

Revised 28 December 2026: the record policy of version 0.2 of `local-ledger` says which entries
belong to a conversation, when an open claim is closed, what a change of period does and what can
end a hold. Version 0.2 had not been registered, so its number is unchanged. Version 0.1 is not
affected.

**Question: what happens when something goes wrong?**

## What this layer decides

Every other layer tries to stop a wrong thing happening. This one assumes it has happened:
an agent accepted terms it should not have, a lender relied on a statement that was false, a
payment went to the wrong party. An accountability profile says what record exists, who can
see it, who answers, and where the wronged party goes.

It has two halves. The record is technical: what each agent wrote down, and how anyone can
tell it was not changed afterwards. Redress is institutional: who carries the loss, who
hears a complaint, what they can order. A specification can define the first and can only
connect to the second. The profiles below differ mainly in the route to redress.

Answerable Core's default position on who answers follows the paper: a person or organization that
delegates an act to an agent answers for that act as if they had done it themselves, within
the mandate they gave. When the agent acted outside the mandate, the question moves to
whoever built or operated it. The record is what shows which case applies.

## What an accountability profile must define

- **AC-1. The record.** What is recorded beyond the core's minimum (CORE-R-1, CORE-R-2), and
  the form of an entry.
- **AC-2. Integrity of the record.** How later alteration is made detectable (CORE-R-3), and
  what that does and does not show (CORE-R-4): an intact record shows entries were not
  changed, not that they were true when written.
- **AC-3. Where it is kept.** Who holds the record, who else holds a copy or a commitment to
  it, and what happens to it if the agent's operator disappears.
- **AC-4. Access.** Who can read which entries, on what grounds, and how the principal can
  read their own. The record holds personal data (CORE-R-6): retention, access and deletion
  are stated.
- **AC-4a. The record policy.** CORE-R-6 asks three things of a profile: who may read the
  record, for how long it is kept, and what is kept after the underlying data has been
  deleted. A profile answers them with a record policy that has these fields, and an
  agent publishes its policy in its description (CORE-L-9):
  - *Readers.* Each class of reader and the entries it may read.
  - *Period.* A duration, counted for each entry from a start the profile fixes for
    every kind of entry, including an entry that belongs to no conversation and an
    entry of a conversation that never closes. A profile sets the least an agent may
    state.
  - *After deletion.* What an entry still holds once the data it concerns is deleted.
  - *End of period.* What happens to an entry when its period ends.

  A policy is each agent's own. It is not a parameter of the configuration, because the
  two sides of an exchange need not state the same one. An agent MUST NOT delete or
  rewrite an entry before its period ends, and deleting the data an entry concerns never
  deletes the entry.
- **AC-5. Reconstruction.** How a third party, given the record, the rules in force and the
  messages, re-runs a decision and reaches the same verdicts (CORE-R-5).
- **AC-6. Who answers.** The rule for who answers for an act, in terms of what the record
  shows: within the mandate, outside it, or the mandate itself obtained by deception.
- **AC-7. The route.** Where a wronged party takes a claim, what it files, and what the
  other side must then produce.
- **AC-8. Signals.** Whether an outcome is published or scored, who may do so, and how the
  party it concerns can answer.
- **AC-9. Stopping.** How a principal, an operator or an authority stops an agent, and how
  that is recorded (CORE-OUT-10).

## Which checks draw on it

Outbound accountability, which writes the decision before the action goes out (CORE-OUT-9). Every
check, in that each verdict becomes an entry.

## Profiles

Every profile in this layer includes the baseline record. They differ in where the record is
also kept and in the route to redress.

<!-- generated:profiles-19 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `local-ledger` | Signed ledger on each side | Baseline | Hash-chained signed entries | This work | `https://answerableagents.org/ns/profile/accountability/local-ledger` |
| `pod-mirror` | Record mirrored to a pod | Defined | Solid or Linked Web Storage | Community draft | `https://answerableagents.org/ns/profile/accountability/pod-mirror` |
| `regulator-claim` | Claim to a regulator | Defined | Sector complaint routes; logging and oversight duties in the EU AI Act | This work | `https://answerableagents.org/ns/profile/accountability/regulator-claim` |
| `vendor-fault` | Fault passed to the vendor | Sketch | Product liability and contract terms | This work | `https://answerableagents.org/ns/profile/accountability/vendor-fault` |
| `reputation-post` | Public reputation | Sketch | | Research | `https://answerableagents.org/ns/profile/accountability/reputation-post` |
<!-- /generated:profiles-19 -->

### `local-ledger`

*Versions.* The record policy of this profile, added on 15 December 2026, is version 0.2 of
`local-ledger`. Version 0.1 is the text its registry entry pins (`ans:definedAt`), and it is
unchanged (CORE-L-15): a configuration that selects version 0.1 is not bound by it.
Version 0.2 has no description in the registry on 17 December 2026, so it cannot yet be
selected.

Each agent keeps its own record. An entry holds: a sequence number, the time, the message
or action it concerns by digest, the check, the verdict, the reason code, the clause
applied, the inputs by reference (rule version, lookup path, key used, statement of what
the agent runs), and the digest of the entry before it. Entries are signed by the gate's
key, which the core cannot use.

Chaining makes a removed or altered entry detectable to anyone who holds a later digest.
The agent therefore gives the latest digest of its record to the other party in each
`receipt`, so that each side holds a commitment to the other's record as of that moment.

#### The record policy of this profile

The policy AC-4a asks for is this, for every agent under `local-ledger`.

- **Readers.** The principal may read every entry of their own agent's record. The
  operator may read entries to run and repair the agent, and for no other purpose. The
  other party to an exchange may read a witnessed range it is shown, as the next section
  says, and nothing more. A forum reads what a claim files under `regulator-claim`. No
  one else reads the record.
- **Period.** An agent states one period in its description, as a duration of at least
  30 days. An agent MAY state a longer one. The period of an entry is counted from the
  entry's start, and the entry's period ends at the latest of the times below that
  apply to it.
  - *Start.* For an entry of a conversation, the time the conversation closed. A
    conversation with no closing entry is taken as closed at the time of its last
    entry, once the agent's stated period has passed with no further entry in it. For
    an entry that belongs to no conversation, such as an activation entry, a stop or a
    withdrawal, the time of the entry itself.
  - *Belonging.* An entry belongs to a conversation when it records something received, decided
    or done in that conversation. It MUST then name the conversation, or name by digest a message
    or an action that another entry of the record places in it. An entry written while a message
    was still being examined, before its conversation was known, is kept as long as the
    conversations it could belong to and extends none of them. Any other entry belongs to none,
    such as one about the agent's keys, its configuration, or deletion that a period called for,
    and it extends none. An agent that finds an entry that should name its conversation and
    does not MUST treat it as a further entry of every conversation it could belong to.
  - *Claims.* The end of the time the domain profile allows for bringing a claim about
    the exchange. When the domain profile states none, this term does not apply, and
    the agent's description says that no time for claims was given.
  - *Agreements.* An entry that concerns an agreement is held while that agreement is
    in effect or pending, and its period starts no earlier than the agreement's end
    (CM-7). Only an agreement that the agent's own gate admitted or made holds entries. The
    name of an agreement inside content that another party wrote, or that the part of the agent
    that proposes actions wrote, holds nothing.
  - *Unfinished work.* The entries of a conversation are held while an action or a question in
    it waits for an answer that can still be given, while a message waits for its record, or
    while an action it started has no known outcome. Their period starts no earlier than the
    time the last of these ends. A question that has expired, was answered or was withdrawn
    holds nothing.
    A question with no time of its own expires when the agent's stated period has passed since
    it was asked, and it can then no longer be answered. An action with no known outcome is
    held until its outcome is recorded, or until the agent's operator records that it cannot be
    known. Neither lets another party keep a record from ending.
  - *Open claims.* An entry in a range filed with a forum is held until the forum closes
    the claim. A forum closes a claim when it refuses it, or when it gives its final decision,
    whether or not that decision settles who was at fault. Otherwise a party that spoils its own
    evidence could keep the other side's record from ever ending. A decision is final unless it
    says that it is not, because a forum decides a claim once. An agent MUST NOT take a decision
    that says it is interim as closing the claim.
  - *Changes.* An agent that states a new period applies the longer of the two to every entry
    written before the change, also when it works out whether a conversation counts as closed. An
    agent that has stated a record policy keeps to it, also when it
    is started again without one, until it states another.
  - *What ends a hold.* Only an entry that the gate wrote, from a message or a decision it
    verified or an instruction of its operator, can close a conversation, end an agreement or
    close a claim. An entry asked for by the part of the agent that proposes actions cannot.

  With no agreement and no time for claims, the entry's period is the agent's stated
  duration from its start, which is why that duration has a least value. An activation
  entry is also held for as long as any entry that names its statement is held.
- **After deletion.** Deleting data removes application content and nothing else. An
  entry never held application content: it holds the fields CORE-R-2 requires (the time, the
  message or action by identifier and digest and the configuration in force; for a check, the
  verdict, the reason code and the clause applied; for another kind of entry, the codes and
  digests CORE-R-2 names), the references listed above, the digest of the statement in force
  and the digest of the entry before it. All of these stay. One kind of entry holds a signed
  document in full: an activation entry holds its signed statement (AC-15), and it keeps it,
  because the statement is about the agent and not about a subject of data. So an entry is
  unchanged when the data it concerns is deleted, and the chain still verifies. The deletion is
  itself an entry (UC-7a). A reference that names a person stays for the period, because
  without it the entry cannot answer a claim.
- **End of period.** Entries are removed in whole segments from the oldest end. A
  segment may be removed only when the period of every entry in it has ended and none
  is held. For the oldest entry that remains, the agent keeps what a verifier of a
  range needs in place of an anchor receipt: the sequence number and chain digest of
  the last entry removed, the digest of the statement in force at that point, the
  activation entry that brought that statement into force, and each witness receipt it
  holds that names a point in what was removed and that a remaining range relies on.
  What remains is then verified from that point as a range is from its anchor.

What a conformance test asserts: after an item is deleted under a duty, the entry for the
decision that admitted it is byte for byte what it was, the chain verifies, and a later
entry records the deletion; an agent's description states a period no shorter than
the least this profile allows; an entry held by an agreement in effect or by an open
claim is still present after the stated duration has passed; and after a segment is
removed, the remaining entries verify from the kept point with the kept statement digest.

#### Showing part of a record

A party does not have to show its whole record. It can show a **range**: the entries that
follow one point of its record, up to a later point. A **point** is a sequence number and
the chain digest of the entry at that number. The first point is the **anchor** and the last
is the **terminal**. The party whose record it is, is the **subject**.

A range counts only when it is **witnessed**. In an exchange, the other party signs a receipt
for the anchor and a receipt for the terminal. The reference forum can also accept a requested
terminal from an independent witness whose actor key the forum has pinned. For that response,
the claimant or the independent witness can sign the anchor receipt. A receipt names the
subject and the point, and the terminal's receipt also names the anchor it closes. A verifier
MUST refuse a receipt signed for the subject by anyone acting for the subject's own party,
including when a claimant names its own party as respondent. A range that starts at the
beginning of the record has no anchor receipt and needs only the terminal's.

Each entry is sealed together with the digest of the statement of what the agent runs
(CORE-L-13), so the digest cannot be changed without breaking the chain. An **activation
entry** is the entry that brings a new statement into force. It carries the signed
statement, and it is always written by the gate, never by the core. Entries written before
statements were sealed in name no statement.

A verifier reads a range in order and keeps one value, the statement in force. It starts as
the digest in the anchor receipt, or as nothing when the receipt has none. An activation
entry replaces it. Every other entry must name exactly it. An entry that names no statement
is accepted only while nothing is in force.

- **AC-10. What the witness signs.** A witness is shown a point, not the entries behind it.
  Its receipt is the witness's own signed statement that the subject presented that point
  to it, at or before the time in the receipt. It carries no signature of the subject, so it
  is only as good as the witness: when the witness is a party to a dispute, its receipt is
  that party's claim, and a verifier MUST NOT find fault on the subject for failing to
  produce a range ending at a point that only that party's receipt attests. This applies when
  the answer omits that point, arrives late, or never arrives. The reference forum leaves fault
  unsettled and identifies the requested sequence and hash. A receipt from a pinned independent
  witness can support a finding for a missing response. When a receipt carries a statement
  digest, the digest is the subject's own claim about what was in force at the point. The witness
  has not checked it and cannot. A verifier MUST NOT treat a receipt as the witness's opinion of
  the subject's software, or of any entry.
- **AC-11. What a witnessed range shows.** The anchor MUST precede the terminal. The verifier
  MUST refuse the range and leave fault unsettled if the anchor fails that check or if the
  evidence gives different verified receipts for the same sequence of the same subject's
  record, including receipts naming different chain digests. Repeating the same signed receipt
  is allowed.
  When the receipts verify and the entries chain from the anchor to the terminal, a verifier
  MAY conclude that:
  1. the entries shown are the entries the subject's record held between the two points
     when the terminal was witnessed, in that order, with none changed, added or removed
     since;
  2. the subject fixed the statement digest in the anchor receipt, or the absence of one,
     no later than when the witness signed, and cannot change afterwards which statement
     the entries after the anchor are attributed to;
  3. every entry in the range names the statement in force at its position, as the range
     itself establishes it: from the anchor receipt, then from each activation entry in turn.
- **AC-12. What it does not show.** A verifier MUST NOT conclude from a witnessed range that:
  1. an activation entry for the anchor's statement exists before the anchor, or that the
     statement was ever signed. Only the subject's whole record shows that;
  2. the statement in the anchor receipt was in force at the anchor, as opposed to being
     what the subject said was in force;
  3. any statement is true of the software that ran;
  4. anything about entries before the anchor or after the terminal (CORE-R-4);
  5. the record shown is the only record the subject keeps.
- **AC-13. An anchor receipt with no statement.** When the anchor receipt carries no
  statement digest, the range starts with nothing in force. Entries that name no statement
  are then accepted up to the first activation entry in the range, and an entry that names
  a statement before that activation makes the range fail. From such a range a verifier
  MUST NOT conclude that no statement was in force at the anchor. A subject that had
  already brought a statement into force can obtain a receipt without the digest. A verifier
  that needs to rule this out MUST require the digest in the anchor receipt, or MUST refuse
  a range in which an entry after the anchor names no statement. For verified ranges in a
  signed decision, the reference forum reports the actor and party and the sequence, chain
  digest and implementation statement digest at the anchor, first entry, terminal and any
  record entries cited by the decision. A `null` statement digest means the range established
  no digest at that point. The first entry shows whether the disclosed range starts with entries
  that name no statement, even when a later activation supplies one.
- **AC-14. Activation entries in a range.** Chain verification checks the form of an
  activation entry: that it is sealed with the statement it brings into force, and that it is
  not labelled as written by the core. That check does not show that the statement was signed. A verifier
  that relies on which statement was in force, for example to decide who built or operates
  the agent (`vendor-fault`), MUST also verify the signed statement in each activation
  entry it relies on: that the signature is valid under the subject's statement key, that
  the signed content has the digest the entry names, and that its issuer is the subject. A
  verifier that has not done so MUST describe the statement as named by the subject, not as
  signed. The reference forum verifies every disclosed activation entry using an actor key it
  has pinned for the subject's actor and party. A subject that signs its statements with a
  separate key (for example a dedicated gate key) MUST have that key pinned at the forum as
  well, or its ranges that contain activation entries fail. A verified activation shows that
  a key pinned for the subject signed a statement with that digest, identifier and issuer. It
  does not show which component wrote the entry, or that the signed statement describes what
  the agent actually ran. The reference forum also requires every entry proof to use a key
  pinned for the segment's actor and party.
- **AC-15. Activation entries are shown.** A subject that shows a range MUST show every
  activation entry in it in full, and MAY withhold the content of other entries that the
  case does not concern, leaving their seals. A range therefore shows each point between the
  two receipts at which the statement in force changed. An activation entry whose content is
  withheld does not bring a statement into force. A verifier cannot tell a withheld
  activation that repeats the statement already in force from any other withheld entry, so
  a range shows changes of statement, not every activation.
- **AC-16. The terminal receipt.** The statement in force at the end of a range is the one
  the last entry names. A statement digest in a terminal receipt adds nothing to it. If a
  terminal receipt carries one, the verifier MUST check that it equals the digest the last
  entry names, and MUST refuse the range when it does not.

**Example.** North Bank's agent brings statement S into force at entry 40, then writes
entries 41 to 60. Sam's agent witnesses the record at entry 45, and again at entry 60 for
their conversation. North Bank later shows a forum entries 46 to 60. If the first receipt
carried S, the forum can say: these fifteen entries are unchanged since Sam's agent saw the
end of them, each is attributed to S, and North Bank committed to S by the time of the first
receipt. The forum cannot say that entry 40 exists, that S was signed, or that S describes
what North Bank ran. If the forum needs the second of these, it asks for a range that
includes entry 40 and verifies the statement in it (AC-14).

When what was sent was a derived statement, the entry holds the derivation record, and the
sender's own record also refers to the inputs. A party that relied on a proof or a joint
result it could not see into can ask a forum to have the derivation opened (DER-29). The
commitments in the record let the forum check that the inputs shown are the inputs used.

**Redress under this profile** is between the two parties. Each can show its own signed
messages and its own record. Because both hold the other's signed messages, neither can
deny what it sent. If they cannot settle it, the record is what each takes to whatever
forum the law gives them. The profile adds no forum of its own.

**Example.** Sam finds a fee on the first statement that was not in the terms Sam approved.
Sam's record holds the offer as admitted, the terms digest Sam approved, and North Bank's
receipt for the acceptance carrying that digest. The fee is not in those terms. Sam does
not need North Bank's cooperation to show this.

### `pod-mirror`

*Versions.* The record policy of this profile, added on 15 December 2026, is version 0.2 of
`pod-mirror`. Version 0.1 is the text its registry entry pins (`ans:definedAt`), and it is
unchanged (CORE-L-15): a configuration that selects version 0.1 is not bound by it.
Version 0.2 has no description in the registry on 17 December 2026, so it cannot yet be
selected.

As the baseline, and each entry is also written to a pod the principal controls, at a
provider that is separate from the agent's operator. The principal can read their record
without the operator, move it, and keep it if they change agents. The pod's own access
rules decide who else can read it. Entries are written to the pod before the action they
concern goes out; if the pod cannot be reached, the accountability check gives `indeterminate`
with `record-unavailable` and the action waits.

The record policy is the baseline's, with two differences. The principal is a reader
through the pod as well as through the agent, and grants any further reader there. The
copy in the pod is the principal's: the operator's period governs the operator's copy
only, and the operator MUST NOT remove or rewrite entries in the pod at any time. The
copy in the pod has a policy of its own, and the principal sets it. Its period is no
shorter than the period `local-ledger` gives each entry, and the holds for agreements
and open claims apply to it. The agent's description states it beside the operator's.
After it ends the principal MAY remove whole segments from the oldest end, keeping what
the end-of-period rule of `local-ledger` keeps. With no period set by the principal,
nothing in the pod is removed.

### `regulator-claim`

As the baseline, and a route: a wronged party files a claim with the body that oversees the
other party, found through the trust framework lookup (the register that lists a lender
also names who regulates it).

- A claim is a verifiable message of kind `propose` to the regulator's endpoint. It names
  the agreement or the messages concerned by digest and attaches the claimant's record
  entries for them.
- The regulator's agent can require the other party to produce its entries for the same
  digests. A party that conforms to this profile MUST produce them, and the chain commitments
  exchanged in receipts let the regulator see whether anything was withheld. What a range of
  entries shows about the statement of what the agent runs is limited as AC-11 to AC-14 set out.
- The person or organization that delegated the act answers for it (AC-6). It is no answer
  that an agent did it.
- The regulator's decision is itself a signed statement, which both parties' agents admit
  like any other.

This profile is the one that fits regulated sectors, where a complaints body or ombudsman
already exists. The profile carries the evidence to that body in a form it can check. It does
not change what the body can order.

### `vendor-fault`

As the baseline, and a rule for the case where the record shows the agent acted outside its
mandate or against a check. The signed statement of what the agent runs (CORE-L-13) names
who built and who operates the gate and the core. The principal's claim then goes to that
party under their contract or under product liability law. The profile defines what the
record must show for this: the mandate in force, the action taken, and that the gate let
through something the mandate did not allow, or that the gate was bypassed. Sketch only.

### `reputation-post`

As the baseline, and a wronged party's agent can publish a statement of what happened, with
the evidence a reader needs to check it: the signed messages concerned, by the claimant's
choice and within the terms that govern them. A post is a claim like any other, and a
reader's agent runs its own inbound checks on it. The party it concerns has a right of
reply attached to the same post. Posts about individuals are out of scope. Sketch only.

### Why there is no reputation score

Not normative. An aggregate score of how a party's agents behave is deliberately out of
scope. A number cannot be traced back to who said what, so a receiver cannot check it the
way it checks a claim, and the party it concerns cannot answer a particular statement in it.
Reputation in this model is carried as individually checkable claims (`reputation-post`),
each signed by its author and carrying its evidence, which a reader's agent runs its own
inbound checks on.

## How this lines up with law

Not normative, and not legal advice. Article numbers should be checked against the text in
force before anything is built on them.

- **Record keeping.** The EU AI Act requires high-risk systems to keep logs automatically
  and deployers to keep them for a period. The record in this layer is that log, per
  decision, in a form a third party can check.
- **Human oversight.** The Act requires that a person can oversee and stop a high-risk
  system. CORE-OUT-7 (approval built by the gate) and CORE-OUT-10 (stop) are the hooks.
- **Telling people they are dealing with a machine.** The Act's transparency duties are met
  by CORE-M-10.
- **Automated decisions about people.** Data protection law gives a person rights where a
  decision with legal effect is made about them by automated means. A lender's agent that
  refuses an application falls under this; the record supports the explanation and review
  such law requires.
- **Signatures and seals.** Whether an approval or an acceptance counts as a signature in
  law depends on the level used. The approval levels in the delegated authority layer are
  meant to map onto national schemes, and that mapping is an open question there.
- **Liability.** Who carries a loss is settled by contract, sector rules and the general
  law. The paper's position, that the delegating party answers within the mandate, is the
  default this layer records evidence for. It is not something a specification can impose.

## Open questions

- A common export format for records, so that a regulator can read any agent's.
- Whether this layer should set a least period in years for the case where a domain
  profile states no time for claims. The data in a record is personal, and the reason to
  keep it is to be able to answer a claim years later. `local-ledger` leaves the number
  to the domain profile.
- Whether chain commitments should also go to a neutral transparency service, so that a
  party cannot keep two records.
- What a person can do when the other side's agent is not accountable at all: no register
  entry, no record. The baseline answer is that their own gate refuses to commit to such a
  party, which the recipient check enforces.
- Whether a witness should keep the last statement digest each subject disclosed to it, and
  refuse to sign a later receipt that omits it or goes back to an earlier one. That would
  close the gap in AC-13 without the forum having to guess.
