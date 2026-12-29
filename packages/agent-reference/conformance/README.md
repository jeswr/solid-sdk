<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-45) -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
# Reference engine conformance matrix

Each JSON file follows one document in [the agent specification](../../../docs/specs/agent/).
Rows are in spec order. The matrix covers Answerable Core, Answerable Decision Semantics,
the two recommendations in the reference architecture, the prose reply clauses UNS-1 and
UNS-13a, the eleven layer documents, the baseline and conformance. The test reads their
numbered definitions directly from Markdown.

A clause is listed in the file for the document that defines it. `01-core.json` holds the
clauses of Answerable Core, including its outcome obligations (`CORE-E`).
`06-decision-semantics.json` holds the check clauses (`CORE-C-1` to `CORE-C-5`, `CORE-IN`,
`CORE-OUT`). `02-reference-architecture.json` holds `CORE-C-6` and `CORE-K-5`, which are
recommendations and not requirements. Identifiers did not change when the clauses moved.

The file has an `x-authored-by` marker, the schema `agent-conformance/0.1`, the spec
`document` filename including `.md`, and a `requirements` array.

| Row field | Contents |
| --- | --- |
| `id` | The spec identifier, including any letter suffix. |
| `status` | One of the five statuses below. |
| `code` | Implementation paths relative to the package, starting with `src/`. |
| `tests` | Evidence paths relative to the package, starting with `test/`. |
| `traces` | Published filenames including `.json`, relative to `traces/`. |
| `reasons` | Emitted codes from `CORE_REASON_CODES` in `src/core/types.ts`. Binding and pilot-specific codes remain in the notes or cited evidence. |
| `note` | One sentence describing the evidence or remaining gap. |
| `bead` | The existing tracker identifier, when known. |
| `blockedOn` | The concrete missing prerequisite, required for `blocked`. |

| Status | Meaning |
| --- | --- |
| `met` | The engine implements the clause and the cited tests exercise it, with trace evidence for checks, verdicts, outcomes and reasons. |
| `partly` | The engine implements part of the clause or has incomplete evidence, with the gap named in the note. |
| `not-met` | The required capability is absent. |
| `document-only` | The clause tells a suite what to specify. Citations can illustrate the corresponding behavior. |
| `blocked` | An identified prerequisite prevents implementation or verification. |

For a reason surfaced in a published run, cite a trace from the relevant check or outcome. A
`partly` row can cite a published success and a unit test for an untraced failure. The test
checks recorded reason codes against the same-named outlines, so most of the trace corpus
stays off the test's read path. Two kinds of evidence are not gate decisions, so no outline
holds them, and the test reads the `record` events of the cited traces instead. The result
of an action (`execution-failed` or `result-uncertain` in CORE-OUT-9) counts only after the
same agent released the effect of that exact action. The refusal to select from a description
(`unsupported-configuration` in BL-8) counts only when it names that description by its
message, after the description was admitted and when nothing was sent. An outline holds an event's `contextReason` in place of its `reason`
where the event has one (section 1 of the conformance document), so a settlement code such
as `amount-differs` appears there as `no-agreement`. The registered codes with no producer
are listed in the test. Update that list as work adds producers and evidence.

Run `pnpm exec vitest run test/conformance-matrix.test.ts` from this package.
Use `--reporter=default` to see the per-document counts in environments with an agent
reporter. The checks verify coverage and trace references. The status and its supporting
interpretation still require review when behavior or the spec changes.

## Checking a run against Answerable Core

`pnpm run check:core` derives the Core projection (section 2.1 of the conformance document)
of every published trace and lists what each trace lacks. `pnpm run check:core --records`
runs the reviewed scenarios again and checks each agent's whole record against CORE-R-1 to
CORE-R-3, CORE-E-1 (nothing is admitted over an open question), CORE-E-4, CORE-E-9 (what is turned
down gives the reason of a question that was not established) and CORE-C-1d (a gate run is one
evaluation of one subject and ends with its decision). Add `--trace=<file>` to print one projection. Nothing is written, and the output is a
report, not a claim.

The record check does not need this engine. Another implementation writes its record as JSON in
the `CoreRecord` form of `src/engine/core-record.ts` and runs
`pnpm run check:core --record=<file>`. That form has no chain, record type name or check name of
ours: it states what each entry is about, by identifier and digest, and whether the writer can detect a change. The
projection still reads this engine's trace format only.

Both link by rules that the head of each source file states. In a record, two entries belong
together only when they name the same subject, identifier and digest. The unit is an evaluation: the
questions about one subject, in one gate run, up to its outcome. An outcome rests on questions of
its own run only, and its reason comes from one of them. Once one question or outcome gives its run,
each of them has to. A record without runs is judged by subject alone, so two evaluations of one
subject that overlap count as one there. That is enough for Core. An implementation that claims
Decision Semantics adds `--decision-semantics`, and then every question and outcome needs a run
(CORE-C-1d). A run that waited for the record ends without an outcome. An entry of the kind `wait`
says so, before the outcome of the run that replaces it. It gives the suspended run, the failed
attempts and the time, and without all three it accounts for no run (CORE-OUT-9a). A hold ends an evaluation, and so does the answer to it.
One outcome covers every question of its evaluation, whether it names one of them or states it. `go`
and `admit` fail when one of those questions was not established. A check that passed counts as
established only with a reason from the Pass group of section 9 of Core, and a question that does
not arise only with one of the five reasons listed there. One that says it is settled and gives
another reason stops `go` and `admit`, and it is no ground to turn anything down. After a failed
integrity question the inbound gate has to give `refuse`. In a record that does not name the gate
`inbound-gate`, `stop` is accepted too. Every result states its own fields, also one that a later
result about the same attempt settles. A `go` is followed by the action and its
result, or by a result that says it was not taken. Each question, answer, action and result is used
once, and so is an approval in the whole record. After a no or a timeout, the next decision stands
alone with `approval-denied` (CORE-C-7). An entry does not say whether its subject is a message or
an action, so the check accepts both `refuse` and `stop` there.

A message can be admitted without one of its statements (CORE-E-2). The failed question is then
about the statement, and its entry has to say so. Our inbound gate gives the digest of that
statement (`statementDigest`) beside the message. This applies to the checks on source, terms,
fitness and evidence. A failed check of integrity, audience or purpose always stops the whole
message. A record cannot show whether the message could do without the statement, so the check does
not judge that.

Some records do not say enough to judge a clause. The report then gives `cannot-be-judged` for the
clause and lists the entry under `unjudged`:

- A passed question gives a code that is in no group this check knows. A profile can add codes, and
  a record does not say which group they belong to.
- `unsigned-public-request` is a Pass code only in the registry version that `public-read/0.2` pins.
  Under the configurations published before it, the check reports it as wrong. Under one it does not
  know, it does not judge.
- A question has a name of the writer's own. The check then cannot tell whether it can be about one
  statement, or whether it is the question of integrity. The names it knows are listed in
  `src/engine/core-record.ts`.

A record also has limits that the check does not report. An older row for a message that has no
result can be the copy of a later message with the same identifier, so it is not counted as sent.
Where no entry names the inbound gate, asking a person after a failed integrity question is not
reported.

In a trace, two events belong together when no identifier or digest differs and they share a
message, an action digest, or the identifier and digest of one message. An event that states nothing
belongs to the only thing in hand. A copy of a held message ends the hold only when it is the renewed
evaluation. Anything else is reported as a finding or a gap.

`core-permitted-reasons.json` gives, for each outcome or reply that carries a reason, the
codes a correct run may give and the facts behind them. `recordings` holds the sets for the
committed traces, by the scenario their traces name, and says which published scenario each one
shows: several carry the name of a scenario they no longer show. `required` holds the sets for
the nine scenarios that a baseline claim needs, taken from the mortgage profile's text. None of
those is recorded yet, so nothing is compared with them. Change a set when the facts of
a scenario change, never to make a run pass. Its `review` field says who has read it. A
`notShown` entry says, for the code a recording gives, why it fails: the code is permitted, and the
trace does not show the question behind it. It explains no other code.
