<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39b) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
<!-- AUTHORED-BY Codex GPT-6 (Brief 60-39c) -->
# Answerable: overview and map

Draft 0.5, 13 November 2026.

**Answerable** is the name of this family of specifications. An agent that follows it answers
for what it does, and answers to the person or organization it acts for. An implementation
that passes the conformance scenarios for a configuration can call itself an Answerable
agent under that configuration.

This family of documents describes how software agents that act for people and organizations
can deal with each other, and with ordinary services, in a way that can be checked afterwards.
It builds on the September 2026 framework draft (0.3) and its outline (0.2). Those set out the
concepts. This revision adds three things: a processing model (the checks an agent runs on
every message in and every action out), a layered set of interchangeable profiles, and a
conformance method based on recorded traces.

## Status

This is a working draft by one group. It is not a standard, and no standards body has
endorsed it. One implementation exists, and both sides of every recorded exchange run that
implementation. Independent implementations are the next test. Where a document says an agent
MUST do something, that is a proposed requirement for implementations that claim to follow
this draft.

## The idea in one page

An **agent** acts for a **principal**, who is a person or an organization. The principal signs
a **mandate** that says what the agent may do, for what purpose, with whom, within what
limits, and when it must ask first.

Agents exchange **verifiable messages**. A verifiable message can be checked without trusting
the way it arrived. It carries who sent it and a proof, the sender's authority, the content,
the evidence behind the content, the terms for using it, and where it came from and how good
it is.

Every message that arrives passes five **inbound checks**, in order, before the agent's
reasoning sees it: integrity, trust framework, mandate, conditions of use, reliance. Every
action the agent proposes passes five **outbound checks**, in order, before anything leaves:
mandate, recipient, disclosure, conditions of use, accountability. The outbound mandate check
covers spending, rate and other limits. When the gate holds an action for **step-up
authorization**, it asks the principal, or a **designated approver** the mandate names, to
approve that exact action. The checks are
ordinary code. Each check writes its verdict and the rule that decided it to a **record**.

This class of agent is a **neurosymbolic agent**: a loosely coupled neural and symbolic
architecture, in the spirit of Kautz's taxonomy as set out by Garcez and Lamb ("Neurosymbolic
AI: the 3rd wave", *Artificial Intelligence Review* 56, 2023,
https://doi.org/10.1007/s10462-023-10448-w). A neural core, usually a language model,
proposes, and symbolic gates decide, applying the checks' rules, the mandate and other
policies, and the trust anchor store, and writing each verdict to the record. In the reference runs a
scripted program stands in for the neural core. The gates are the same.

No single standard supplies all of this, and different communities will make different
choices. So the family is split into eleven **layers**. Each layer answers one question. For each
layer there are interchangeable **profiles**. One profile per layer is a **configuration**. Two
agents can work together when they share a configuration they both accept. The **baseline
configuration** is the one every implementation is asked to support, so that two strangers'
agents always have something in common.

An agent often conveys an answer instead of the records behind it: a total, a yes or no,
the rows that match a question. That answer is a **derived statement**: a published rule
applied to source statements. A receiver that accepts the sources, accepts the rule, and can
check how the rule was applied can treat the result as data. The answer to a query, a
zero-knowledge proof and a joint computation are three ways of giving that last assurance,
not three different things.

A profile counts only when it has run. Every profile and every configuration is backed by a
**trace**: the record of a real run of a named scenario. The traces are the test suite, and
they are what the explorer site replays.

## The documents

| Document | What it is | Part of the September outline |
|---|---|---|
| [00 Overview and map](00-overview.md) | This page | |
| [01 Answerable Core](01-core.md) | Terms, the verifiable message, the checks and their outcomes, the record, configurations. Normative. | A. Conceptual framework |
| [02 Reference architecture](02-reference-architecture.md) | Two gates around a black-box core, and its variants. Not normative. | A (informative) |
| [04 Content that does not fit](04-unstructured-content.md) | Words, pictures and judgement: what an agent may do with content no vocabulary carries, in both directions. Normative. | A. Conceptual framework |
| [05 The model and the wire](05-model-and-wire.md) | What a message is made of as data: one RDF model, its JSON-LD and Turtle forms, the signed document and attachments. Normative. | A. Conceptual framework |
| [12 Identity](12-identity.md) | What names a party, and how its key is found | C. Mechanism profiles |
| [13 Shared meaning](13-shared-meaning.md) | Whether both sides read the terms the same way | B. Vocabulary, D. Descriptions |
| [14 Delegated authority](14-delegated-authority.md) | Whether this agent may do this for this person | C. Mechanism profiles |
| [03 Derived data and inference](03-derived-data.md) | Provenance for derived statements, including answers, proofs and joint results, and how each check treats them. Normative. | A. Conceptual framework |
| [15 Authenticity](15-authenticity.md) | Whether a statement is really from its source | C. Mechanism profiles |
| [16 Trust framework](16-trust-framework.md) | Why to accept this party or source at all | C. Mechanism profiles |
| [16b Reliance](16b-reliance.md) | How far to rely on a statement, for this task | C. Mechanism profiles |
| [17 Usage control](17-usage-control.md) | What may be done with the data, and who enforces it | C. Mechanism profiles |
| [18 Commitments](18-commitments.md) | What was agreed, and whether it is binding | C. Mechanism profiles |
| [19 Accountability and redress](19-accountability.md) | What happens when something goes wrong | C. Mechanism profiles, F. Assurance |
| [10 Transport](10-transport.md) | How a message gets there | E. Bindings |
| [11 Data access](11-data-access.md) | How the content gets there | E. Bindings |
| [20 Baseline configuration](20-baseline.md) | The recommended default, one profile per layer, and the path up from plain email | D. Descriptions |
| [21 Trust roots (draft)](21-trust-roots.md) | The proposed trust anchor store: roots only, keys resolved at check time. Draft. | C. Mechanism profiles |
| [30 Mortgage domain profile](30-profile-mortgage.md) | The worked example: claims, accepted sources, assurance levels | F. Domain profiles |
| [35 Use cases](35-use-cases.md) | Seventy situations in fifteen sectors: what makes each hard, what goes wrong, and where messages in agreed terms stop working. Informative. | A. Use cases |
| [40 Conformance](40-conformance.md) | The trace format, expected outlines, and what a claim of conformance means | G. Conformance |
| [50 Requirements and alignment](50-requirements.md) | How the design answers known risks and lines up with existing standards | G. Governance |
| [60 Evaluation](60-evaluation.md) | How the design is tested: the questions, the methods, the published benchmarks and how each is adapted. Informative. | G. Conformance |

The property documents follow the paper’s order for identifiers, semantic interoperability,
mandate, provenance, integrity, trust framework, reliance, conditions of use, commitment,
and accountability. Answerable Core defines provenance as part of the message. *Derived data
and inference* describes what to record for derived statements. Transport and data access
are binding layers. The trust framework says whether to accept a source, and reliance says
how much weight its statement gets for the task in hand.

## How the layers and the checks fit together

A check is a question an agent asks at a point in time. A layer is a place where communities
choose a mechanism. Most checks draw on more than one layer.

| Check | Layers it mainly draws on |
|---|---|
| Inbound 1. Integrity | Identity, authenticity, transport |
| Inbound 2. Trust framework | Authenticity, trust framework |
| Inbound 3. Mandate | Identity, delegated authority, trust framework |
| Inbound 4. Conditions of use | Shared meaning, usage control |
| Inbound 5. Reliance | Shared meaning, reliance |
| Outbound 1. Mandate | Delegated authority, usage control, commitments |
| Outbound 2. Recipient | Identity, trust framework |
| Outbound 3. Disclosure | Authenticity, usage control, data access |
| Outbound 4. Conditions of use | Usage control |
| Outbound 5. Accountability | Authenticity, reliance, accountability |

## Conventions

Earlier drafts called profiles "suites".

The words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are used as in RFC 2119 and RFC 8174.
Each requirement has an identifier, such as `CORE-IN-3`, so that a trace can cite the clause a
check applied. Sections marked "not normative" explain and do not add requirements.

Examples use fictional people and organizations: Sam, Sam's agent, North Bank, Harbour Bank,
Canal Bank, Paywell, a mortgage product index and a sector register.

## What is not decided

- A permanent namespace for identifiers. Examples use `https://w3id.org/jeswr/awp#`, which is
  provisional and unregistered.
- Which standards body, if any, should take this up. The alignment document lists the groups
  whose work it reuses.
