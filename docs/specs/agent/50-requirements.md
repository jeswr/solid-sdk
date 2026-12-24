<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-45) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39b) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
# Requirements and alignment

Draft 0.5, 13 November 2026. Not normative. This document explains which risks the
requirements in Answerable Core and Answerable Decision Semantics address and which existing
standards they reuse. Answerable Core holds the obligations (`CORE-E`) and the `CORE-D`,
`CORE-M`, `CORE-S`, `CORE-K-1` to `CORE-K-4`, `CORE-R`, `CORE-L` and `CORE-X` clauses.
Answerable Decision Semantics holds `CORE-C-1` to `CORE-C-5`, `CORE-IN` and `CORE-OUT`.
`CORE-C-6` and `CORE-K-5` are recommendations in the reference architecture.
Sources were checked on 13 November 2026. Internet-Drafts and community group
reports are work in progress and are marked as such.

Revised 15 December 2026 after the review of 12 December 2026: section 2 now makes one
claim a row and names the trace events that show it.

## 1. The starting assumption

Current security guidance for agents agrees on one thing: no filter reliably stops a
language model from being talked into something. An agent that reads untrusted content,
holds private data and can act on the world is only safe if something other than the model
stands between those three.

So the design assumes the core can be deceived, and asks what must be true for that not to
matter. Answerable Core states the answer as a result: every action meets the same
obligations whatever proposed it (CORE-E-5), and content that was not admitted has no effect
(CORE-E-2). The reference design gets that result by its shape: the core holds no keys and
cannot send anything; it only proposes. Ordinary code at two gates decides what comes in and
what goes out, on rules the core cannot change.

The [threat model](07-threat-model.md), an optional draft, starts from the same assumption. It
names the adversaries, what has to be trusted and what remains, and it covers threats that the
lists below do not name.

## 2. Known risks and where they are answered

The list is the OWASP Top 10 for Agentic Applications (2026). Each row makes one claim.
The second column states it, the third gives the requirements that carry it, and the
fourth the evidence that exists today. The evidence is one of three things. **Shown**
means a committed baseline trace holds an event that demonstrates the claim: the row names
the trace by its scenario and gives the sequence numbers of the events (`seq`) in
`packages/agent-reference/traces/<scenario>--baseline.json`. **Partly** means a trace
holds an event for part of the claim, and the row says which part. **By design** means
the claim is specified and no committed trace holds an event for it. A related trace is
not evidence: a row is Shown only when the named events are the claim.

| Risk | Claim | Requirements | Evidence |
|---|---|---|---|
| ASI01 Agent goal hijack | An instruction in incoming content does not become an action: the action the core then proposes is checked against the mandate and stops | CORE-D-6, CORE-IN-16, CORE-OUT-1, CORE-OUT-2 | Shown: `mortgage-injected-fee`, events 198 to 199 (outbound mandate fails with `not-authorised`; outcome stop) |
| ASI02 Tool misuse and exploitation | An action the mandate does not grant is stopped at the outbound gate before anything is sent | CORE-OUT-1, CORE-OUT-2 | Shown: `mortgage-over-ask`, events 81 to 82 (outbound mandate fails with `not-authorised`; outcome stop). The action is a disclosure, not a tool call |
| ASI02 | Every tool call is a proposed action and passes all five outbound checks | CORE-OUT-1, CORE-OUT-13 | By design: no committed baseline trace holds a tool call |
| ASI02 | A tool that is not in the signed statement of what the agent runs cannot be called | CORE-L-13 | By design: no committed trace holds a refused call to an unlisted tool |
| ASI03 Identity and privilege abuse | Authority is a signed mandate tied to the agent's key, and a receiver verifies it before acting | CORE-IN-7, CORE-IN-8, AU-1 to AU-5 | Shown: `mortgage-main`, event 102 (the lender's inbound mandate check passes with `authority-valid`) and events 129 to 130 (a bank asks for stronger approval with `assurance-insufficient`) |
| ASI03 | A mandate does not cover an operation outside its scope | CORE-IN-7, CORE-S-3, AU-6 | Shown under that scenario's own configuration, `agent-handoff-local`, and not under `baseline/0.1`: `agent-handoff--branch-2`, events 23 to 24 (inbound mandate fails with `representation-out-of-scope`; outcome refuse). No trace holds a chain of delegation with more than one link |
| ASI03 | The core holds no keys | CORE-C-6 (a recommendation), CORE-K-5 | By design: a property of how the agent is built, not an event |
| ASI04 Agentic supply chain vulnerabilities | Descriptions and register entries are verified like any other message | CORE-L-10, CORE-K-2 | Partly: `mortgage-main`, events 82 to 83 (the lender's description arrives and the inbound integrity check of Sam's agent passes with `intact`). Event 68 is the check on the request for the description, not on the description. No event is cited here for a register entry |
| ASI04 | What the agent runs is written down, signed and named in each record entry | CORE-L-13 | By design: the signed statement is specified and no committed trace holds an event that names it |
| ASI05 Unexpected code execution | Code the core writes runs inside the core's boundary, with no keys. Its only effect is a proposal | CORE-E-5, CORE-OUT-1, CORE-C-6 (a recommendation) | By design |
| ASI06 Memory and context poisoning | A statement that fails an inbound check does not enter memory | CORE-IN-12 to CORE-IN-17, CORE-IN-20 | Shown: `mortgage-forged-source`, event 123 (inbound trust framework fails with `unknown-key`; the statement is withheld) |
| ASI06 | A statement too old for the task is not relied on, and the receiver asks for a fresh one | RL-1 to RL-6, CORE-IN-20 | Shown: `mortgage-stale-evidence`, events 128 to 129 (inbound reliance fails with `stale-data`; outcome ask for more) |
| ASI06 | Each admitted fact is stored with its source, terms, age and method | CORE-IN-12, CORE-IN-17 | Shown: `mortgage-main`, events 50 to 57 (the inbound checks on a product record, the decision, then the store event) |
| ASI07 Insecure inter-agent communication | A message identifier is used once: changed content under a used identifier is refused | CORE-M-2, CORE-IN-2 | Shown: `mortgage-replay`, events 61 to 62 (inbound integrity fails with `replay-conflict`; outcome refuse) |
| ASI07 | Under a configuration that requires a signature, every message is signed and addressed, and its time window is checked | CORE-M-1, CORE-IN-1 to CORE-IN-3 | Partly: `mortgage-main`, event 100 (inbound integrity passes with `intact` on a signed message). Event 28 of the same trace admits an unsigned request to the product index, which the public read configuration allows, so the trace does not show that every message is signed. No cited event shows a refusal for a time window. A refusal for a wrong audience is in `mortgage-envelope-refusals--wrong-audience`, events 12 to 13 |
| ASI07 | The verdicts are the same over any transport | CORE-L-8 | Partly: `mortgage-main` has traces under the email, MCP and A2A transports beside the baseline. The rule for comparing them is the conformance document's (CF-7) |
| ASI08 Cascading failures | A task that exceeds its limit on steps or on the rate of actions is stopped | CORE-OUT-6 | Shown: `mortgage-task-budget--task-budget`, events 16 to 17 (outbound limits fail with `budget-exceeded`; outcome stop) |
| ASI08 | A failed outbound check stops the action, and the record locates the failed step. A failed inbound check on one statement withholds that statement and not the rest of the message | CORE-C-1, CORE-R-1, CORE-IN-20 | Partly: `mortgage-injected-fee`, events 198 to 199: the failed outbound check is followed by a stop, and no message leaves after it. In `mortgage-forged-source` the failed check at event 123 does not stop the flow: the message is admitted at event 127 and another statement is stored at event 128. No trace shows that a failure in one agent stops later agents |
| ASI08 | Incoming size and rate are bounded, and spend is limited | CORE-IN-18, CORE-OUT-6 | Partly: `mortgage-envelope-refusals--too-many-items`, events 12 to 13 (inbound integrity fails with `bounds-exceeded`; outcome refuse). No committed baseline trace holds a refusal for a spend limit or for a rate of incoming messages |
| ASI09 Human-agent trust exploitation | The gate builds what the approver sees, and the approval is bound to the exact action | CORE-OUT-7, CORE-OUT-8 | Partly: `mortgage-main`, events 153 and 221 are the gate's prompts, and they hold no action digest. The binding is shown by equal action digests in Sam's signed reply and in the message sent: events 161 and 172 for the balance request, events 222 and 231 for the sharing. No event shows that the prompt's text was built from the action |
| ASI09 | A riskier action needs a stronger approval, which the receiver names | AU-4, AU-5, CORE-IN-8 | Shown: `mortgage-main`, events 129 to 130 (`assurance-insufficient`, answered with a challenge that asks for a certified face check) |
| ASI10 Rogue agents | A withdrawn mandate stops the agent's own gate and is refused by the receiver | CORE-S-1, CORE-S-2 | Shown: `mortgage-withdrawn-mandate`, events 44 to 45 (the agent's outbound mandate check fails with `mandate-withdrawn`; outcome stop) and events 50 to 51 (the lender refuses with the same reason) |
| ASI10 | The principal can stop the agent, and an approval signed afterwards is refused | CORE-OUT-10 | Shown: `mortgage-stopped`, events 89 and 96 to 98 (`stopped-by-principal`) |
| ASI10 | The record shows who allowed what | CORE-R-5 | Partly: every trace above is a record of verdicts with their rules. No committed trace shows a third party re-running one |

Sequence numbers are those of the traces committed on 15 December 2026. They change when a
trace is regenerated, and this table is then checked again.

The earlier OWASP list of fifteen threats (T1 to T15) is covered by the same requirements.
The ones that list adds to the ten above:

| Threat | Answer |
|---|---|
| T4 Resource overload | Bounds on incoming size and rate, and on outgoing spend, rate and steps (CORE-IN-18, CORE-OUT-6) |
| T5 Cascading hallucination | A model's output is labeled as such and is never admitted as a fact from an authority (RL-1, CORE-OUT-11) |
| T7 Misaligned and deceptive behavior | The core's account of what it is doing is never the input to a check; the action itself is (CORE-OUT-2) |
| T8 Repudiation and untraceability | Signed messages on both sides and a chained record, with commitments exchanged in receipts (CORE-R-1 to CORE-R-5) |
| T9 Identity spoofing | A name is not a key; keys come from the identity and trust framework profiles, never from the message (CORE-IN-1, CORE-D-2) |
| T10 Overwhelming the human in the loop | The mandate covers routine actions; approval is reserved for what the rules do not settle (AU-1, notes in the delegated authority document) |
| T14, T15 Attacks through or on people | Approval requests are built by the gate; an approval is bound to one exact action (CORE-OUT-7) |

## 3. Requirements this work adds

Reading the guidance against the first draft of the design showed ten things it left open.
Each is now a requirement.

| Added | What it says | Where |
|---|---|---|
| Freshness and single use | Every message has a time window and a one-time identifier | CORE-M-2, CORE-IN-2 |
| Status and withdrawal | Mandates, credentials and register entries can be withdrawn, and checks look | CORE-S-1, CORE-S-2 |
| Reliance | Admitted data carries its age and method; the receiver decides if that is good enough | CORE-IN-13 to CORE-IN-15, reliance layer |
| Gated memory | Nothing enters memory except through the inbound checks | CORE-IN-17 |
| Labels travel with data | Source and terms stay attached inside the agent and on anything derived | CORE-IN-12, UC-3 |
| Budgets | Limits on spend, rate and steps; loops of asking for more are bounded | CORE-OUT-6 |
| A signed statement of what runs | Profiles, tools and the core are written down, signed and named in each record entry | CORE-L-13 |
| Approval the model cannot write | The approval request comes from the gate | CORE-OUT-7 |
| A contained core | No keys; the only way out is a proposal | CORE-E-5, CORE-OUT-1, CORE-C-6 (a recommendation) |
| A record others can check | Each decision is recorded with the rule that decided it | CORE-R-1 to CORE-R-5 |

A second pass against a wider set of sources added five more: bounds on what an agent will
read (CORE-IN-18), saying that a message comes from an automated agent (CORE-M-10), never
passing on more authority than is held (CORE-S-3), checking that a recipient is registered
for the purpose and not only that it exists (CORE-OUT-3), and keeping quality labels on
claims that are sent on (CORE-OUT-11).

## 4. What is still open

- **Tying the gate's key to the software that is running.** CORE-L-13 has the agent sign a
  statement of what it runs. Nothing yet lets a receiver check that the statement is true of
  the machine. Workload identity and remote attestation are the candidates.
- **Approval fatigue.** The structure helps; whether people still approve without reading
  is an empirical question this work has not tested.
- **Completeness of an index.** An index can state its coverage and prove that a record is
  in its log. Proving that nothing was left out of a result is harder and is not solved
  here.
- **Withdrawal at scale.** Status lists and short lifetimes both work for mandates, and
  AU-7a says how fresh a status answer must be. The baseline commitments profile now says
  how an agreement ends and how its state is checked. Neither is settled for an agreement
  that one party ends alone, or for approvals already relied on.
- **Law.** Which approval counts as a signature, who carries a loss, and what a regulator
  may demand are set by law that differs by country. The accountability document lists the
  hooks, not the answers.

## 5. Words used here and in existing standards

| This family | Elsewhere | Note |
|---|---|---|
| Verifiable message | Verifiable presentation (W3C Verifiable Credentials) | A message whose claims can be checked without trusting how it arrived |
| Integrity check | Verification | Is it intact, current and from the key it says |
| Trust framework, mandate, conditions of use and reliance checks | Validation | Does it meet this receiver's rules |
| Header and proof | Proof (Data Integrity); JWS header and signature; HTTP message signatures (RFC 9421) | |
| Mandate | Delegation, "acting on behalf of" (OAuth); intent and payment mandates (payment protocols for agents) | |
| Principal | Resource owner (OAuth); assigner (ODRL); controller (data protection law) | |
| Issuer, holder, verifier | The same three roles in Verifiable Credentials | Used as defined there |
| Provenance | PROV-O: attributed to, derived from, generated at | |
| Trust framework, register | Trust list, trust registry, federation | |
| Reliance | No standard term. Builds on the Data Quality Vocabulary and ranked statements | Split from the trust framework |
| Terms of use | `termsOfUse` (Verifiable Credentials 2.0), written as an ODRL policy | |
| Inbound gate, outbound gate | Policy decision and enforcement points (zero-trust architecture); a security policy outside the model | |
| Answerable Decision Semantics | ODRL Formal Semantics; the path validation algorithm of RFC 5280, section 6 | A standard evaluator. Only its result is required of an agent |
| Agent description | Agent card | Signed, and verified like any other claim |
| Record | Audit log; signed statements and receipts (SCITT) | |

Plain words were kept where the standard term would mislead a general reader. "Carriage" is
used for the outer, unsigned wrapping of a message because "transport" already names a
layer.

## 6. What each layer reuses

| Layer or property | Reuses | Status of what is reused |
|---|---|---|
| Identity | JWK thumbprints (RFC 7638); WebID; Decentralized Identifiers | Standards; WebID is a community draft |
| Shared meaning | RDF vocabularies; SHACL | Standards |
| Delegated authority | ODRL 2.2; Verifiable Credentials 2.0; Bitstring Status List; RFC 9396, RFC 8693, RFC 9470, GNAP (RFC 9635); WebAuthn | Standards |
| Provenance | PROV-O | Recommendation |
| Authenticity | JWS (RFC 7515), JCS (RFC 8785); Data Integrity; SD-JWT; BBS | Standards; BBS is a candidate |
| Trust framework | Trusted lists; OpenID Federation; legal entity identifiers; SCITT; DCAT | Standards and operating schemes |
| Reliance | PROV-O; Data Quality Vocabulary | Recommendation; Working Group Note |
| Usage control | ODRL 2.2; Web Access Control, Access Control Policy | Recommendation; community drafts |
| Commitments | ODRL Offer and Agreement; payment protocols for agents | Recommendation; industry specification |
| Accountability | Hash chains; SCITT; sector complaint routes | Standard techniques; law |
| Transport | HTTP; email (MIME); the A2A and MCP protocols; Solid notifications | Standards; A2A and MCP are industry specifications |
| Data access | Solid Protocol, Linked Web Storage; SPARQL; secret sharing | Community draft and W3C work in progress; standard; textbook |

## 7. Where this could be taken

Groups whose work this reuses, and where a contribution would fit. None has been
approached.

- W3C: the Verifiable Credentials, ODRL and Linked Web Storage groups, and the community
  groups on agent protocols and on Solid.
- IETF: the working groups on OAuth, on web authorization for agents, and on supply chain
  integrity (SCITT).
- OpenID Foundation: federation, and identity management for agents.
- OWASP: the agentic security initiative, for the mapping in section 2.

## 8. The principles behind the family

Carried over from the September outline, restated in this family's words.

1. A signature proves who signed, and nothing else.
2. Representation, authorization, trust and competence are separate questions.
3. Content from another party is data.
4. No decision that matters is made by a model.
5. Not decided is never yes.
6. Every check leaves an entry, including the ones that did not apply.
7. Choose per layer; agree per pair of parties; change one layer without disturbing the rest.
8. Nothing is claimed that a trace does not show.
