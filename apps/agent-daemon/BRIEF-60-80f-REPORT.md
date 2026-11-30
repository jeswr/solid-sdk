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
  executor.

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
3. **Preview size:** the summary and the wire preview both carry the text, so with the 16,384
   character preview limit, a long reply (roughly over 7 KB on the direct carriage) is refused
   with `preview-mismatch`. Text with invisible or layout characters is refused the same way.
   Both directions are safe.
4. **Approval documents:** the host must supply an approval store that also returns the signed
   document. Composition of the real pod-backed store (reading `agent/approvals/`) is left to the
   host, as it already is for the executor.
5. Settlement runs on the 30-second maintenance pass, not on each approval-change notification.
