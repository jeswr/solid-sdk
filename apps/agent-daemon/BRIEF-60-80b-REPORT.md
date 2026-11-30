<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80b) -->

# Brief 60-80b report: daemon outbound and recovery robustness

Package: `apps/agent-daemon`. Base: `main` at 3ea647f7. The engine (`packages/agent-reference`)
was not changed and no traces were regenerated.

## Summary

| Item | Bead | Status |
| --- | --- | --- |
| 1 | sst-ans.37 | Already fixed by 60-13a. The adjacent gap at the last directory sync is fixed under item 4. The gate ledger now also overrides the proof files. |
| 2 | sst-ans.45 | Already fixed by 60-13a. No change. |
| 3 | sst-ans.63 | Fixed. A summary failure is now a recorded `malformed` refusal, and the summary reads only the signed payload. |
| 4 | sst-ans.69 | Fixed: tests, operator recovery, durable last sync, attempt records, rethrow removed. |
| 5 | sst-ans.103 | Fixed. Reinstalling the active mandate is a no-op, and a Proposer declaration on a pre-opened gate is refused. |
| 6 | CORE-OUT-7 | The executor projector already showed the summary on plain channels (60-04). The daemon now refuses any host projection that omits it. |
| 7 | sst-ans.44 | Confirmed: not linked per release. Not implemented (the item is confirm-only). See the follow-up below. |

## 1. sst-ans.37: confirmation sync failure

**Confirmed as already fixed.** The synced `.prepared` marker stays until both proof files have
been written and synced (`fileVerdicts().put`, gate.ts). A failed confirmation sync removes both
proofs and keeps the marker. The existing test "holds an admission across restart when
confirmation sync and commit cleanup fail" passes on this checkout. Per review 60-13a, it fails
when the `.prepared` check is removed.

**Adjacent gap, still open on this checkout.** The last `syncDirectory`, after the marker is
removed, swallowed errors. The check then returned `admitted` and the ledger recorded `admit`.
A crash could bring the marker back, so the verdict read back as `checking` while the ledger
said `admit`. Under item 4, that sync now fails the check as `indeterminate`.

*Superseded in review round 1 (below): the ledger-voiding rule in the next paragraph was
replaced by an authorization record and durable proof withdrawal.* On top of the marker, the
gate ledger now overrides the proof files.
`voidedCompletions(entries)` collects every completion proof (verdict or release receipt digest)
named by a `suite-gate-result` whose operation was closed by a `suite-gate-decision` with a
different outcome or transaction. Such a proof never confirms, whatever files a crash leaves
behind. The decision writer applies the same rule in-process.

## 2. sst-ans.45: sealed release retried under another permitting mandate

**Confirmed as already fixed.** `release()` now returns early when a receipt is already sealed:

- `released` under the active mandate digest: replays the sealed wire.
- `released` under any other mandate: returns `mandate-invalid` before writing anything.

The `checking` receipt write and `sendMessage` are never reached, so the receipt is never
overwritten. A re-check showed no remaining gap.

This matches CORE-OUT-9: no action is taken, the refusal is written to the gate ledger (a `stop` /
`mandate-invalid` decision), and the sealed receipt survives. The existing test "preserves a sealed
receipt on retry under a different permitting mandate" passes. It checks the receipt byte for byte
across two restarts and confirms that `sendMessage` is never called.

## 3. sst-ans.63: summary failure inside `render()`

- **Gap (confirmed by a failing test).** `summarizeGateDecision` threw a ZodError inside
  `render()` after signing. `release()` rejected, the gate set `decisionFault` and fenced all later
  work, and the receipt stayed `checking`.
- **Change.**
  - `render()` catches the failure and returns `refused("malformed")`. The release path records it
    through `recordRefusal`, so the receipt becomes `refused/malformed` and the gate ledger records
    `stop/malformed`.
  - `summarizeGateDecision` now reads kind, operation, recipient, on-behalf-of party, purpose and
    content digests from the compact JWS payload only. It removes `content` and validates the
    remaining payload with `validateMessage`. It throws when the payload is not a suite message and
    no longer reads the unsigned message copy.
- **Tests (outbound.test.ts).**
  - "records a typed refusal when the gate cannot summarize the signed release": the baseline
    rejected with a ZodError. Now the release refuses with `malformed`, the receipt is `refused`, a
    retry repeats the refusal without signing, and the gate stays open.
  - "takes every summary field from the signed payload, not the unsigned message copy": the baseline
    summarized the altered copy.

## 4. sst-ans.69: findings from review 60-13a

- **Outbound `begin` test.** "records the release attempt before signing, so a crash before the
  receipt leaves a stop".
  - It fails the result write after signing, reopens, and expects one `stop/indeterminate` decision
    with the proposal digest; a retry returns `result-uncertain`.
  - It passed on the baseline, because `begin` already existed. Mutation check: removing
    `await begin?.()` makes it fail.
- **Transaction-mismatch test and operator recovery.** "stops on a result from another transaction
  until the operator resolves it as refused".
  - Startup still refuses a mismatched result and attempt. The message now names the recovery
    command.
  - New `awp gate resolve-mismatch` (cli.ts) runs `resolveGateDecisionMismatch` (gate.ts). After
    confirmation and under the process lease, it records the attempt's own `refuse`/`stop`
    `indeterminate` decision as final.
  - By the voiding rule, the unmatched result's proof then never confirms. The test shows the
    complete admission proof files on disk, yet the retry returns `result-uncertain`.
  - The test also covers a cancelled run (ledger unchanged, start still refused), a confirmed run,
    and a repeated run (exit 1, nothing to resolve).
  - Documented in the README under `awp gate`.
  - Mutation check: removing the voiding check from `fileVerdicts.get` makes this test fail.
- **The last `syncDirectory` no longer ignores errors.**
  - On failure, `put` withdraws the commit and confirmation files (best effort) and throws, so the
    check returns `indeterminate`.
  - The ledger then records `refuse/indeterminate`, which voids the proof. Recovery and retries
    resolve the same way as the ledger.
  - Tests: "refuses retries when verdict directory sync 6 fails" (also adds sync 4; the
    baseline returned `admitted`). "holds an admission whose fence removal was not durable, even if
    every proof survives" restores both proofs and removes the marker after the failure, then
    reopens: still `result-uncertain`, no facts, and `awp gate status` lists the digest.
  - Mutation check: swallowing the error again makes both tests fail.
- **Attempt record on every path that can publish a verdict.** `begin(digest)` moved to just after
  the `checking` verdict write. It now also covers channel failures, plain observations and parity
  refusals.
  - Test: "records an attempt before publishing a {unstructured, refused} verdict proof". The
    baseline recovered no decision.
  - Outbound early refusals (no mapping, terms mismatch, previous receipt states) write no receipt.
    Their result record has no completion proof, so recovery replays it as written. No attempt is
    needed.
- **Redundant rethrow removed.** The `if (decisionFault) throw` line in `check`'s catch is gone.
  Removing it alone would let a second failure (writing the refusal event) overwrite the original
  fault. So the `checked`/`release` catches and the writer now keep the first fault (`??=`) and
  rethrow it. Test: "keeps the first decision fault when the check cannot record its refusal
  either". It passes before and after; it guards the refactor.

## 5. sst-ans.103: mandate install churn and the ignored Proposer declaration

- **Identical mandate.** On the baseline, `installGateMandate` with the active mandate opened the
  runtime and appended an implementation activation. `reloadMandate` then failed with "mandate
  version must increase". Now an install of the byte-identical active mandate returns before opening
  the runtime.
  - Test: "treats reinstalling the active gate mandate as a no-op that records nothing" (ledger
    unchanged byte for byte; the baseline rejected).
  - A different mandate still opens the runtime with no `core`, as I4 describes. That activation is
    truthful and was left alone.
- **Pre-opened gate.** `createDaemon` now throws at construction when `proposerImplementation` is
  set and the gate has no `open()`. I chose refusal, not a warning. No documented composition
  combines the two. The only one in the repository was the D-2 demo, where the declaration never
  took effect; the demo now omits it with a comment.
  - Test: "refuses a Proposer declaration that a pre-opened gate would silently ignore".
  - README updated.

## 6. CORE-OUT-7: summary on plain previews

- **Finding.** Since 60-04, the executor projector (`createDaemonOutboxProjector`) composes
  `What the gate decided:` with the gate summary above the channel preview on every carriage,
  including `footer-url-only`. A new test on a plain text binding (no signed envelope) passed on the
  baseline: "shows the gate's summary above a plain channel preview that carries no signed envelope".
- **Remaining gap.** `DaemonOptions.project` is a host seam, and the daemon only checked the terms
  digest. A host projector could publish a plain wire preview, another summary, or the summary
  further down, and the daemon would publish it.
- **Change.** After its existing checks of the proposal ID and terms digest, the daemon requires the
  preview to start with `What the gate decided:`, then the gate's own `release.preview`, then a blank
  line. Otherwise it records a typed `preview-mismatch` refusal: cached, audited, not published.
  - Test: "refuses a host projection whose approval preview has {a plain channel preview with no gate
    summary, a different gate summary, the gate summary below the channel preview}". The baseline
    published all three.
  - A positive companion test checks that the harness projection is still published.
  - The fixture "executes and audits daemon proposal evidence" used a summary ("Fixture decision")
    different from its gate's preview ("Fixture preview"). It now uses the gate's preview.

## 7. sst-ans.44: limits and approval in the gate ledger (confirm only)

**Confirmed: not recorded or linked per release.**

- The `suite-gate-decision` record carries direction, outcome, reason, the compact-JWS
  or proposal digest, task, conversation, binding, replay key and transaction. It is written when the
  gate seals the release, before the executor decides limits and approval. So the gate decision
  record cannot carry that verdict.
- The executor writes its verdict (`decision`, `transmission`) to its own audit sink.
- The daemon's agent-audit `gate-decision` links to the gate ledger by `gateSeq`/`gateHash`. The only
  reverse coverage is the `record-anchor-receipt` the gate writes when the daemon anchors the suite
  audit head (heartbeat and shutdown). That commits to the executor records only transitively, and
  only if the host routes the executor's audit into that same ledger.
- The README's known-deviation paragraph now says this.

**Recommended follow-up bead.** After each `runOutboxOnce`, the daemon would commit one gate binding
event per new executor verdict, for example type `suite-executor-outcome`. Each event carries:

- the release's replay key (`digestOf({ proposal, direction: "out" })`);
- the executor outcome;
- the sequence and hash of the agent-audit entry.

`commitBindingEvent` already accepts such records, so this needs no engine ledger change. It does
need the composition to guarantee that executor audit and suite audit share one ledger, and that
guarantee is a design decision.

## Verification

All commands used Node 24 (`PATH=/opt/node24/bin:$PATH`), `NODE_OPTIONS=--max-old-space-size=3072`.

| Command | Result |
| --- | --- |
| New tests against the baseline sources (src stashed): `pnpm -w exec vitest run --root apps/agent-daemon --maxWorkers=2 test/gate-setup.test.ts test/outbound.test.ts test/daemon.test.ts` | 12 expected failures (4 daemon, 5 gate-setup, 3 outbound), the rest passed. The outbound `begin`, plain-preview and first-fault tests passed on the baseline, as described above. |
| Mutation checks (outbound `begin` removed, ledger voiding removed, last-sync error swallowed, attempt moved back) | Each made its named tests fail. |
| `pnpm -w exec tsc -p apps/agent-daemon/tsconfig.json` and `... tsconfig.test.json` | Passed. |
| `pnpm -w exec biome check apps/agent-daemon` | Passed, 51 files. |
| `pnpm -w exec vitest run --root apps/agent-daemon --maxWorkers=2` (all suites, D-2 included) | 20 files, 372 passed, 0 failed, 0 skipped. |
| `git diff --check` | Clean. |

## Remaining limits

- (Corrected in review round 1.) As committed in round 0: if the last directory sync failed
  **and** the ledger could not record the indeterminate decision, the in-process check rejected
  ("Inbound gate could not record the check") and returned no verdict; it did not return
  `indeterminate`. On restart, recovery used the proof files that survived and could admit from
  complete ones. Round 1 removes this limit: restart admits only an authorized proof.
- `resolveGateDecisionMismatch` opens the runtime without a Proposer declaration, so it can append an
  `undeclared` activation (the same I4 behaviour as a mandate install).

## Review round 1

Reviews: `reviews/60-80b-gpt-review-1.md` (FAIL: 2 high, 3 medium, 2 low) and
`reviews/60-80b-claude-review-1.md` (PASS: 6 low). Every new or changed test below was run
against the round-0 sources (9cfd4363) first and failed there, except where noted.

### Design change: an authorization record is the commit point

- A new gate-ledger record, `suite-gate-authorized`, is written only after a verdict's proof
  files (or a release receipt) are synced. Recovery finalizes an interrupted positive result
  only when it is authorized and its proof is complete.
- Any other interrupted operation is recorded as `indeterminate`. Before that record is written,
  every proof the operation staged is withdrawn on disk: the verdict's `.confirmed` file is
  deleted and the directory synced, and a release receipt is rewritten to `checking`.
- Proof positivity no longer reads the ledger at all. `voidedCompletions` and the in-process
  voided set are gone, so pruning either record cannot revive a proof.
- A sync failure after the fence removal throws `GateCommitFault`. The gate stops answering
  (the check rejects, and so does every later call) until a restart recovers the check. A failed
  authorization write has the same effect through the existing first-fault fence.
- The outbound gate updates its in-memory receipt only after the authorization record is
  written, so the process never honours a receipt that recovery would withdraw.

### Findings

| # | Source | Severity | Finding | Status | Test (fails on 9cfd4363) |
| --- | --- | --- | --- | --- | --- |
| 1 | GPT | high | A failed final sync, followed by a crash or failed ledger write, recovered as admit or go | Fixed (design above) | gate-setup "faults on a fence removal that was not durable and recovers it as indeterminate, even if every proof survives"; "recovers an admission as indeterminate when no ledger write succeeds after its proof"; outbound "recovers a released receipt as a stop when no ledger write succeeds after it" |
| 2 | GPT | high | Ledger pruning could revive a voided proof | Fixed: proofs are withdrawn on disk, and positivity never reads the ledger | gate-setup "stops on a result from another transaction ..." copies the resolved verdict files into a fresh gate with no records for the message (both records pruned) and gets `result-uncertain`. The two recovery tests above also assert that the withdrawal is on disk. A literal pruning test is impractical: `FileLedger` keeps 5000 entries in each of 40 segments. |
| 3 | GPT | medium | resolve-mismatch copied any attempt outcome, without an operation check | Fixed: the attempt must be an indeterminate refusal (in) or stop (out), with the same direction, binding, replay key and, for inbound, message digest. This is checked on the checkpointed ledger before the runtime opens, and again under the lease. Startup also refuses a malformed attempt (`Malformed gate decision attempt`). | "refuses to resolve or open a malformed attempt that records a positive outcome"; "refuses to resolve an attempt and result that name different operations" (both also assert that the ledger bytes are unchanged) |
| 4 | GPT | medium / Claude low 1 | The preview check was prefix-only | Fixed: the daemon re-renders the released envelope with the selected binding (new required `DaemonOptions.bindings`), checks the entry's wire, and requires byte equality with `approvalPreview(...)`, now exported from `@jeswr/agent-executor` | daemon CORE-OUT-7 cases "the true summary above a different channel preview", "... followed by more text", "... with the channel preview omitted"; "refuses a host projection for a binding the daemon was not given"; "requires the send bindings it rebuilds approval previews with" |
| 5 | GPT | medium / Claude low 4 | The identical-mandate no-op reported success for an inactive mandate | Fixed: the saved file is checked as startup would (owner proof, actor, version floor, revocation, validity window). The command returns `already-active` (CLI: "Gate mandate already active") or refuses with the reason. | outbound "refuses to report an identical but inactive gate mandate as active" (expired; below the saved version after a partial update); "treats reinstalling ... as a no-op" now expects `already-active` |
| 6 | GPT | low | Status counted a mismatched proof as admitted and exited 0 | Fixed: status reads the checkpointed prefix, reports `decisionMismatch`, counts the result's verdict as interrupted, and exits 1 | gate-setup "stops on a result from another transaction ..." (status and CLI exit code) |
| 7 | GPT | low | The outbound `begin` test did not pin the attempt before signing | Fixed: the test reads the checkpointed ledger when `sendMessage` is entered | outbound "records the release attempt before signing ...". It passes on 9cfd4363 (begin was already first) and fails when `begin` is moved after `sendMessage` (mutation run) |
| 8 | Claude | low 2 | The resolve-mismatch confirmation was uninformed | Fixed: both records are printed read-only before the prompt, and the recorded outcome is printed afterwards (`Gate decision recorded: <direction> <outcome> <reason> (<transaction>)`) | gate-setup "stops on a result from another transaction ..." |
| 9 | Claude | low 3 | resolve skipped legacy recovery | Fixed: legacy journal recovery runs first, as at startup. Not done: a separate closing decision for the result's transaction. The one window has one final decision, and the result's proof is withdrawn on disk. | Covered by code order; no legacy-plus-mismatch fixture (that state needs a pre-upgrade journal next to new records) |
| 10 | Claude | low 5 | The README overstated, and the report said the check "returned indeterminate" | Fixed: README, SKILL and "Remaining limits" corrected | Docs |
| 11 | Coordinator | note | Outbound gate: check the live voided set at use | Resolved by removal. There is no voided set. The receipt map is the live state, is updated only after authorization, and is rewritten on disk by recovery. | Covered by outbound finding 1 test |

### Verification (round 1)

| Command | Result |
| --- | --- |
| New and changed tests against the 9cfd4363 sources (`git checkout 9cfd4363 -- apps/agent-daemon/src packages/agent-executor/src/index.ts`, then restored) | 13 failed as expected, 5 passed (the refactor guards: the begin test, the existing CORE-OUT-7 cases, the positive preview test) |
| Mutation: `begin` moved after `sendMessage` | The begin test fails |
| `pnpm -w exec vitest run --root apps/agent-daemon --maxWorkers=2` (all suites, D-2 included) | 20 files, 381 passed, 0 failed, 0 skipped |
| `pnpm -w exec vitest run --root packages/agent-executor --maxWorkers=2` | 13 files, 616 passed |
| `tsc -p apps/agent-daemon/tsconfig.json --noEmit`, `apps/agent-daemon/tsconfig.test.json`, `packages/agent-executor/tsconfig.json --noEmit`, `packages/agent-executor/tsconfig.test.json` | Passed |
| `pnpm -w exec biome check apps/agent-daemon packages/agent-executor` | Passed, 78 files |
| `git diff --check` | Clean |

Hosts must now pass `bindings` to `createDaemon` (or return them from `prepare`). These are the
same send bindings the projector and executor use. Construction throws "Missing send bindings for
approval previews" when they are absent.

## Review round 2

Reviews: `reviews/60-80b-gpt-review-2.md` (FAIL) and `reviews/60-80b-claude-review-2.md` (PASS).
Except where noted, each new test failed on the round-1 sources (5756b35a), which were checked out
for that run and then restored.

| Item | Finding | Status | Test |
| --- | --- | --- | --- |
| 1 | GPT high: an upgrade resurrects a proof voided by the old resolver | Moot. Ledger voiding and `resolve-mismatch` were never on `main` (only on this branch, before round 1), so no deployed gate holds a ledger-voided proof and no migration is needed. | None |
| 2 | GPT medium: the inbound error handler wrote again after a decision write faulted | Fixed. Once any decision write has faulted, `check` rethrows the stored fault before any further ledger write. No `binding-rejection` is appended. | gate-setup: "appends nothing after an authorization whose checkpoint failed once ..." (one-shot state-save failure); "... whose sync failed once ..." (the row reaches the file but the head does not advance) |
| 3 | GPT medium: a torn authorization append blocked recovery | Fixed in the daemon, with no `agent-reference` change. When the `FileLedger` constructor rejects the current segment, startup cuts it after the last complete record block and parses that prefix from a private copy. It replaces the segment (synced rename) only when the surviving rows reach the saved head. Suffix recovery then rolls back the rest, and the proof is withdrawn as indeterminate. Damage that reaches the saved head still fails closed, and the file is left unchanged. | "drops a torn authorization block beyond the saved head and recovers the check"; "fails closed when a torn block reaches the saved head" (a guard: it passes on 5756b35a too) |
| 4 | GPT medium: resolve-mismatch validated only the last result | Fixed. Every unfinished result is validated (direction, binding, replay key, inbound digest) before the runtime opens and again under the lease. An outbound attempt without a replay key is refused. The inspection and confirmation list every result, and resolution requires the exact transaction list that was shown. | "refuses to resolve when an earlier unfinished result names another operation"; outbound "refuses to resolve outbound records that carry no replay key". Both failed when validation was cut back to the last result and the key check was removed (mutation run). On 5756b35a they fail on the changed API. |
| 5 | GPT medium: a projector could mutate the shared release | Fixed. The daemon keeps a private `structuredClone` of the release, taken from the audit callback or `gate.release` before any projector sees it, and hands the projector a separate clone. It snapshots the returned entry before any await, then checks and publishes the snapshot. | daemon: "compares the projection with a private copy of the release ..."; "snapshots the projected entry before re-rendering it" |
| 6 | Low (GPT, Claude 2): status exited 0 on a malformed attempt | Fixed. Startup and status share `malformedAttemptOf`. Status reports `malformedAttempt` and exits 1. SKILL and README now give "restore from backup" as the remedy. | "reports a malformed attempt in status and exits 1" |
| 7 | Claude low 1: status threw on a tampered or rolled-back ledger | Fixed. Status catches the failure and prints `ledger: { ok: false, problem }` with `verifyLedger` or `verifyLedgerAtHead`'s problem. It reports no verdict counts and exits 1. | "reports a rolled-back gate ledger in status instead of throwing" |
| 8 | Claude low 5: fence or cleanup failure left an unfenced proof | Fixed. Once the fence removal has been attempted, any failure triggers a strict withdrawal (unlink confirmation and commit, then sync). If the withdrawal also fails, the result is a `GateCommitFault`. Before that point the synced fence still holds, so cleanup stays best effort and the existing confirmation-sync behaviour (`indeterminate`) is unchanged. | "faults when the fence may be gone and the proof cannot be withdrawn" |
| 9 | Claude low 3 (cheap part) | Fixed. The daemon throws `Outbox proposal mismatch` unless the entry's id, intent (binding, target, recipient, amount, purpose, everything except `termsDigest`) and `validUntil` equal the released draft. The account is not checked: the daemon has no trusted outbound account map, so that is left to the bindings follow-up. The daemon test harness now drafts a send proposal instead of rewriting intent in its projector. | daemon: "refuses a projected entry whose target / binding / purpose differs from the released proposal" |

Claude low 4 (the mandate floor rewrite) is skipped on the coordinator's instruction, because it fails closed.

Verification: the daemon suite (`--maxWorkers=2`, D-2 included) passed with 20 files and 395 tests,
0 failed and 0 skipped. Biome passed on `apps/agent-daemon` and `packages/agent-executor`, and `tsc`
passed for the daemon source and test configs. The new tests were run against the 5756b35a sources:
14 failed as expected and 1 guard passed. `packages/agent-reference` is unchanged.

## Review round 3

Review: `reviews/60-80b-gpt-review-3.md`. It found two mediums, both in the torn-segment repair,
and two lows. Each new test failed on the round-2 sources (73a9af6c), except the two marked
as guards.

| Finding | Status | Test |
| --- | --- | --- |
| Medium: the repair renamed before verifying the saved hash | Fixed. Nothing is renamed until the retained chain (every archived segment plus the kept current rows) verifies at the saved sequence and hash. The kept prefix must end exactly at the checkpoint row, so complete rows after the checkpoint are dropped as well. If verification fails, the original bytes stay unchanged, the temporary copy is removed, and startup stops with "... restore the gate directory from backup". | "refuses to repair a torn segment whose row at the saved sequence has another hash" (the bytes are unchanged); "keeps exactly the checkpointed prefix when a forged complete suffix precedes a torn block" (a guard: round-2 rollback also dropped that row, and no verdict is positive) |
| Medium: some legitimate torn appends still stopped startup | Fixed. Block ends are found on raw bytes before decoding, and any reader `TypeError` (including invalid UTF-8) triggers the repair. The kept prefix is then decoded strictly. An empty prefix is accepted when the saved head is genesis, or when it is the last row of an archived segment. A torn legacy JSONL segment fails closed with "Gate ledger has a torn legacy JSONL segment; restore the gate directory from backup", and the README documents this. | "recovers a torn append cut inside a multibyte character"; "accepts an empty prefix when the saved head is genesis"; "repairs the current segment when the saved head is in an archived segment"; "refuses to repair a torn legacy JSONL segment" |
| Low 1: status re-read an archive it had failed to parse | Fixed. The diagnostic keeps the first failure when the rows cannot be read again. | "reports an archived segment that cannot be parsed without reading it twice" |
| Low 2: confirmation bound only transaction ids | Fixed. The inspection returns the row hashes of the attempt and result records. Resolution requires those exact hashes on the checkpointed ledger before the runtime opens, and again under the lease. | The "earlier unfinished result" test now also changes one row hash and expects "Gate ledger changed since it was inspected" |

`packages/agent-reference` is unchanged. Verification: gate-setup and outbound passed (2 files, 97 tests),
and the full daemon suite passed (`--maxWorkers=2`, D-2 included: 20 files, 402 tests, 0 failed, 0 skipped). Biome and tsc passed.

## Final check (lead)

GPT's final check of d4cda876 found two more torn-segment cases. Both are handled fail-closed:

- **No saved checkpoint.** If `state.json` is missing, the repair no longer treats the head as genesis, because that could erase committed rows. It refuses whenever the segment holds any complete block or any archive exists. The only case it still repairs is a lone torn first block in an empty, unrotated ledger. Two tests cover this.
- **Rotation past the saved head.** If an uncheckpointed row fills a segment, rotation archives it, and the next append tears, the archive ends past the saved head. In that case the repair refuses and startup stops with the restore-from-backup message. This is accepted as a fail-closed limit.
