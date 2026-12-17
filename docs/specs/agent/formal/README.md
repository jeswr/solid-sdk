<!-- AUTHORED-BY Codex GPT-6.3 Astra -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
# Answerable formal model

This proof of concept covers the numbered clauses of [Core 0.7](../01-core.md) and
[Decision Semantics 0.1](../06-decision-semantics.md), as revised on 17 December 2026.
The drafts remain authoritative.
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
node packages/agent-reference/scripts/check-formal.mjs --write-clauses
corepack pnpm --filter @jeswr/agent-reference exec vitest run test/formal-
corepack pnpm --filter @jeswr/agent-reference exec tsc --noEmit -p tsconfig.json
npx biome check packages/agent-reference/src/formal packages/agent-reference/test docs/specs/agent/formal packages/agent-reference/scripts/check-formal.mjs
```

The [internal TypeScript modules](../../../../packages/agent-reference/src/formal/) use
the package's text reader and `parseRdfSync`. The script runs the source directly, and the
package build leaves `src/formal` out. No package entry point, engine decision or published
vocabulary changes.

## Coverage

| Document | Formalised | PartlyFormalised | ProseOnly | Total |
| --- | ---: | ---: | ---: | ---: |
| Core | 0 | 32 | 38 | 70 |
| Decision Semantics | 6 | 29 | 15 | 50 |
| Both | 6 | 61 | 53 | 120 |

[The clause graph](answerable-clauses.ttl) gives each numbered bullet one IRI under
`https://answerableagents.org/ns/clause/`. Its document is the version IRI in the
[profiles graph](../../../../packages/agent-reference/vocab/answerable-profiles.ttl).
The section includes its number and heading. Text preserves the bullet body, line breaks,
indentation, inline markup and any title inside the bold label. Only the bullet, ID,
surrounding bold delimiters and outer whitespace are stripped. Explanatory paragraphs
outside the bullet, including the reading of CORE-IN-20 and CORE-IN-21, have no invented
clause IDs. The tests compare the inventory with both Markdown and the existing
[clause evidence maps](../../../../packages/agent-reference/conformance/) (as sets: the
evidence map lists CORE-C-5 before CORE-C-7, the prose the other way round).

The text, section, level and order of each clause are generated from the Markdown:
`node packages/agent-reference/scripts/check-formal.mjs --write-clauses` rewrites the
graph and keeps only the formalisation status, its links and its reason, which are edited
by hand. A test fails when the committed graph differs from what the generator writes, so
a spec edit shows up as one command and a review of the status of the changed clauses.
The generator refuses to run when a clause is added to or removed from the prose until
its entry is added or removed by hand.

The level records the first keyword of the strongest explicit BCP 14 family in the bullet
(MUST before SHOULD before MAY, preserving NOT). `informative` means no uppercase keyword
appears. Declarative requirements such as CORE-C-2 still apply. The text preserves mixed levels.

A **Formalised** clause has linked rules covering its stated inputs. It may require facts
outside a trace. **PartlyFormalised** links the part expressed by these rules or existing
message and profile shapes. **ProseOnly** retains the obligation in text. Both incomplete
statuses give a per-clause reason. Typical missing inputs are policy judgements about fitness
or minimum disclosure, signed bytes, delegation history, actual side effects, private memory,
ledger contents and publication history. Coverage describes the model independently of the
implementation status in the evidence maps.

## The terms

The formal graphs use the `ans:` namespace (`https://answerableagents.org/ns#`) and
the published `awp:` terms. Every `ans:` term they use is declared in the "Terms" section
of [the decision graph](answerable-decision-semantics.ttl), as `owl:Class` or
`rdf:Property` with a label and a comment, in the way
[answerable-profiles.ttl](../../../../packages/agent-reference/vocab/answerable-profiles.ttl)
declares its terms. Each carries `vs:term_status "unstable"`: **these terms are a draft
and are not published.** Nothing under `vocab/` uses them, and a term may be renamed or
removed until a maintainer decides to publish them, at which point MW-1 applies. A test
fails on any `ans:` or `awp:` IRI in the formal graphs that no loaded graph declares.

Only terms that the loader, the checker, the shapes or the tests read are declared. A
condition that needs facts a trace does not carry (a configured floor, a domain profile's
list of kinds, the fields of a grant) is stated in the `rdfs:comment` of its rule and is
not checked. Rules and clauses keep IRIs under `…/ns/rule/` and `…/ns/clause/`, forms that
MW-1a does not list; whether to add them is a maintainer decision.

## Reading the data

[The decision graph](answerable-decision-semantics.ttl) uses the existing
[SKOS registries](../../../../packages/agent-reference/vocab/answerable-registries.ttl)
and [message ontology](../../../../packages/agent-reference/vocab/answerable.ttl).
Each gate concept carries `ans:checkOrder` (the order of first verdicts, as the tables of
§5.2 and §5.3 give it, with the limits part of the mandate check in its place), `ans:phases`
(the ordering assertion of CORE-C-1c: the outbound message stage is the second
`disclosure`/`data-terms` phase, entered once a `limits-approval` verdict precedes it, and
outbound `fitness` records the support part of the mandate check in phase 1), its allowed
verdicts, verdict restrictions (inbound `ask-principal` only at `source` and `authority`,
where it ends the run; outbound `ask-more` only at `fitness`), its allowed outcomes and one
`ans:outcomeRow` per row of the outcome table of §5.1 (version 0.2), with its hold flag and
the clauses that allow it. The verdict-to-result mapping follows `skos:broader` in the
registry. The [SHACL shapes](answerable-formal.shacl.ttl) validate the union of both formal
graphs, the registries, the ontology and the profiles.

Each of the 16 `ans:DecisionRule` rows has a gate, a clause, an outcome and integer
precedence. `ans:anyVerdict` needs one matching verdict. `ans:allVerdicts` requires every
check and restricts each verdict of the gate run to the indicated set. `ans:atCheck`
restricts a match to that check. An integrity failure wins first (precedence 3). Next
(precedence 2) come the rows that encode "Curability comes first" of §5.2 (a `fail` or
`indeterminate` the sender cannot cure refuses, whatever the other verdicts give) and the
record that cannot be written (CORE-OUT-9a: stop, whatever the mandate allows). The model
applies "curability comes first" to every inbound check, not only to needed kinds of claim;
that is its reading. Other rows have equal precedence. Ties preserve all candidate
outcomes.

`ans:curable` asks whether the sender can cure the cause of one verdict. `ans:canApprove`
asks whether the mandate lets an approver decide one verdict. Both are properties of each
verdict, not of the evaluation. A trace supplies neither fact. The checker completes them
for each verdict independently (two verdicts with the same check and verdict may differ) and
compares against the union of winning outcomes. The eight candidate reasons classify
**items** under §5.2. A candidate is replaceable only when the rules in force accept some
statement the sender could supply; neither membership in the list nor its absence decides
that. The graph records the order of the item cases (curability, configured cases, a needed
replaceable failure, coverage, a failed precondition, other failures) and of uncovered-kind
reasons.

Reason applicability inherits through SKOS groups and refinements. These are positive
associations from the questions, Core §9 and the evidence maps. There is no complete
exclusive reason-by-check matrix. The checker enforces the closed Pass and Not applicable
groups, registry membership and the v1 context mapping. The test checks the three changed
codes against both the nearest registry parent and the
[pinned context](../../../../packages/agent-reference/vocab/context/v1.jsonld).

## What the shapes check, and what they do not

Beyond typing and scheme membership, the shapes require that the outcomes and the verdicts
of a gate's decision rules are exactly those the gate allows (`sh:equals` over an inverse
path), that every allowed outcome has one row of the outcome table, that a rule's check
belongs to its gate, that each gate names only its own checks, that no list names a member
twice, that every case of an ordered list is a described rule, that a pass needs the Pass
group and a not-applicable the Not applicable group, that a PartlyFormalised clause links
something, and that a decision rule carries no property outside its closed list. A test
applies twelve single mutations and expects each to fail validation.

The shapes do not check that the phases match CORE-C-1c, the precedence between rules, the
conditions in `rdfs:comment`, or which clauses may allow a row: the checker and the tests
cover the precedence (unreachable and overlapping rows) and the rows that only named clauses
allow (`outcome-clause`). The validator supports SHACL Core only, not SHACL-SPARQL, so the
gate check lists are repeated in the shapes.

## What a trace can show

The checker reads the committed [traces](../../../../packages/agent-reference/traces/), not
the CF-7 outlines: a trace carries the gate run identifier (`gateRun`, CORE-C-1d) and the
outcome of each decision, which the outlines leave out. A gate run is keyed by agent, gate
and `gateRun`. It has at most one decision and no check after it (`run-reused`). A decision
that ends a hold after a no (`approval-denied`) may be the only event of its run. Within a
run the phase of each verdict must not decrease (`check-order`, reported once per restart).
Repeated verdicts of one check are allowed (CORE-C-1b). A check id that no phase of the
gate lists is a `wrong-check`, a verdict the gate never gives a `verdict-direction`, and a
restricted verdict at another check a `verdict-check`. Settlement checks P1–P8 and receipt
keep their verdict and reason checks, with no phase (CORE-C-1c). Outlines without
`gateRun` are still accepted and grouped as before: the checks of one agent at one gate
until its next decision.

## Contradictions and open interpretations

- **CORE-E-1a, CORE-IN-1, CORE-IN-2a.** The order of failure codes for an unsigned public
  request differs. CORE-E-1a gives `wrong-audience` before `expired`, and so does the
  general order of CORE-IN-2a (the proof, then the audience, then the time window). CORE-IN-1
  gives `expired` before the audience. The 17 December revision moved CORE-IN-2a and did not
  move CORE-IN-1. The checker reports the two inversions (`reason-order`).
- **CORE-C-2, CORE-C-3, CORE-E-4, CORE-OUT-7, CORE-OUT-15, CORE-IN-20, CORE-IN-22.** There
  is still no general tie-break for mixed verdicts (the first open question of Decision
  Semantics). With curability and approval per verdict and curability first, the eleven
  overlapping row pairs are: inbound, a hold for an objection (CORE-IN-22) against a curable
  `fail`, an `ask-more` or a curable `indeterminate` at an earlier check
  (`hold-objection`/`replace`, `challenge`/`hold-objection`, `hold-objection`/`resolve`);
  outbound, `stop` against `step-up` and against `refer`, `blocked` against `step-up` and
  against `refer` (two undecided verdicts, one an approver may decide), and stop and ask for
  more (CORE-OUT-15) against `stop`, `step-up`, `refer` and `blocked`. "A prohibition still
  stops the action" (§5.3) settles stop against step-up for a prohibition only.
- **CORE-C-2, CORE-C-3, CORE-E-8.** Core §5.3 and Decision Semantics §4 say three results.
  The registry distinguishes a fourth, `does-not-arise`, for `not-applicable`. The §5.1
  verdict table also omits "or" before the last example for `indeterminate` where the
  registry includes it. The latter difference is editorial.
- **§5.1 and the registry.** The registry definitions of `ask-more` and `ask-principal` still
  say "inbound only" and "outbound only", as the revisions of 14 December say. The graph
  carries the §5.1 meaning with `ans:tableMeaning` until the registry follows.
- **CORE-IN-20, CORE-E-9, CORE-E-10.** The reference engine still decides replaceability by
  the reason code alone and asks for a replacement that cannot exist (sst-ans.348). Core
  permits proceeding with a passing alternative; Decision Semantics requires asking again.
- **CORE-C-5, CORE-X-2, CORE-X-2a, CORE-X-3.** C-5 allows keeping a refinement. X-2a
  says to keep it beside the transmitted reason. A sender chooses one equally near code
  while a reader of an unknown code considers all equally near known parents. The trace
  has one reason field, so comparing a local code cannot establish what was on the wire.

`--compare` compares names, questions and order with the §5.2 and §5.3 tables, verdicts
with §5.1, outcomes (gate, name, code and decision verdict) with the outcome table of §5.1,
reason groups with Core §9 and the index with both documents. The tests pin the two
observed differences, the split mandate row and the "or" wording. The other comparisons
agree. Group membership is unordered.

## Committed-trace report

Against Core and Decision Semantics as revised on 17 December 2026, run on the committed
traces. The headline findings of the earlier report (1,770 runs with a second disclosure
after limits-approval, 3,734 repeated checks, three inbound `ask-principal` and five outbound
`ask-more`) are conformant under CORE-C-1a to CORE-C-1c and outcome table 0.2, and are gone.
What remains:

- **311 phase restarts inside one `gateRun`** (`check-order`). Most are a gate run that
  gives verdicts and no decision and is followed by a new evaluation under the same
  identifier: 143 outbound restarts at `mandate` (for example, settlement checks P1–P8 and
  the action stage of a payment, then the whole outbound run again under `gateRun` 2 in
  `expenses--baseline.json`) and 75 inbound restarts at `integrity` (for example, a
  `source` verdict per contributor before any integrity check in
  `cohort-count--baseline.json`). CORE-C-1d says a run ends with its one decision, or with
  none only while it waits for the record, and a new evaluation has a new identifier.
- **66 runs with checks and no decision** (`no-decision`), the same pattern seen from the
  other side.
- **36 outcome conflicts**: 22 runs that end in go with an `ask-principal` verdict in the
  same gate run (CORE-C-2 says such a run does not meet the clause), 11 that admit with a
  blocking verdict, two that stop where only step-up rules match and one that ends in ask
  for more where the rules give stop.
- **One outbound `ask-more` from the accountability check** (`verdict-check`,
  `incident-notice--branch-1--baseline.json`): CORE-OUT-15 allows outbound `ask-more` only
  from the support part, and CORE-OUT-9a calls ask for more for a wait a defect.
- 44 `missing-check`, 10 `unexplained-outcome` (interaction refusals with no deciding
  check), 3 `reason-group` and one decision without checks, as before.

No rule is unreachable, no clause is missing or drifted, and no concept or registry code is
undefined. One trace file has no events. The report gives the first example of each kind
with a zero-based event index.

```text
SHACL: 0 findings
Model: 120 clauses, 16 decision rules, 98 reason codes
  overlap: 11   https://answerableagents.org/ns/rule/hold-objection / https://answerableagents.org/ns/rule/replace at 1 (integrity=pass source=fail(curable=true) authority=ask-principal)
  reason-order: 2   https://answerableagents.org/ns/rule/public-request puts wrong-audience before expired; https://answerableagents.org/ns/rule/public-request-integrity the reverse
Traces: 337 files, 8329 gate runs, 8281 gate decisions, 183 files with findings
  check-order: 311  age-check--baseline.json[45] owner-agent outbound-gate mandate after evidence
  context-reason: 42  mortgage-fee-refusals--receipt-differs--baseline.json[160] sams-agent inbound-gate check receipt-mismatch -> evidence-invalid
  missing-check: 44  cohort-count--branch-1--baseline.json[941] computer-agent outbound-gate mandate, recipient, limits-approval
  no-checks: 1  mortgage-income-answer--query-about-second-person--baseline.json[8] paywell inbound-gate decision without checks
  no-decision: 66  cohort-count--baseline.json[805] contributor-1-agent inbound-gate 1 pending checks
  outcome-conflict: 36  contract-wording--baseline.json[55] owner-agent outbound-gate go, rules give ask-principal
  reason-group: 3  credit-file-dispute--baseline.json[14] owner-agent inbound-gate fitness pass / superseded-by-better-source
  unexplained-outcome: 10  incident-notice--branch-1--baseline.json[176] provider-agent outbound-gate ask-more / result-uncertain
  verdict-check: 1  incident-notice--branch-1--baseline.json[175] provider-agent outbound-gate evidence ask-more
check-order authority after fitness (12), disclosure after evidence (8), integrity after fitness (2), integrity after source (73), limits-approval after data-terms (68), limits-approval after disclosure (2), mandate after data-terms (1), mandate after disclosure (61), mandate after evidence (74), mandate after limits-approval (7), recipient after disclosure (3)
verdict-direction 
verdict-check evidence ask-more (1)
outcome-direction 
outcome-conflict admit, rules give ask-more or refuse (11), ask-more, rules give stop (1), go, rules give ask-principal (22), stop, rules give ask-principal (2)
context-reason check amount-differs -> no-agreement (12), check payee-differs -> no-agreement (8), check receipt-mismatch -> evidence-invalid (1), decision amount-differs -> no-agreement (12), decision payee-differs -> no-agreement (8), decision receipt-mismatch -> evidence-invalid (1)
```
