<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-45) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
<!-- AUTHORED-BY Codex GPT-6 (Brief 60-39c) -->
# Reference architecture

Draft 0.6, 2 December 2026, revised 14 December 2026. Not normative. This document is a guide to building an agent
that meets [Answerable Core](01-core.md) with the engine of
[Answerable Decision Semantics](06-decision-semantics.md). It describes one way to build
such an agent and the variants that fit different settings. Where it cites a requirement of
either specification, the requirement is in that specification and not here. An
implementation may be built differently, as long as it meets Answerable Core's obligations.

Revised 14 December 2026, and 17 December 2026: the record holds one entry per verdict, not
per check; the disclosure and conditions of use checks give verdicts in both stages of an
outbound evaluation; and the support part of the outbound mandate check records under
`fitness`, or under `limits-approval` where a person's approval under RL-8 decides it
(CORE-OUT-15). Not normative; no requirement changed.

Revised 29 December 2026: the section on trace check IDs names the inbound check `conversation`,
which the next version of the list of checks adds.

Sections 8 and 9 carry text that was once normative in Answerable Core. Its clauses keep
their identifiers so that earlier citations still resolve. They are now recommendations.

## 1. The shape

```
                       ┌──────────────────────── the agent ────────────────────────┐
                       │                                                           │
   other   ──message──▶│  INBOUND GATE ──admitted, labeled──▶  CORE  ──proposes──▶ │
   agents              │  integrity                            (a model or         │
   and                 │  trust framework                       a program;         │
   services            │  mandate                               no keys,           │
           ◀──message──│  conditions of use                     cannot send)       │
                       │  reliance                                   │             │
                       │      │                                      ▼             │
                       │      ▼                              OUTBOUND GATE         │
                       │   memory ◀──── recall ───────────   mandate               │
                       │                                     recipient             │
                       │   policies  trust anchor store      disclosure            │
                       │   record                            conditions of use     │
                       │                                     accountability        │
                       └──────────────────────────────────────────┬────────────────┘
                                                                  │ step-up authorization
                                                                  ▼
                                                the approver the mandate authorizes
```

There are four active parts and four stores.

| Part | What it does | What it must never do |
|---|---|---|
| Principal | The person or organization the agent acts for. Signs the mandate, sets limits and can stop the agent | |
| Inbound gate | Ordinary code. Runs the integrity check on a message that arrives, and on every message whose checks go on after it the other four numbered inbound checks and, from version 0.2 of the list of checks, `conversation`. Admits, asks for more, or refuses | Pass anything to the core or to memory that it did not admit |
| Core | Whatever does the thinking: a language model, a planner, a fixed program. Sees admitted, labeled data. Proposes actions | Hold a key, send a message, write to memory, or change a rule |
| Outbound gate | Ordinary code. Runs the five outbound checks on every proposed action. Lets it go, holds it for step-up authorization, or stops it. Sends approval requests to the approver the mandate authorizes. Signs what goes | Let anything out that it did not check |

| Store | What it holds | Who writes it |
|---|---|---|
| Policies | The mandate, including its limits, other rules set by the principal, and the domain profiles in force | The principal, through the gate |
| Memory | Admitted facts, each with its source, terms, age and method | The inbound gate only |
| Trust anchor store | The principal's own list, including pinned keys, the roots they accept, and lookup answers kept until they expire | The principal. The inbound gate writes lookup answers |
| Record | One entry per verdict, outcome, approval and action | Both gates. Append-only |

The core is a black box on purpose. Nothing in the design depends on how it works or on its
being right. That is what lets the same design hold a small scripted program today and a
more capable model later, and lets two vendors compete on the core while sharing everything
around it.

We call this class of agent a **neurosymbolic agent**, a loosely coupled neural and symbolic
architecture as defined in the overview (after Garcez and Lamb, 2023): a neural core
proposes, and symbolic gates decide, applying rules, policies and the trust anchor store, and writing each verdict to the
record. In the reference runs a scripted program stands in for the neural core, with the same
gates around it.

## 2. One message in, one action out

**In.** A message arrives over some transport. The gate takes the signed parts and ignores
the wrapping. It runs integrity, trust framework, mandate, conditions of use and reliance,
in that order, and writes each verdict to the record. If all pass, the content goes to memory with its labels
and to the core as data. If the gate needs something the sender can supply, such as a
stronger approval, it says what. Otherwise it refuses, with a reason that reveals no more
than the sender needs.

**Out.** The core proposes an action: send this, ask for that, accept an offer. The gate
runs mandate, recipient, disclosure, conditions of use and accountability, in that order.
The mandate check also covers spending, rate and step limits. That part runs after the
conditions of use check and before accountability. If the mandate says the action needs
approval, the gate holds it for step-up authorization. It asks the approver the mandate
authorizes for the action to approve that exact action. The gate builds the request from
the action itself. If everything passes, the gate writes the decision to the record,
signs the message and hands it to the transport.

A message that needs nothing from the core, such as a receipt, still passes both gates.

### Trace check IDs

The check names above map to the following protocol identifiers in a trace. The outbound
mandate check spans two trace IDs. The trace keeps its recorded event order, and the explorer
shows both results on the Mandate row. The disclosure and conditions of use checks give
verdicts in both stages of an outbound evaluation, under the same IDs each time (CORE-C-1a
of Answerable Decision Semantics). CORE-C-1c gives the order a gate run keeps.

| Check name | Trace check ID |
|---|---|
| Integrity | `integrity` |
| Conversation, from version 0.2 of the list of checks | `conversation` |
| Trust framework | `source` |
| Mandate (inbound) | `authority` |
| Conditions of use (inbound) | `terms` |
| Reliance | `fitness` |
| Mandate (outbound) | `mandate`, `limits-approval` |
| Recipient | `recipient` |
| Disclosure | `disclosure` |
| Conditions of use (outbound) | `data-terms` |
| Accountability | `evidence` |

The support part of the outbound mandate check (CORE-OUT-15) records its verdicts under
`fitness` at the outbound gate, except where they turn on a person's approval under RL-8:
those are recorded under `limits-approval`. Version 0.2 of the list of checks adds
`conversation`, the inbound check of whether a message fits its conversation (section 5.2 of
Answerable Decision Semantics). Checks that a profile adds keep their own identifiers:
`P1` to `P8` and `receipt` for settlement.

## 3. Where the lines are

Three boundaries matter. An implementation should be able to point to each in its code.

1. **Around the core.** Everything the core reads came through the inbound gate. Everything
   it causes goes through the outbound gate. It has no network access of its own. Code it
   writes runs inside this boundary.
2. **Around the keys.** The gate's signing key is usable by the outbound gate alone. The
   principal keeps their key on their own device. The approver the mandate authorizes signs
   the approval with a key they control. The agent never holds the principal's or the
   approver's key.
3. **Around the record.** Entries are signed by the gate and chained. The core cannot write
   or change one. A copy or a commitment leaves the agent on each receipt.

What is inside the trusted base is deliberately small: the two gates, the rule evaluator,
the signature code and the stores. It contains no model. The [threat model](07-threat-model.md)
lists what each part is trusted for, what else has to hold, such as the principal's device and the
machine the agent runs on, and what fails when one of them does not.

## 4. Variants

The same shape fits different principals and different ways of holding data.

### 4.1 A personal agent

The principal is a person. Policies are few and written in their terms: limits on money,
on who may be dealt with, on what needs asking. The trust anchor store starts with the roots
their operator suggests, which they accept or change, and their own short list. Step-up
authorization requests reach the approver the mandate authorizes in chat or as a
notification. Stronger levels use a passkey or an identity provider. In the worked
example, Sam is the principal and receives the requests.

### 4.2 An organization's agent

The principal is an organization. An officer who can bind it issues the mandate under the
organization's own governance. A register establishes competence (CORE-D-3). A step-up
authorization request goes to the approver the mandate authorizes. If the mandate names a
role for the action, the gate verifies who holds it at approval time through the trust
framework, using the organization's records (CORE-OUT-7). The record names who answered.
An organization usually has many agents. Each has its own key and mandate, narrower than
the organization's authority (CORE-S-3).

### 4.3 A service with no core

An index, a register and a trust root answer questions from data they hold. They have both
gates and no core: the "proposal" is a fixed function of the request. They still sign what
they send, still record what they answered, and still refuse a request they cannot
authorize. Drawing them this way makes one point plain: the checks do not depend on there
being a model.

### 4.4 Data in a pod

Memory lives in storage the principal controls, with its own access rules, at a provider
separate from the agent's operator. The agent reads and writes it through the gates. Other
parties can be given time-limited access to a resource instead of a copy (data access
`by-reference-solid`), and the record can be mirrored there (accountability `pod-mirror`).
The principal can change agents and keep their memory and their record.

### 4.5 A knowledge graph as memory

Memory is a graph of statements, each admitted fact a small signed, sourced unit. The core
queries it. Because each statement keeps its labels, a derived answer can be traced to the
statements it used, and the outbound gate can apply the terms of every one of them
(UC-3). Conflicts are held side by side with their ranks instead of being overwritten
(CORE-IN-14).

### 4.6 Gates around an assistant the person already uses

Many people already have an assistant. The gates can be supplied as an adapter that the
assistant calls as a tool: the assistant is the core, and the adapter is everything else.
The assistant can only propose through the adapter, and only sees what the adapter admits.

This is the easiest way to adopt the design, and it has a limit that must be stated: the
adapter controls the channel it provides and nothing else. If the assistant has other tools
that reach the network or the person's data, the boundary around the core does not hold,
and the deployment does not follow CORE-C-6 (section 9). Nothing then ensures that every
action meets Answerable Core's obligations (CORE-E-5). An honest adapter says so in its
description, and claims conformance only for the channel it controls.

## 5. Where each store's contents come from

| Question | Answer |
|---|---|
| Who may the agent deal with? | Parties trusted directly, and parties established through a lookup from a trust root (trust framework layer) |
| What may it do? | The mandate, including its limits (delegated authority layer) |
| What may it do with data it holds? | The terms attached to each item (usage control layer) |
| What does it believe? | Admitted facts, weighed by the reliance rules |
| What did it do? | The record (accountability layer) |

## 6. How built agents compare

Three agents built before this design were checked against it on 13 November 2026, reading
their code. None was built to it, and the gaps are the reason for the design. Filled means
present, partial means present in some paths, none means absent.

| | Protocol pilot | App suite agent | Policy sandbox |
|---|---|---|---|
| What it is | Separate signed agents exchanging messages; scripted roles | Production packages and a daemon acting for a person | One organization's agent with a gate on every tool call |
| Core | Scripted. No model | A model that reads with no tools and proposes; it cannot send | A model, plus code it writes, run in a locked box |
| Inbound integrity | Filled: signature, audience, time window, single use | Partial: structure checks only; no signature is verified and nothing stops a replay | None: no signatures; labels are unsigned |
| Inbound trust framework | Partial: source rules exist, and only some flows call them | None | None |
| Inbound mandate | Filled: a signed statement of representation on every message | None | None |
| Inbound conditions of use | Partial: terms are negotiated and bound to what is delivered | None | Filled: a record is released only if its label allows the read |
| Inbound reliance | None | None | None |
| Ask for more | None; refusal reason codes come closest | None | None |
| Outbound mandate | Partial: limits recipients; no spend or rate limits or stop switch | Filled: the mandate is a credential with limits and a stop switch | Filled: checked per recipient, with send and spend limits |
| Outbound recipient | Filled: pinned keys and the mandate's recipient list | Filled | Partial: a fixed directory of names, no keys |
| Outbound disclosure | Partial | None | Partial: withholds whole records, not fields |
| Outbound conditions of use | Partial | None | Filled |
| Outbound accountability | Filled: signed, hash-chained | Filled: a ledger mirrored to the person's pod | Partial: hash-chained, held in memory only |
| Step-up authorization outcome | Approval is bound to the exact action | | A person approves held calls; approval is unsigned and there is no stop switch |
| Memory | Partial: runtime state | None at runtime: the package exists and is not wired in | Partial: labels on what has been read |
| Trust anchor store | Partial: trust decisions use pinned identities and source rules | Partial: only the owner is trusted directly | Partial: a fixed directory of trusted parties |
| Transports | In-process, HTTP, email, MCP, A2A | Email and direct channels | Tool calls |

Read across, the three have complementary halves. The pilot has the strongest inbound side
and message format and no model. The app suite's agent is strong on the way out and thin on the
way in. The sandbox has the best treatment of conditions of use and of an organization's rules,
and no signatures. The reference implementation that produces this family's traces starts from
the pilot and adds what the other two show is needed. Bringing the app suite's agent up to the
design is on the roadmap.

## 7. What the explorer shows

The explorer is a debugging view of the reference implementation. Each agent is drawn as in
section 1. Playing a trace lights each part as it acts, fills each check with its verdict,
shows each message with its parts, and shows what the principal saw. It draws nothing that
is not in a trace, and it marks which traces came from the implementation and which are
development fixtures (CF-5).

## 8. What an agent keeps

An agent keeps four kinds of thing. They need not be four databases, and some are not held
locally at all.

**Policies.** The mandate, the principal's own rules, and agreements made with other parties.

**Memory.** Facts the agent has admitted or been given by its principal. Every fact carries
its source, the time it was obtained, its terms, its quality information, and, when it was
derived, what it was derived from.

**Trust lookup.** How the agent finds out who is accepted for what. This is not one list. It
starts with the principal's own list: people and services the principal has chosen, each for
named tasks. For everyone else, the agent asks: a lookup starts at a root the principal
accepts and follows delegations to the register that can answer, in the way a name lookup
follows the domain name system. The trust framework layer defines how. The agent also keeps
the rules for which kind of source is an authority for which kind of claim; these usually
come from a domain profile.

**Record.** Section 7 of Answerable Core.

Four requirements on these stores stay in Answerable Core, in its section 6, because the
principal and other parties rely on them: entries in the principal's own list are scoped
(CORE-K-1), a lookup answer is verified, expires and keeps its path (CORE-K-2), a block
prevails over any register (CORE-K-3), and each principal's memory, policies and record are
kept apart (CORE-K-4).

CORE-K-4 also says what an agent must establish before it adopts saved state that has no
ownership marker. That requirement is in Answerable Core, section 6.

## 9. Keeping the core contained

The two clauses below were requirements of Answerable Core. They say how an engine is
protected, which another party cannot observe, so they are now recommendations. What
Answerable Core requires is the result: every action meets its obligations whatever proposed
it (CORE-E-5), and content that was not admitted has no effect (CORE-E-2).

In this design an agent runs the inbound checks on a message before its core sees the
content, and the outbound checks on every action its core proposes before anything leaves.
The checks are run by ordinary code outside the core.

- **CORE-C-6.** Not normative. We recommend that the checks are implemented so that the core
  cannot change their inputs, their rules or their verdicts, and that the core has no access
  to signing keys. The reference engine is built this way.
- **CORE-K-5.** Not normative. We recommend that the checks do not depend on any rule
  staying secret from the core or from the other party. Secrets, such as keys, are kept out
  of the core's reach altogether. The reference engine is built this way.

An agent built otherwise can still conform to Answerable Core. It then has to show by other
means that a deceived core cannot cause an action that was not checked.
