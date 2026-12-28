<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-45) -->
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
