<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80f) -->

# Brief 60-80f report: daemon prose replies and approved memory writes

Package: `apps/agent-daemon`. Bead: sst-ans.31 (CORE-OUT-1, UNS-1, UNS-13a). Base: lane 60-80b's
branch (PR #740) at 9cfd4363. The engine (`packages/agent-reference`) was not changed, and no
traces were regenerated.

## Summary

| Item | Status |
| --- | --- |
| 1. Free-text reply through the outbound gate | Daemon half done and tested. Two blockers remain outside the daemon, so in practice a real prose reply still stops: an engine rule (see "Engine change needed") and the suite message schema used by the shipped send bindings (see "Follow-ups"). |
| 2. Signed owner approval for staged `remember` proposals | Done. |

## 1. Free-text reply

### Gap, as confirmed

`OutboundMapping` could return only a structured `OutboundPlan`. A draft with no mapping was
refused with `unsupported-operation`. On the baseline, all 19 new tests in
`test/prose-reply.test.ts` fail; the release returns `unsupported-operation`. Even with a mapping,
three more parts were missing:

- the daemon never kept the reference admission digest that a `ReplyPlan` must name;
- `render()` and `verifyOwn` validate with the strict suite schema (`validateMessage`), which
  refuses a payload carrying `content` and `authorship`;
- `summarizeGateDecision` stripped `content` but not `authorship`, so a signed prose payload
  could not be summarized.

### Change

- **The explicit operation.** `OutboundMapping.reply?(proposal)` returns
  `{ inReplyTo, text, action, recipient? }`. Only a draft that `plan` does not map can become a
  prose reply. A draft both return is refused with `unsupported-operation`. The gate builds the
  reference `ReplyPlan` itself (`outbound.ts`, `replyPlan`):
  - The recipient is the conversation's peer party, and that peer's actor must still be pinned
    in the gate's trust store (`rt.isPinnedActor`). A host-supplied `recipient` must match it.
    Otherwise the result is `not-authorised`.
  - The digest comes from the gate's own admitted verdict for `inReplyTo` in the same
    conversation. Otherwise the result is `protocol-violation`.
  - Empty text or a non-string field is `malformed`. Text over 32,768 UTF-8
    bytes is `bounds-exceeded`. Both are refused before the runtime is called, and no receipt
    is written.
  - The intent is the draft's operation, target and purpose, the host's reference action, and
    `{ inReplyTo, contentDigest: digestContent(text) }`.

  The plan then goes through `rt.sendMessage(..., { compactJws: true })`, with the same
  `checking` receipt, attempt record, ledger decision, mandate pin and replay as any other release.
- **Admission digest.** `gate.ts` records the runtime's `StepResult.messageDigest` in the admitted
  verdict file (`messageDigest`, optional so older verdicts still parse). It is not exposed in
  the `GateVerdict` that the models see. On every open, an in-memory index from message ID to
  `{ digest, conversation }` is rebuilt from confirmed verdicts, and each new admission updates
  it.
- **Prose payload check.** `releasedMessage` (used by `render` and `verifyOwn`) validates the rest
  of the envelope with `validateMessage`. It then requires exactly:
  - kind `deliver`, with `inReplyTo` set;
  - one `text/plain` part whose digest is `digestContent(bytes)` and that fits the bound;
  - `body.output` equal to `{ reply: <part id> }`;
  - `authorship` equal to `{ method: "model-output", onBehalfOf: from.onBehalfOf }`.

  Any other content or authorship is `unsupported-term`. The renderable message is the exact
  signed payload, so a binding that can carry content parts compares all of it.
- **One approval covering the exact text.** The gate summary for a prose reply adds `inReplyTo`
  and the exact signed `text` (still read only from the JWS payload). The executor approval binds
  the preview and the compact JWS (`proposalApprovalTerms`), so the owner's single approval shows
  and covers the exact bytes, whatever the carriage. A changed draft for the same proposal is
  `proposal-conflict`. A second proposal answering the same request is refused by the runtime
  (`protocol-violation`). An entry whose signed bytes changed after approval is refused by the
  executor. Correction (review round 1): as first written, the approval was required only when
  the executor mandate's decision for the action was `confirm-required`; the executor now
  requires it for every model-authored payload. See "Review round 1".

### Tests (`test/prose-reply.test.ts`, 19; all fail on the baseline sources)

- Released only after approval:
  - one signed `deliver` with `inReplyTo`, `authorship` and the text part;
  - the summary and preview carry the exact text, never the model's preview;
  - `awaiting-approval` before approval, `sent` after it, then `duplicate`;
  - the peer runtime accepts the bytes;
  - a retry replays the sealed release;
  - the shipped direct binding refuses the prose payload (it fails closed).
- Changed text after approval: `proposal-conflict`; a second reply `protocol-violation`; altered
  bytes are refused by the executor; nothing is sent and no send token is requested.
- Recipient not pinned: a host recipient other than the peer party, and a peer unpinned from
  the gate trust store, are both `not-authorised`, with no receipt.
- Oversized and empty:
  - over the operation's `maxBytes` (257): the runtime refuses with `bounds-exceeded` and the
    receipt is refused;
  - over 32,768 bytes, or empty: the gate refuses (`bounds-exceeded`, `malformed`) with no
    receipt.
- Not admitted: an `inReplyTo` the gate never admitted is `protocol-violation`.
- Restart: an admission recorded before reopening can still be answered.
- The gate mandate needs action-level approval: `approval-required`, refused receipt.
- Both mappings claim a draft: `unsupported-operation`.
- Default context (no state edit): `context-not-clear`. This pins the engine limit below.
- Seven forged prose payloads (digest mismatch, output naming another part, human authorship,
  authorship for another party, a second part, a non-text part, no `inReplyTo`): the summary
  refuses all of them.
- Mutation checks: removing the pin check, the recipient check, the gate byte bound, the
  admission-conversation check or the ambiguity refusal each fails its named test.

The end-to-end tests make the task context clear the way the reference engine's own prose
tests do (`permitContext`): they give the peer's request item terms that permit distributing it
to the peer. Without that edit, every reply stops (next section).

### Engine change needed

The reference gate's free-text rule (UNS-9a, `src/gates/outbound.ts`, the context loop after
`freeMessageStrings`) holds every context item to two conditions:

- the item's claim type must be "needed" for the purpose (the content profile can declare
  `message:invoke`, as the test does);
- the item's terms must permit `distribute` to the recipient.

The peer's own request enters the task context as a `kind: "message"` item with no terms
(`agent.ts`, the `gateMemory.enter` for `message:${msg.kind}`). `evaluateItemTerms` fails `distribute`
on default terms ("permit this interaction only"). So any prose reply to that request finds
the context unclear:

- it stops, when the mandate's `withApproval` does not permit the action;
- otherwise it asks the principal, which the daemon records as a refusal (`ask-principal`),
  because it has no path for an engine-level ask.

The engine also refuses a prose reply under a mandate decision that needs approval
(sst-ans.116). That is consistent with the daemon, whose gate mandate must permit autonomously
while the executor holds the owner's approval.

The narrowest change that serves the daemon: in that loop, treat as clear (both needed and
terms-allow) a `message` item that has no terms and is the request being answered. Concretely,
`item.id === message.inReplyTo`, the item's source is the conversation peer, its subject is
`intent.recipient`, and the message is an authored-text reply (`authoredText`). Answering a party
about its own request in the same interaction is not onward sharing. All other items keep the
current rule.

This is a normative reading of the default terms, so it needs the maintainer (`needs:jesse`). The
alternative is an explicit engine option under which an explicit compact host release whose
owner approval binds the exact JWS satisfies the context ask (the design note's "one ask").
That would need a host contract that the downstream approval is mandatory.

## 2. Approved memory writes

### Gap, as confirmed

Nothing in the daemon called `approveRemember`. The only `queueApproval` was the test fake
(`createMemoryApprovalQueue`), so staged proposals were neither kept durably nor connected to
owner approvals. Both new test files failed on the baseline: `remember.test.ts` could not import
`src/remember.ts`, and the daemon test saw `settle` called 0 times.

### Change

`src/remember.ts`, `createRememberApprovals({ directory, ownerWebId, approvals, memory })`:

- **`queueApproval`** (for `createAgentMemory`) is a durable, idempotent upsert. It writes one
  0600 file per proposal (`remember-<sha256(id)>.json`) holding `{ proposal, target,
  termsDigest }`, using the daemon's atomic fsynced `writePrivate`. A requeue under a different
  target or digest throws. Records are schema-checked, and a record stored under another
  proposal's name fails closed.
- **`approvals`** is the executor's verifying `ApprovalStore` contract (owner WebID
  assertionMethod proofs via `verifyApproval`), extended to return each approval's signed
  `document`. No new dependency: `@jeswr/agent-mandate` stays a dev dependency, and the types
  come from `@jeswr/agent-executor`.
- **`settle`** handles each pending proposal in turn:
  1. It asks the store for approvals of the recorded terms digest. It then checks `approves`,
     `termsDigest` and `expires > now` again itself; a store result for other terms is never
     paired with the proposal.
  2. Before writing, it records the decision (a `settling` record with the approval ID and
     document digest). A verified denial wins and is final.
  3. It calls `approveRemember`, which verifies the signed document again against the staged
     TriG bytes and destination, validates SHACL and promotes the resource.
- **Replay.** An approval ID or document digest consumed by any settlement is never used for
  another proposal (`approval-replayed`). A proposal interrupted after it consumed an approval
  can finish only with that approval. A document memory refused is recorded on the pending record
  and never offered to that proposal again.
- **Daemon.** `DaemonOptions.remember?: { settle() }` runs on every maintenance pass (startup and
  every 30 seconds), after authority reconciliation, under the process lease. It is skipped while
  `executor.status()` is `stopped`. A local-state failure fails the pass and fences execution.

### Tests (`test/remember.test.ts` 13, plus 1 in `test/daemon.test.ts`)

These use the real `@jeswr/agent-memory`, real P-256 approvals, real `verifyApproval` and the
memory package's synthetic SHACL fixture.

- A signed approval writes exactly the staged TriG to its target, with evidence. It is then
  recallable, and settling again calls memory no further.
- Writes nothing:
  - a different digest, another proposal, an expired approval;
  - a foreign signer;
  - a store returning an unsigned document (memory refuses it), or results for another digest,
    proposal or expiry;
  - a consumed approval replayed for a new proposal;
  - a verified denial;
  - an unavailable store;
  - tampered local state.
- Restart: a reopened instance lists the pending proposal and settles it. A memory failure
  after the approval was consumed finishes on restart with the same approval only, even when a
  second approval exists.
- A requeue under different terms is refused.
- Daemon: `settle` runs while the lease is held, not while stopped, and its failure rejects the
  pass with no outbox run and with the lease released.
- Mutation checks: removing the store-result cross-check or the consumed-approval check each
  fails its named test.

## Verification

All commands used `PATH=/opt/node24/bin:$PATH` and `NODE_OPTIONS=--max-old-space-size=3072`.

| Command | Result |
| --- | --- |
| New tests against the baseline sources (`outbound.ts` and `gate.ts` from 9cfd4363) | `test/prose-reply.test.ts`: 19 failed of 19. `remember.ts` did not exist; the daemon test failed with 0 calls. |
| `pnpm -w exec tsc -p apps/agent-daemon/tsconfig.json` and `... tsconfig.test.json` | Passed. |
| `pnpm -w exec biome check apps/agent-daemon` | Passed, 54 files. |
| `pnpm -w exec vitest run --root apps/agent-daemon --maxWorkers=2` | 22 files, 405 passed, 0 failed, 0 skipped. |

## Remaining limits and follow-ups (recommended beads)

1. **Engine:** free-text context rule for the request being answered (above). Until it lands, a
   real daemon prose reply stops with `context-not-clear`.
2. **Suite message schema** (`packages/agent-model` `validateMessage` envelope, and every
   `@jeswr/agent-channels` send half that calls it): add optional `content` (the
   `awp:ContentPart` shape) and `authorship`. Today the shipped bindings refuse a prose payload;
   the daemon tests use a content-capable stand-in for the direct carriage. The gate's
   `releasedMessage` check can then move into the shared schema.
3. **Preview size (fixed in review round 1):** the summary and the wire preview both carry the text, so with the 16,384
   character preview limit, a long reply (roughly over 7 KB on the direct carriage) is refused
   with `preview-mismatch`. Text with invisible or layout characters is refused the same way.
   That refusal came after signing and burned the request; round 1 moves both checks before
   signing.
4. **Approval documents:** the host must supply an approval store that also returns the signed
   document. Composition of the real pod-backed store (reading `agent/approvals/`) is left to the
   host, as it already is for the executor.
5. Settlement runs on the 30-second maintenance pass, not on each approval-change notification.

## Review round 1

Reviews: `reviews/60-80f-claude-review-1.md` and `reviews/60-80f-gpt-review-1.md` (both FAIL).
Before the fixes, base PR #740's round-1 fixes were merged (ea63fdce) and the executor dist was
rebuilt. Every fix has a test that fails on the code before it (checked by restoring the earlier
source and running the new tests), except where the table says the test is new coverage.

| Finding (severity) | Fix | Test (fails before the fix?) | Commit |
| --- | --- | --- | --- |
| A verified denial was ignored once an approval was consumed (high / medium) | `settle` looks for a verified denial of the exact terms first, in every state, before any retry. The denied record keeps every consumed approval and the denial. | `lets a verified denial win over an approval consumed by a failed attempt` (yes) | 1432eb57 |
| Prose approval optional at dispatch (high / medium) | The executor treats a signed payload with `authorship` or `content`, or one it cannot decode, as `confirm-required`, whatever the mandate grants. The README claim is corrected. | executor `decision.test.ts`: `model-written free text (authorship / content)` and `an undecodable signed payload` (yes, 3); daemon `still waits for an owner approval of the exact text when the mandate sends autonomously` (yes, against the earlier executor dist) | b81e4205, cfc7b99b |
| Stuck `settling` record (medium / low) | A settling record retries its consumed approval while it is verified (`approveRemember` is idempotent: it completes a created or promoted target). Otherwise it needs a fresh, unconsumed approval of the same terms. Consumed identities are kept. Deterministic memory errors stay per record. | `completes a promotion interrupted after create / write / delete / commit under the same approval` (new coverage, 4) and `reconciles ... with fresh authority once the approval expired` (yes, 4). Each injects a failure right after that durable write. | 1432eb57 |
| A sealed reply passed `verifyOwn` after unpinning (medium) | `verifyOwn` rechecks a prose payload's signed `to` against the conversation's peer and its current pin. | `refuses to dispatch a sealed reply once the operator unpins the peer` (yes): project, approve, unpin, reopen, dispatch | 3b69b147 |
| Preview bounds enforced only after signing (medium / low) | Before `sendMessage`, the gate builds the summary and runs `composeApprovalPreview` on it (characters), and refuses text whose worst case (summary plus two more JSON copies of the text plus a 4,096-character reserve) exceeds the 16,384-character record limit. No receipt is written. | `refuses text with a line separator / a zero-width character / a preview over the proposal record limit before signing and keeps the request answerable` (yes, 3); `keeps the gate's preview limit equal to the proposal record limit` | 3b69b147 |
| Halt during settlement missed (medium / low) | `settle({ proceed })` checks the fence for each record right before `approveRemember`; a false or throwing fence gives `stopped`. The daemon passes a fresh `executor.status()` read. | `stops before writing when the agent is halted during approval lookup` (yes); daemon `settles staged memory approvals under the lease with a per-record stop fence` (yes) | 1432eb57 |
| One bad record fenced all outbound effects (low) | Records are read one by one; an unreadable or renamed record is `invalid` (quarantined, not listed as pending) and the rest settle. A local write failure is `state-write-failed` for that record. The daemon no longer fails the pass on memory outcomes, even an unreadable directory; it logs a body-free count. The global fence is not kept. | `quarantines a tampered record and still settles the others` (yes); daemon `isolates memory approval faults from outbound effects and logs only counts` (yes) | 1432eb57 |
| Vacuous foreign-signer test (low) | The test now has the store report the foreign-signed, well-formed document as verified, so the daemon pairs it and memory's own verification refuses it. | `writes nothing for an approval signed by a key the owner does not control` (new coverage: memory already refused it) | 1432eb57 |
| No test for another conversation or for the restart index (low) | Tests added; the redundant restart test was replaced. | `refuses a reply to a request the gate admitted in another conversation`, `rebuilds the admission index on restart from confirmed verdicts only` (new coverage: the code already refused) | 3b69b147 |
| No end-to-end prose flow (medium) | Kept blocked on sst-ans.293 (engine, needs Jesse) and sst-ans.294 (message schema). The operation is off unless the host supplies `outbound.reply`; no shipped composition does. README and SKILL say so. | `leaves free-text replies off unless the host configures the reply operation` | 3b69b147, this commit |

Notes.

- Two daemon fixtures (`test/polling-executor.test.ts`, `demos/d2-spending-limits.test.ts`)
  used placeholder carrier strings that are not JWS. Under the executor's fail-closed rule they
  would need an approval, so they now carry a decodable JWS of the same message. Their
  assertions are unchanged (cfc7b99b).
- A denial that arrives after `approveRemember` finished on the pod but before the local
  `approved` record was written is recorded as `denied`, while the fact stays in memory with
  valid owner evidence for the earlier approval. The daemon cannot tell this case from an
  unwritten one without reading memory; it never writes after the denial.
- When a settling promotion is completed with a fresh approval, memory's evidence file names
  the fresh approval; the local record keeps both.

Verification (`PATH=/opt/node24/bin:$PATH`, `NODE_OPTIONS=--max-old-space-size=3072`, one
vitest process at a time, `--maxWorkers=2`):

| Command | Result |
| --- | --- |
| `pnpm -w exec tsc -p packages/agent-executor/tsconfig.json` and `... tsconfig.test.json` | Passed (dist rebuilt). |
| `pnpm -w exec tsc -p apps/agent-daemon/tsconfig.json` and `... tsconfig.test.json` | Passed. |
| `pnpm exec biome check apps/agent-daemon packages/agent-executor` | Passed, 81 files. |
| `pnpm -w exec vitest run --root packages/agent-executor --maxWorkers=2` | 13 files, 619 passed; coverage thresholds met. |
| `pnpm -w exec vitest run --root packages/agent-audit --maxWorkers=2` (executor dependent) | 11 files, 205 passed. |
| `pnpm -w exec vitest run --root apps/agent-daemon --maxWorkers=2` | 22 files, 433 passed, 0 failed, 0 skipped. |

## Review round 2

Review: `reviews/60-80f-gpt-review-2.md` (FAIL). The coordinator first merged the outbound
branch (5792db2b) and replaced a test import of the executor-only send subpath with a pinned
16,384 (98650096). Each fix below has a test that fails on the code before it.

| Item | Fix | Test (fails before the fix?) | Commit |
| --- | --- | --- | --- |
| 1. Pre-sign preview check missed raw characters and human-text headings (medium) | New executor export `assertPreviewableText(text)`: `previewText` on the raw text before JSON escaping (control characters such as NUL and CR, line separators, invisible and layout characters, lone surrogates), plus every preview heading (`What the recipient sees:`, the signed-message heading, the gate heading). The gate does not know the carriage when it signs, so it runs this check before signing, which rejects anything the strictest human-text carriage would reject. | Executor `preview.test.ts`: 8 rejections and 1 acceptance. Daemon: NUL, CR, human-text heading, signed-message heading (yes, 4). No receipt is written and a corrected draft still answers. | 8de47245 |
| 2. A failed `denied` write could forget the denial (medium) | Observed denials are latched by proposal in the settle instance before the write. A latched record is never looked up or promoted again; its `denied` write is retried first. | Denied write fails (a non-empty directory takes the record's name), the record comes back, the denial is deleted: next pass reports `denied`, nothing written (yes) | 6ecf9951 |
| 3. A denial arriving during the lookup or validation | After writing `settling`, settlement calls `findVerified` again and writes `denied` if a denial now exists, then checks the stop fence, then calls `approveRemember`. | Denial signed while the first lookup runs: `denied`, fence never asked, memory never called (yes) | 6ecf9951 |
| 4. A Halt during `status()` or inside `approveRemember` | The fence is checked last, right before `approveRemember`. `approveRemember` has no hook between its read and its first pod write, and adding one means changing agent-memory, so the remaining window is documented in the README: a Halt or denial inside that call, or inside `status()`'s mandate read, is seen at the next record. | (documented) | this commit |
| 5. Pod target and evidence exist but the local record was not committed and the approval expired | Not detected: the daemon only has `approveRemember` (no memory read). After a fresh approval the idempotent path finishes it; without one the owner is asked again. Documented in the README. | (documented) | this commit |
| 6. 64-entry history dropped old consumptions (low) | The history is never truncated. Once a record has consumed 64 approvals it accepts no replacement (`approval-history-full`), and a denial can still be recorded (65th entry). | Record with 64 consumed approvals plus a fresh approval: `approval-history-full`, nothing written; then a denial is recorded (yes) | 6ecf9951 |

The denial latch lives in the process. After a restart, only a durable `denied` record or a
denial that is still visible blocks promotion.

Verification (`PATH=/opt/node24/bin:$PATH`, `NODE_OPTIONS=--max-old-space-size=3072`, one
vitest process at a time, `--maxWorkers=2`):

| Command | Result |
| --- | --- |
| `tsc` for `packages/agent-executor` and `apps/agent-daemon` (both tsconfigs each) | Passed (executor dist rebuilt). |
| `pnpm exec biome check apps/agent-daemon packages/agent-executor` | Passed, 81 files. |
| `node scripts/check-agent-layers.mjs` | Agent layer guard passed. |
| `pnpm -w exec vitest run --root packages/agent-executor --maxWorkers=2` | 13 files, 628 passed; coverage thresholds met. |
| `pnpm -w exec vitest run --root apps/agent-daemon --maxWorkers=2` | 22 files, 454 passed, 0 failed, 0 skipped. |
