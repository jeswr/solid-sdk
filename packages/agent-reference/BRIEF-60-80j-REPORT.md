<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80j) -->

# Brief 60-80j report

## sst-ans.295

`AgentRuntime.emit` appended `message-out` and announced carriage before the final
mirror check and outbox insert. The runtime caught `record-unavailable` and saved
that ledger head even though the outbox was empty. The regression reproduced the
orphaned row before and after reopening the file-backed runtime. The successful
release case also saw an empty outbox at the moment the ledger appended the row.
This checkout had neither the adapter's mirror guard nor the private-field access
described in the bead. The adapter startup regression confirmed that construction
accepted the mirror-enabled runtime.

The mirrored non-pointer path now stages `message-release-intended` with the
message digest and approval binding, when present. After the final mirror check
passes, the runtime inserts the outbox entry, appends `message-out`, and announces
release. A failed append removes the in-memory outbox insertion. The next state
checkpoint saves the outbox together with the corresponding ledger head. The
adapter reads the new read-only `AgentRuntime.hasRecordMirror` property and refuses
mirror-enabled runtimes before creating its directories.

The ordering guarantee holds for mirrored non-pointer releases. A refusal can
retain staged evidence, including `message-release-intended`. A later mirror flush
copies the final `message-out` row. With separate file-backed stores, the ledger
append and state snapshot remain separate writes. The existing saved-head recovery
handles an uncommitted ledger suffix. Host-managed stores can checkpoint state and
ledger together. Acceptance of mirror-enabled runtimes by the adapter remains a
lead decision.

## Verification

- `pod-mirror.test.ts` covers a refusal after staging with memory and file stores,
  a successful release before and after reopening the file stores, and rollback
  of the in-memory outbox when the release append fails. Both file-backed cases
  failed on the original runtime.
- The two adapter startup cases failed before the guard was added. They now
  verify that construction reads only the public flag, refuses a mirrored
  runtime before creating directories, and accepts an unmirrored runtime.
- `pod-mirror.test.ts`, `engine.test.ts`, `oracle.test.ts`,
  `oracle-snapshot.test.ts`, and `conformance-matrix.test.ts` passed (40 tests).
  The adapter's `setup.test.ts` and `adapter.test.ts` passed (10 tests).
- `solid-by-reference.test.ts`, `approval-release.test.ts`, and
  `record-audit.test.ts` passed (40 tests).
- Both package builds and typechecks passed. Changed source files passed Biome
  at error level, and `git diff --check` passed.

## Trace verification

`check-no-trace-change.mjs` passed. `generate-traces.mjs` rewrote the index from the
295-entry catalogue to its five mortgage baselines. The five trace files changed
only in the generated commit and authorship metadata. Their events and the five
retained index entries matched the committed versions. Only the six rewritten
files were restored by `git checkout --` using a temporary copy of the index,
because the worktree's Git metadata is read-only. `traces/` and `scenario-runs.json`
match `HEAD`.

## Review fixes (round 2)

- **Failed release decision.** With both mirror flushes passing, the regression
  injected a `FileLedger.append` failure for the outbound `go` decision. The
  first `startInvocation()` rejected with one queued message. Retrying the
  invocation saved both messages, and reopening the file-backed runtime loaded
  both. The runtime now removes the queued entry if the `message-out` append
  or the announcement throws, including a failed `go` append. It links the
  response to its inbound message after the announcement succeeds. Only the
  retry appears in the saved and reopened outbox. A `message-out` row appended
  before a failed `go` can remain in the append-only ledger as evidence of the
  attempt. The audit counts releases by `go` decisions.
- **Audit after mirror recovery.** The regression passed the first flush,
  failed the final flush, and passed the retry after `recover()`. The
  invocation sent successfully, and `auditRecord()` returned zero judged
  and one unjudged release. The final non-pointer mirror check still records
  the failed flush as indeterminate. It records `ask-more` if recovery fails
  or throws. Successful recovery keeps the original gate run open, and the
  audit re-evaluates the invocation's mandate with one judged release inside
  the mandate. The negative cases verify that unsuccessful recovery closes
  the gate run and leaves an empty outbox.

Both new regression tests failed on `ef8705e88` and passed against the
`origin/main` runtime (`d82bca7de`). On `origin/main`, the outbound decision is
appended before the final flush, so the injected failure leaves an empty outbox
after the first call. For recovery, the audit on `origin/main` sees `go` before
the mirror wait and judges the release.

### Verification

- `pod-mirror.test.ts` passed all 11 tests. The subsequent run passed 118 tests
  across `engine.test.ts`, both `oracle*.test.ts` files, the conformance matrix
  and claim tests, and the record audit, approval release, Solid by-reference,
  and implementation statement tests.
- The full adapter suite passed all 10 tests, covering the adapter change from
  round 1. The test runs completed without a sandbox listen or spawn refusal.
- The direct engine build (`tsc -p tsconfig.build.json` and `copy-generated.mjs`),
  package typecheck, Biome at error level, and `git diff --check` passed.

### Trace verification

`check-no-trace-change.mjs` passed. `generate-traces.mjs` regenerated five mortgage
baselines. Their events matched `HEAD` exactly, and only the generated commit
and authorship metadata changed in the trace files. The generator rewrote the
295-entry index with its five baseline entries, each identical to its entry in
`HEAD`. I restored the five trace files and their index with `git checkout --`
using a temporary copy of the read-only Git index. `traces/` and
`scenario-runs.json` both match `HEAD`.
