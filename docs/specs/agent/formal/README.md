<!-- AUTHORED-BY Codex GPT-6.3 Astra -->
# Answerable formal model

This proof of concept covers the numbered clauses of [Core 0.7](../01-core.md) and
[Decision Semantics 0.1](../06-decision-semantics.md). The drafts remain authoritative.
A finding asks for review of a rule, an outline or the limits of the projection. The
report makes no conformance claim about an agent.

## Run from the repository root

With workspace dependencies installed and the SDK dependencies built, use Node 24.
The report reads committed data locally and exits successfully when it finds differences.
The two rendering options write to standard output and leave the specifications untouched.

```sh
export PATH=/opt/node24/bin:$PATH
node packages/agent-reference/scripts/check-formal.mjs
node packages/agent-reference/scripts/check-formal.mjs --markdown
node packages/agent-reference/scripts/check-formal.mjs --compare
corepack pnpm --filter @jeswr/agent-reference exec vitest run test/formal-
corepack pnpm --filter @jeswr/agent-reference exec tsc --noEmit -p tsconfig.json
npx biome check packages/agent-reference/src/formal packages/agent-reference/test docs/specs/agent/formal packages/agent-reference/scripts/check-formal.mjs
```

The [internal TypeScript modules](../../../../packages/agent-reference/src/formal/) use
the package's text reader and `parseRdfSync`. The script runs the source directly.
No package entry point, engine decision or published vocabulary changes.

## Coverage

| Document | Formalised | PartlyFormalised | ProseOnly | Total |
| --- | ---: | ---: | ---: | ---: |
| Core | 1 | 29 | 37 | 67 |
| Decision Semantics | 6 | 19 | 16 | 41 |
| Both | 7 | 48 | 53 | 108 |

[The clause graph](answerable-clauses.ttl) gives each numbered bullet one IRI under
`https://answerableagents.org/ns/clause/`. Its document is the version IRI in the
[profiles graph](../../../../packages/agent-reference/vocab/answerable-profiles.ttl).
The section includes its number and heading. Text preserves the bullet body, line breaks,
indentation, inline markup and any title inside the bold label. Only the bullet, ID,
surrounding bold delimiters and outer whitespace are stripped. Explanatory paragraphs
outside the bullet, including the reading of CORE-IN-20 and CORE-IN-21, have no invented
clause IDs. The tests compare the inventory with both Markdown and the existing
[clause evidence maps](../../../../packages/agent-reference/conformance/).

The level records the first keyword of the strongest explicit BCP 14 family in the bullet
(MUST before SHOULD before MAY, preserving NOT). `informative` means no uppercase keyword
appears. Declarative requirements such as CORE-C-2 still apply. The text preserves mixed levels.

A **Formalised** clause has linked rules covering its stated inputs. It may require facts
outside an outline. **PartlyFormalised** links the part expressed by these rules or existing
message and profile shapes. **ProseOnly** retains the obligation in text. Both incomplete
statuses give a per-clause reason. Typical missing inputs are policy judgements about fitness
or minimum disclosure, signed bytes, delegation history, actual side effects, private memory,
ledger contents and publication history. Coverage describes the model independently of the
implementation status in the evidence maps.

## Reading the data

[The decision graph](answerable-decision-semantics.ttl) uses the existing
[SKOS registries](../../../../packages/agent-reference/vocab/answerable-registries.ttl)
and [message ontology](../../../../packages/agent-reference/vocab/answerable.ttl).
`ans:` expands to `https://answerableagents.org/ns#`. The two existing gate concepts
carry `ans:checkOrder` RDF lists, allowed verdicts and allowed outcomes. Each check keeps
its trace identifier. The graph also describes the evaluation inputs and results, the
informative §4 obligation crosswalk, item cases, fallback terms, approval and grant fields,
disclosure preference, recording order and the CF-7 comparison fields. The verdict-to-result
mapping follows `skos:broader` in the registry. The [SHACL shapes](answerable-formal.shacl.ttl)
validate the union of both formal graphs, the registries, the ontology and the profiles.
The loader resolves external shape links against the original two SHACL files.

Each of the 12 `ans:DecisionRule` rows has a gate, a clause, an outcome and integer precedence.
`ans:anyVerdict` needs one matching verdict. `ans:allVerdicts` requires every check and
restricts each verdict to the indicated set. `ans:atCheck` restricts a match to that check.
The integrity failure row wins first. Other rows have equal precedence. Ties preserve all
candidate outcomes. The checker enumerates the gate's allowed verdict vectors up to the
integrity barrier and both values of each boolean. It reports each pair of equal-priority
rows with different results once, with a witness. A row that can never win, even jointly,
is unreachable. It also checks clause references, IDs in both directions, text and sections.

`ans:curable` asks whether the sender can resolve the blocking condition.
`ans:canApprove` asks whether the mandate permits an approver to decide. CF-7 supplies
neither fact. The checker tries both values independently and compares against the union of
winning outcomes. The eight replaceable reasons classify **items** under §5.2. Neither
membership in that list nor its absence establishes that the operation needs the item
or that a replacement can succeed. The graph records the configured cases, the priority
of a needed replaceable failure, coverage before a failed precondition, and the order of
uncovered-kind reasons. Applying these rules to actual items needs claim kinds, evidence
already held, the configuration and the scope of any RL-8 approval.

Reason applicability inherits through SKOS groups and refinements. These are positive
associations from the questions, Core §9 and the evidence maps. There is no complete
exclusive reason-by-check matrix. Interaction codes can belong to the conversation
without naming a gate check. The checker enforces the closed Pass and Not applicable
groups, registry membership and the v1 context mapping. The test checks the three changed
codes against both the nearest registry parent and the
[pinned context](../../../../packages/agent-reference/vocab/context/v1.jsonld).
Other listed reference codes, including `capacity`, keep their own spelling.

## What the outline can show

[CF-7](../40-conformance.md) and [outlineOf](../../../../packages/agent-reference/src/trace/types.ts)
omit the subject, run number, outcome, deciding rule and distinction between item and
message verdicts. The checker accepts the five array files and the 331 envelopes. It
collects checks separately for each agent and gate until that pair's next decision.
It checks reasons on all entries that carry them. Principal and transport events do not
end a run. Record events are outside the two gates. Settlement checks P1–P8 and receipt
retain their verdict and reason checks, with no invented position in §5's order.

The reference gates project admit and go to `pass`, refuse and stop to `fail`, and the
two requests to their own names. These annotations are separate from the direction rules.
An explicit outcome, if supplied, is checked directly. An absent decision verdict leaves
the outcome unknown. A negative decision can end a prefix. Interior gaps and incomplete
successful runs count as missing checks. A backwards transition takes priority over a
repeat at the same position. A run can produce several findings. In particular, multiple
checks on different items or parallel work by one agent can look like a repeat or a
conflict. The counts below describe the projected events.

## Contradictions and open interpretations

- **CORE-C-1, CORE-C-4, CORE-OUT-6.** The outbound table has five rows. The paragraph
  below it and C-1 place the second part of Mandate after Conditions of use. The graph
  therefore has six outbound trace positions. No row places a second disclosure there.
  The one-verdict-per-check evaluation table also leaves the grouping of repeated
  per-item checks in CF-7 unspecified.
- **CORE-C-2, CORE-C-3, CORE-E-8.** Core §5.3 and Decision Semantics §4 say three
  results. The registry distinguishes a fourth, `does-not-arise`, for `not-applicable`.
  The §5.1 verdict table also omits “or” before the last example for `indeterminate`
  where the registry includes it. The latter difference is editorial.
- **CORE-C-2, CORE-C-3, CORE-E-4, CORE-E-9, CORE-OUT-7.** There is no general
  tie-break for mixed verdicts. The five overlapping row pairs are challenge/refuse,
  challenge/unresolved, stop/refer, stop/step-up and step-up/blocked. In particular
  a failure and an ask can disagree. C-2 gives a necessary condition for success.
  Nine interaction refusals after only integrity passed have no deciding check in the
  projection. They are reported separately from conflicts with a matching blocking rule.
- **CORE-IN-19, CORE-C-3, CORE-OUT-7, CORE-OUT-9.** IN-19 asks the principal about an
  inbound sender even though §5.1 reserves `ask-principal` for outbound. A hold could be
  a separate interaction. The tables also exclude outbound `ask-more`, including when
  evidence is missing or the record is unavailable. The engine's outcome types admit
  both extra directions. The graph keeps the restrictions and the hold separately.
- **CORE-IN-20, CORE-E-9, CORE-E-10.** The eight replaceable reasons can lead to asking
  for a replacement that cannot exist, for example with no accepted source. The clauses
  require refusal in that case. The draft documents the engine divergence as sst-ans.348.
  Core permits proceeding with a passing alternative. Decision Semantics specifically
  requires asking again for a replaceable failure of a needed kind.
- **CORE-IN-20, CORE-IN-21, CORE-E-2, CORE-E-10.** IN-21 names `evidence-missing`.
  The subsequent reading prefers a failed replacement's reason, then for uncovered kinds
  prefers `source-not-authoritative`, then `structured-form-required`, then
  `evidence-missing`. A precondition failure refuses only after coverage. RL-8 permits
  reliance for one action despite IN-20's stop. The placement of three configured cases
  in an engine or domain profile remains open, as does the tie between several failures
  of the same priority.
- **CORE-C-5, CORE-X-2, CORE-X-2a, CORE-X-3.** C-5 allows keeping a refinement. X-2a
  says to keep it beside the transmitted reason. A sender chooses one equally near code
  while a reader of an unknown code considers all equally near known parents. The outline
  has one reason field, so comparing a local code cannot establish what was on the wire.

`--compare` compares names, questions and order with the §5.2 and §5.3 tables, verdicts
with §5.1, outcomes with the bold lists in §5.1 (there is no separate pipe table),
reason groups with Core §9 and the index with both documents. The tests pin the two
observed differences, the split mandate row and the “or” wording. The other comparisons
agree. Group membership is unordered.

## Committed-outline report at e32a0ca6

The second disclosure occurs after limits approval in **1,770 runs**. Counting any repeated
disclosure there gives **1,846 runs**. Counting immediate backwards transitions instead
gives **1,845 events**, including four with no earlier disclosure. The three inbound and
five outbound direction mismatches occur on checks and on decisions. There are **21 local
settlement reasons on checks and 21 on decisions**. Twelve amounts and eight payees per
event kind map to `no-agreement`. One receipt per kind maps to `evidence-invalid`.
No rule is unreachable. No clause, concept or registry code is missing.

The report gives the first example of each kind with a zero-based entry index.

```text
SHACL: 0 findings
Model: 108 clauses, 12 decision rules, 98 reason codes
  overlap: 5   https://answerableagents.org/ns/rule/challenge / https://answerableagents.org/ns/rule/refuse at 1 (integrity=pass source=not-applicable authority=not-applicable terms=fail fitness=ask-more, curable=false, canApprove=false)
Outlines: 336 files, 8281 gate decisions, 328 files with findings
  check-order: 3163  age-check--baseline.json[23] receiver-agent outbound-gate disclosure after limits-approval
  context-reason: 42  mortgage-fee-refusals--receipt-differs--baseline.json[148] sams-agent inbound-gate check receipt-mismatch -> evidence-invalid
  missing-check: 42  cohort-count--branch-1--baseline.json[849] computer-agent outbound-gate mandate, recipient, limits-approval
  no-checks: 4  contract-wording--branch-1--baseline.json[67] receiver-agent outbound-gate decision without checks
  no-decision: 57  cohort-count--baseline.json[723] contributor-1-agent inbound-gate 1 pending checks
  outcome-conflict: 35  contract-wording--baseline.json[51] owner-agent outbound-gate go, rules give ask-principal
  outcome-direction: 8  consent-for-a-child--branch-1--baseline.json[14] receiver-agent inbound-gate ask-principal
  reason-group: 3  credit-file-dispute--baseline.json[12] owner-agent inbound-gate fitness pass / superseded-by-better-source
  repeated-check: 3734  age-check--baseline.json[36] owner-agent outbound-gate data-terms
  unexplained-outcome: 9  mortgage-conversation-refusals--after-close--baseline.json[48] lender inbound-gate refuse / conversation-closed
  unprojected-outcome: 89  content-licence--baseline.json[12] coordinator inbound-gate no decision verdict
  verdict-direction: 8  consent-for-a-child--branch-1--baseline.json[13] receiver-agent inbound-gate authority ask-principal
  wrong-check: 17  benefit-claim--branch-1--baseline.json[35] owner-agent outbound-gate fitness
Repeated disclosure after limits-approval: 1846 runs, including 1770 with the second disclosure after limits-approval
check-order authority after fitness (12), data-terms after limits-approval (2), disclosure after data-terms (1066), disclosure after evidence (8), disclosure after limits-approval (1845), integrity after fitness (11), integrity after source (73), mandate after data-terms (1), mandate after disclosure (61), mandate after evidence (74), mandate after limits-approval (7), recipient after disclosure (3)
verdict-direction authority ask-principal (1), evidence ask-more (1), fitness ask-more (4), source ask-principal (2)
outcome-direction ask-more (5), ask-principal (3)
context-reason check amount-differs -> no-agreement (12), check payee-differs -> no-agreement (8), check receipt-mismatch -> evidence-invalid (1), decision amount-differs -> no-agreement (12), decision payee-differs -> no-agreement (8), decision receipt-mismatch -> evidence-invalid (1)
```
