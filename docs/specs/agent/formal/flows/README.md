<!-- AUTHORED-BY Claude Opus 5.6 -->
# Messages and flows in RDF

Draft, not published. These files describe what the specifications already say. They change no
requirement, and the text counts where they differ from it.

| File | What it holds |
|---|---|
| `terms.ttl` | The classes and properties of this folder |
| `messages.ttl` | The parts of a message, and for each kind the parts and fields it needs, the kinds it answers and who signs the documents in it |
| `conversation.ttl` | The phase that one side keeps for a conversation, and which message can change it (not the complete rule, see below) |
| the other files | One flow each: who takes part, which documents travel, and each step in order |

A conversation is described from one side. Both agents keep their own state, so each message is
one transition for the sender and one for the recipient.

## Under repair: do not rely on the conversation yet

`conversation.ttl` is not the complete rule for accepting a message. It is only the phase that one
side keeps for one conversation, after the checks of Decision Semantics section 5.2 have passed. It
leaves out, among others, replay, holds, notices and the least configuration that a side accepts. A
message that it allows can still be refused.

A review on 30 December 2026 also found places where the description does not match the text yet.
The text counts. Nothing should rely on `conversation.ttl` as the specification until it is repaired.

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
- every recorded conversation follows the transitions, for both sides;
- the steps of each flow can happen in their order, for both sides;
- each flow agrees with its recorded run on senders, parties, recipients, replies, issuers of
  evidence, parts and approvals.

The tests of the tool also run random conversations through these transitions and through
`packages/agent-reference/src/core/conversation.ts`, and compare the state after each message. They
do not prove that the two always agree.

The words of the guards and effects are in RDF. Their meaning is code, in
`tools/answerable-spec/src/flows/conversation.ts`.

## What the text does not say

A rule marked `ans:engineOnly` is one that the reference engine applies and no document states. The
tool prints each one with the reason. They are questions for the specification, not requirements.

One recorded run does not fit: in `mortgage-main--one-proof-missing--commitments-agreement-credential`
an acceptance is refused because the profile `agreement-credential` asks for two proofs. The
conversation in RDF covers the kinds of message, not the rules of a profile.
