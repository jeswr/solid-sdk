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
- a request on its own beside an open offer or an agreement;
- what reports of an outcome add up to. A receipt is recorded and changes no phase, except the
  offeror's acknowledgement of an acceptance;
- rules on values that can be used only once, and limits on time, rounds and messages.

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
- every recorded message that was released or admitted matches exactly one transition, for both sides;
- every rule that is decided before exists. The tool does not evaluate it;
- the messages of each flow can follow one another, for both sides, and each question to an approver
  is answered or closed before what follows from it;
- each flow agrees with its recorded run on senders, parties, recipients, issuers of evidence, parts,
  what each message answers and names, the needs and nonce of a challenge, and the digests and
  approvals of the actions that were approved.

It does not judge the messages that a gate refused. It does not judge the deadline of an offer
either, because the recordings do not have it. A flow has no clock, and its messages arrive at once.
What a step relies on (`ans:reliesOn`) is stated and not compared with the run.

The tests of the tool hold the transitions to examples, and each guard is needed for one of them.
They also follow random conversations in this model and in
`packages/agent-reference/src/core/conversation.ts`, and compare the phase, the open offer, the
agreement and the requests after each message that the engine admits. The comparison ends where the
phase of the engine holds an outcome, or a challenge under an agreement. It does not prove that the
two always agree.

The words of the guards and effects are in RDF. Their meaning is code, in
`tools/answerable-spec/src/flows/conversation.ts`.

## What the text does not say

`ans:engineOnly` marks what the reference engine does and no document states. The tool prints each
one with the reason. They are questions for the specification, not requirements.

The revision of 30 December 2026 answers some of them, in CORE-M-11, CORE-M-12, CORE-M-14 to
CORE-M-16, CORE-S-4 and the rounds rule of `signed-offer-acceptance` 0.2. It applies only to
configurations that identify it. The recorded configurations came before it, and the model still
follows the text that they select.
