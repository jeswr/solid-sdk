<!-- AUTHORED-BY Claude Opus 5.6 -->
# A mandate names the agent, not its key

30 December 2026. **The maintainer accepted this change on that day.** It is the wording of version 0.2
of `mandate-signed`, `mandate-credential` and `pinned-key`, which the registry does not describe yet.
Below, "published rule" is the rule of version 0.1 and "proposed rule" is the rule of version 0.2.

## The problem

A mandate under `mandate-signed` names the thumbprint of the agent's key
([14 Delegated authority](../../14-delegated-authority.md), AU-3). Keys are meant to change
([12 Identity](../../12-identity.md), ID-4). When the agent's key does, a message signed only with
the new key cannot use a mandate that names the old one, so each principal has to sign again.
`pinned-key` already keeps the two apart for everything else: the address names the party and
survives a change of key, and the thumbprint names one key.

## The proposed rule

The mandate names exactly one agent, by its identifier, and states no key for it. The identity
profile says which keys that identifier has, and when. A mandate covers a message when the key that
signed it belonged to that identifier at the time the message was first received (ID-5), and the
sender of the message is the agent that the mandate names. All other checks stay as they are.

## What each rule gives

The table is generated from [`cases.ttl`](cases.ttl), for actions with lasting effect. The tool works
out every result from the facts of the case. It checks the order of the stated times, the stated time
until which the answer about keys may be used, and that the status answer was made for this decision.
That the evidence is authentic, that the status answer has not expired, that the time of reuse is
within its limit, and that the receiver knows of nothing newer are assumptions of each case. Only the
binding to the agent, the dates and the withdrawal are compared. Every other check is taken to pass.

The last column names a theorem in [`KeyChange.lean`](../lean/Answerable/KeyChange.lean) about the
same situation. The theorems hold for the model that the file describes, with signatures assumed to
work. They say nothing about running code, and give no reason codes.

<!-- generated:key-change-cases from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Case | What happens | Published rule | Proposed rule | Related Lean statement |
|---|---|---|---|---|
| 1 | The agent sends a message signed with its old key. | Accepted | Accepted | `change_witness` |
| 2 | The agent sends a message signed with its new key, under the same mandate. | Refused: `representation-invalid` | Accepted | `change_witness` |
| 3 | A message signed with the old key arrives after the change, at a receiver that knows of the change. | Refused: `unknown-key` | Refused: `unknown-key` | `late_old_key_refused` |
| 4 | The agent asks for the same thing in a new message, with a new message identifier, signed with its new key. Any approval that this message needs is there. | Refused: `representation-invalid` | Accepted | `late_witness` |
| 5 | A message arrives before the change and is held for a person. It is taken up again after the change, while its own time window is open and the mandate is in force. | Accepted | Accepted | `late_witness` |
| 6 | The same, but the mandate was withdrawn while the message was held. | Refused: `mandate-withdrawn` | Refused: `mandate-withdrawn` | `late_witness` |
| 7 | Another agent shows a copy of the mandate under its own name. | Refused: `representation-invalid` | Refused: `representation-invalid` | `copied_witness` |
| 8 | Another agent shows a copy and gives the agent's name as its own. | Refused: `sender-key-mismatch` | Refused: `sender-key-mismatch` | `copied_witness` |
| 9 | An intruder shows a copy, and the identity source told the receiver that the intruder's key is the agent's. | Refused: `representation-invalid` | **Accepted, and is not the agent** | `wrong_key_lets_another_in` |
| 10 | Somebody else can also use the agent's new key, which is rightly the agent's. | Refused: `representation-invalid` | **Accepted, and is not the agent** | `shared_key_lets_another_in` |
| 11 | A thief uses the agent's key, and nobody has noticed. | **Accepted, and is not the agent** | **Accepted, and is not the agent** | `stolen_key_works_at_first` |
| 12 | The same, after the principal withdrew the mandate. | Refused: `mandate-withdrawn` | Refused: `mandate-withdrawn` | `new_mandate_for_old_name` |
| 13 | A message signed by the thief arrived before the receiver blocked the key, and is decided after. | Refused: `unknown-key` | Refused: `unknown-key` | `blocked_key_refused` |
| 14 | The key was ended and the mandate was not withdrawn. The thief writes to a receiver that may still use an answer from before. | **Accepted, and is not the agent** | **Accepted, and is not the agent** | `how_soon_example` |
| 15 | The same, at a receiver that has got a newer answer since. | Refused: `unknown-key` | Refused: `unknown-key` | `how_soon_example` |
| 16 | The first mandate was withdrawn, and a second one names the same identifier. The thief shows it to a receiver that may still use an answer from before. | Refused: `representation-invalid` | **Accepted, and is not the agent** | `new_mandate_for_old_name` |
| 17 | The second mandate names a new identifier. The thief shows it to the same receiver, under the old identifier. | Refused: `representation-invalid` | Refused: `representation-invalid` | `new_name_witness` |
| 18 | The agent sends a message under its new identifier, with the mandate that names it. | Accepted | Accepted | `new_name_witness` |
<!-- /generated:key-change-cases -->

## What it costs

**The identity profile now carries more.** Under the published rule a copied mandate is useless to
another agent as long as nobody else can use the one key it names. Under the proposed rule that
holds only as long as two things are true of every key that the identity profile gives the agent
(ASM-15 of the [threat model](../../07-threat-model.md)): it is rightly the agent's, and nobody else
can use it. So these can use every mandate that names the agent:

- whoever can change the keys behind its identifier (case 9). With `pinned-key` that is the register,
  or the receiver's own principal. With `webid` it is whoever controls the document, its web server
  or its domain name;
- whoever shares one of its keys (case 10). A signature does not show which of two holders made it.

**After a theft the agent gets a new identifier.** Today a new mandate that names a new key shuts the
thief out by itself. Under the proposed rule a new mandate for the same identifier does not, at a
receiver whose older answer still gives the stolen key (case 16). So the new mandate names a new
identifier. The stolen key is not a key of that identifier, so the thief gains nothing from the new
mandate, whatever a receiver still believes about the old one (case 17, `new_name_refuses_stolen_key`).
Nobody has to wait for the old key to end (case 18). The others have to get to know the agent under its
new identifier, which cannot continue the old conversations. A false alarm costs the same. An ordinary change of key costs none of this.

| Threat | What changes |
|---|---|
| TH-4 | Taking over the agent's identifier also gives the use of its mandates, where the identity profile then accepts a key of the person who took it over |
| TH-7 | An older answer about the agent's keys lets an ended key go on using a mandate |
| TH-11 | Nothing. The sender's key is looked up for integrity already, and the mandate adds no address |
| TH-38 | An ordinary change of key no longer ends the mandate, so it no longer stops a thief who has the old key by itself. A new mandate has to name a new identifier |

## How a stolen key is stopped

| Way | Who acts | When it takes effect at a receiver |
|---|---|---|
| **The mandate is withdrawn** | The principal, or the holder of the status key | As soon as the receiver has verified the withdrawal. For an action with lasting effect it asks for a new answer each time (AU-7a), and an answer made after the withdrawal reports it. One made just before does not |
| **The key ends in the identity profile** | Whoever may change the agent's keys | As soon as the receiver has learned of it, and at the latest when the time of reuse that the profile states has passed. It excludes the key for messages first received at or after the end. One that was first received earlier can still pass |
| **The receiver blocks the key** | The receiver's own principal | At once, also for messages that arrived earlier and are not decided |

Somebody who is not told stays exposed: a principal or issuer that does not hear of the theft, and a
receiver that still holds a usable answer from just before the withdrawal. If the thief can
establish another accepted key for the old identifier, a receiver can still accept it under an otherwise
valid mandate whose withdrawal it has yet to verify. No way undoes what was done
before.

## Who may change the keys

Only whoever controls the identifier, the register that answers for it, or a receiver's own principal
for that receiver. A signature with one of
the agent's own signing keys is not enough. Otherwise a thief could add a key of their own, and
ending the stolen one would not help (`stolen_key_brings_in_another`). The draft
[21 Trust roots](../../21-trust-roots.md) accepts a statement signed with an earlier key as evidence of
a change (TA-18), so the change of wording corrects it for agents.

## The status key

The status key must not be a key of the agent, because the agent could then hide its own withdrawal.
With keys that change, that has to hold for every key the agent has or has had. Looking only at the
present ones lets an earlier key through (`status_key_witness`). A receiver can compare only the keys
it knows of, so the comparison finds a known reuse and no more. The agent's
software, and anyone who is only allowed to run the agent, must therefore not be able to use a key that
answers for status. That includes the mandate's own signing key, which can answer too. The principal in
person may hold both. The principal already controls issuance and withdrawal. A receiver that has yet to
verify a withdrawal can still be misled.

## Where it changes

- **14 Delegated authority:** AU-3, and in `mandate-signed` the opening, a part on the agent and its
  keys, a part on a stolen key, the rule for later messages and the status key. `mandate-credential` follows it.
- **12 Identity:** ID-4 says who may change keys and how long an ended key can still be used.
  `pinned-key` answers both for an agent.
- **21 Trust roots:** TA-18, for an agent.
- **07 Threat model:** TH-4, TH-7, TH-38 and ASM-15. **22:** one more gap of version 0.1.
- **Versions.** It fits in version 0.2 of `mandate-signed`, `mandate-credential` and `pinned-key`,
  because the registry describes none of them yet. Version 0.1 of each keeps its text. So
  `baseline/0.1`, which selects version 0.1, does not change. A configuration can select the new rule
  only together with an identity profile that answers both questions of ID-4.
- **Later, in changes of their own:** the engine and its recorded traces, the row on ASI03 in
  50 Requirements, and the words "names another key" in CORE-IN-9, because another change to that
  document and its clauses in RDF comes first.

## Decided by Claude

Each is part of what the maintainer accepted.

- **The mandate states no key for the agent**, instead of allowing an optional one. One checker could
  read an extra key as a limit and another could ignore it.
- **After a theft, the mandates are withdrawn and new ones name a new identifier.** The other way was
  to keep the identifier and wait until the old key can count at no receiver. Nobody can say for every
  receiver when that is. An option for later is a status answer that stops one key and leaves the
  mandate in force for the others. Every receiver would then have to remember stopped keys.
- **An identifier is never passed on to another agent.**
