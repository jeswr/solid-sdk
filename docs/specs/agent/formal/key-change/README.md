<!-- AUTHORED-BY Claude Opus 5.6 -->
# Proposal: a mandate names the agent, not its key

30 December 2026. **A proposal that waits for the maintainer. No published text requires it.** The
changed wording is in a pull request of its own.

## The problem

A mandate under `mandate-signed` names the thumbprint of the agent's key
([14 Delegated authority](../../14-delegated-authority.md), AU-3). Keys are meant to change
([12 Identity](../../12-identity.md), ID-4). When the agent's key does, every mandate for it stops
working, and each principal has to sign again. `pinned-key` already keeps the two apart for
everything else: the address names the party and survives a change of key, and the thumbprint names
one key.

## The proposed rule

The mandate names the agent's identifier and no key. The identity profile says which keys that
identifier has, and when. A message rests on the mandate when the key that signed it belonged to
that identifier at the time the message was first received (ID-5), was not blocked, and has not been
stopped for this mandate.

## What each rule gives

The table is generated from [`cases.ttl`](cases.ttl). The tool works out every result from the facts
of the case. The theorems are in [`KeyChange.lean`](../lean/Answerable/KeyChange.lean). They hold for
that model, with signatures assumed to work. They say nothing about running code.

<!-- generated:key-change-cases from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Case | What happens | Published rule | Proposed rule | Theorem |
|---|---|---|---|---|
| 1 | The agent sends a message with its old key. | Accepted | Accepted | `change_witness` |
| 2 | The agent sends a message with its new key, under the same mandate. | Refused: `representation-invalid` | Accepted | `name_survives_change` |
| 3 | A message signed with the old key arrives after the change. | Refused: `unknown-key` | Refused: `unknown-key` | `late_old_key_refused` |
| 4 | The agent sends the late request again, signed with its new key. | Refused: `representation-invalid` | Accepted | `late_witness` |
| 5 | A message arrives before the change and is decided after it, because a person was asked. | Accepted | Accepted | `held_across_change` |
| 6 | Another agent shows a copy of the mandate under its own name. | Refused: `representation-invalid` | Refused: `representation-invalid` | `copied_mandate_useless` |
| 7 | Another agent shows a copy and gives the agent's name as its own. | Refused: `sender-key-mismatch` | Refused: `sender-key-mismatch` | `copied_mandate_useless` |
| 8 | An intruder shows a copy, and the receiver was told that the intruder's key is the agent's. | Refused: `representation-invalid` | **Accepted, and is not the agent** | `wrong_key_lets_another_in` |
| 9 | A thief uses the agent's key, and nobody has noticed. | **Accepted, and is not the agent** | **Accepted, and is not the agent** | `stolen_key_works_at_first` |
| 10 | The same, after the principal withdrew the mandate. | Refused: `mandate-withdrawn` | Refused: `mandate-withdrawn` | `new_mandate_after_theft` |
| 11 | The same, after the status of the mandate stopped the key. | **Accepted, and is not the agent** | Refused: `mandate-withdrawn` | `stopped_at_once` |
| 12 | The agent goes on with its new key while the old one is stopped. | Refused: `representation-invalid` | Accepted | `other_keys_unaffected` |
| 13 | The agent replaced its key. The thief writes to a receiver that still uses an older answer about keys. | **Accepted, and is not the agent** | **Accepted, and is not the agent** | `how_soon_witness` |
| 14 | The same, once that receiver has asked again. | Refused: `unknown-key` | Refused: `unknown-key` | `ended_after_reuse` |
| 15 | A message with the stolen key arrived before the receiver blocked it, and is decided after. | Refused: `unknown-key` | Refused: `unknown-key` | `blocked_key_refused` |
| 16 | After the theft the principal signed a second mandate. The thief shows it to a receiver that still uses the older answer about keys. | Refused: `representation-invalid` | **Accepted, and is not the agent** | `new_mandate_after_theft` |
| 17 | The same, but the status of the second mandate stops the key. | Refused: `representation-invalid` | Refused: `mandate-withdrawn` | `new_mandate_after_theft` |
<!-- /generated:key-change-cases -->

Case 11 has no counterpart under the published rule: there a status answer can withdraw the mandate
and cannot stop one key.

## What it costs

**The identity profile now carries more.** Under the published rule a copied mandate is useless to
another agent as long as nobody else can use the one key it names. Under the proposed rule that
holds only as long as the identity profile gives the agent's own keys and no others (ASM-15 of the
[threat model](../../07-threat-model.md)). Whoever can change the keys behind the identifier can use
every mandate that names it. Case 8 is the counterexample. With `pinned-key` that is the register,
or the receiver's own principal. With `webid` it is whoever controls the document, its web server or
its domain name.

**A second mandate is no longer a clean start.** After a theft, a new mandate that names a new key
shuts the thief out by itself today. Under the proposed rule it does not, as long as a receiver uses
an older answer about keys (case 16).

| Threat | What changes |
|---|---|
| TH-4 | Taking over the agent's identifier now also gives the use of its mandates |
| TH-7 | An older answer about the agent's keys lets an ended key go on using a mandate |
| TH-11 | Nothing new for `pinned-key`. Where keys are fetched, the agent's identifier is one more address that the sender chose |
| TH-38 | An ordinary change of key no longer ends the mandate. Stopping a stolen key needs one of the three ways below |

## How a stolen key is stopped

| Way | Who acts | When it takes effect |
|---|---|---|
| **The status of the mandate stops the key.** A status answer can list keys of the agent that the mandate no longer covers. New in this proposal | The principal, or the holder of the status key | At once for an action with lasting effect, because the receiver fetches a new answer for each (AU-7a). For anything else, when the answer in use expires |
| **The key ends or is replaced in the identity profile** | Whoever keeps the agent's entry: the register, or the controller of its document | When the receiver's answer about keys has run out. A profile has to state the longest time |
| **A receiver blocks the key** | The receiver's own principal | At once, for that receiver, also for messages that arrived earlier |

The first way keeps the speed that withdrawal has today, needs no further request, and leaves the
mandate in force for the agent's new key. It only takes away, so it gives the holder of the status
key no power that a withdrawal does not already give. Withdrawing the whole mandate still works. A
mandate signed after a theft has to stop the stolen key in its status from the start.

## Who may change the keys

Only whoever controls the identifier, or the register that answers for it. A signature with one of
the agent's own signing keys is not enough. Otherwise a thief could add a key of their own, and
losing the stolen one would not matter (`stolen_key_brings_in_another`).

## The status key

The status key must not be a key of the agent, because the agent could then hide its own withdrawal.
With keys that change, that has to hold for every key the agent has at any time. Looking only at the
present ones lets an earlier key through (`status_key_witness`). A receiver can compare only the
keys it knows of. A key that the agent never showed stays outside this.

## Where it changes

- **14 Delegated authority:** AU-3, and in `mandate-signed` the opening, the status answer, the rule
  for later messages and the status key. `mandate-credential` follows it.
- **12 Identity:** ID-4 says who may change keys and how long an ended key can still be used.
  `pinned-key` says it for an agent.
- **07 Threat model:** TH-4, TH-7, TH-11, TH-38 and ASM-15. **22:** one more gap of version 0.1.
- **Versions.** It fits in version 0.2 of `mandate-signed`, `mandate-credential` and `pinned-key`,
  because the registry describes none of them yet. Version 0.1 of each keeps its text. So
  `baseline/0.1`, which selects version 0.1, does not change.
- **Later, in changes of their own:** the engine and its recorded traces, the row on ASI03 in
  50 Requirements, the words "names another key" in CORE-IN-9, and TA-18 in the draft
  [21 Trust roots](../../21-trust-roots.md), which accepts a statement signed with an earlier key as
  evidence of a change.

## Decided by Claude

Each is part of what the maintainer is asked to accept.

- **The mandate states no key at all**, instead of allowing an optional one. Two answers to the
  question which keys count would disagree after the first change.
- **Stopping a key goes into the status answer**, because a receiver already fetches it before every
  action with lasting effect.
- **No period in which the old and the new key both work.** ID-4 has none today. A late message is
  signed again with the new key and sent as a new message.
- **An identifier is never given to another agent**, because old mandates would come with it.
