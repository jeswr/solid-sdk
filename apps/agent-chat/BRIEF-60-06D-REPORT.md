<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c) -->
# Brief 60-06d — Errand engine host

## Changes

- `src/engine/host/{host,world,tools,mandate,index}.ts` adds the headless host, isolated
  runtimes and ledgers, DirectBus carriage, catalogue and checkout, signed mandate
  drafts, principal questions and answers, and a shared trace. The provider checks the
  admitted order and executes the fictional RDF transfer through its own runtime.
- `test/host-shopping.test.ts` and its snapshots cover the shopping paths, proof and
  expiry checks, rule versions and month projection, and trace schema validation.
  `test/host-boundary.test.ts` checks the dependency boundary with the TypeScript compiler.
- `README.md` documents the host and the current behavior of store limits.

Sam's callback signs mandates and approvals. The synthetic merchants admit a checkout
acceptance from Errand's pinned actor key. The provider independently verifies the
signed offer, acceptance and authority proof with `receivedPaymentOrder` before
settlement. Errand's inbound gate checks the provider's signed receipt.

## Verification

The first focused Vitest run failed with the host module missing, the tools module
unreadable, and no host import of the public engine entry point. The tests then exposed
a separate blocked expectation after the payment path reached the engine. Both socks
inside a signed Stride limit and the jacket after a raise still asked for approval.
The tests now pin that engine behavior and verify CF-8 on signed denials.

`pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1` passed all 199
tests across six files and cleared the coverage thresholds. Coverage was 96.92% lines,
94.26% statements, 96.66% functions and 87.95% branches. Earlier coverage runs timed
out on the multi-order test. The headless suite uses bounded timeouts for the real
RDF signing and settlement flow.

The reference package compiled with `pnpm exec tsc -p tsconfig.build.json && node
scripts/copy-generated.mjs`. It reused the already-built dependencies. The app
typecheck passed. App lint passed with six existing CSS warnings. The in-memory Vite
library build of the host entry point succeeded with two chunking notices.
`pnpm run check:agent-layers`, `pnpm run check:rdf-discipline`, and
`pnpm run check:app-duplication` passed.

Playwright needs a loopback listener. This lane added headless Vitest tests and made
no UI or browser-test edits. The full Turbo gate would run a build that rewrites reference
traces, so verification uses the app scripts and repository boundary checks.
The reference traces, outlines and scenario runs are unchanged.

## Remaining work and proposed tracker beads

- **Apply the store's spending rule to the verified RDF payee.** The payment mandate
  evaluator uses the message recipient, which is the payment provider. The release gate
  also requires the action recipient to equal the actual envelope destination. Stride's
  signed rule therefore matches neither the socks payment nor the jacket after a raise.
  The host preserves that scope and the engine asks for one-time approval in both cases.
  Per-store spend accrual and a full purchase across the month boundary remain unverified.
  A meter unit test projects the engine's monthly counters for November and December.
- **Expose complete principal question metadata.** The payment gate asks at `P6` with
  `approval-required` and records a signed denial as `P6` with `approval-denied`.
  Neither payment nor Fleet provides `rule.text` on the question event. The host uses the
  gate's chat text verbatim. It correlates the payment question with the preceding
  digest-bearing decision and Fleet with the digest in the trust prompt.
- **Add atomic mandate replacement to the host entry point.** `reloadMandate` clears the
  loaded mandate on invalid input and returns no verification status. The host verifies
  the pinned signature over its exact draft before invoking it. The engine still attaches
  the startup mandate JWS to acceptance evidence after a reload.
- **Support bounded live trace retention.** The host caps exported events and reports
  omissions. The recorder retains its in-memory events for the lifetime of this host.

## Engine follow-up (60-06d-b)

- `@jeswr/agent-reference` applies a `pay` rule's recipient constraints to the payee
  established by the signed agreement. The carrier still passes the envelope and
  established-peer checks. Reservations use the matched rule's monthly counter.
  Payment and trust questions include the rule text and action digest alongside the
  chat text. Scenario exports keep the original question fields for corpus compatibility.
- `reloadMandate` checks the pinned principal signature, actor, validity, version
  and revocation before installing a replacement. A refusal returns a reason and
  retains the active mandate. Payment acceptance evidence carries the active mandate JWS.
- `@jeswr/app-agent-chat` reads question wording and handles mandate replacement
  through the engine. Its repinned outlines cover socks within the limit, a jacket
  held for one-time approval or denial, the jacket after a raise, and Fleet's trust
  question. The tests also exercise separate store totals, the calendar-month rollover
  and CF-8 after denial.
- The daemon's mandate installer checks the reload result before writing a replacement.
  Its tests use increasing versions and cover a stale signed replacement.

The first engine run failed 5 of 6 cases. Scoped authorization followed the carrier,
the two-store budget could not settle its first order, reload returned no result, and
the trust question lacked rule text and a digest. The first host run failed 5 of 11
cases. Socks and the raised-limit jacket were held, both ask types lacked rule text,
and the first held purchase blocked the monthly-budget test.

### Verification

- Reference compile with `pnpm exec tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`,
  plus `pnpm run typecheck` and `pnpm run lint`. The RDF pipeline reported 0 failures and
  the existing 216 allowances.
- Reference `pnpm exec vitest run --maxWorkers=1` over payment mandate reload, durable
  capabilities, principal stop, payment checks and payment journeys passed 70 tests.
  The final reload and trace-publication run passed 17 tests across
  `payment-mandate-reload.test.ts`, `trace-linked.test.ts` and `scenario-runs.test.ts`.
  `pnpm exec vitest run --maxWorkers=1 test/loadable-stores.test.ts` passed 20 tests.
  `pnpm exec vitest run --config vitest.browser-platform.config.ts` passed 11 tests.
- `pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1` passed 201 tests across six files
  and cleared its coverage thresholds with 96.85% lines and 88.38% branches. App typecheck
  and lint passed, with six existing CSS warnings.
- `pnpm --filter @jeswr/personal-agent exec vitest run src/pilot/review-fixes.test.ts`
  passed 17 tests, including mandate revocation and reissue.
- Daemon build and typecheck passed in an isolated copy after
  `pnpm --filter '@jeswr/app-agent-daemon...' install --offline --frozen-lockfile --ignore-scripts`
  and compilation of the missing workspace dependencies. The worktree lacks the daemon's
  dependency links. In the copy, `pnpm --filter @jeswr/app-agent-daemon test test/outbound.test.ts`
  passed all 24 tests.
- `node scripts/check-no-trace-change.mjs` passed. The worktree diff confirms all committed
  reference traces, outlines and `scenario-runs.json` are unchanged.
  `pnpm run check:agent-layers`, `pnpm run check:rdf-discipline`,
  `pnpm run check:app-duplication` and `git diff --check` passed.

The headless host still has the previously reported live trace retention follow-up.
Playwright requires loopback and the full Turbo gate would regenerate reference traces.

## Review round 1 fixes (60-06d-c)

- A recipient-constrained pay prohibition applies when the payee is unverified.
  A constrained permission requires a verified offeror matching the order and
  compensation duty. P3 enforces that requirement on scoped releases.
  The reference README documents the shared payee adapter and first-match
  permission order in the built-in evaluator.
- Baseline mandate reload checkpoints the highest installed version and digest per
  mandate id. A durable reopen refuses a lower version or changed content at the
  saved version. The writer appends the grant before the valid verification, so a
  failed second append leaves the old policy active and no valid verification for
  that attempt. The authorization-server loader is startup-only and reload returns
  the typed `authorization-grant-reload-unsupported` refusal.
- Store-limit exceptions record CM-12 `limit-exceeded` at P5. P6 asks for approval
  of the exact order and records `approval-given` when the approval is used.
  The host outline snapshots pin those codes. Payment approval scope comes from
  the RDF intent view.
- Store status controls startup pins. Peak's first inbound offer and its ensuing
  exchange use the retail register for the relevant operation and the actor key's
  installed party binding. Fleet still reaches a trust question.
- Live gate questions include their action digest. `pending()` returns the gate's
  chat text and includes rule text when supplied. The scenario exporter preserves
  the existing published question metadata.

Before the fixes, four reference regression tests failed. A held agreement paying
a third party bypassed its recipient prohibition, an owner-signed replacement
displaced an authorization-server grant, a durable reopen accepted a stale mandate,
and a failed second append left a valid verification. Four host regressions also
failed. P5 and P6 used the wrong codes, Peak's first inbound admission lacked a
register decision, and a question without rule text threw. The companion
recipient-permission test already denied the unverified payee and was retained.

### Verification

- Reference compile with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
  Reference and app typechecks and lints passed. The reference RDF pipeline reported
  0 failures and 216 existing allowances. App lint reported six existing CSS warnings.
- The reviewer's prohibition probe now returns `prohibited` for an unknown payee
  or Fleet and `permit` for Stride. The scoped `neq` permission still requires a
  verified payee and excludes Fleet.
- Reference `pnpm exec vitest run --maxWorkers=2` over
  `payment-mandate-reload.test.ts`, `authorization-grant.test.ts`,
  `settlement/payment-checks.test.ts`, `loadable-stores.test.ts`,
  `state-rdf.test.ts` and `state-file-format.test.ts` passed all 105 tests.
- Reference `pnpm exec vitest run test/trace-linked.test.ts test/scenario-runs.test.ts
  --maxWorkers=1` passed all 11 tests. An earlier run caught a mismatch between
  the raw linked-scenario events and the published question fields. Applying
  compatibility at scenario trace assembly resolved the mismatch.
- `pnpm exec vitest run --config vitest.browser-platform.config.ts` passed 11 tests.
  `pnpm exec vitest run --config eval/e0/vitest.config.ts` passed 17 tests.
- `pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1` passed all 202 tests
  across six files and met the coverage thresholds with 96.91% lines and 88.40% branches.
- `pnpm --filter @jeswr/personal-agent exec vitest run src/pilot/review-fixes.test.ts`
  passed all 17 tests. `pnpm --filter @jeswr/app-agent-daemon test test/outbound.test.ts`
  passed all 24 tests in an isolated offline copy using the current reference build.
  The worktree's direct daemon run could not resolve `@jeswr/agent-audit`.
- `node scripts/check-no-trace-change.mjs` passed. The Git diff for all committed
  reference traces, outlines and `scenario-runs.json` is empty. The agent-layer,
  RDF-discipline and app-duplication guards and `git diff --check` passed.

The full reference `pnpm run test` attempt ended before a clean result. The
catalogue test reported 163 live or authenticated recorded paths against 168 in
the manifest. The five missing paths require the optional `sparq-zk-result/5`
adapter. A diagnostic run matched every runnable path, and the untouched HEAD
reproduced the same five blocked paths. The focused rerun resolved the
linked-trace failures from the broad attempt.

Playwright requires a loopback server. The full workspace Turbo gate includes the
reference build that regenerates traces. The changes are uncommitted.
