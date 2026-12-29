<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37) -->
# Brief 60-37 · Verify the approval before a face check

## sst-ans.82 with the engine change in sst-ans.250

The issue reproduced on the lane base. In `src/engine/host/host.ts:927`, `admitFaceCheck`
matched fields decoded from the approval JWS. It contacted the simulated identity provider
at line 937 and admitted the statement at line 948. The runtime verified the signature
only when the host submitted the approval at line 957, through
`packages/agent-reference/src/runtime/agent.ts:10504` on the base.

`AgentRuntime.preflightApproval`, available through `@jeswr/agent-reference/host`, shares
the submission checks for the pinned owner signature, actor, validity window, stop cutoff,
replay, and binding to the pending action digest and conversation. It also shares the
challenge expiry, configuration hold and payment binding checks. The preflight leaves the
ledger, state, statements, trace and outbox untouched. Submission rechecks the approval
and verifies any required attestation before resuming the action.

`src/engine/host/host.ts:928` now calls the preflight before contacting the provider or
admitting a supplied attestation. An invalid signature or altered payload returns
`{ status: "blocked", reason: "approval-denied" }` with the ask still pending. The host
continues to record expiry for an authentic approval for an expired challenge.

## Regression tests

- `test/face-check-order.test.ts` failed both cases on the base. The forged signature and
  altered payload each led to one provider call and one extra admitted statement. The
  existing assertions also require the ask to stay pending and the genuine approval to
  make a single provider call and advance to disclosure.
- `packages/agent-reference/test/approval-preflight.test.ts` failed on the base because
  the runtime lacked the preflight method. It checks a forged signature, an altered payload, valid
  signatures for the wrong actor, action or conversation, approvals outside the validity
  window, and reuse. Repeated preflights leave storage, ledger, trace, admitted statements
  and the pending action untouched. The genuine approval still releases the pending
  action when submitted.

## Verification

- `agent-reference` compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`
  and passed `npx tsc --noEmit -p tsconfig.json`. The first attempts hit TS2883 because the
  lane's `fetch-rdf/dist` symlink resolved declarations against another checkout. Both
  commands passed with a temporary local copy of the same build output. The original
  symlink was restored.
- The package passed 109 tests across `approval-preflight`, `challenge-approval`,
  `payment-mandate-reload`, `principal-stop` and `prose-reply` with one worker.
  `scripts/check-no-trace-change.mjs` confirmed that `mortgage-core` and `pay-an-invoice`
  preserved their traces, outlines and manifest rows. The root agent layer guard and
  Biome at error level also passed.
- Errand passed lint with seven existing warnings in `src/styles.css` and `test/trace.test.ts`,
  and passed typecheck. The focused face-check order, host boundary, approval and passkey
  run passed all 83 tests with one worker.
- The single full coverage run (`NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1`)
  passed 257 tests and failed one. `test/bundle.test.ts:106` measured a 2,576,070-byte Pages
  worker against the 2,555,000-byte budget. The test stopped at that assertion before
  checking the single-file artifact. An isolated build of the lane base with the same
  dependency layout failed the same assertion at 2,575,621 bytes. The bundle test passed
  in isolation with temporary local copies of the nine symlinked dependency builds,
  including the artifact and worker checks. The workspace symlinks were restored.

## Review round 1

At `src/engine/host/host.ts:928`, returning directly from a failed preflight bypassed
the engine's refusal recording. Errand now submits non-expiry preflight failures without
evidence and returns the engine's reason. A forged signature or altered payload still
leaves the face-check ask pending, with zero provider calls and no statement admitted.
The shopper's ledger now contains a sealed failed verification for the submitted bytes.

At `src/engine/host/host.ts:938`, preflight could see an expired challenge and the retry
could see a live one after the clock moved backward. Errand now clears the application
only when the engine confirms expiry. If the engine parks the live ask again, Errand
returns `approval-required` and keeps the ask usable. At
`packages/agent-reference/src/runtime/agent.ts:10618`, submission now passes its options
through to the shared check so that reading evidence happens at the original attestation
check, after the signature and preceding guards.

- Before the fix, `test/face-check-order.test.ts` failed on the missing ledger entries
  and the corrected clock left the second submission blocked with `missing-context`.
  The true-expiry case already passed. The corrected-clock test now checks that the
  same approval can proceed on the second submission.
- Before the fix, `packages/agent-reference/test/approval-preflight.test.ts` threw from
  an evidence getter on a bad signature. It now checks the denial and the persisted
  ledger head. The preflight cases for a principal stop, an expired challenge, payment
  terms, order and budget, and configuration holds passed before the fix. The hold
  cases cover a live hold, an expired hold, a terminal conversation, a mismatched
  conversation and prior inbound history. The replay test consumes an ID, then uses
  a still-pending action for both a fresh ID and the consumed ID.
- The package compiled with the prescribed `tsc` and generated-file copy commands,
  typechecked, and passed 163 tests across the preflight, challenge approval, configuration
  step-down, payment and mandate reload, principal stop, and prose reply suites. The
  trace check preserved both scenarios' traces, outlines and manifest rows. The agent
  layer guard and Biome at error level passed.
- Errand passed lint with the same seven existing warnings, typecheck, and all 85
  focused face-check order, host boundary, approval and passkey tests.
- The single full coverage run (`NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1`)
  passed all 260 tests across 15 files, including the Pages worker and single-file artifact
  checks. It met all coverage thresholds with 95.7% line coverage and 86.45% branch coverage.
  Verification used temporary local copies of the nine symlinked dependency builds for
  TypeScript and bundle resolution. The original symlinks were restored.

## Review round 2

At `src/engine/host/host.ts:932` on the review base, the fallback submitted a failed
preflight before checking whether it answered the current face-check ask. A clock
correction between the two calls allowed an owner-signed denial to close the ask while
Errand reported a refusal. The host now checks for approval of the current action digest
and conversation before fallback submission. Both submission paths use the engine
result to handle refusals, expiry and delivery.

At `packages/agent-reference/test/approval-preflight.test.ts:213` on the review base,
the injected configuration hold carried a wire for a different conversation. Adding
a submission assertion failed because the engine admitted the message under the wire's
conversation. The test now creates the hold through ordinary ingress by sending a
weaker configuration after a stronger one, then reopens the runtime. It checks that
preflight leaves the hold untouched and that submitting the same signed approval admits
the original message in the held conversation, clears the hold and consumes the approval ID.

The new case in `test/face-check-order.test.ts` failed before the fix because the fallback
submitted the denial and cleared the ask. It now checks that the ask stays pending and
that the same signed denial still works through the ordinary answer endpoint.

- The prescribed engine compile and typecheck passed. All 167 targeted package tests passed
  across seven files, including approval preflight, configuration step-down and settlement
  ingress. The trace check preserved both scenarios' traces, outlines and manifest rows.
  The agent layer guard and Biome at error level passed.
- Errand passed lint with seven existing warnings, typecheck, and all 86 tests in the four
  focused suites.
- The single full coverage run (`NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1`)
  passed all 261 tests across 15 files, including the Pages worker and single-file artifact
  checks. It met all coverage thresholds with 95.67% line coverage and 86.44% branch coverage.
  Verification used temporary local copies of the nine symlinked dependency builds for
  TypeScript and bundle resolution. The original symlinks were restored.

## Review round 3 (lead decision)

GPT round 3 raised one medium: an approval whose decoded `conversation` or `actionDigest` does not
match the ask is refused by the host before `submitApproval`, so the engine records no failed
verification for it. This is the host's behaviour on the base as well (it compared decoded fields
before any engine call), and round 2 required exactly this order: submitting a non-matching
approval to the engine could apply it to a different pending action. The brief's property holds on
every path: zero identity-provider calls and nothing admitted. Recording such a refusal needs a
record-only engine entry point; left as follow-up (sst-ans.252).
