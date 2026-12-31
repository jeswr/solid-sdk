<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-45) -->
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
concepts. This revision adds three things: a statement of what an agent must establish
before it admits a message or takes an action, with a standard set of checks that
establishes it, a layered set of interchangeable profiles, and a conformance method based on
recorded traces.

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

Answerable Core says what an agent must establish before it admits a message or takes an
action, and what its **record** must show. It does not say how the agent decides. An
undecided question never permits anything.

Answerable Decision Semantics defines a standard engine that establishes those things. It
is a separate and optional specification. In it, every message that arrives passes five
**inbound checks**, in order: integrity, trust framework, mandate, conditions of use,
reliance. Every action the agent proposes passes five **outbound checks**, in order:
mandate, recipient, disclosure, conditions of use, accountability. The outbound mandate check
covers spending, rate and other limits. When an action is held for **step-up
authorization**, the principal, or a **designated approver** the mandate names, is asked to
approve that exact action. Each check writes its verdict and the rule that decided it to the
record.

The reference architecture is a guide to building an agent around that engine. In it the
checks are ordinary code at two gates, and they run before the agent's reasoning sees a
message and before anything leaves.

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
| [01 Answerable Core](01-core.md) | Terms, the verifiable message, what an agent must establish before it acts, the record, configurations, reason codes. Normative. | A. Conceptual framework |
| [06 Answerable Decision Semantics](06-decision-semantics.md) | A standard decision engine: the ten checks, their order, their verdicts and how verdicts become outcomes. Optional. Normative for an implementation that claims it. | A. Conceptual framework |
| [02 Reference architecture](02-reference-architecture.md) | A guide to building the engine: two gates around a black-box core, what an agent keeps, and the variants. Not normative. | A (informative) |
| [07 Threat model of the architecture](07-threat-model.md) | The adversaries, what has to be trusted, what is guaranteed when it holds, which threats remain, and which of them vary with the choices made. Not normative. | A (informative) |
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
| [22 Threat model of the baseline](22-baseline-threat-model.md) | One answer, under the recommended configuration, for each threat that varies with a layer, and where the baseline is weakest. Not normative. | A (informative) |
| [30 Mortgage domain profile](30-profile-mortgage.md) | The worked example: claims, accepted sources, assurance levels | F. Domain profiles |
| [31 Threat model of the mortgage configurations](31-mortgage-threat-model.md) | What changes from the baseline's threat model when the mortgage domain profile and the newer profile versions are used. Not normative. | A (informative) |
| [35 Use cases](35-use-cases.md) | Seventy-one situations in fifteen sectors: what makes each hard, what goes wrong, and where messages in agreed terms stop working. Informative. | A. Use cases |
| [40 Conformance](40-conformance.md) | The trace format, expected outlines, and what a claim of conformance means. Normative. | G. Conformance |
| [50 Requirements and alignment](50-requirements.md) | How the design answers known risks and lines up with existing standards. Not normative. | G. Governance |
| [60 Evaluation](60-evaluation.md) | How the design is tested: the questions, the methods, the published benchmarks and how each is adapted. Informative. | G. Conformance |
| [70 The ideal architecture](70-ideal-architecture.md) | Where the architecture we would choose with a free hand differs from what is built, and why. Informative. | D. Descriptions |

Answerable Core, the documents that are part of it (03, 04 and 05), the layer documents (10
to 19), the baseline, the domain profile and conformance are normative. Answerable Decision
Semantics is normative only for an implementation that claims it. An agent can conform to
Answerable Core without it. The reference architecture, the three threat models, the use
cases, requirements and alignment, and evaluation are not normative.

The property documents follow the paper’s order for identifiers, semantic interoperability,
mandate, provenance, integrity, trust framework, reliance, conditions of use, commitment,
and accountability. Answerable Core defines provenance as part of the message. *Derived data
and inference* describes what to record for derived statements. Transport and data access
are binding layers. The trust framework says whether to accept a source, and reliance says
how much weight its statement gets for the task in hand.

## How the layers and the checks fit together

A check is a question an agent asks at a point in time. A layer is a place where communities
choose a mechanism. Most checks draw on more than one layer. The check names and numbers
below are those of Answerable Decision Semantics. Answerable Core states the same questions
as things to establish, without an order.

<!-- generated:checks-and-layers from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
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
<!-- /generated:checks-and-layers -->

## Conventions

Earlier drafts called profiles "suites".

The words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are used as in RFC 2119 and RFC 8174.
Each requirement has an identifier, such as `CORE-IN-3`, so that a trace can cite the clause a
check applied. Sections marked "not normative" explain and do not add requirements.

Many documents in this family were written when the checks were part of Answerable Core,
and they still speak of a check, a gate or a verdict. Read those words as follows. The
behavior a clause requires, such as what is admitted, sent, refused, held for approval or
recorded, is required of every agent. The mechanism it names, such as which check gives
which verdict, is required only of an implementation that claims Answerable Decision
Semantics. Another engine owes the same behavior by its own means.

An identifier never changes, and it does not say which document defines the clause. The
`CORE-E`, `CORE-D`, `CORE-M`, `CORE-S`, `CORE-K-1` to `CORE-K-4`, `CORE-R`, `CORE-L` and
`CORE-X` clauses are in Answerable Core. The `CORE-C-1` to `CORE-C-5`, `CORE-IN` and
`CORE-OUT` clauses are in Answerable Decision Semantics. `CORE-C-6` and `CORE-K-5` are
recommendations in the reference architecture.

Examples use fictional people and organizations: Sam, Sam's agent, North Bank, Harbour Bank,
Canal Bank, Paywell, a mortgage product index and a sector register.

## What is not decided

- A permanent namespace for identifiers. New identifiers are minted under
  `https://answerableagents.org/ns/`: layers, profiles, configurations and the concept
  schemes for reason codes and the other closed lists (MW-1a). The terms of the message
  model stay in `https://w3id.org/jeswr/awp#`, which is provisional and unregistered. Moving
  them under `https://answerableagents.org/` is planned and not done. Nothing is registered
  with w3id.org.
- Which standards body, if any, should take this up. The alignment document lists the groups
  whose work it reuses.
