<!-- AUTHORED-BY Claude Opus 5.6 -->
# Messages and flows in RDF

Draft, not published. These files describe what the specifications already say. They change no
requirement, and the text counts where they differ from it.

| File | What it holds |
|---|---|
| `terms.ttl` | The classes and properties of this folder |
| `messages.ttl` | The parts of a message, and for each kind the parts and fields it needs, the kinds it answers and who signs the documents in it |
| `conversation.ttl` | The phase that one side keeps for a conversation, and how a message moves it on (not the rule for admitting a message, see below) |
| the other files | One flow each: who takes part, which documents travel, and each step in order |

A conversation is described from one side. Both agents keep their own state, so each message is
one transition for the sender and one for the recipient.

## How a figure describes a message

For an unsigned public request, leave out the sender, signing key, principal, operator,
authority and evidence. Under BL-14 this is available for `describe` and `invoke` with
`public-read/0.1` and its mortgage variant. A message for anyone has
`ans:unrestrictedAudience` set to true and no recipient. A directed message may go to
its own sender. Each side of that exchange has its own conversation state.

Each `ans:part` row identifies one signed part. To show how the message travels, use
`ans:carriage` with the value `part:carriage` alongside those rows. A figure may omit
unneeded provenance and, for an invocation or delivery with no statements, terms.
The comparisons with recordings still use the actual parts of the recorded messages.

A domain profile can link to a kind with `ans:addsKind`. Describe the kind with
`ans:requiresPart` and `ans:optionalPart`. A flow uses the profiles its configuration
selects or, for a proposed combination without a configuration, its `ans:assumesProfile`
links. The tool checks the parts of a domain message. It follows its order only where
the conversation graph has transitions for the kind.

Use `ans:reliesOn` for a document used to authorize the action and `ans:carries` for a
document that travels in a message. Both can apply. Under CM-4 an acceptance carries its
own mandate and the approval it needed. Name the mandate it relies on explicitly if the
message also shows an earlier one. A published mandate can identify its agent solely
through `ans:namesKey`. The graph represents the thumbprint by a reference to the key.

## What the conversation covers

An event in `conversation.ttl` is a message that a gate has already released or admitted. The file
does not say whether it may be. The rules that do are linked with `ans:decidedBefore`: among others
those on repeats, holds, notices, configurations and limits. A refused message, a held one and an
identical repeat are no events.

If no transition matches an event, the model has a gap. That is no refusal, and it gives no reason
code. If two match, the model is wrong.

It leaves out:

- the rules of `signed-offer-acceptance` 0.2 on the one final answer to an acceptance, on the state
  of an agreement at each step, on pending agreements and on the purpose of later messages;
- a change of an agreement, under 0.1 as well;
- configuration proposals. Only offers of terms are followed;
- standalone requests beside an open offer or an agreement, with challenges to such requests that
  were evaluated and not admitted, and the retries that follow;
- the optional reply after a failed integrity check, which carries only a reason (CORE-E-9);
- performance outcomes and what they add up to. Deliveries and receipts are followed: a delivery
  marks its request answered, a challenge can reopen it, a receipt is recorded as a report, and the
  offeror's acknowledgement of the acceptance moves the offeree from `acceptance-sent` to `agreed`;
- rules on values that can be used only once (CORE-IN-2a), which stay at the gate, and limits on
  time, rounds and messages. The deadlines of an offer and of a challenge are in the model.

The states that a transition starts from say what the model covers. Where the text gives no such
list, a missing state does not mean that the message cannot occur.

The offeree knows of the agreement only when the offeror acknowledges the acceptance. Until then its
phase is `acceptance-sent`. The parties are bound from the moment the offeror admits the acceptance.
A theorem about the binding has to start from that event and assume an open offer to this offeree,
within its time, and the digest of the exact terms. Nothing in this folder proves those assumptions.

## The flows

| Flow | Recorded run |
|---|---|
| `request-with-evidence.ttl` | `benefit-claim--baseline` |
| `approval-of-one-action.ttl` | `change-approval--baseline` |
| `offer-and-acceptance.ttl` | `mortgage-core--baseline` |
| `withdrawal.ttl` | `mortgage-offer-withdrawn--baseline` |
| `asking-for-more.ttl` | `mortgage-main--baseline` |

## What is checked

`node tools/answerable-spec/src/cli.ts --check flows terms` checks that:

- the parts are those of the table in Core section 4.1, and the fields those of the published shapes;
- every recorded message has the parts and fields of its kind, and no others;
- every recorded message that was released or admitted matches exactly one transition, for both sides.
  Who owes a delivery under an agreement is not recorded. The tool chooses it for each side so that
  it fits;
- every recorded admission belongs to one recorded arrival, in the same run of the gate;
- every rule that is decided before exists. The tool does not evaluate it;
- the messages of each flow can follow one another, for both sides. Each question to an approver is
  answered or closed, and a step that relies on an approval has one;
- each flow agrees with its recorded run on senders, parties, recipients, issuers of evidence, parts,
  what each message answers and names, the needs and nonce of a challenge, whether it asks for a
  stronger approval of the mandate, the answers of the approvers, and the digests and approvals of
  the actions that were approved, in the run of the gate that released them.

Where a recording does not settle a question, the tool says "not checked", which is no fault and no
match: what a challenge asks for when more than one check asked for more, whether a receipt
acknowledges an acceptance when the recording does not say it, a receipt about something that the
tool does not know, and which action was the second one of an approval.

It does not judge the messages that a gate refused. It judges no deadline in a recorded run: the
recordings have the time when a message was made, not when it was admitted, and not the deadline of
an offer. A flow has no clock, and its messages arrive and are admitted at once. The five flows show
structured deliveries only, no free text. Which documents a step relies on (`ans:reliesOn`) is stated
and not compared with the run. A match does not verify again any proof, digest or authority.

The tests of the tool hold the transitions to examples, and each guard is needed for one of them.
They also feed random messages that the core of the reference engine
(`packages/agent-reference/src/core/conversation.ts`) takes to this model, and compare selected
fields: the phase, the open offer, the agreement and the requests. The core has one phase for an
acceptance that was sent and one that was admitted. Its phase also holds outcomes and a challenge
under an agreement, and the comparison of a conversation stops there. Deadlines of offers, decisions
of a gate and what is refused are outside it. The examples alone cover challenges of a standalone
delivery, retries under an agreement, receipts in `invoked` and the acknowledgement of the
acceptance. This does not prove that the two always agree.

The words of the guards and effects are in RDF. Their meaning is code, in
`tools/answerable-spec/src/flows/conversation.ts`.

## What the text does not say

`ans:engineOnly` marks what the reference engine does and no document states. The tool prints each
one with the reason. They are questions for the specification, not requirements.
