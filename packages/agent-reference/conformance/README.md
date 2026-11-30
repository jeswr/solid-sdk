<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
# Reference engine conformance matrix

Each JSON file follows one document in [the agent specification](../../../docs/specs/agent/).
Rows are in spec order. The matrix covers the core, the prose reply clauses UNS-1 and
UNS-13a, the eleven layer documents, the baseline and conformance. The test reads their
numbered definitions directly from Markdown.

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

For a reason surfaced in a published run, cite a trace from the relevant check or
outcome. A `partly` row can cite a published success and a unit test for an untraced
failure. The test checks recorded reason codes against the same-named outlines, so
the full trace corpus stays off the test's read path. The seven registered codes with
no producer are listed in the test. Update that list as work adds producers and evidence.

Run `pnpm exec vitest run test/conformance-matrix.test.ts` from this package.
Use `--reporter=default` to see the per-document counts in environments with an agent
reporter. The checks verify coverage and trace references. The status and its supporting
interpretation still require review when behavior or the spec changes.
