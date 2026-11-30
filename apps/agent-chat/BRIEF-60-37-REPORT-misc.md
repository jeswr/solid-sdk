<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37) -->
# Brief 60-37 · Approval order, phone hold, worker CSP, legacy IDs and boundary text

## sst-ans.82 · Verify the approval before a face check

Open on the supplied base and blocked by the host API boundary. In
`src/engine/host/host.ts:927`, the host matches decoded payload fields. It calls the
identity provider at line 937 and admits its statement at line 948. The engine verifies
the signature when the host submits the approval at line 957.

Both cases in the test-first probe failed on the base. With a foreign-key signature
or altered payload, Errand returned `approval-denied` after one provider call and one
additional admitted statement. The probe also checks that the original ask stays
pending and that a genuine signature advances to disclosure.

An app-only candidate passed both cases by calling the reference engine's exact
`verifyApproval`. The candidate needed a deep import from the engine. Errand's
`test/host-boundary.test.ts:79` permits imports from `@jeswr/agent-reference/host` alone.
That entry point does not export `verifyApproval`. Its public `submitApproval` checks
the supplied face-check evidence as part of the same operation. Using it as a
preflight would record a refusal for a valid signature before the provider supplied
evidence. The engine needs to expose the verifier at the host entry point or provide
a side-effect-free runtime preflight. The candidate was reverted and the failing probe
is available at `/tmp/brief-6037-face-check-order.test.ts` outside the suite.

## sst-ans.62 · One-time approval on the phone project

The re-render regression passed on the supplied base. `e2e/browser.ts:10` uses a keyboard
Space hold for the second purchase in `e2e/demo.spec.ts:291`. The earlier 60-06g-c fix
scopes cancellation to the input that started the hold in `src/ui/approval.tsx:31`.
The sheet key follows the exact request ID in `src/ui/App.tsx:251`.

`test/hold-rerender.test.ts:9` starts the hold, re-renders the sheet with a fresh view of the
same terms, and dispatches a pointer exit. It checks that the button and its focus survive
and that the approval runs once after the full hold. It uses the existing Vitest jsdom
environment. The test passed before any production edits, so this item adds coverage only.
The reported intermittent phone failure has no confirmed reproduction on this checkout.
The 20-run phone check remains with the lead.

## sst-ans.149 · Worker CSP diagnostics

Open on the supplied base. `e2e/production.smoke.ts:13` collected console messages and
installed a document listener. The worker startup path at `src/engine/worker/serve.ts:93`
registered only protocol messages. The allowlisted reads in the baseline
`e2e/production-server.ts:33` and `:68` followed symlinks.

Both shipped worker entry points now listen for `securitypolicyviolation` through the
shared worker startup function. It forwards the directive, blocked URI and disposition
over the existing protocol. The window proxy reports those diagnostics to the console,
where the smoke test asserts an empty violation list.
`e2e/fixtures/csp-worker.js` is served by the smoke harness with one enforcing CSP.
It imports the built Pages worker entry and tries a literal eval. The smoke checks that
the eval is blocked and exactly one forwarded diagnostic reaches the window.
The server checks output directories and served files with `lstat`.
See `src/engine/worker/serve.ts:93`, `src/engine/worker/proxy.ts:95`,
`e2e/production-server.ts:21` and `e2e/production.smoke.ts:103`.

Both cases in `test/worker-csp.test.ts` failed before the change. The worker sent no
diagnostic and the window emitted no diagnostic log. They now pass, including an engine
request that completes after the diagnostic. Playwright remains unverified in this lane.
The existing trace schema assertion in `e2e/production.smoke.ts:89` is owned by the
trace export follow-up.

## sst-ans.158 · Older Roadrunner page-claim IDs

The migration behavior was present on the supplied #733 base. The remaining gap was
host coverage. The publisher selects a previously admitted product claim ID, including
the fallback for a subjectless Roadrunner claim at `src/engine/host/world.ts:1115`.
The cases in `test/host-persist.test.ts:321` start with a current publisher.

`test/host-legacy-page-claims.test.ts:20` seeds a version 2 checkpoint with a real signed
claim using a random ID and the former subjectless format. The fixture saves the claim
after admitting it at both ends of the old page exchange. It then reopens the same
profile twice. On each load the page packet reuses the old claim ID, Errand admits the
page, its gate stops the quoted upsell with `not-authorised`, and the authorized
purchase settles. Once the fixture matched the runtime's numeric admission count, this
test passed against the original code. Item 10 changes only the test.

## sst-ans.71 · State the trust boundary

The README described the worker at `README.md:90`. The baseline “How this works” copy
at `src/ui/screens.tsx:593` described the gate's checks. Both surfaces now say that the
window and worker communicate through messages, the gates depend on model output never
running as code, and detecting a whole-session rollback requires a counter outside
browser storage. This item changes only copy. Before-change verification was a read of
the two text surfaces.

## Cross-lane edits

- `src/ui/screens.tsx:593` changes only the “How this works” copy.
- If the tab lane also touches the worker bridge, the CSP edits are the diagnostic
  union member, its proxy branch and the startup listener in `protocol.ts`, `proxy.ts`
  and `serve.ts`. The bundled test worker now dispatches only actual message events
  through its Node message adapter.

## Verification

All commands ran in `apps/agent-chat` with `PATH=/opt/node24/bin:$PATH`.

- `pnpm run lint` exited 0. Biome checked 63 files with 0 errors and 7 pre-existing
  warnings in `src/styles.css` and `test/trace.test.ts`.
- `pnpm run typecheck` exited 0. Node's syntax checks for the smoke server and worker
  fixture also exited 0.
- `git diff --check` passed. All worktree edits are under `apps/agent-chat`.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1` exited 0.
  All 260 tests in 17 files passed in 951.94 seconds. Coverage passed all thresholds
  with 92.1% statements (2,565/2,785), 86.61% branches (1,850/2,136),
  96.5% functions (690/715) and 95.74% lines (2,320/2,423).
