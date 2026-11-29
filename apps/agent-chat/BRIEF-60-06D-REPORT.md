<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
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
