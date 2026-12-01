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

## Review fixes (round 3)

- **Trace error after release.** With both mirror flushes passing, a sink
  exception on either the outbound `go` trace or the transport `message-out`
  trace left an empty outbox in memory and at checkpoint on `f8d6e96c3`. The
  ledger still counted one release. The runtime now tracks the successful
  `go` append for that message and defers trace delivery until publication
  and the inbound response link are settled. An exception still reaches the
  caller. After `go`, a checkpoint saves the queued message with the ledger
  head. Before `go`, an append failure still removes the staged outbox entry.
- **Authorisation after an interrupted release.** When the final flush
  recovered and the outbound `go` append failed, the next `describe` was
  judged inside the mandate on `f8d6e96c3` using the failed invocation's
  authorisation. The same error occurred when the failed append was
  `message-out`. The audit now clears the candidate on the gate's existing
  `no-action` check. It also withholds a verdict when multiple message rows
  follow one authorisation or when the conversation fails to match. The
  discovery release counts as unjudged and the failed invocation contributes
  no release. The audit still judges a released invocation after a successful
  final flush retry.

The ledger can retain an attempted `message-out` without a corresponding
`go`. Retained rows contain no explicit link from `go` to a specific
authorisation. When the available message evidence leaves that association
ambiguous, the audit counts the `go` and withholds the mandate verdict. A
checkpoint after a trace exception still follows the host's existing save and
recovery rules.

### Verification

All four new `pod-mirror.test.ts` cases and all three new
`record-audit.test.ts` cases failed against the original implementation.
The audit cases isolate multiple candidate messages, a different
conversation, and an explicit `no-action` check in the same conversation.

- Both touched test files, the conformance matrix and claim tests, and the
  approval release, Solid by-reference, implementation statement, email, and
  loadable store tests passed (178 tests).
- `engine.test.ts` passed all 14 tests, and both `oracle*.test.ts` files
  passed all three tests. The oracle used the SHA-verified aggregate
  recordings. The full gate adapter suite passed all 10 tests.
- Package typecheck, Biome at error level, and `git diff --check` passed.

Two workers exited unexpectedly during the initial combined Vitest run. The
smaller reruns passed with one Vitest process at a time.

### Trace verification

The direct engine build and `check-no-trace-change.mjs` passed.
`generate-traces.mjs` regenerated five mortgage baselines with identical
events. Only the generated commit and authorship metadata changed. The
generator reduced the index from 295 entries to five, each identical to the
corresponding committed entry. I restored the six rewritten files with
`git checkout --` and a temporary copy of the read-only Git index.
`traces/` and `scenario-runs.json` match `HEAD`.

## Review fixes (round 4)

The regression recorded authorisation for `transfer`, its `message-out`,
authorisation for permitted `use` in the same conversation, and an outbound `go`.
On `927c5cb5c`, the audit reported the release as inside the mandate using the
`use` decision. The new test failed on that verdict before the fix.

The audit now keeps `message-out` evidence until the outbound gate decision.
Any intervening authorisation clears the candidate, so `go` counts as an
unjudged release. The ledger has no explicit link to resolve that ambiguity.
Additional cases cover a later authorisation after a mismatched conversation
and a second message before `go`. A fresh gate run after the ambiguous release
still receives its own verdict.

### Verification

- `record-audit.test.ts` and `pod-mirror.test.ts` passed all 27 tests.
- `engine.test.ts` passed all 14 tests. Both `oracle*.test.ts` files passed
  all three tests, and the conformance matrix and claim tests passed all 42.
- The full gate adapter suite passed all 10 tests.
- The direct engine build, package typecheck, Biome at error level, and
  `git diff --check` passed.

### Trace verification

`check-no-trace-change.mjs` passed. `generate-traces.mjs` regenerated five
mortgage baselines. Their events matched `HEAD`, and only the generated commit
and authorship metadata changed. The generator reduced the catalogue index from
295 entries to five, and each retained entry matched `HEAD`. I restored
the five trace files and index with `git checkout --` using a temporary copy of
the read-only Git index. `traces/` and `scenario-runs.json` match `HEAD`.

## Scenario build after merging main

The `fault-was-the-principals` branch cited the tenth judged release. The
updated audit returned fewer judged releases, and the vendor-fault test
reproduced the runner's unresolved reference. The scenario now cites the first
judged release. The test confirms that the unsupported claim still stops at
the evidence check with `evidence-invalid`.

All 62 focused engine tests passed, including the vendor-fault, record-audit,
Pod-mirror, oracle, and conformance tests. Both packages passed lint and
typecheck. The adapter passed 71 of 73 tests.
This sandbox refused the ownership change and the Node child process used by
the other two tests. Direct CLI checks passed for help output and both error
cases. The full workspace gate stopped on a PDF preview test timeout in
`@jeswr/suite-native`. A standalone rerun passed all 615 tests in that package.

Schema export, baseline trace generation, and the full scenario runner
completed under Node 24 in a temporary copy. The runner reported 292 runs,
zero disagreements, and 10 blocked paths. Five paths were already blocked in
the committed manifest. The other five require the optional SPARQ result-proof
package. The mounted archive failed the installer's pinned SHA-256 check. The
292 runnable paths matched their committed decisions, and the runner retained
10 aggregate recordings after verifying their SHA-256 hashes.

`check-no-trace-change.mjs` passed. All five generated baseline traces matched
the committed events apart from the linked evidence references in the main
mortgage scenario, whose core statement includes the scenario digest. The
working tree's traces, outlines, and scenario manifest match `HEAD`.

## Merge with main (round 2)

<!-- AUTHORED-BY Codex GPT-6 -->

- `outbound.ts` retains both mirror recovery policies. A recovered relay keeps
  its authorisation run open. Other mirrored non-pointer releases still record
  the failed flush and close the run with `ask-more` if recovery fails.
- `agent.ts` uses `message-release-intended` as the mirrored relay's write-ahead
  record. Both relay barriers and binding rechecks still run, with payment and
  transfer compensation on refusal. The outbox insertion precedes the
  `message-out` append, and the runtime settles the release before emitting
  carriage. The next mirror flush copies the `message-out` row.
- `record-audit.ts` clears aborted releases as well as ambiguous or no-action
  authorisation candidates. `record-audit.test.ts` retains both sides' cases
  and covers aborts with both write-ahead record types.
- The relay tests verify the first and second mirror barriers, rollback, and
  carriage after recovery. They also verify that a refused release has no
  `message-out` row and that a successful one is queued when the row is appended.

Both builds, both package typechecks and Biome passed. The broader reference
run passed 214 of 215 tests. The focused rerun passed all 91 tests after the
outbox assertion was scoped to the relay. The full adapter suite passed 71 of
73 tests. The sandbox returned `EINVAL` on `chown` and `EPERM` on `spawnSync`.
Direct CLI help and both error cases behaved as expected.

Schema export and the full scenario sequence passed. The runner executed 282
live paths and retained 10 SHA-verified recordings, with zero disagreements.
Five additional paths were blocked by the missing `sparq-zk-result/5` adapter.
The existing mortgage citation resolved without a scenario edit.

I restored generated files from `HEAD` with a temporary Git index and kept
the Pod mirror, vendor-fault, regulator-claim and reputation-post trace groups.
They show the added release-intent rows, one fewer judged release on each
vendor-fault path, and the fee notice cited by the forum. I kept the three
updated vendor-fault outlines, their manifest sequence numbers and their
trace-index event counts.

## Review fixes (round 6)

<!-- AUTHORED-BY Codex GPT-6 -->

A mirrored relay still flushes the write-ahead intent and the staged
signing evidence, payment reservation and transfers. It now appends `message-out`
and waits for the principal's mirror to accept that row before publishing to
the outbox or announcing carriage. The final flush uses the relay recovery
policy and rechecks the content bindings once the mirror is ready. Both
earlier barriers can still refuse the release before the delivery append.

If the delivery append throws, the runtime restores the action count,
releases any payment reservation and removes staged transfers. It records the
abort and propagates the append error. The conversation transition, retained
message, purpose and outbox entry are committed only after the mirror accepts
the delivery record.

Two new tests reproduced the merge regressions. One takes the Pod mirror
offline after it accepts the staged effects. The other fails the paid
relay's delivery append and checks the resulting state and compensation
records. The existing recovery test now verifies that the mirror has the
actual delivery row when carriage is announced.

The direct Node 24 build, package typecheck and Biome check passed. The
focused Vitest runs passed all 268 tests across 13 files, including the
outbound binding, record audit and Pod mirror suites.

Schema export, baseline trace generation and the full scenario runner passed.
The runner executed 282 live paths and retained 10 SHA-verified recordings,
with zero disagreements. It reported five existing blocks and five additional
paths that require the optional `sparq-zk-result/5` adapter.

The two Pod mirror traces differed only in their generated commit stamp.
Regeneration yielded no changes attributable to the relay fix, so the traces,
outlines and scenario manifest were restored to `HEAD`.
