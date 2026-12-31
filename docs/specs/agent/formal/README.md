<!-- AUTHORED-BY Codex GPT-6.3 Astra -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
# Answerable formal model

This proof of concept covers the numbered clauses of [Core 0.7](../01-core.md) and
[Decision Semantics 0.1](../06-decision-semantics.md), as revised on 28 December 2026.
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
| Decision Semantics | 7 | 29 | 15 | 51 |
| Both | 7 | 61 | 53 | 121 |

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
not checked. Rules and clauses have IRIs under `…/ns/rule/` and `…/ns/clause/`, as
the table in MW-1a says.

## Reading the data

[The decision graph](answerable-decision-semantics.ttl) uses the existing
[SKOS registries](../../../../packages/agent-reference/vocab/answerable-registries.ttl)
and [message ontology](../../../../packages/agent-reference/vocab/answerable.ttl).
Each gate concept carries `ans:checkOrder` (the order of first verdicts, as the tables of
§5.2 and §5.3 give it, with the limits part of the mandate check in its place), `ans:phases`
(the ordering assertion of CORE-C-1c: the outbound message stage is the second
`disclosure`/`data-terms` phase, entered once a `limits-approval` verdict precedes it,
outbound `fitness` records the support part of the mandate check in phase 1, and inbound
`conversation` has a place between `integrity` and `source`), its allowed
verdicts, verdict restrictions (inbound `ask-principal` only at `source` and `authority`,
where it ends the run; outbound `ask-more` only at `fitness`), verdict limits (`conversation` gives only `pass`,
`fail` and `indeterminate`, §5.2), its verdict cases (`conversation` gives `indeterminate` in one case,
with its reason, its outcome, the end of the run and the message it waits behind), its allowed outcomes and one
`ans:outcomeRow` per row of the outcome table of §5.1 (version 0.2), with its hold flag and
the clauses that allow it. The verdict-to-result mapping follows `skos:broader` in the
registry. The [SHACL shapes](answerable-formal.shacl.ttl) validate the union of both formal
graphs, the registries, the ontology and the profiles.

Each of the 17 `ans:DecisionRule` rows has a gate, a clause, an outcome and integer
precedence. `ans:anyVerdict` needs one matching verdict. `ans:allVerdicts` requires every
check and restricts each verdict of the gate run to the indicated set. `ans:atCheck`
restricts a match to that check. The precedence is the order of CORE-C-3a.
Inbound, an integrity failure comes first (5), then every other refuse (4), then the hold of a
message (3), then ask for more (2), then admit (1). Outbound, stop comes first (4), then stop
and ask for more (3), then step-up authorization (2), then go (1). So a `fail`
or `indeterminate` the sender cannot cure refuses whatever the other verdicts give
("Curability comes first" of §5.2), and a record that cannot be written stops the action
whatever the mandate allows (CORE-OUT-9a). The model applies "curability comes first" to
every inbound check, not only to needed kinds of claim; that is its reading. Rows with one
precedence give one outcome at each gate, so no mixture of verdicts has two.

`ans:curable` asks whether the sender can cure the cause of one verdict. `ans:canApprove` asks
whether the mandate lets an approver decide one verdict. Both are properties of each verdict,
not of the evaluation. A trace supplies neither fact. The checker completes them for each
verdict independently (two verdicts with the same check and verdict may differ) and compares
against the union of winning outcomes. The ten candidate reasons classify **items** under §5.2.
A candidate is replaceable only when the rules in force accept some statement the sender could
supply; neither membership in the list nor its absence decides that. The graph records the
order of the item cases (curability, configured cases, a needed replaceable failure, coverage,
a failed precondition, other failures) and of uncovered-kind reasons.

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

The trace checker cannot establish a waiting acceptance from omitted message or hold history,
and the Lean decision model does not represent that history.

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

The revisions of 24 December 2026 settled two that this section used to list: the order of
the audience and the time window for a public request (CORE-IN-1), and mixed verdicts
(CORE-C-3a). `checkConsistency` now finds nothing. What is still open:

- **CORE-C-2, CORE-C-3, CORE-E-8.** Core §5.3 and Decision Semantics §4 say three results.
  The registry distinguishes a fourth, `does-not-arise`, for `not-applicable`. The §5.1
  verdict table also omits "or" before the last example for `indeterminate` where the
  registry includes it. The latter difference is editorial.
- **§5.2 and the check `conversation`.** Version 0.2 of the checks scheme adds this inbound
  check. A trace does not say which version its configuration fixes, so the checker accepts a
  run with a verdict of this check, in its place, and a run without one. It therefore does not
  report a run that skipped the check under version 0.2, or one that has it under version 0.1. `ans:checkOrder` leaves the check out,
  because the numbered table of §5.2 does.
- **CORE-C-7 and a hold that ends without an answer.** CORE-C-7 closes a hold with
  `stopped-by-principal` or `status-withdrawn` in a run that holds one decision. The checker
  accepts such a run only with `approval-denied`, and no committed trace shows the other two.
- **§5.1 and the registry.** The registry definitions of `ask-more` and `ask-principal` now
  say what §5.1 says, without the clause numbers. The graph carries the table's own words
  with `ans:tableMeaning`, so that `--compare` can compare them.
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

Against Core and Decision Semantics as revised in December 2026, run on 29 December on the committed
traces.

The report of 17 December found 311 phase restarts inside one `gateRun`, 66 runs with checks
and no decision, and 22 runs that ended in go with an `ask-principal` verdict. Two causes were
behind them, and both were in the engine and its recorder:

- **Several evaluations shared one identifier, or one evaluation ran twice.** The gate
  evaluated a payment again when it sealed the message, a derivation and a joint check began
  no run and made no decision, and some service gates recorded verdicts alone. Each of these
  is now one run with one decision (CORE-C-1d).
- **An approved item kept the verdict that had asked.** The release was properly approved, but
  the run that went ahead said `ask-principal` again instead of `pass` with `approval-given`
  (CORE-C-2). No recorded action went ahead without the approval it needed.

The runtime now refuses to end a run in go or admit over a verdict that rules it out: anything
but `pass` or `not-applicable`. The one exception is an item's own check: a `fail` or
`indeterminate` of the source, terms or fitness check in an admitted message, because one item
can fail there while the message is admitted (section 5.2). The same holds for `ask-more` from
the fitness check, on a statement the operation doesn't need. `src/gates/ruled-out.ts` holds the
rule, and `scripts/run-scenarios.mjs` applies the same one, so it refuses to write a trace whose
runs break it (`src/engine/gate-runs.ts`). `test/gate-runs.test.ts` holds every committed trace
to them.

What remains:

- **15 recordings made before the fix** give all 130 `check-order` and 46 `no-decision`
  findings, and 5 `missing-check`. They need a proof adapter that is not installed here, so
  they could not be recorded again. `test/gate-runs.test.ts` lists them, and fails when one
  is sound and still on the list.
- **16 outcome conflicts**: each run admits a message or statement in which one item has a
  blocking verdict, which section 5.2 allows and the projection does not model. In three of
  them a better source replaces a stored statement: its fitness check fails, and it stays on
  record.
- **One outbound `ask-more` from the accountability check** (`verdict-check`,
  `incident-notice--branch-1--baseline.json`): CORE-OUT-15 allows outbound `ask-more` only
  from the support part, and CORE-OUT-9a calls ask for more for a wait a defect.
- 37 further `missing-check`, 10 `unexplained-outcome` (interaction refusals with no deciding
  check), 42 `context-reason` and one decision without checks.
  Three of the `missing-check` findings are the new decision on a statement that a better
  source replaces, which runs the fitness check alone.

No rule is unreachable, no clause is missing or drifted, no two rules give different outcomes
for one set of verdicts, and no concept or registry code is undefined. The report gives the
first example of each kind with a zero-based event index.

```text
SHACL: 0 findings
Model: 121 clauses, 17 decision rules, 99 reason codes
Traces: 364 files, 8577 gate runs, 8508 gate decisions, 83 files with findings
  check-order: 130  age-check--baseline.json[45] owner-agent outbound-gate mandate after evidence
  context-reason: 42  mortgage-fee-refusals--receipt-differs--baseline.json[147] sams-agent inbound-gate check receipt-mismatch -> evidence-invalid
  missing-check: 42  cohort-count--branch-1--baseline.json[941] computer-agent outbound-gate mandate, recipient, limits-approval
  no-checks: 1  mortgage-income-answer--query-about-second-person--baseline.json[8] paywell inbound-gate decision without checks
  no-decision: 46  cohort-count--baseline.json[805] contributor-1-agent inbound-gate 1 pending checks
  outcome-conflict: 16  credit-file-dispute--baseline.json[15] owner-agent inbound-gate admit, rules give ask-more or refuse
  unexplained-outcome: 10  incident-notice--branch-1--baseline.json[176] provider-agent outbound-gate ask-more / result-uncertain
  verdict-check: 1  incident-notice--branch-1--baseline.json[175] provider-agent outbound-gate evidence ask-more
check-order disclosure after evidence (6), integrity after source (50), mandate after evidence (74)
verdict-direction
verdict-check evidence ask-more (1)
outcome-direction
outcome-conflict admit, rules give ask-more or refuse (16)
context-reason check amount-differs -> no-agreement (12), check payee-differs -> no-agreement (8), check receipt-mismatch -> evidence-invalid (1), decision amount-differs -> no-agreement (12), decision payee-differs -> no-agreement (8), decision receipt-mismatch -> evidence-invalid (1)
```
