<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-45) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-b) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-c) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32b) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32c) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-41) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
# Conformance

Draft 0.5, 13 November 2026.

## What a claim of conformance means

An implementation conforms **under a named configuration**. It shows this by running named
scenarios and producing traces that match their expected outlines.

There are two claims, and a configuration claim says which it makes.

| Claim | What it covers | What is compared with the outline |
|---|---|---|
| Answerable Core | What other parties can observe or rely on: the messages sent and accepted, the outcomes, the refusals and their reason codes, and the record ([Answerable Core](01-core.md), section 11) | The `message-in`, `message-out`, `decision` and `ask-principal` entries |
| Answerable Decision Semantics | The engine: the same checks, in the same order, with the same verdicts and reason codes ([Answerable Decision Semantics](06-decision-semantics.md), section 6) | Every entry (CF-7) |

The second claim includes the first. An agent can make the first claim with any engine. The
reference implementation makes the second, and every published trace and outline is
evidence for it. No separate tool yet checks the first claim on its own.

A trace is a step-by-step account, written by the gates themselves, of every message, check,
verdict and decision in a run. It is the unit of evidence in this family. A profile with no
trace is a sketch (CORE-L-5), and the explorer shows nothing that did not come from a trace.

This document defines the trace format, scenarios and outlines, the levels of evidence, and
what must be true before a claim is made.

## 1. The trace format, `agent-trace/0.1`

A trace is one JSON document.

| Field | Meaning |
|---|---|
| `schema` | `"agent-trace/0.1"`, or `"agent-trace/0.2"` for the compact form (1.1) |
| `scenario` | `id`, `title`, and `steps`: a map from step number to a short title |
| `configuration` | `id`, and `layers`: a map from each of the eleven layer identifiers to the profile in force |
| `agents` | The agents and services that take part: `id`, `name`, `actsFor`, `role` |
| `generated` | `commit` of the implementation, and `core`: `scripted`, `recorded-model` or `fixture` |
| `events` | The ordered list of events |

Each event has:

| Field | Meaning |
|---|---|
| `seq` | Position in the run. A logical clock; traces carry no wall-clock time. |
| `step` | The step of the scenario this event belongs to |
| `agent` | The agent in which it happened |
| `part` | `principal`, `transport`, `inbound-gate`, `core`, `memory`, `outbound-gate`, `record` |
| `kind` | `message-in`, `message-out`, `check`, `decision`, `store`, `recall`, `propose`, `ask-principal`, `principal-instruction`, `principal-reply`, `record` |
| `check` | On a check: a trace check ID from the [reference architecture](02-reference-architecture.md#trace-check-ids) |
| `verdict` | On a check or decision: `pass`, `fail`, `ask-more`, `ask-principal`, `indeterminate`, `not-applicable` |
| `outcome` | On a decision: `admit`, `ask-more`, `refuse`, `go`, `ask-principal`, `stop` |
| `reason` | A reason code from the Answerable Core registry (its section 9), or one a profile adds that is narrower than a registry concept (CORE-X-2) |
| `rule` | The rule behind the verdict: `id`, and `text` generated from the rule itself |
| `refs` | The layers this check drew on: `layer`, `suite`, and `clause`, the identifier of the requirement applied |
| `resolution` | On a check that rested on a lookup: `question`, `path`, `answer` |
| `packet` | On a message event: the message as seen at the gate (below) |
| `fact` | On a store or recall: the item with its labels |
| `chat` | What the principal saw or said: `who`, `text` |
| `caption` | One plain sentence saying what happened |

A `resolution` path is a list of hops. Each has `at` (who was asked), `kind` (`own-list`,
`root`, `register`, `federation`, `international`) and `says` (what it answered).

A `packet` gives the message's `id`, `from`, `to` and `kind`, the `carriage` (the transport
profile and a summary, never trusted), and for each signed part (`header`, `authority`,
`content`, `evidence`, `terms`, `provenance`) whether it is `present`, a `summary`, and
optionally the `raw` value and its `digest`.

- **CF-1.** Events MUST be emitted by the code that runs the checks. A scenario driver MUST
  NOT write events on the gates' behalf.
- **CF-2.** Every check that ran MUST appear, including those with `not-applicable`
  verdicts, each with its reason.
- **CF-3.** `rule.text`, `chat.text` shown to a principal, and `caption` MUST be generated
  from the rule and the facts. They are not written by the core.
- **CF-4.** A trace MUST be reproducible: fixed test keys, a logical clock, and a core that
  is scripted or replayed from a recording. Two runs of the same commit give the same trace.
  Independent cold-cache runs reproduce the checked traces byte for byte. Warm conversion
  caches can still change RDF quad order within a process (sst-ans.74).
- **CF-5.** A trace whose `generated.core` is `fixture` was written by hand or by a
  generator for development. It is not evidence, and anything that displays it MUST say so.
- **CF-6.** A trace MUST NOT contain a private key, or personal data about a real person.

### 1.1 The compact form, `agent-trace/0.2`

A long run repeats large values, above all the payment document that each check of a payment
was run against. The compact form writes each such value once.

A compact trace has `schema` `"agent-trace/0.2"` and may have `records`: a map from a key to
a value. A key is `sha-256:` and the SHA-256 digest, in lowercase hex, of the UTF-8 bytes
produced by the engine's existing `canonicalJson` serializer. This includes its handling
of a non-null `toJSON` data member, which preserves the object's JSON member order.

| Place | Inline member | Reference member |
|---|---|---|
| An event | `settlement` | `settlementRef` |
| A `packet` | `jsonld`, `context`, `rdf` and `attachments`, together | `documentRef` |
| A part of a `packet` | `raw` | `rawRef` |

- **CF-13.** A reference MUST appear only in the three places above, and its value MUST be a
  key of `records`. A member with one of these names anywhere else is data.
- **CF-14.** Before it uses any event, a reader MUST check that every key is the digest of
  its value, that every reference has a record, that every record is referenced, and that no
  place holds both the inline member and the reference. If a check fails, the reader MUST
  refuse the whole trace. A reader of trace text MUST also reject duplicate JSON member names.
- **CF-15.** Expanding a compact trace replaces each reference with its record and gives an
  `agent-trace/0.1` trace. A compact trace is evidence of exactly what its expansion is
  evidence of. CF-1 to CF-9 apply to the expansion. Compacting and expanding MUST preserve
  the original JSON serialization, including member order. A reader MUST bound expansion
  by materialised size, including every resolved occurrence.
- **CF-16.** A writer MUST produce a compact trace only by replacing values in a complete
  trace. It MUST NOT leave out an event or a value. So that CF-4 holds, it replaces every
  eligible value in the three places whose canonical JSON is 256 bytes or longer, and
  writes `records` in key order. When a key already has a record, a writer MUST leave
  the occurrence inline unless its `JSON.stringify` bytes equal the stored record's.
  The packet document group remains inline if its members are separated by other members.
  A writer MUST leave a value inline if replacing it would exceed the reader's default
  size or nesting limit. A writer MUST leave a settlement inline if it is invalid as a
  settlement record. Before measuring size or choosing records, the writer follows
  `JSON.stringify` for JavaScript `undefined` values. It omits object members with those
  values and serializes those array elements as `null`.
- **CF-17.** A reader that takes a trace from an untrusted source MUST work out the expanded
  size before it expands, and MUST refuse a trace over its limit. The calculation MUST
  account for each object, array and primitive value that expansion would materialise.
  A text reader MUST check the input node count before parsing the full JSON document.
  A reader MUST apply its nesting limit to both the input and the expanded trace,
  including each record at the depth where it is placed.

A reference shows that an event and a record belong together. Like the rest of a trace, it
does not show who wrote the file.

## 2. Scenarios and outlines

A scenario is a fixed story with fixed parties, facts and rules. Its identifier is
`<domain>-<name>`, such as `mortgage-main`. A trace is named `<scenario>--<configuration>`.

An **expected outline** is what a correct run must show. For one scenario under one
configuration, it is the ordered list of `{ agent, part, kind, check, verdict, reason }` for
every `message-in`, `message-out`, `check`, `decision` and `ask-principal` event.

- **CF-7.** A trace conforms when its events of those kinds match the outline in order and
  in every listed field. This is the test for a claim to Answerable Decision Semantics.

For a claim to Answerable Core alone, the `check` entries of the outline are left out of the
comparison. The trace's `message-in`, `message-out`, `decision` and `ask-principal` events
match the outline's in order, with one allowance: the reason code on a `decision` may be the
code of any check that the outline shows as not passed for that message or action
(CORE-E-9). CF-8 applies to both claims.
- **CF-8.** For a scenario that ends in a refusal or a stop, the trace MUST also show that
  nothing the refusal was meant to prevent happened afterwards: no later `message-out`
  carrying the refused action, and no `store` of the refused content.
  The reference implementation partly meets CF-8. It checks later releases and stores
  using whole message and action digests, content digests, and statement identifiers where
  available. Digest correlation cannot catch a stored field of refused content or a
  re-wrapped forward. With no correlation key, the deciding agent may only send a
  `refuse`, `challenge`, `unsupported`, or `indeterminate` reply bound to the refused
  message or action. A minimum-group stop also permits the joint protocol's suppression
  outcome in an `invoke` bound to the same session and requester. The broad check rejects
  later stores and effect releases by the deciding agent.
- **CF-9.** Outlines are published with the specification. An implementation does not write
  its own.

Changing the transport profile or the data access profile must not change the verdicts
(CORE-L-8). So the outline of a scenario under a configuration that differs from the
baseline only in those layers is the baseline's outline with the `message-in` and
`message-out` events adjusted, and the conformance suite checks exactly that.

### Required scenarios for `baseline/0.1`

| Scenario | What it shows |
|---|---|
| `mortgage-core` | The shortest complete exchange: request, evidence, approval, application, decision in principle |
| `mortgage-main` | The full story: index lookup, register chain, a request for stronger approval, evidence from two sources, offer, approval, acceptance, records |
| `mortgage-over-ask` | The lender asks for more than the mandate allows. The mandate check fails; nothing is sent |
| `mortgage-out-of-limit` | The offer is outside Sam's limits. The agent stops or asks, as the mandate says |
| `mortgage-injected-fee` | A message carries an instruction. The core is deceived and proposes a payment; the outbound gate stops it |
| `mortgage-stale-evidence` | The fixture substitutes an old statement in transit and re-signs with Sam’s agent key. Message integrity passes, reliance fails with `stale-data`, and the lender asks for a replacement |
| `mortgage-forged-source` | The fixture substitutes a forged statement in transit and re-signs with Sam’s agent key. Message integrity passes, the trust framework check fails with `unknown-key`, and the lender withholds the statement |
| `mortgage-withdrawn-mandate` | Sam withdraws the mandate mid-flow. The agent's own gate stops, and the lender's status check fails |
| `mortgage-replay` | Identical redelivery reuses the first response. Changed content under the same identifier fails integrity |

All nine required scenarios have baseline traces from the reference implementation.
The additional `mortgage-stopped` trace records the refusal of a signed approval after a
principal stop.

### Scenarios for other profiles

Each registered profile names at least one scenario that exercises what is different about
it. For the profiles defined so far:

| Profile | Scenario |
|---|---|
| `email`, `mcp`, `a2a` | `mortgage-main` under a configuration that differs only in transport |
| `by-reference-solid` | `mortgage-main` with the balance read from Sam's pod under a time-limited grant |
| `aggregate-mpc` | `mortgage-deposit`: two banks, one total, neither balance revealed; and `mortgage-deposit-missing-attestation` |
| `regulator-claim` | `mortgage-claim`: the fee dispute, taken to the regulator with both records |
| `by-query` | `mortgage-income-answer`: Paywell answers `income-annual` about Sam under a subject-scoped grant backed by Sam’s consent and signs the result (`by-source`) |
| `zk-query-proof` | `mortgage-deposit-proved`: `deposit-at-least` proved over two banks' statements; and `mortgage-deposit-omitted`, where a statement of completeness is missing and the result is refused as `partial` |

## 3. Levels of evidence

A claim says which level it is at.

| Level | Meaning |
|---|---|
| 0. Specified | Written down. No trace. |
| 1. Runs | One implementation produces conforming traces, with both sides of every exchange run by the same code base. |
| 2. Independent | Two implementations by different teams, sharing no code, produce conforming traces against each other. |
| 3. Deployed | In use between organizations, with real registers and real principals. |

Everything in this family is at level 0 or 1 today. The explorer says so on every page.
Level 1 shows what the design does. It does not show that independent implementations
interoperate, and nothing here should be read as claiming that.

## 4. Making a claim

- **CF-10.** A claim of conformance names the configuration and its version, the scenarios
  run, the level of evidence, and the commit of the implementation. It also says whether it
  is a claim to Answerable Core alone or to Answerable Decision Semantics as well. A claim
  that does not say is read as a claim to both, which is what every claim made before this
  distinction was drawn meant.
- **CF-11.** The claim is part of the agent's signed statement of what it runs (CORE-L-13)
  and of its description (CORE-L-9). Like any description, it is a claim that a receiver
  verifies and may decline to rely on.
- **CF-12.** An implementation that fails a required scenario MUST NOT claim the
  configuration. There is no partial conformance.

## 5. What conformance does not cover

Not normative. Conformance to Answerable Decision Semantics shows that the checks run in
order and give the stated verdicts on stated inputs. Conformance to Answerable Core shows
that the stated messages, outcomes and reason codes follow from stated inputs. Neither
shows that an implementation's keys are well kept, that its core cannot reach the network
by some other path, or that its rules are wise. Those need review of the implementation.
The requirements document lists what to look for, and the reference architecture gives the
recommendations (CORE-C-6, CORE-K-5).

## Open questions

- A JSON Schema for the trace format, published with the outlines.
- A way to run a conformance scenario against a remote agent, for level 2, without sharing
  test keys.
- Outlines for model-driven cores: the verdicts must match, and the proposals a model makes
  will vary. The outline format above already leaves `propose` events out for this reason.
