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
