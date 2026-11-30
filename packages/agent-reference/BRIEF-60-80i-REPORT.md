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

## Review fixes (round 2)

All three review findings reproduced on the unchanged branch at `fad301876`.

- **Torn ledger append.** The adapter test saved a checkpoint and a signed owner
  answer, cut an appended N-Quads row before its terminating newline, and reopened.
  `FileLedger` threw `Incomplete record block` before the runtime could open. The
  active segment reader now excludes an incomplete final append from the readable
  head. Tests cover JSONL and N-Quads, including a cut inside a UTF-8 character,
  unchanged checkpoint bytes, and refusal to recover when the missing row belongs to
  the saved head. Malformed complete rows, incomplete archived segments, and an
  incomplete N-Quads block ending on a newline still fail parsing.
- **Policy re-pin audit.** The test initialised a fictional agent, ran `status` to
  establish its checkpoint, re-pinned the policy module, and ran `status` again.
  The second status returned success and removed the `policy-module-recorded`
  row. `AgentRuntime.create()` now leaves the suffix intact, restoring the
  inspection behaviour from `origin/main`. Writer hosts can call the documented
  `recoverRecord()` method to run the same verified-prefix recovery used by the
  first record write. The adapter calls it on startup. The CLI regression checks
  the whole ledger byte-for-byte. The adapter regression checks recovery of both
  complete and torn appends followed by release using the retained owner answer.
- **Renewed request scope.** A fictional payment re-parked with a task-budget
  scope after a second payment used the remaining budget. Reopening the saved
  runtime before publishing the renewed request left the old scope and prompt
  on disk. The adapter now compares the current request with the existing file
  on startup and whenever it publishes approvals. It replaces changed files
  atomically under the same ID. The adapter regression replays that checkpoint
  with an invocation continuation, checks that the runtime refuses both a retained
  answer and a fresh signature over the old scope, and verifies that it records
  the refreshed approval. It tests payment scope and prompt changes independently
  during polling. The engine's payment regression runs the full re-park and checks
  that the renewed approval releases the payment once.

### Trace verification

`check-no-trace-change.mjs` passed for `mortgage-core` and `pay-an-invoice`.
Both reported 295 manifest runs, zero disagreements and five blocked paths.
`generate-traces.mjs` changed provenance metadata in five mortgage traces and
rebuilt the index from 295 rows to the five identical entries it generated.
Trace events, outlines and `scenario-runs.json` showed no changes. The generated
files were restored with path-scoped `git checkout --` and a temporary copy of
the Git index.

### Validation

The direct builds, package typechecks and changed-file Biome checks passed.
The six focused engine files passed 154 tests, including the file-format and
strict-row suites, the email restart cases, and the approval and payment
regressions. The engine, both oracle files and the conformance matrix passed
33 more tests. The full adapter suite passed all 12 tests. The focused CLI
re-pin regression passed.

Both full personal-agent runs used a 20 s test limit and a 2 s hook limit to
bound repeated sandbox timeouts. The unchanged branch and patched runs shared
77 failing tests, two unhandled loopback listen errors, and four tests blocked
by failed setup. Shared failures include `EPERM` on loopback listen, evaluator
and helper spawning, FIFO creation, and credential file operations, with
related timeouts.

The re-pin assertion was the only baseline-only failure. The patched run also
failed one scheduling crash-replay assertion. Its fixture reopens a
`MemoryLedger` after a 50 ms race and observed `accepted` instead of
`duplicate`. All 18 tests in that file passed on a dedicated rerun, including
the scheduling crash-replay case.
