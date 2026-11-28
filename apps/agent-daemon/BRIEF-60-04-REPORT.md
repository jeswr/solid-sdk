<!-- AUTHORED-BY Codex GPT-6.2 Sol -->

# Brief 60-04 report

Approval now binds the gate's one-line decision and the exact channel wire preview.
The projector checks the released summary against the host callback and seals one
terms digest. The executor rebuilds both sections before sending and records
`preview-mismatch` through its tamper audit on refusal. Both checks compare the
displayed signed payload with the released compact JWS whenever the carriage
delivers that payload.

The daemon summarizes the kind and available operation, recipient, purpose,
content digests and approval rule. New release receipts retain the rule across
restart when the gate decision supplies one. The existing daemon projector
export now supplies this summary callback to the executor projector. A wire-only
entry is refused even with a valid old approval. Re-projection produces a new
digest that requires the owner's approval.

## Files changed

- `packages/agent-executor/src/{executor,index,projector,types}.ts` and
  `README.md` implement and document the composed preview, callback and send checks.
- `packages/agent-executor/test/{projector,preview,channels,decision,exports,files}.test.ts`
  and `test/helpers.ts` cover projection, tampering and send behavior and update
  the existing executor fixtures.
- `packages/agent-channels/src/provider/send.ts` re-exports the existing signed
  payload parser, headings and limit from `preview.ts` through the send-only entry point.
- `apps/agent-daemon/src/{outbound,index,types}.ts` and `README.md` wire and
  document the summary, release receipt and compatibility export.
- `apps/agent-daemon/test/{outbound,halt-sequences,daemon,polling-executor,css,cloud,exports}.test.ts`,
  `apps/agent-daemon/demos/d2-spending-limits.test.ts` and
  `packages/agent-audit/demos/scenario.ts` update executor callers and fixtures.
  (The lane's sandbox-only `EPERM` skips in the daemon listener tests were reverted
  by the reviewer; outside the sandbox all 342 daemon tests, 607 executor tests,
  980 channels tests and 205 audit tests pass.)

## Regression results

The test-first executor run failed 15 of 29 cases. Those failures covered the
projector's composed preview and digest, preservation of the direct, email and
Mastodon previews, a divergent gate summary, a substituted direct payload,
heading imitation in either section, a multiline summary, the record bound and
parser failure. At send time, the old executor refused a matching composed email
preview, accepted a wire-only preview for a substituted payload and classified
edits to either approved section as `wire-mismatch`. The passing tests now check
`preview-mismatch` and no transmission in each refusal path. The real direct
approval test confirms one send followed by duplicate detection.

The test-first daemon run failed 5 of 18 cases. It dropped the gate summary, omitted
the rule identifier from the release receipt, lacked a summary to inspect for
purpose, sent an approved legacy wire-only entry and published a wire-only preview
after a durable gate decision. All five cases now pass.

### Existing preview expectations updated

| Test | Updated expectation |
| --- | --- |
| Executor projector, “projects the gate's message and preview and binds the wire and account to approval” | Assert the gate summary and exact wire preview under the sealed digest. |
| Executor preview, “checks the approved … email preview before mandate, approvals, credentials or transport” | The matching case approves the composed text. The modified, HTML, empty and throwing cases still refuse. |
| Daemon outbound, “replaces the model preview with the channel preview of the signed wire” | Assert the short gate summary followed by the exact signed wire preview. |
| Daemon outbound, “omits the mapped purpose when it is absent from the signed delivery” | Inspect the summary and signed wire preview for the absence of purpose. |
| Daemon outbound, “refuses a released wire that differs from the preview the owner approved” | Exercise the legacy daemon's wire-only format with its original digest and approval. |
| Daemon outbound, “renders a valid release using sign: gate.release only after its linked decision is durable” | Assert the composed preview in the published proposal. |

The “rejects a gate envelope used for a different proposal or conversation” test
now passes the gate summary to its fake signer so it still reaches the envelope
context check.

## Commands and results

All commands used Node 24.22.3 via `PATH=/opt/node24/bin:$PATH`.

| Command | Result |
| --- | --- |
| `pnpm exec vitest run --root packages/agent-executor --coverage.enabled=false test/projector.test.ts test/preview.test.ts` and `pnpm exec vitest run --root apps/agent-daemon test/outbound.test.ts` before implementation | 15 executor and 5 daemon regressions failed as listed above. |
| `pnpm exec tsc -p <project>/tsconfig.json` for agent-channels, agent-executor and agent-daemon | All three compiled. |
| `pnpm exec tsc -p <project>/tsconfig.test.json` for those projects and `pnpm exec tsc -p packages/agent-audit/demos/tsconfig.json` | All typechecks passed. |
| `pnpm exec vitest run --root packages/agent-executor --coverage --maxWorkers=4` with the four process-death cases filtered | 603 passed. Coverage reached 100% for statements, branches, functions and lines. The unfiltered attempt timed out in those four cases waiting for the child process to print its readiness marker. |
| `pnpm exec vitest run --root apps/agent-daemon --maxWorkers=4` | 307 passed, 32 listener cases skipped on `EPERM`, and 3 failures in packaged CLI output, the launchd Python subprocess and the production packaging subprocess. Filtering those 3 tests gave a clean run with 307 passed. |
| `pnpm exec vitest run --root packages/agent-channels --coverage.enabled=false --maxWorkers=4` with the 10 loopback origin cases filtered | 970 passed and 11 skipped, including one pre-existing skip. The unfiltered run hit `listen EPERM` in the 10 loopback cases. |
| `pnpm exec vitest run --root packages/agent-audit --coverage.enabled=false --maxWorkers=4` with the CSS, walkthrough and packaged binary subprocess checks filtered | 190 passed. The unfiltered audit attempt hit loopback and subprocess-output failures. |
| Direct `node … --help` invocations for the daemon CLI, packaged audit CLI and audit walkthrough | All three printed usage. |
| `pnpm exec biome check` on changed TypeScript files, `git diff --check`, `pnpm run check:agent-layers`, `pnpm run check:rdf-discipline` and `pnpm run check:app-duplication` | Passed. |

## Remaining verification and proposed tracker beads

- Run the loopback, process-death and packaging integrations in an environment
  that supports their listeners and child-process I/O.
- Update the executor's local skill examples to use the composed preview workflow.

The full workspace gate was omitted because it builds agent-reference and would
regenerate traces. The worktree is uncommitted.

## Review round 1

- The executor applies the shared channel text check inside `composeApprovalPreview`.
  Six Mastodon cases cover U+0085, U+202E and U+200B in both `to.actor` and `to.party`.
  The status preview parses cleanly in each case. Projection and send both refuse
  with `preview-mismatch` before transmission, and send records the tamper outcome.
- The daemon summary uses the routed actor as `recipient` and shows a different
  claimed party as `onBehalfOf`. It reads `contentDigests` from the compact JWS
  payload. Both READMEs identify `approvalRule` as unsigned, approval-digest-bound
  host metadata. The suite envelope schema still refuses top-level `content`, so
  the signed-content regression exercises the summarizer directly.
- Both READMEs require a new proposal ID and fresh approval to upgrade an old entry.
  The legacy `attempting` regression verifies refusal before provider lookup,
  preservation of the old transmission record, refusal after same-ID re-projection,
  and dispatch under a freshly approved proposal ID.
- The executor harness and daemon halt-sequence test use native carriage with signed
  fixtures and summaries based on the renderable message ID. The executor regressions
  cover a mismatched signed payload and a stale summary after the message ID changes.
  The account-binding fixture keeps the signed account independent of the outbox
  account, and the process-death fixture reads the signed payload for its preview.
  The daemon publication test expects the recipient actor and distinct claimed party.

The test-first executor run had 8 failures out of 40. All six Mastodon cases and
both native harness cases accepted the mismatched preview. The test-first daemon
run had 2 failures out of 20. The summary showed the claimed party as the recipient
and omitted or trusted stale content digests. The equal-actor-and-party and legacy
`attempting` cases passed on the baseline and pin existing behavior.

All commands used Node 24.22.3. No test skips were added. The full suites ran without
filters. The full workspace gate invokes the reference build, so verification used
the package-level commands below.

| Command | Result |
| --- | --- |
| `pnpm exec vitest run --root packages/agent-executor --coverage.enabled=false test/projector.test.ts test/preview.test.ts --maxWorkers=2` | 40 passed. |
| `pnpm exec vitest run --root apps/agent-daemon test/outbound.test.ts test/halt-sequences.test.ts --maxWorkers=2` | 21 passed. |
| `pnpm exec vitest run --root packages/agent-executor --coverage --maxWorkers=4` | 612 passed. Four process-death tests timed out waiting for child stdout. A standalone subprocess probe returned `EPERM` and empty stdout. |
| `pnpm exec vitest run --root apps/agent-daemon --maxWorkers=4` | 302 passed, 41 failed, 1 pre-existing sandbox skip. The 38 cloud/CSS failures were `listen EPERM`. Three CLI, packaging and launchd subprocess cases had empty output or `EPERM`. |
| `pnpm exec vitest run --root packages/agent-channels --coverage --maxWorkers=4` | 970 passed, 10 loopback cases failed with `listen EPERM`, and 1 pre-existing native Matrix skip. |
| `pnpm exec tsc -p <project>/tsconfig.json` and `pnpm exec tsc -p <project>/tsconfig.test.json` for channels, executor and daemon | Passed. |
| `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` in agent-reference | Passed. No trace changes. |
| Biome on changed TypeScript, `check:agent-layers`, `check:rdf-discipline`, `check:app-duplication`, `git diff --check` | Passed. |

The blocked listener and subprocess integrations still need verification outside
this sandbox. The changes are uncommitted.
