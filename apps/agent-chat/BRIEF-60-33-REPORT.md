<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-33) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-33b) -->
# Brief 60-33 · Repeat Roadrunner Lite checkouts

## Root cause

The fictional Stride publisher minted a new claim ID on every publication of the same page.
The page bytes had the same digest, while the two claims had different digests. The outbound
gate selected the first admitted statement binding those bytes. That statement remained in
gate memory, including after reload, so the second invocation's evidence failed to match it
and release stopped with `evidence-invalid`.
[Outbound binding](../../packages/agent-reference/src/runtime/agent.ts#L11393) · [Gate-memory restore](../../packages/agent-reference/src/gates/common.ts#L204)

## Fix

The publisher gives each product page one stable statement ID. It signs and admits a fresh
claim with that ID on every publication, so admission replaces the current fact for the
page. This models the page as one authoritative statement and lets the publisher refresh its
issue time and content digest through normal admission. For older Roadrunner profiles, the
publisher carries forward the original admitted ID and adds the product as the statement
subject, so subsequent publications can identify that same statement. Each invocation still
carries its own content part and the freshly admitted credential.
[Publisher](src/engine/host/world.ts#L1108) · [Fact insertion](../../packages/agent-reference/src/gates/inbound.ts#L2420)

## Regression coverage

- Both host cases failed on the second checkout with the restored engine and original
  publisher. They exercise repeat checkout in the same host and after reopening the
  persisted profile. They advance the clock between publications so the second claim has
  a new digest, then assert page delivery, upsell refusal with `not-authorised` and settlement
  of both purchases. [Host regressions](test/host-persist.test.ts#L320)
- The outbound engine negative cases pass on the restored check. They cover an unrelated
  admitted attachment, a signed but unadmitted attachment and changed bytes with matching
  evidence (lead: the changed-bytes case now uses the first admitted statement, since the
  second admission was removed with the widened expectation). Each exercises a refusal with an admitted binding already in memory.
  [Engine regressions](../../packages/agent-reference/test/prose-reply.test.ts#L758)

## Review fix (60-33b)

The runtime file matches the PR base (`b4a8296fd`) byte for byte. This revision removes
the engine test's expectation that a second statement ID can bind the same bytes. The two
pre-existing runtime findings are follow-ups for the lead to file in beads.

- **High — Credential verification and release policy.** The content-binding loop can
  match an attachment's decoded payload to a retained fact even when the attachment falls
  outside the recognised credential filter. In that case, the attachment skips signature
  and signer checks and the claim's outbound release-policy checks, including its
  distribution terms. The message still requires its own release authority.
  [Credential classification](../../packages/agent-reference/src/mechanisms/selective.ts#L169) · [Outbound terms](../../packages/agent-reference/src/gates/outbound.ts#L3244)
- **Medium — Current eligibility and admission scope.** A retained fact, including one
  restored from a checkpoint, can satisfy binding after expiry, withdrawal or loss of source
  authority. The release path omits admission's `validUntil` and age checks. When outbound
  assessment returns a claim, the caller ignores negative source or organisation-status
  results. The binding ignores the original admission purpose, task, conversation, intent
  and recipient when evaluating the current release.
  [Outbound assessment](../../packages/agent-reference/src/runtime/agent.ts#L11291) · [Fitness rules](../../packages/agent-reference/src/gates/quality.ts#L72)

## Verification

- Agent Reference compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
  All 49 prose reply tests, five label tests and five data contract tests passed.
- `node scripts/check-no-trace-change.mjs` passed for both scenarios and preserved the
  committed traces, outlines and manifest rows.
- App lint and typecheck passed. Biome reported zero errors on the changed TypeScript files.
  App lint reported seven existing warnings in `styles.css` and `trace.test.ts`.
- The full app suite passed all 256 tests across 14 files with one worker, including both
  new persisted host cases. All coverage thresholds passed.
- A temporary integration check started from a checkpoint with two older random claim IDs.
  The publisher reused the first admitted ID for fresh publications across two reloads.

## Lead handoff

The lead will run the Playwright scripts and switch the timing script's seed back to a
Roadrunner Lite checkout after #730 merges. This lane previously dropped its copies of the
script and helpers from an older local commit.
