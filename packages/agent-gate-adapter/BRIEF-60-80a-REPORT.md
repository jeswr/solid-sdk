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

## Review round 2

Reviews: `reviews/60-80a-gpt-review-2.md` and `reviews/60-80a-claude-review-2.md`. Both
returned FAIL. Every medium and the low findings are addressed below; each behaviour change
has a test. The new and changed tests were first run against the round-1 sources
(`4e59cf94`), with only helper exports added so the test files load (`requestHash`,
`answerBinding`, `trackCheckpoint`, and a handle-shaped wrapper around the old
`approvalsDirectory`; no round-1 logic changed): 17 of 36 approval-flow tests and 8 of 13
approve-command tests failed. Six real-engine tests in `adapter.test.ts` also failed there,
but only because the fixture uses the new `approvalRequest` return shape. After the fixes,
61 of 61 pass.

### The model

- **The committed record.** `trackCheckpoint(store)` wraps the runtime's `StateStore` and
  remembers the ledger checkpoint that was actually persisted: the head loaded at start,
  then the head of each save that succeeded. The adapter reads evidence only from the
  ledger's physical prefix through that checkpoint, verified with `verifyLedgerAtHead`
  (later extensions with `verifyLedgerRange` from the last verified head). With no
  checkpoint, a checkpoint the ledger does not reach, or a prefix that does not verify,
  there is no committed record. Rows past the checkpoint make the record unsettled. In
  either case evidence is `unknown`; nothing falls back to the live head or scans the whole
  file.
- **One hold at a time.** A hold is the engine's `approval-requested` (or
  `configuration-approval-requested`) row for the digest. A proposal's link now saves the
  record position of its hold (`from`). Evidence is read only from rows after that
  position, up to the next hold of the same digest. A new hold without an answer ends the
  earlier one (`approval-not-pending`); an approved action that is held again follows the
  new hold.
- **Releases.** `go` after an answer requires a `message-out` row whose `approvalBinding`
  names the held digest (`intentDigest`) and that answer's approval id. A permit decision
  alone is no longer a release. The engine writes this binding on every release under an
  owner approval with a release binding (`agent.ts`, the `approvalBindingRecord` placed on
  `message-out`); the real-engine mortgage test still reaches `go`, so the binding is
  present there.
- **Issuances.** Each signed request now carries `issuance` (a fresh `urn:uuid:`),
  `issuedAt` and `occurrence` (the record position of the hold it presents). The answer's
  id is `urn:awp:gate-answer:<requestHash>:<uuid>`, where `requestHash` is the SHA-256 of
  the exact signed request. This is a valid IRI for the engine's `OwnerApproval.id`, so
  the principal's signature covers it and the engine's `approval` row records it; no engine
  change is needed. The adapter submits an answer only when that hash matches the request
  it presents for the current hold.

### Findings

| Finding | Status | Change and test |
| --- | --- | --- |
| Both, medium: evidence was not scoped to one hold, so an earlier approval of the same digest could settle a later hold | Fixed | Links save the hold's record position; evidence stops at the next hold of the digest; the `since = 0` and infinity fallbacks are gone. Tests: "an identical action held again and then dropped unanswered never reports go" (expects `stop/approval-not-pending`), "after a restart, an earlier approval of the same digest never settles a later hold", "a later hold of the same action supersedes an earlier unanswered one". |
| GPT, medium: a committed permit could produce `go` when the final release check refused | Fixed | `go` needs the `message-out` row with the matching approval binding. A permit without it gives the engine's reason on the live path and `not-authorised` from the record after a restart. Tests: "a permit followed by a final release check refusal never reports go" (expects `stop/approval-mismatch`, nothing sent), and the `not-authorised` case in "after a restart, waiting statuses are settled from the committed record by digest". |
| GPT, medium: reconciliation trusted uncommitted or unverifiable rows | Fixed | Committed record only, as above. An unsettled record gives `unknown/approval-outcome-unknown` and keeps the link, so the status settles once the engine saves. Tests: "rows appended before a failed state save are never evidence" (approval, permit and release rows appended, state save fails: `unknown`, nothing sent; after a checkpoint that covers them: `go`), and "a record that does not verify against the saved checkpoint is never read" (a checkpoint hash the record does not match, and a checkpoint past the record, both `unknown`; the real checkpoint gives `go`). |
| GPT, medium: a crash could discard a claimed answer or suppress one the engine never saw | Fixed | Claims left in the folder (`.<digest>.<uuid>.claimed`) are taken up again at the next poll, before the public answer. Markers under `<state>/answers/` are now `in-flight` (written before `submitApproval`) and `submitted` (after it returns). An `in-flight` answer is submitted again unless the committed record holds the engine's `approval` row with `proofDigest` equal to `digestOf` of its exact bytes. Tests: "a restart right after an answer was claimed submits it", "a restart right after the submission marker submits an answer the engine never saw", "a restart after the engine recorded a claimed answer settles it without resubmitting". |
| GPT, medium (with Claude L2): an older gate-signed request could be replayed for a new hold | Fixed | Answers are bound to the exact signed request, as above, and checked against the active issuance before submission. `list` prints `requestHash`; `approve --request-hash HASH` refuses if the request changed since it was listed. Tests: "an answer to an older signed request is refused after a re-hold with revised text", "approve with --request-hash signs only the request that was listed", and the binding check in "approve and deny sign an answer bound to the exact verified request, once". |
| GPT, medium: waiting statuses from earlier versions lost their link | Fixed | On load, a status with `result.requestId` and no link, or with a link and no hold position, is linked to the latest committed hold of that digest. Test: "statuses saved by earlier versions keep following their request after a restart" (both shapes). |
| GPT, low: duplicate suppression hashed the raw JWS text | Fixed | Answers are reduced to one canonical compact form (trimmed; three base64url segments, each the canonical encoding of its bytes) before hashing and submission; anything else is refused. Test: "an answer filed again in another encoding is still a duplicate" (trailing newline is a duplicate; a non-canonical segment is refused). |
| GPT, low: the directory handle leaked, and the swap test assumed `/proc` | Fixed | `approvalsDirectory` returns `{ path, pinned, close }`; both CLI paths close it in `finally`. The swap test runs only where handle I/O is available (`test.runIf`). Tests: "the folder handle lives until it is closed", the swap test. |
| Claude L3: the fallback path was not tied to the validated handle | Fixed | Without an open-handle path, the canonical path must have the device and inode of the opened folder, or the command refuses. `serve` prints a notice when it uses the fallback. Test: "without an open-handle path the canonical path must name the folder that was checked" (platform stubbed; a swapped canonical path is refused). |
| Claude L1: pinned gate key provenance; request `typ` | Fixed (owner check); key kept | `loadGateKey` requires a file owned by the current account and not writable by group or others. A gate-key JWS of another `typ` is refused by `verifyRequest` (test added; the engine's `verifyCompact` already enforced it). The actor key still signs requests, separated by `typ` (see round 1). Tests: "the pinned gate key must be a valid public key record" (modes 0664 and 0646, and another owner), "a gate-key JWS of another type is never a request". |
| Claude L4: wrong notice when the released step held the same digest again | Fixed | After submission, "did not accept" is reported only when the same hold is still pending. An approval followed by a new hold gives "the action was approved and held again; answer the new request", a new request (new occurrence and issuance) and `ask-principal`. Test: "an approved action that the engine holds again gets a new request and the right notice". |
| Claude L5: claims, stale answers and `answers/` were never retired | Fixed | Each poll removes claims for digests that are not pending, answers for digests that are neither pending nor awaited (with the notice "removed an answer for an action that is not waiting"), and answer markers for such digests. Pruning markers is safe because a replayed answer for a later hold is bound to an older request hash, and the engine keeps approvals single use. Tests: "leftover claims, stale answers and answer markers are retired", and the folder check in "malformed and symlinked approvals entries …". |
| GPT, low: ledger status versus engine recovery for legacy JSONL | Documented | The README now says that for legacy JSONL ledgers `status` is stricter than the engine (it reports an interleaved row as not recoverable where the engine can filter it). The status remains fail-safe. |

### Changed tests and fixtures

- The fake runtime in `approval-flow.test.ts` now keeps a sealed `MemoryLedger`, writes
  `approval-requested` rows when it parks an action, writes `message-out` rows with an
  approval binding on release, and saves a checkpoint the way the engine does.
- "a prompt-less hold is presented later …" now prompts for the same hold, because a second
  proposal that parks the same action supersedes the first hold (covered by its own test).
- The mortgage fixture wraps its state store with `trackCheckpoint` and supplies a
  deterministic issuance id and clock, so the recorded trace stays reproducible. The only
  change to `fixtures/mortgage-core.json` is the approval id, which now carries the request
  hash.

### Remaining limits and engine follow-ups

- An approved local effect (an `effect` continuation) produces no `message-out`, so the
  adapter would report it as `stop/not-authorised`. The installed mortgage operations hold
  only message releases. An engine follow-up could record a release row for effects.
- Configuration holds record no `approval` row when answered, so a proposal linked to one
  settles as `approval-not-pending`. Fail-closed; unchanged from round 1.
- If old ledger rows are pruned past a hold's position, its evidence is gone and the status
  settles as `approval-not-pending`. Fail-closed.
- After the committed prefix is verified once, later checks verify only the rows appended
  past the last verified head, as long as that head row and the first row are unchanged.
  This establishes what is committed. It is not a tamper check of rows already verified.
- Engine follow-up from round 1 still stands: refuse one pending approval by digest. Not
  filed; `packages/agent-reference` was not edited.

### Verification (round 2)

| Command | Result |
| --- | --- |
| `vitest run --root packages/agent-gate-adapter --maxWorkers=2` against round-1 `src/` plus helper exports | approval-flow: 17 of 36 failed; approve command: 8 of 13 failed; adapter: 6 of 11 failed (fixture API shape only) |
| `pnpm -w exec vitest run --root packages/agent-gate-adapter --maxWorkers=2` | 4 files, 61 tests passed |
| `pnpm -w exec tsc -p packages/agent-gate-adapter/tsconfig.json --noEmit` | Passed |
| `pnpm -w exec tsc -p packages/agent-gate-adapter/tsconfig.build.json` | Passed |
| `pnpm -w exec biome check packages/agent-gate-adapter` | Passed, no diagnostics |

## Review round 3

Review: `reviews/60-80a-gpt-review-3.md` (FAIL, five mediums). As directed, each fix takes
the simplest fail-closed route: anything uncertain ends as deferred, `unknown` or `stop`,
never `go`, and no uncertain answer is deleted. Against the round-2 sources (`63b2b844`,
with only a `recordMirror` helper export added so the files load), 8 of the 70 tests fail;
the two release-fixture tests pass there (they are coverage tests) and fail under the
mutations below. After the fixes, 70 of 70 pass.

| Finding | Status | Change and test |
| --- | --- | --- |
| 1. A failed save after a same-digest re-hold let an old answer release the replacement | Fixed | A hold position is read only from a settled record (no rows past the saved checkpoint). While unsettled, nothing is published and no answer is claimed or submitted; answers wait. Test: "after a same-digest re-hold whose save failed, an answer to the old request waits" (nothing submitted or published, answer kept; after an engine restart at the old checkpoint the answer applies). |
| 2. The marker declared completion after a submission exception or failed save | Fixed | `submitted` is written and the claim removed only when the engine returned with its state saved (a definitive refusal or a settled record), or when the saved record holds the answer's approval row. A throw or an unsettled record keeps the claim and the `in-flight` marker, sets waiting statuses to `unknown`, and retries at a later poll. The sweep removes an `in-flight` claim only once the record holds it, and removes nothing while the record is unsettled. Tests: "a submission that throws keeps the answer and submits it again"; "rows appended before a failed state save are never evidence, and the answer is kept"; "after a failed state save and a restart at the old checkpoint, the answer is submitted again" (the engine restarts from its saved state, rows past the checkpoint dropped). "a restart after the engine recorded a claimed answer …" now fails if `recorded(jws)` is removed (mutation run). |
| 3. The prefix cache accepted newly read rows on top of a cached anchor | Fixed | The incremental path is gone. Whenever the checkpoint or ledger shape changes, the whole prefix is verified again, and the evidence used is a copy of the rows that verified. Test: "a changed interior row is never evidence when the checkpoint advances" (a permit row rewritten as a release row, then the head advances: `unknown`, never `go`). |
| 4. Ambiguous recovery could credit a later release to an earlier proposal | Fixed | Legacy statuses migrate only when the record has exactly one hold of the digest; otherwise `unknown` with a startup notice. Restart attribution uses the one hold after the operation's starting checkpoint (`heldFrom`). A later hold is followed only on the live path when the engine's step reports `pendingApproval` for that digest and no refusal was recorded; from the record alone the proposal stops (`not-authorised` or the recorded reason). Tests: "an earlier version's status is not migrated when its digest was held twice", "a later hold of the same digest is never followed from the record alone". |
| 5. With a record mirror, `message-out` can precede a refused outbox release | Guarded; engine bead proposed | The adapter refuses to start when the runtime was created with `gates.recordMirror` (`serve` never sets one). The engine has no accessor, so the check reads the runtime's creation options; a real-engine test pins that field. Tests: "the adapter refuses a runtime with a record mirror", "the record mirror check reads the real runtime's gate options". README documents it. Proposed bead: **"agent-reference: record message-out only after the record mirror check and outbox insert, so a committed release row implies outbox publication"**. |
| Missing release-fixture tests | Added | "a release row with another approval id or another digest is never a release" (live path and after restart). Removing either the approval-id check or the digest check makes it fail (mutation runs). |

Remaining limits:

- If the engine's ledger append itself fails while parking (the pending entry is replaced
  in memory but no row is written), the record stays settled and the old request remains
  valid for the same action digest. This is an engine consistency gap; the adapter cannot
  observe it. Possible bead: "agent-reference: park() must not replace a pending entry
  before its approval-requested row is recorded".
- An `in-flight` answer whose action has left the engine without the record holding it is
  kept indefinitely (never deleted while uncertain).
- The mirror check depends on the engine's private `options` field. Proposed bead:
  "agent-reference: expose whether a runtime has a record mirror".

| Command | Result |
| --- | --- |
| `vitest run --root packages/agent-gate-adapter --maxWorkers=2` against round-2 `src/` plus helper export | 8 failed, 62 passed |
| `pnpm -w exec vitest run --root packages/agent-gate-adapter --maxWorkers=2` | 4 files, 70 tests passed |
| `pnpm -w exec tsc -p packages/agent-gate-adapter/tsconfig.json --noEmit` | Passed |
| `pnpm -w exec tsc -p packages/agent-gate-adapter/tsconfig.build.json` | Passed |
| `pnpm -w exec biome check packages/agent-gate-adapter` | Passed, no diagnostics |

## Review round 4

Review: `reviews/60-80a-gpt-review-4.md`. All five round-3 items are resolved; one was
partly resolved and two new liveness findings need engine work.

| Finding | Status | Change |
| --- | --- | --- |
| Item 2 (partly): the sweep could delete the signed request and prompt of a retained answer | Fixed | The sweep now checks the record first and removes nothing while it is unsettled, and it keeps any request, presented copy and prompt that a claimed answer still names. Test: "a request named by a retained answer survives until a restart restores its hold" (fails against `77b12567`). |
| New A: a retained answer stalls after a restart until some other operation writes | Documented; engine bead | The runtime recovers the crash tail only inside its first ledger write (`ensureRecordWritable`). The only public call that reaches it without other effects would be one that writes, such as installing a handler, so the adapter does not trigger it. Bead: **"agent-reference: recover the uncommitted ledger tail when AgentRuntime.create loads a file ledger (or expose a public recoverRecord()), not at the first write"**. |
| New B: a genuine live re-hold stops its proposal | Documented; engine bead | `resumeApproved` returns only the messages from `continueStart`, not `pendingApproval`, so the adapter keeps its fail-closed `stop`. Bead: **"agent-reference: resumeApproved must return pendingApproval when continueStart parks the approved action again"**. |

| Command | Result |
| --- | --- |
| `pnpm -w exec vitest run --root packages/agent-gate-adapter --maxWorkers=2` | 4 files, 71 tests passed |
| `pnpm -w exec tsc -p packages/agent-gate-adapter/tsconfig.json --noEmit` | Passed |
| `pnpm -w exec biome check packages/agent-gate-adapter` | Passed, no diagnostics |
