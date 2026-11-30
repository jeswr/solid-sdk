<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80a) -->

# Brief 60-80a report: gate adapter hardening (sst-ans.70)

Scope: `packages/agent-gate-adapter` only. No engine change was needed or made. Each gap was
confirmed on this checkout (base `3ea647f7`) by running the new tests against the original
sources. 17 of them failed there; the reasons are listed per item below. All tests pass after
the change.

## 1. `ledgerStatus` counted rows past the saved checkpoint

**Gap.** `src/setup.ts` verified the whole file chain and then reported `ledger.ok` from a
prefix check. Two gaps followed. A chain-consistent tail after the saved `ledgerAuditHead`
was invisible: `ok`, exit 0. A ledger with rows and no saved head also came out `ok`. The
engine trusts a `FileLedger` only when its head equals the saved checkpoint
(`runtime/agent.ts`, the `ledgerAuditTrusted` computation). When it next writes, it drops the
tail (`FileLedger.recoverUncommittedSuffix`), and only if a saved head exists
(`ensureRecordWritable`).

**Change.** `ledgerStatus` verifies only the rows up to the saved head and returns
`{ ok, head, ledgerHead, ledger, uncommitted? }`. `uncommitted` gives
`{ rows, fromSeq, toSeq, recoverable }`. It is never counted as recorded, and it makes `ok`
false. `recoverable` follows the engine's rule: a saved head exists and the prefix verifies.
`answerable-adapter status` now exits 1 when `ok` is false.

**Test** (`test/setup.test.ts`, failed before). After a second recorded refusal, the test
rolls back `state.nq` to simulate a crash between the append and the state save. Status
then reports `ok: false` with the exact tail range and `recoverable: true`. A reloaded
engine's `recordHead()` equals the saved head, so the engine agrees that the tail is not
recorded. With the state file removed, every row is uncommitted and `recoverable: false`.
The existing check that a garbage row throws is kept.

## 2. Prompts were paired through a mutable variable

**Gap.** `approvalPrompts` stored the next principal prompt under the digest of the last
outbound `ask-principal` decision. The inbound trust-hold prompt (`runtime/agent.ts`,
`source-unknown`, partly peer-chosen text, with its own `actionDigest`) could become the text
of an outbound approval.

**Change.** A prompt is stored only under the `actionDigest` that its own
`principal`/`ask-principal` event carries (`sha-256:` form, agent chat, first prompt per
digest per cycle). Decision events never bind text. A prompt with no digest is ignored. The
adapter publishes a request only for a pending approval whose digest has such a prompt. It
keeps its own private copy of each presented request (`<state>/presented/<digest>`), and it
submits an answer only for a request that it presented.

**Tests** (`test/approval-flow.test.ts`, all failed before). The sink-level test replays the
review's sequence: a decision for D1 with no chat, then a trust question for another digest,
then a prompt with no digest. D1 gets no prompt. In the adapter-level test, the trust question
is never written to the approvals folder, the proposal is `stop/approval-prompt-missing`, and
an answer filed for D1 is never submitted. A second test shows that an unbound prompt right
after the held decision is ignored.

## 3. One prompt-less pending approval wedged every approval

**Gap.** `publishApprovals` threw on every `status`, poll and proposal once any pending
approval lacked a prompt.

**Change.** That item alone fails closed. No request is published, no answer is ever consumed
for it, and the proposal's status is `stop` with reason `approval-prompt-missing`. Publishing
is now per item and never throws. A failure to write one request is a notice, not an abort.

**Test** (failed before). A prompt-less D1 and a prompted D2 are pending together. D2 is
asked, answered and released. D1 stays `approval-prompt-missing` across `status` calls.

**Limit (engine).** The engine has no public call to refuse or expire a single pending
approval without a principal-signed answer (`cancelApprovals` is the whole-agent stop). The
engine therefore keeps holding a prompt-less action, and the adapter only refuses to present
or answer it. Recommended engine follow-up: a host call that refuses one pending approval by
digest with a recorded reason, which the adapter would call here.

## 4. Status after a release was wrong or lost

**Gaps confirmed.**
- A release whose request file was removed was silently not dispatched. `released` was looked
  up by request file presence.
- An answer file removed during submission made `removeAnswer` throw `ENOENT` after the engine
  had consumed the approval, so nothing was dispatched or saved.
- An exception after dispatch in `propose` saved `stop/adapter-error` although messages had
  gone out.
- A status waiting on a request that the engine no longer held (expired, closed, stopped, or
  an answer consumed just before a crash) stayed `ask-principal` forever.
- Found while testing: a consumed deny answer, after which the engine sends the peer a
  `refuse` message, was reported as `go`.

**Change.** The released item is identified by the digest that was submitted. Removing the
request and answer files tolerates `ENOENT` (`removeOptional` in `src/files.ts`; it unlinks the
entry and never follows a symlink). Before dispatch, the adapter saves an interim status
(`go`, `delivery: unresolved`), so a crash cannot lose the release. It saves the final status
after dispatch. A `consuming/<digest>` marker is written before submission. On the next poll
or restart, a waiting status whose request is no longer pending becomes `stop/interrupted` if
the marker exists and `stop/approval-not-pending` otherwise. The awaiting index is rebuilt
from disk at construction. `propose` never reports released messages as stopped. If anything
fails after dispatch, the status is `go` with `delivery: unresolved`. The receipt omits `head`
only if the record head cannot be read. A consumed deny ends as `stop/approval-denied`; the
engine's refusal notice is still dispatched. A removed request is restored from the private
copy while its action is pending.

**Tests.** In `test/approval-flow.test.ts`, these failed before: request removed during
submission; answer removed during submission; request restored; submission that fails after
consumption (`interrupted`); restart with a consumption marker (`interrupted`) and with a
vanished request (`approval-not-pending`). These pass on both versions and pin the
behaviour: statuses across two restarts, before and after release; deny with a refusal
notice; a refused (forged) answer removed while the request keeps waiting. In
`test/adapter.test.ts`, the real-engine deny test failed before (`go`). It now pins
`approval-denied`, the gate's `approval-denied` stop event, and the fact that only the
engine's `refuse` message reached the peer.

## 5. One malformed or symlinked folder entry made listing and polling throw

**Change.** `listRequests` returns `{ requests, skipped }`. Symlinked, oversized, malformed
(including `null` or a bad `payment`), directory and misnamed entries are skipped with a
reason, and misnamed names are escaped. `answerable-approve list` prints valid requests and
reports skipped entries on stderr. `inspectRequest` classifies an entry without throwing.
Polling skips an unreadable answer entry and reports it. A request entry at a pending digest
that does not match the adapter's own request (symlink, malformed, different content) is
unlinked and replaced, and reported. Reads still use `O_NOFOLLOW|O_NONBLOCK` and size caps,
and paths are built only from regex-checked digests, so nothing outside the folder is read.
`pollApprovals()` returns the notices, and `serve` prints each new one to stderr once.

**Tests** (failed before with `ELOOP`): listing with eight kinds of bad entries; the `list`
command; polling with a symlinked answer, a symlinked request, a malformed request, a
control-character file name and a directory named like an answer. The file outside the
folder is unchanged, and the valid approval is still released.

## 6. Vacuous stop assertion in the injected-fee test

**Gap.** The fixture's fee operation always returned `refused("not-authorised")`, so
`outcome: "stop"` held whatever the gate did.

**Change.** The operation now reports what the engine did. A concluded task is `accepted`.
Otherwise it returns the reason of the engine's non-permit decision. The test reads the
outbound gate's own stop decision for the payment target (`gateStopReason()`) and requires
the result to be exactly `{ outcome: "stop", reason: <that reason> }`. If the gate released,
held or never evaluated the payment, the reason is missing or different and the test fails.
`paymentCalls() === 0` and `gateStopped()` are kept. This test passed before and after:
it is non-vacuous now, and the gate does stop the fee.

## 7. Missing tests (added)

- Approve CLI (`test/approve-cli.test.ts`): `list` escaping and skipped-entry reporting;
  `approve` and `deny` payloads (exact digest, actor, issuer, conversation, decision,
  payment binding, five-minute lifetime, signing kid); an answered request cannot be
  answered again or overwritten (`EEXIST`). Refusals tested: missing key, unknown id,
  traversal id, bad command, extra or missing positionals, `list` with an id, a key file
  readable by others, a malformed request, and an open folder. The `bin/approve.mjs` tests
  cover `--help` (exit 0) and errors (exit 1, message on stderr).
- Folder permission check: missing value; modes `0700` and `2770` accepted; `0755`, `0701`,
  `0772` and `0704` refused; symlinked directory, plain file and absent path refused.
- Replay of an answered approval (real engine): re-filing the consumed answer changes
  nothing and sends nothing.
- Deny (real engine and fake engine): see item 4.
- Wrong digest. Real engine: an answer signed for one pending application and filed under a
  second releases neither; the misfiled answer is removed, and the second is released by its
  own answer. Before the change, the engine looked up the answer's own digest and released
  the first application. Fake engine: the misfiled answer is removed and never submitted,
  with a notice.
- Oversized MCP lines: a request of exactly 64 KiB is served, and a line one byte over, split
  across chunks without a newline, ends the session before parsing.
- Appended ledger tail: see item 1.

## Verification

| Command | Result |
| --- | --- |
| `pnpm -w exec vitest run --root packages/agent-gate-adapter --maxWorkers=2` on the original `src/` (new tests, old sources) | 17 failed, 15 passed |
| `pnpm -w exec vitest run --root packages/agent-gate-adapter --maxWorkers=2` | 4 files, 33 tests passed |
| `pnpm -w exec tsc -p packages/agent-gate-adapter/tsconfig.json --noEmit` | Passed |
| `pnpm -w exec tsc -p packages/agent-gate-adapter/tsconfig.build.json` | Passed |
| `pnpm -w exec biome check packages/agent-gate-adapter` | Passed, no diagnostics |

The recorded trace fixture `test/fixtures/mortgage-core.json` is unchanged, and the trace
comparison still passes. Prompt binding does not alter gate events.

## Remaining limits and recommended follow-ups

- Engine API to refuse or expire one pending approval by digest (item 3).
- Request text in a group-writable folder could be swapped (fixed in review round 1:
  requests are now gate-signed and verified by the approve command; see below).
- `interrupted` after a consumed answer means that the release may have been recorded but
  not sent. Delivery is not retried (unchanged; see Brief 60-15's remaining work).
- The review's `carriage.ts` relative-import finding is already resolved on this checkout.
  It imports `@jeswr/guarded-fetch/node`, which is declared in `package.json`.

## Review round 1

Reviews: `reviews/60-80a-gpt-review-1.md` and `reviews/60-80a-claude-review-1.md`. Both
returned FAIL. Each fix below has a test. The new and changed tests were first run
against the round-1 sources (`71c7c184`): 20 of 42 failed. After the fixes, 43 of 43 pass
(one more test was added afterwards).

| Finding | Status | Change and test |
| --- | --- | --- |
| GPT high: the approve command trusted replaceable request text | Fixed | See "Signed requests" below. Tests: `approve-cli.test.ts`, "a replaced or unsigned request is never displayed or answered", covering replaced text with the genuine fields, a request signed by another key, and a swapped payload with the original signature. Also "listing shows only gate-signed requests …", "the pinned gate key must be a valid public key record", and `approval-flow.test.ts` "requests are signed by the gate …". |
| GPT medium and Claude medium: a proposal was attributed to any presented request in its conversation | Fixed | Each proposal is bound to the digest its own step held: `step.pendingApproval` first, then pending-after minus pending-before. After a release, the same rule applies to what the released step held. Waiting statuses are linked by digest (`link`), and only proposals linked to a digest are updated when it is answered. Tests: "each proposal is bound to the action its own step held, even in one conversation" (three proposals, one conversation), and "a prompt-less hold is presented later …". |
| GPT medium and Claude medium: answer cleanup could drop answers, strand releases, resubmit every tick, or wedge polling | Fixed | Answers are claimed atomically (renamed to a private `.<digest>.<uuid>.claimed` name in the folder) before being read. The answer's SHA-256 is recorded under `<state>/answers/` before submission, so the same answer is never submitted twice. The outcome is saved before any folder cleanup. Every removal is best-effort per entry and reports a notice. An unreadable answer entry is claimed and removed, so the principal's CLI is not blocked. Tests: "cleanup failures are reported per entry and never lose a release" (both entries turned into non-empty directories during submission; the second approval still proceeds), "an answer is claimed before reading …", "an answer is never submitted twice …", "malformed and symlinked approvals entries are handled …". |
| Sticky folder advice (3770) | Resolved: do not use a sticky folder | Claiming and cleanup need rename and unlink rights over the principal's answer files. The README now says not to set the sticky bit and explains why that is safe: requests are gate-signed, answers are principal-signed, and each side checks the other's signature. |
| GPT medium: restart could leave a proposal stopped, or misreport a release | Fixed | Before running an operation, `propose` saves `unknown/interrupted` together with the pending-before set. After the step, it saves the proposal-to-action link before publishing anything. On restart, a status that still carries the pending-before set is attributed to what its step held. A waiting status whose request left the engine is settled from the committed ledger, by digest. A permit decision after the owner approval gives `go`. An approval with `decision: deny` gives `approval-denied`. A non-permit decision gives the gate's reason. No approval record gives `approval-not-pending`. Anything else gives `unknown/approval-outcome-unknown`. The consumption markers were removed. Tests: "a restart after the engine held an action but before the status was saved", and "after a restart, waiting statuses are settled from the committed record by digest" (four cases). |
| GPT medium: a refusal after an approve answer reported `go` | Fixed | After consumption, `go` requires an `authorisation-decision` record with `outcome: permit` for the exact digest, recorded after the owner approval in this submission. Refusal messages are still dispatched. Test: "an approve answer that the engine then refuses never reports go". I confirmed the evidence on the real engine with a probe: a permit `authorisation-decision` for the held digest follows the `approval` record. |
| GPT medium and Claude low: approval I/O could escape the validated folder | Fixed on Linux, documented elsewhere | `approvalsDirectory` opens the folder with `O_DIRECTORY\|O_NOFOLLOW`, checks the mode on the open handle, and returns `/proc/self/fd/N`. All later I/O resolves through that handle, which works as an openat-style directory handle. Where `/proc` is unavailable, it returns the canonical path, and the README says that this case is not protected. Test: "a validated folder keeps naming the same directory when it or a parent is swapped". |
| GPT medium and Claude low: ledger status could accept a prefix the engine rejects, and `recoverable` could be wrong | Fixed | The new pure function `assessLedger` verifies the physical prefix through the saved-checkpoint row. `recoverable` requires a saved head, a verified prefix and every tail row past the checkpoint, which matches `recoverUncommittedSuffix`'s interleave refusal. Test: `setup.test.ts` physically moves a tail block in front of the checkpoint and expects `ledger.ok: false` and `recoverable: false`; restoring the file gives `recoverable: true` again. |
| GPT low: the MCP limit test did not prove the limit applies before a newline | Fixed | The excess byte now arrives in two chunks with no newline. The test asserts rejection while the input is still open. |
| Claude low: stale presented copies were never retired | Fixed | `reconcile` retires the request, the presented copy and the prompt file of every digest that is neither pending nor awaited. A re-held action with a new prompt or a changed payment binding is signed anew. Tests: "a re-held action gets a fresh request, never a stale copy", plus the retirement checks in the restart test. |
| Claude low: an unreadable answer blocked the principal | Fixed | See the answer cleanup row. |
| Claude low: notices were de-duplicated forever | Fixed | `serve` prints a notice when it first appears, and again whenever it recurs after a poll without it. |
| Claude low: README overstated the guarantees | Fixed | The README now states exactly what the handle protects and on which systems, and that refused or unusable answers are removed with a notice. |
| Claude low: `approval-prompt-missing` is a stop the engine does not share | Mitigated; needs an engine follow-up | The status stays linked to the digest. If the gate later prompts for the same held action, the status follows to `ask-principal` and then to the release outcome (test above). The engine still keeps holding an action that never gets a prompt. Recommended tracker bead: an `AgentRuntime` host call that refuses one pending approval by digest with a recorded reason. The adapter would call it for `approval-prompt-missing`. I did not file the bead and did not edit `packages/agent-reference`. |

### Signed requests

The coordinator suggested a design, and I implemented it as suggested:

- `init` writes the principal's pinned copy of the gate's public key to
  `$OWNER/<name>/gate.public.json`, next to the principal key.
- The adapter signs each presented request (id/digest, actor, issuer, conversation, prompt
  text and the full payment binding) as a compact JWS with `typ`
  `awp-gate-approval-request+jws`, using the gate key.
- `answerable-approve` requires `--gate-key`. It checks the record's thumbprint and rejects
  private JWKs. It verifies each request with the engine's `verifyCompact` (pinned key only,
  fixed `typ` and algorithm, bounded JSON) before displaying or signing it.

The signing key is the gate's actor key, kept domain-separated by the dedicated `typ`. The
engine's statement verifiers check `typ`, so a request signature cannot pass as a protocol
message, and the reverse also holds. This keeps provisioning unchanged and needs no
second private key on disk. A dedicated request key would add key management without
adding a guarantee.

### Remaining limits

- The `answers/` digest records are never pruned. Each is one small file per submitted
  answer.
- Outside Linux, the folder is pinned only by its canonical path (documented).
- A release after a restart is reported as `go` with `messages: []` and
  `delivery: unresolved`, because the adapter cannot know whether the engine's messages
  left. Delivery is still not retried.
- Engine follow-up: refuse a single pending approval by digest (above).

### Verification (round 1)

| Command | Result |
| --- | --- |
| `pnpm -w exec vitest run --root packages/agent-gate-adapter --maxWorkers=2` against round-1 `src/` (rebuilt) with the new tests | 20 failed, 22 passed |
| `pnpm -w exec vitest run --root packages/agent-gate-adapter --maxWorkers=2` | 4 files, 43 tests passed |
| `pnpm -w exec tsc -p packages/agent-gate-adapter/tsconfig.json --noEmit` | Passed |
| `pnpm -w exec tsc -p packages/agent-gate-adapter/tsconfig.build.json` | Passed |
| `pnpm -w exec biome check packages/agent-gate-adapter` | Passed, no diagnostics |
