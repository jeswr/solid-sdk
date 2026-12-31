<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
# Transport

Draft 0.5, 13 November 2026. Layer: plumbing.

Revised 14 December 2026: TR-5 says what makes a retry the same message and what a receiver
does with it (CORE-IN-2a). The words on public requests in `direct-http` are version 0.2 of
that profile, as its section says. The draft number is unchanged because the configurations
and the layer versions published in the registry name it.

**Question: how does a message get there?**

## What this layer decides

A transport profile says how a verifiable message is carried from one agent to another: how it
is encoded for the channel, how a reply is matched to its request, and what happens when
delivery fails. It decides nothing about whether the message is believed. Under CORE-L-8,
swapping one transport profile for another must leave every verdict the same.

That rule is the point of this layer. People already reach each other by email, chat and web
forms, and agents already talk through tool calls and task protocols. If trust depended on
the channel, every new channel would need its own security story. Here the channel is
carriage, and everything that matters is inside the signed message.

## What a transport profile must define

- **TR-1. Encoding.** How the signed message is placed in the channel, byte for byte, and how
  the receiver gets the same bytes back. If the channel can alter content, such as an email
  system that rewraps lines, the profile MUST use an encoding that survives it.
- **TR-2. One structured copy.** When a channel can carry more than one copy of a message, the
  profile MUST say which copy is authoritative. Two structured copies that differ MUST be
  refused (`conflicting-structured-copies`).
- **TR-3. Readable copy.** When people may read the channel, the profile MUST define a readable
  copy, MUST say that it is not authoritative, and MUST require the receiver to check that it
  says the same thing as the structured copy (`human-parity-mismatch`). The readable copy
  says the message was sent by an automated agent and for whom (CORE-M-10).
- **TR-4. Correlation.** How a reply is matched to a request, using identifiers inside the
  signed message and not channel features alone.
- **TR-5. Failure and retry.** What a sender does when it gets no reply, and how a retry is
  made safe. A retry MUST resend the same message, with the same message identifier
  and the same content, so that the receiver treats it as the message it has already
  seen. A sender SHOULD resend the same bytes. Whether two deliveries are the same is
  decided by the receiver's test in CORE-IN-2a: the same sender and identifier, and the
  same digest in the canonical form of the authenticity profile. A receiver that gets the
  same message again MUST NOT evaluate it again or
  repeat any effect. It sends the reply it gave the first time only where its outbound
  gate allows that reply to be sent now (CORE-IN-2a, CORE-OUT-12). A redelivery after the
  message's time window has closed is refused with `expired`, identical or not. A message that
  reuses an identifier with different content is refused with `replay-conflict`
  (CORE-IN-2a in Answerable Decision Semantics gives the three cases). A sender MUST NOT
  retry in a way that could cause a lasting effect twice.
- **TR-6. What the channel reveals.** What the channel's operator and any intermediaries can
  see: at least who is talking to whom, and when.
- **TR-7. Channel credentials.** Any credentials the channel itself needs, such as a mailbox
  login or an access token for a tool server. These authenticate to the channel only. They
  are not evidence of anything in the message, and a token issued for one server MUST NOT be
  passed on to another.
- **TR-8. Outcome mapping.** How the outcomes (admit, ask for more, refuse) and message
  kinds in Answerable Core map to the channel's own states, and which channel states mean nothing.

## Which checks draw on it

Integrity uses the transport profile only to recover the exact signed bytes. No other check
reads anything from the carriage.

## Profiles

<!-- generated:profiles-10 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `direct-http` | Direct HTTP | Baseline | HTTP | Standard | `https://answerableagents.org/ns/profile/transport/direct-http` |
| `a2a` | A2A | Defined | A2A 1.0 data parts | Industry specification | `https://answerableagents.org/ns/profile/transport/a2a` |
| `mcp` | MCP | Defined | Model Context Protocol tool calls | Industry specification | `https://answerableagents.org/ns/profile/transport/mcp` |
| `email` | Email | Defined | Internet mail, MIME | Standard | `https://answerableagents.org/ns/profile/transport/email` |
| `solid-inbox` | Solid inbox | Sketch | Solid Protocol, Linked Web Storage | Community draft, working draft | `https://answerableagents.org/ns/profile/transport/solid-inbox` |
<!-- /generated:profiles-10 -->

### `direct-http`

*Versions.* The words on public requests added on 14 December 2026 are version 0.2 of
`direct-http`. Version 0.1 is the text its registry entry pins (`ans:definedAt`), and it is
unchanged (CORE-L-15): a configuration that selects version 0.1 is not bound by them.
Version 0.1 carries signed messages only, as the reference binding does (BL-14). Version 0.2
has no description in the registry on 17 December 2026, so it cannot yet be selected.

The sender makes an HTTPS POST to the receiver's endpoint with the message as the
body. The message is signed, or it is a public request (CORE-M-13) where the
configuration in force lists its kind. The reply is the response body, or arrives later as a POST to the sender's endpoint,
matched by `inReplyTo`. HTTP status codes say only whether the bytes were received. A `200`
with a `refuse` message inside is a refusal. TLS protects the carriage in transit and is not
relied on for anything else.

### `a2a`

The signed message travels as one data part of an A2A message. The A2A task states map as
follows: `input-required` carries a `challenge`, `rejected` carries a `refuse`, `completed`
carries a `deliver` or `receipt`. The task state is a hint. The signed message inside is what
counts. An agent card is a description under CORE-L-10: a claim to be verified, not a grant.

### `mcp`

The signed message is the argument of one tool call, and the reply is the tool's result. The
tool server is a carrier. A successful tool call means only that the message was delivered.
Tokens used to reach the tool server are channel credentials under TR-7.

### `email`

The signed message is a structured MIME part of an ordinary email. The email body is the
readable copy under TR-3. The footer defined by the baseline is part of the readable copy and
is covered by the same parity check (BL-12). Receivers MUST refuse mail with no structured part
(`no-structured-content`) when a signed message is required. Mailbox control is evidence of
mailbox control and nothing more. Forwarding, shared mailboxes and reassigned addresses are
ordinary events and MUST NOT change any verdict.

This profile is the bridge for people and organizations that have no agent yet. The baseline
document describes the path from plain email upward.

### `solid-inbox`

The sender writes the signed message as a resource in the receiver's inbox container. The
receiver's storage decides who may write there. That permission is a channel credential under
TR-7. Sketch only: no trace yet.

## Combining with other layers

Any transport profile can be combined with any profile in the other layers, with two limits. A
data access profile that sends a pointer needs a transport that can carry the pointer intact.
An identity profile that names a party by email address is usually paired with `email`, but
does not have to be.

## Open questions

- Messaging channels (Signal, Matrix, SMS, Teams) each need a profile. None is drafted.
- Whether a relay that only forwards should sign a statement of forwarding, so that delivery
  paths can be reconstructed.
