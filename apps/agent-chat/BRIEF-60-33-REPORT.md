<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-33) -->
# Brief 60-33 · Repeat Roadrunner Lite checkouts

## Root cause

The Stride publisher already signs and admits a fresh claim for every publication and
attaches that claim to the invocation.
[`world.ts:1107`](src/engine/host/world.ts#L1107) and
[`world.ts:1481`](src/engine/host/world.ts#L1481)

Both checkouts carry identical page bytes, so their content digests match. Their signed
claims have different IDs and therefore different claim digests. The outbound release check
selected the first admitted statement with that content digest and checked the message's
attachment against only that statement. The first publication's statement was still in
memory, including after reopening the saved profile, so the second publication's newly
admitted claim failed the binding check with `evidence-invalid`.
[`agent.ts:11396`](../../packages/agent-reference/src/runtime/agent.ts#L11396),
[`common.ts:204`](../../packages/agent-reference/src/gates/common.ts#L204)

## Fix

The release check now looks for an attached claim whose digest matches an admitted
statement that binds the part's content digest. It still verifies the part bytes and each
outgoing credential under the existing checks. The fictional publisher continues to issue
a fresh claim on every publication.
[`agent.ts:11291`](../../packages/agent-reference/src/runtime/agent.ts#L11291) and
[`agent.ts:11393`](../../packages/agent-reference/src/runtime/agent.ts#L11393)

The timing script's seed change (back to a Roadrunner Lite checkout) lands after the PR that adds
the script (#730) merges; the lead applies it then. (Lead note: the lane had copied that
script and its helpers from an older local commit; those copies were dropped.)

## Regression coverage

- Both persisted host cases failed before the fix on the second checkout with the
  publisher's `evidence` check reporting `evidence-invalid`. They assert that both store
  pages are delivered, Errand stops both proposed upsells with `not-authorised`, and both
  purchases settle. One case reopens the persisted profile between checkouts.
  [`host-persist.test.ts:319`](test/host-persist.test.ts#L319)
- The engine regression failed before the fix on the second publication with two admitted
  statements for the same bytes. It also checks that an unrelated attachment, a signed but
  unadmitted attachment, and changed bytes are refused.
  [`prose-reply.test.ts:757`](../../packages/agent-reference/test/prose-reply.test.ts#L757)

## Verification

- Agent Reference compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
  Engine typecheck passed, along with 54 prose and label tests and five data contract tests.
- `node scripts/check-no-trace-change.mjs` passed for both scenarios and preserved the
  committed traces, outlines and manifest rows.
- App lint and typecheck passed. Biome reported zero errors on the changed source and config files.
- The full app suite passed all 256 tests across 14 files with one worker, including both
  new persisted host cases. All coverage thresholds passed.

## Pending browser verification

The lead will run the Playwright scripts. App lint also reports seven existing warnings in
`styles.css` and `trace.test.ts`, which are outside this change.
