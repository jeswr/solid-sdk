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

## Review fixes (round 3)

Three adapter regressions failed on `b8b5eba8a`. The policy re-pin regression
passed on that checkout.

- **Crash before saving a renewed approval.** The test parks a fictional payment,
  uses up the task budget with another payment, and submits the original signed
  approval. A simulated crash interrupts the save after the new budget-exception
  question is emitted. Before the fix, the sidecar already contained the new
  question, and the adapter republished it with the old payment scope. The
  signing helper signed that old scope. The runtime now saves the question with
  the pending continuation and its release binding in one checkpoint. The adapter
  enables this via `retainApprovalPrompts`. The test checks that the saved bytes
  survive the interrupted save, the new question is unavailable for publication,
  and reopening shows the original question with the original signed scope. The
  round-2 regression also checks the opposite boundary, where the renewal was saved
  before its updated request was published.
- **Restart without a prompt directory.** With `approvalPrompts()` and a fresh
  map, the existing request survived but constructing the adapter threw. The
  checkpoint now supplies the question without a separate directory or map. The
  reopened adapter can release the original proposal with a new answer. Legacy
  checkpoints lack a way to establish which question belonged to the saved hold.
  The adapter starts with those actions parked and removes their published requests
  and queued answers. Holds that emit no question are withheld on the same basis.
- **Torn N-Quads append at a newline.** Cutting the first appended quad after its
  newline prevented reopening with `Incomplete record block`. The active segment
  reader now recognizes a partial final block before its hash line, including at
  quad newlines. Recovery still requires a verified saved prefix. The unit test
  covers each quad newline before the final hash, exact preservation of committed
  bytes, and refusal to recover a saved head that includes the incomplete record.
  Incomplete archived segments and malformed complete quads still fail parsing.
  The adapter regression releases a retained answer immediately after recovering.
- **Policy re-pin audit.** The existing `policy-config.test.ts` regression passed.
  `status` preserved the entire ledger byte-for-byte after re-pinning, including
  the last `policy-module-recorded` row.

### Trace verification

`check-no-trace-change.mjs` passed for `mortgage-core` and `pay-an-invoice`,
with 295 manifest runs, zero disagreements and five blocked paths each.
`generate-traces.mjs` updated provenance in five mortgage traces and rebuilt
the index from 295 rows to the five identical entries it generated. The trace
content matched and `scenario-runs.json` stayed byte-for-byte identical. All six
modified files were restored with path-scoped `git checkout --` using a temporary
copy of the read-only worktree index.

### Validation

The direct builds and typechecks passed for `agent-reference` and
`agent-gate-adapter`. Biome passed at error level on the changed code and
configuration. All 16 adapter tests passed across three files. The 13 selected
engine files passed all 294 tests, including `engine.test.ts`, both oracle files,
the conformance matrix, and the ledger and payment regressions. Vitest ran one
process at a time with two workers. The oracle snapshot and conformance matrix
also passed a 17-test rerun after trace restoration. The focused policy re-pin
regression passed again with the rebuilt engine.

## Review fixes (round 4)

- **Legacy approval upgrade.** On `334d6836e` the restart regression failed
  because the published request disappeared. A separate run used the adapter
  from `b8b5eba8a` to park the proposal and queue a signed answer. It confirmed
  that round 3 deleted both files and returned `approval-required`. The adapter
  now reuses a legacy request when the private `gate-prompts` question matches
  the published question and the request matches the saved action's identity,
  conversation and signing scope. The runtime permits that lookup only for the
  same saved hold. The tests cover answers queued before and after upgrade and
  check that each releases the proposal once. A missing or mismatched question
  or scope leaves `status` at `approval-required` and preserves the request and
  answer files. New holds still use the question in the checkpoint.
- **Corrupted ledger append.** The adapter status and file ledger regressions
  both failed on `334d6836e`. A full append whose last predicate was changed
  still parsed as N-Quads. The reader treated it as a torn tail and status
  verified the saved prefix successfully. The reader now rejects a complete
  quad carrying the entry's own hash outside its terminator. The adapter's
  read-only status also requires a complete active segment. Writer recovery
  still accepts a genuine tear against a verified saved prefix. Tests cover an
  intact append ahead of the checkpoint, the damaged predicate, and a real cut
  before the final hash line. Status and failed recovery preserve the file bytes.

### Trace verification

`check-no-trace-change.mjs` passed for `mortgage-core` and `pay-an-invoice`.
Each run reported 295 manifest runs, zero disagreements and five blocked paths.
`generate-traces.mjs` changed provenance metadata in five mortgage traces and
rebuilt the index from 295 rows to the five identical rows it generated. Trace
content matched and `scenario-runs.json` was byte-for-byte identical. All six
changed files were restored with path-scoped `git checkout --` and a temporary
copy of the read-only Git index.

### Validation

Direct builds and typechecks passed for both packages. Biome passed at error
level on the changed code. All 21 adapter tests passed across three files. The
13 selected engine files passed all 294 tests after trace restoration, including
`engine.test.ts`, both oracle files, the conformance matrix and the earlier
approval, payment and ledger regressions. The focused policy re-pin test passed.
Vitest ran one process at a time with two workers. The changes remain uncommitted.

## Review fixes (round 5)

- **Malformed legacy request.** The restart regression truncated the shared JSON
  for a saved legacy hold. Before the fix, parsing threw in the adapter constructor.
  The adapter now skips that hold and reports `stop` with reason
  `approval-required`. The regression verifies that the truncated bytes are
  preserved and a second pending action still releases on approval.
- **Withheld request in the principal CLI.** The restart regression removed the
  legacy prompt sidecar. Before the fix, `list` displayed the request and `approve`
  queued a signed answer while proposal status reported `approval-required`. The
  adapter now records withholding in the shared approvals directory and preserves
  the request and any queued answer. `list` omits withheld requests, and `approve`
  and `deny` report that the request is unavailable or withheld before signing.
  Restoring a matching sidecar clears withholding on the next poll. The regression
  verifies that the request then appears in `list` and a CLI-signed answer releases
  the proposal once.

### Validation

Both regressions failed on `afb49743b` before the source changes. Afterward,
all 14 tests in `approval-resume.test.ts` and all 23 tests across the three
adapter test files passed. The direct adapter build, typecheck and changed-file
Biome check at error level passed. The changes remain in the working tree.

## Review fixes (round 6)

- **Withholding during approval signing.** On the merged branch the key-loading
  regression already passed. The signing regression failed because the CLI
  queued an answer and printed success after the adapter withheld the request.
  The CLI still checks after loading the principal key, and the shared answer
  writer checks again after signing, immediately before queueing.
- **A damaged withholding marker on restart.** The merged branch already
  started successfully and reported a publication failure. The
  regression showed that it also consumed the queued answer for the affected
  hold while its marker remained. Publication failures now keep that hold
  inactive, and status reports `approval-required`. The test verifies that
  the answer is preserved, another hold can release, and the original hold
  releases once its marker is cleared.

### Validation

The direct adapter build and typecheck, changed-file Biome check and agent
layer guard passed. All 18 tests in `approval-resume.test.ts` passed. The full
adapter suite passed 88 of 90 tests. The sandbox returned `EINVAL` when the
pinned-key test tried to change ownership to an unmapped UID, and Node's
`spawnSync` returned `EPERM` with empty output in the CLI binary check. Direct
invocations of the built binary passed the help, missing-directory and
missing-flag checks. The existing CLI tests were left as written.

The workspace-wide gate was started before the lane brief was recovered and
stopped when its direct-build instructions were found. The edits remain in the
working tree.

### Review fixes (round 6b)

- **Withholding between the final check and the queue write (separate process).** A
  cross-process lock is out of scope, and it is not needed for safety: the adapter
  submits an answer only for a request it presents and does not withhold
  (`activeRequest` gates both loops in `consumeAnswers`). The CLI now checks the
  marker once more after queueing. If the request was withheld meanwhile, it
  exits with an error saying the answer is kept and applies only if the adapter
  restores that exact request, instead of printing `Signed answer queued.`

### Review fixes (round 6c, adjudicated)

GPT round 6b noted that the adapter can still withhold the request after the CLI's
last check. No CLI message can be atomic with a separate process without a shared
lock, and safety does not depend on it: the adapter never submits an answer for a
withheld request. The success message now states that condition ("The adapter
submits it only while it presents this request.") instead of implying the answer
will be used. Claude adjudicated the remaining note as accepted.

## Merge with main (round 2)

- Payment approval preflight checks the exact terms, order and task budget without
  writing. Submission checkpoints the verification when any of those checks fails.
- Submission still records and checkpoints refusals for principal Stop and missing
  stronger attestation. Main's outbound content binding, forum fixes and daemon trust
  registers merged alongside the PR's ledger recovery and renewed approval handling.

Both direct builds passed. The reference run passed 338 tests across 13 files,
including a temporary check of the preflight and submission boundary. All 44 changed
test paths match their respective merge parents byte-for-byte. Biome exited successfully
on `agent.ts` with 20 warnings and one informational diagnostic.

The full adapter suite passed 88 of 90 tests. The pinned-key test hit `EINVAL` changing
ownership to unmapped UID 4242. The CLI binary test hit `EPERM` in `spawnSync` with empty
output. Direct execution passed the help, missing-directory and missing-flag checks.
The resolution and this report are in the worktree. The index was left untouched.

## Review fixes (round 7)

<!-- AUTHORED-BY Codex GPT-6 -->

Commit `b8b5eba8a` changed the `FileLedger` constructor to call
`readSegment(path, true)`, which let it open a torn active segment at the last
complete row. Commit `334d6836e` extended that parsing to N-Quads blocks cut at a
quad newline. The daemon's `openGateLedger` catches a `TypeError` from the
constructor to invoke `repairTornGateSegment`. When the constructor accepted the
torn segment, a mismatched saved hash reached the general ledger check and
produced “Inbound gate ledger failed verification.”

`FileLedger` opens and reads strictly by default. The adapter's `serve` command
opens with `allowIncompleteTail: true` and uses the runtime's existing recovery.
For a torn tail, the ledger blocks appends and verifies the retained chain against
the separately saved sequence and hash before discarding any bytes. Archived
segments are always read strictly. The daemon keeps its own startup repair and
backup-restore error, including its refusal to repair torn legacy JSONL.

The existing daemon tests assert byte-for-byte preservation and temporary-file
cleanup when the saved hash differs. The adapter restart
fixture opts into recovery like the `serve` command, and the status fixture
opts in only to confirm that the reader recognizes an incomplete tail before
checking that status refuses it. The file-format tests exercise strict and opt-in
opens, strict reads, refusal when the saved checkpoint includes the torn row or
has the wrong hash, and refusal of malformed records in recovery mode.

### Validation

The direct agent-reference and agent-gate-adapter builds passed. The first full
daemon run exposed stale agent-channels and agent-executor builds and missing
daemon build output. Direct TypeScript builds refreshed those artifacts. The
full daemon rerun passed 488 of 549 tests, including the entire gate-setup
suite and all four reported regressions. Loopback listener `EPERM` caused
58 failures, including timeouts, and 18 unhandled errors. The launchd fixture
hit `spawnSync python3 EPERM`. The packaged CLI and production packaging
fixtures received empty stdout from Node subprocesses. Direct shell
invocations printed CLI help and returned the dependency graph as JSON.

All 172 targeted agent-reference tests passed across five files. The adapter
passed 88 of 90 tests, including the complete and torn restart cases. Its
pinned-key fixture hit `EINVAL` changing ownership to unmapped UID 4242.
The approval binary printed help when invoked directly. Calling it via
`spawnSync` reproduced `EPERM` and empty stdout.

Biome passed on the changed files with three existing warnings and seven
informational diagnostics. Vitest ran one suite at a time on Node 24 with two
workers and the requested heap limit.

### Round 7 review note (adjudicated)

GPT noted that `recoverUncommittedSuffix` on a ledger opened without
`allowIncompleteTail` now throws on a torn active tail, where an earlier commit on
this branch tolerated it. On main the method always read strictly, so the default
behaviour now matches main. Torn-tail recovery against a saved head is an
explicit capability: the gate adapter's `serve` opts in. The daemon keeps its own
repair path, which relies on the strict open. Claude accepted the note as
intended behaviour.
