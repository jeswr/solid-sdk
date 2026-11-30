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

On top of the marker, the gate ledger now overrides the proof files.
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

- If the last directory sync fails **and** the ledger cannot record the indeterminate decision, the
  gate fences itself. On restart, recovery uses the proof files that survived. If they are complete,
  the ledger and the verdict agree on `admit`, even though the in-process check returned
  `indeterminate`. Nothing is imported in that process.
- `resolveGateDecisionMismatch` opens the runtime without a Proposer declaration, so it can append an
  `undeclared` activation (the same I4 behaviour as a mandate install).
