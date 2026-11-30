<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80i) -->

# Brief 60-80i report

## sst-ans.297 — recover the ledger on load

Before the change, reopening either a JSONL or N-Quads ledger with an uncommitted entry
left the file head one row ahead of the saved state. The adapter restart regression
failed on that head mismatch before it could submit the retained owner answer.

`AgentRuntime.create()` now invokes the existing verified-prefix recovery routine for
a file ledger ahead of a saved checkpoint. That routine verifies the saved chain before
removing the same suffix it previously removed on the first write. Startup records and
retention pruning still wait for a subsequent write on this path. If recovery fails,
record inspection remains subject to prefix verification, and writes retry recovery
and surface the error if it persists.

The engine regressions check both ledger formats, including the observed file head and
every committed row immediately after reopening. The adapter regression saves an owner
answer, appends an uncommitted record, reopens the file-backed runtime, and submits the
answer with no intervening write. Existing tests exercise rotation, retention and refusal
to resume writes against a corrupt saved prefix. The repeated-crash tests check the whole
prefix on each recovery, and a subsequent clean restart can record an audit.

Recovery covers readable ledger rows beyond a valid saved checkpoint. The file reader
continues to reject malformed rows and invalid UTF-8.

## sst-ans.298 — keep a renewed approval answerable

An answer that expired between verification and reauthorization reproduced the gap.
The engine parked the invocation again and returned `accepted` with an empty outbox.
In the adapter's opening-proposal test the proposal still showed `ask-principal` because
the digest was reused, but the request file was never refreshed.

`resumeApproved` now returns disposition `pending-approval` and includes the request
from `continueStart` when a proposal or invocation parks again. The adapter publishes the
current request and uses its ID for the saved proposal outcome. It atomically refreshes
the request file when the action digest stays the same.

The engine and adapter renewal regressions both failed before the change. They verify
that no message leaves without a current answer and that a fresh answer releases the
action. The engine regression checks the exact returned approval and confirms the existing
accepted and approval-mismatch results in the other cases. This change covers the
opening proposal and invocation continuations.

## Trace verification

`check-no-trace-change.mjs` passed for `mortgage-core` and `pay-an-invoice`. Each run
reported 295 manifest runs, zero disagreements and five blocked paths.

`generate-traces.mjs` changed five mortgage trace files and the trace index. The trace
diffs only updated `generated.commit` and removed the existing `x-authored-by` field.
The generator rebuilt the index from its five mortgage traces, reducing the index from
295 rows to five identical existing rows. Trace events and `scenario-runs.json` showed
no diffs. The six generated files were restored with path-scoped `git checkout --`
using a temporary copy of the index because the worktree's Git index is read-only.

## Validation

Both package builds and typechecks passed, as did Biome at error level. The engine,
oracle, oracle snapshot, conformance matrix, approval release, email, file ledger,
strict ledger rows, loadable stores, no-step-down, sender rate, implementation statement
and payment mandate reload suites passed across 13 files and 290 tests. All 10 adapter
tests passed across three files. Vitest ran one process at a time with two workers.
