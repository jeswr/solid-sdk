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

<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-37) -->
Reproduced in this container with the preinstalled Chromium. Before the fix the test failed
1 of 20, 2 of 20 and 1 of 20 phone runs, and 4 of 20 desktop runs. The load average was 4 to 6
on 4 cores. Every failure was the same: the button did not lose its hold, and it is not
phone-specific.

**Cause.** `e2e/browser.ts:10` (old `holdUntil`) held Space until `ready` showed. So one 5 s
`expect` window covered the 1.2 s hold and then the whole engine turn. Temporary timing logs
(removed) show the hold always finished at 1.2 s and the button then left the sheet. In the
worker, "Change the spending mandate" (`src/engine/host/host.ts:996`, which reloads the mandate,
declines the first ask and buys again through `#buy` at `host.ts:2161`) took 2.5 to 3.6 s. That
left 0.2 to 1.3 s of margin, and the failing runs overran it: in one, the engine answered 126 ms
before the deadline. The second hold uses the same window for a 1.5 to 1.9 s turn. The
`e2e-60-06g` snapshot of an idle "Just this once" button came from the earlier bug, a pointer
leave cancelling a keyboard hold, which `ff6f9400` fixed.

A Node CPU profile of the same flow puts almost all of the time in `@jeswr/agent-reference`:
mandate evaluation through `named-values` `entryFor`/N3Store `countQuads`, JSON
canonicalisation, JSON-LD context cloning and SHACL. App code was under 3 % of the time.
`packages/` was out of scope.

**Change.** `holdUntil` now holds the key the way a person does. It holds until the control
confirms (every hold control leaves the page when its hold completes), lets go, then waits for
`ready` (`e2e/browser.ts:17-27`). The timeout is still Playwright's default 5 s. The engine's
answer now gets that window from the end of the hold, like the answer to any click. This gives
the engine about 1.2 s more than before, so the lead should decide whether that is acceptable
under the "no longer timeouts" rule.

**Vitest.** `test/hold-rerender.test.ts` adds "removes the hold control when the hold completes,
before the engine answers". It pins the signal the helper relies on. It passed before the change,
because the fix is in the e2e helper. It fails if the button stays mounted while signing (checked
by mutation). The Codex re-render test is unchanged.

**Results.** Phone: 4 of 60 failed before (56/60 passed); 40 of 40 passed after (20/20 twice,
the second at load 5.6 to 6.4). One full Playwright run after the change: 23 of 24. The failure was
`demo.spec.ts:115` on desktop: a `toContainText` 5 s after `send`, with no hold involved, waiting
on a whole "Buy a product" turn. Such turns took up to 4.9 s here. The engine's latency under
load is still the underlying risk for every 5 s wait on an engine turn. It needs a bead against
`agent-reference` performance.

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
