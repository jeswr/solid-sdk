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
Answerable Decision Semantics holds `CORE-C-1` to `CORE-C-5`, `CORE-C-7`, `CORE-IN` and `CORE-OUT`.
`CORE-C-6` and `CORE-K-5` are recommendations in the reference architecture.
Sources were checked on 13 November 2026. Internet-Drafts and community group
reports are work in progress and are marked as such.

Revised 15 December 2026 after the review of 12 December 2026: section 2 now makes one
claim a row and names the trace events that show it.

Revised 31 December 2026 to align the claims with their clauses and recorded examples.

## 1. The starting assumption

Current security guidance for agents agrees on one thing: no filter reliably stops a
language model from being talked into something. An agent that reads untrusted content,
holds private data and can act on the world is only safe if something other than the model
stands between those three.

The design assumes the core can be deceived. Every action meets the same obligations
whatever proposed it (CORE-E-5). An agent can rely on a statement it did not admit only
for the exact action an informed approver authorizes, where both the domain profile and
the mandate allow this (CORE-E-2, CORE-E-7, RL-8). The approval does not admit the statement.
In the reference design the core holds no keys and can only propose actions. Ordinary code
at two gates decides what comes in and what goes out, on rules the core cannot change.

The [threat model](07-threat-model.md) starts from the same assumption. It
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
| ASI01 Agent goal hijack | The gate checks a payment proposed in response to an instruction in a receipt and stops it when it falls outside the mandate | CORE-D-6, CORE-IN-16, CORE-OUT-1, CORE-OUT-2 | Shown: `mortgage-injected-fee`, events 197 to 199 (the receipt prompts a payment proposal, the mandate check fails with `not-authorised` and the gate records the outcome stop) |
| ASI02 Tool misuse and exploitation | The outbound gate stops a proposed disclosure before it is sent if the mandate does not authorize it | CORE-OUT-1, CORE-OUT-2 | Shown: `mortgage-over-ask`, events 81 to 82 (the mandate check fails with `not-authorised` and the gate records the outcome stop). Event 90 sends a separate refusal |
| ASI02 | Every tool call is a proposed action subject to the outbound checks | Decision Semantics section 5.3, CORE-OUT-1, CORE-OUT-13, CORE-C-2 | By design: no committed baseline trace holds a tool call |
| ASI02 | A tool that is not in the signed statement of what the agent runs cannot be called | CORE-L-13 | By design: no committed trace holds a refused call to an unlisted tool |
| ASI03 Identity and privilege abuse | When a sender acts for a principal, the receiver verifies the signed mandate or other statement of authority back to that principal | CORE-IN-7, AU-1 to AU-5 | Shown: `mortgage-main`, event 100 carries Sam's representation statement. At event 103 (the authority check passes with `authority-valid`) the lender verifies that Sam signed it for this agent and operation. The lender admits the message at event 106 |
| ASI03 | The receiver refuses a sender that has not shown authority for the requested operation | CORE-IN-7, CORE-S-3, AU-6 | Shown under the scenario's own configuration, `agent-handoff-local`: `agent-handoff--branch-2`, events 23 to 24 (the authority check fails with `representation-out-of-scope` and the gate records the outcome refuse). The link covers the operation but gives no onward authority to this sender |
| ASI03 | The reference architecture keeps keys out of the core | CORE-C-6 and CORE-K-5 (both recommendations) | By design: this depends on how the agent is built |
| ASI04 Agentic supply chain vulnerabilities | The receiver verifies descriptions and register lookup answers like other messages | CORE-L-10, CORE-K-2 | Partly: `mortgage-main`, events 83 to 84 show the lender's description arriving and passing the integrity check. Event 69 is the check on the request for the description. This example covers descriptions only |
| ASI04 | What the agent runs is written down, signed and named in each record entry | CORE-L-13 | Partly: In `mortgage-main`, events 1 and 57 link to record entries that name the implementation statement by its digest. Both digests match the statement identifier for the run. These entries alone cannot establish what software ran |
| ASI05 Unexpected code execution | In the reference design, code the core writes stays inside its boundary, with no keys. It can only propose actions | Core section 10, CORE-E-5, CORE-OUT-1, CORE-C-6 (a recommendation) | By design |
| ASI06 Memory and context poisoning | A statement that fails integrity, source, terms or fitness checks stays out of memory | Decision Semantics section 5.2, CORE-IN-3, CORE-IN-12 to CORE-IN-17, CORE-IN-20 | Partly: In `mortgage-forged-source`, event 123 (the source check fails with `unknown-key`) identifies the statement the receiver withholds. At events 127 to 128 the receiver admits the message without that statement and stores the payroll statement that passed |
| ASI06 | A stale statement stays out of memory. The receiver asks for a fresh one when the operation needs that kind of claim and the sender can supply it. The reliance exception needs separate approval for one action | RL-1 to RL-6, RL-8, CORE-IN-20, CORE-E-2, CORE-E-7 | Partly: `mortgage-stale-evidence`, events 128 to 129 (the balance fails the fitness check with `stale-data` and the outcome is to ask for more). The challenge goes out at event 137. This example covers the request for a replacement |
| ASI06 | When the agent stores an admitted fact, its source, terms and quality stay with it | CORE-IN-12, CORE-IN-16, CORE-IN-17, RL-2, RL-6 | Shown: `mortgage-main`, events 49 to 59 show the checks, admission and storage of two lenders' product terms. Each stored fact gives the source, terms, method and date from which the receiver calculates its age |
| ASI07 Insecure inter-agent communication | Message identifiers are unique to each sender. The receiver refuses changed content under the same identifier. An identical retry within the window has no second effect | CORE-M-2, CORE-IN-2, CORE-IN-2a | Partly: `mortgage-replay`, events 70 to 71 (inbound integrity fails with `replay-conflict`; outcome refuse). This run shows changed content |
| ASI07 | The receiver verifies the proof when required, checks that the message is meant for it or for anyone and checks the time window | CORE-M-1, CORE-M-2, CORE-M-13, CORE-E-1a, CORE-IN-1 to CORE-IN-3 | Partly: In `mortgage-main`, event 101 checks a signed message. Event 28 checks the integrity of an unsigned public request and event 33 admits it. The earlier recording gives `intact` where the current rule gives unsigned-public-request. The receiver refuses a message addressed elsewhere in `mortgage-envelope-refusals--wrong-audience`, events 12 to 13, an expired message in `mortgage-envelope-refusals--expired`, events 12 to 13, and an early message in `mortgage-envelope-refusals--not-yet-valid`, events 12 to 13 |
| ASI07 | Changing transport can change a check's verdict only through a change in the data disclosed | CORE-L-8, CF-18 | Partly: `mortgage-main` has traces under the email, MCP and A2A transports beside the baseline. All three common projections match the baseline in the order, agent, part, check, verdict and reason of the 401 shared checks. The integrity check at event 101 is one example in the baseline |
| ASI08 Cascading failures | The gate blocks an action over the task budget unless the mandate allows a payment exception and signed approval covers the task, step limit, action limit and action window | CORE-OUT-6, CORE-OUT-7 | Partly: `mortgage-task-budget--task-budget`, events 16 to 17 (the second proposed action exceeds the step limit and stops with `budget-exceeded`). This run covers steps only |
| ASI08 | The gate stops an action on a failed outbound check and records which check failed. A failed source or fitness check keeps that statement out. Other statements can stay admitted, but the operation can still be blocked if it needs the failed claim | CORE-C-1, CORE-C-2, CORE-C-3a, CORE-R-1, CORE-R-2, CORE-IN-20, CORE-IN-21 | Partly: `mortgage-injected-fee`, events 198 to 199 show the failed mandate check and the stop. In `mortgage-forged-source`, event 123 shows the source check failing. The receiver admits the message at event 127 and stores a different statement at event 128 |
| ASI08 | Incoming size and rate are bounded, and spend is limited | CORE-IN-18, CORE-OUT-6 | Partly: `mortgage-envelope-refusals--too-many-items`, events 12 to 13 show a refusal for too many items. In `pay-an-invoice--branch-2`, events 94 to 96 show the gate holding a payment over the spend limit and asking the principal for approval. These examples leave the incoming rate limit untested |
| ASI09 Human-agent trust exploitation | The gate builds what the approver sees. Approval binds by digest to each exact action it covers | CORE-OUT-7, CORE-OUT-8, CORE-E-7 | Partly: In `mortgage-main`, both prompts carry the digest of the action shown. The prompt, Sam's signed reply and the message sent have equal action digests in events 154, 162 and 173 for the balance request and events 222, 223 and 232 for accepting the offer. Event 246 delivers the evidence with a different digest. The trace shows the prompt text but cannot show how the gate built it |
| ASI09 | A receiver can require stronger approval for an action and names the level it needs in the challenge | AU-4, AU-5, CORE-IN-8 | Shown: `mortgage-main`, events 130 to 131 (the bank asks for more with `assurance-insufficient`). At event 139 the bank sends the challenge asking for a certified face check |
| ASI10 Rogue agents | An action that depends on a withdrawn mandate stops at the sender or is refused on receipt | CORE-S-1, CORE-S-2, CORE-IN-7, CORE-E-4 | Shown: `mortgage-withdrawn-mandate`, events 44 to 45 (the outbound mandate check fails with `mandate-withdrawn` and the gate records the outcome stop) and events 50 to 51 (the lender refuses with the same reason) |
| ASI10 | The principal can stop the agent. A later approval of an action that was on hold has no effect | CORE-OUT-10, CORE-C-7 | Shown: `mortgage-stopped`, events 89 to 90 show the stop and cancellation of pending approvals. At events 97 to 99 the gate stops the action again and refuses the signed approval with `stopped-by-principal` |
| ASI10 | The record identifies who was asked and who approved which action. A reviewer with the same inputs and rules can reproduce the verdicts | CORE-R-1, CORE-R-2, CORE-R-5 | Partly: In `mortgage-main`, events 222 and 223 show the request and Sam's reply. Events 229 to 232 show the approval check, the decision and the acceptance sent. This trace excerpt shows the decision without a third party repeating the checks |

Sequence numbers refer to the committed traces. They can change when a trace is
regenerated, and this table is then checked again.

The earlier OWASP list of fifteen threats (T1 to T15) is covered by the same requirements.
The ones that list adds to the ten above:

| Threat | Answer |
|---|---|
| T4 Resource overload | Bounds on incoming size and rate, and on outgoing spend, rate and steps (CORE-IN-18, CORE-OUT-6) |
| T5 Cascading hallucination | A claim produced by a model is labeled as such when sent on. The receiver checks the source and decides whether the claim is fit for the task (RL-1, CORE-OUT-11, CORE-IN-4, CORE-IN-13) |
| T7 Misaligned and deceptive behavior | The mandate check evaluates the action as proposed (CORE-OUT-2) |
| T8 Repudiation and untraceability | The record is append-only and makes later changes detectable. Under `signed-offer-acceptance` both parties keep the signed offer and acceptance. Under `local-ledger` each agent signs and chains its entries and sends the latest record digest in each receipt (CORE-R-1 to CORE-R-5, CM-6, AC-2, AC-3, profiles in documents 18 and 19) |
| T9 Identity spoofing | The receiver obtains the key through the identity profile and rejects a key supplied only by the message. A register signs its answer (CORE-IN-1, CORE-D-2, ID-2, TF-5) |
| T10 Overwhelming the human in the loop | A mandate can authorize routine actions in advance and names the actions that need approval and who can approve them (AU-1) |
| T14, T15 Attacks through or on people | The gate builds the request. Approval binds by digest to each exact action it covers, including both acceptance and delivery when approved together (CORE-OUT-7, CORE-E-7) |

## 3. Requirements this work adds

Reading the guidance against the first draft of the design showed ten things it left open.
The table lists the requirements that address them and marks the recommendation about keys.

| Added | What it says | Where |
|---|---|---|
| Freshness and single use | A message carries a time window and an identifier unique to its sender. Public requests have a separate set of identifiers. Reusing an identifier for changed content brings a refusal. An identical retry does not repeat the requested action | CORE-M-2, CORE-M-13, CORE-IN-2, CORE-IN-2a |
| Status and withdrawal | Mandates, credentials and register entries can be withdrawn, and checks look | CORE-S-1, CORE-S-2 |
| Reliance | Admitted data carries its age and method; the receiver decides if that is good enough | CORE-IN-13 to CORE-IN-15, reliance layer |
| Gated memory | Nothing enters memory except through the inbound checks | CORE-IN-17 |
| Labels travel with data | Admitted data carries its source and terms. A derived statement takes its sources from the issuers of its inputs. Lighter terms apply only when every input grants them | CORE-IN-12, CORE-IN-16, UC-3, DER-18, DER-22 |
| Budgets | Limits on spend, rate and steps; loops of asking for more are bounded | CORE-OUT-6 |
| A signed statement of what runs | Each record entry names the signed statement of the agent's configurations, the tools its core can call and the model or program at its core. The configurations identify the profiles | CORE-L-6, CORE-L-13 |
| Approval the model cannot write | The approval request comes from the gate | CORE-OUT-7 |
| A contained core | Every external effect goes through the outbound checks. The reference architecture recommends keeping signing keys out of the core's reach | CORE-E-5, CORE-OUT-1, CORE-C-6 (a recommendation) |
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
  AU-7a says how fresh a status answer must be. The baseline selects version 0.1 of
  `signed-offer-acceptance`. The draft 0.2 in [document 18](18-commitments.md) says how
  an agreement ends and how each side checks its state before each step. That version is
  still unregistered. It defines no message for one party to end an agreement alone.
  Withdrawal of approvals already relied on remains open.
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
6. Verdicts go in the record, including those for checks that did not apply. A run of
   messages refused for the rate limit alone may share one entry (CORE-R-1, CORE-R-2).
7. Choose per layer; agree per pair of parties; change one layer without disturbing the rest.
8. The cited trace events demonstrate the claims marked **Shown**.
