<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-b) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-c) -->
# Brief 60-09 report

Implemented Direct HTTP for signed messages at `POST /awp/exchange`. The handler accepts plain requests and passes the original bytes to the runtime. The Node adapter enforces framing, size, concurrency and deadlines. The guarded client uses the runtime's current endpoints (falling back to its pinned peer endpoints) and retries an interrupted delivery once with the same signed message. Each POST, retry and synchronous reply goes through `AgentRuntime.transmit`, which checks current authority and records the outcome durably. A further client send of a delivered message throws `DirectHttpTransmissionError` with status `duplicate` without sending; an identical inbound retry can recover the same synchronous reply only while its disclosure still holds. HTTP 200 and 202 count as accepted carriage, including a 202 that refuses the message; redirects, 4xx and 503 count as rejected, while other statuses or malformed responses leave delivery unresolved. The runtime verifies `inReplyTo` against the local outbox before dispatching a reply.

The `transport-direct-http-live` mortgage run uses two separately keyed runtimes and schedules deferred replies through their handlers. All 184 outline entries match the published baseline. Each message hop in the recorded trace reports its method, path and HTTP status as untrusted carriage metadata.

## Files changed

- `src/bindings/direct-http.ts` adds the handler, listener and client.
- `src/runtime/agent.ts`, `src/runtime/carriage-gate.ts` and `src/wire/carriage.ts` add signed reply correlation and malformed-frame reporting.
- `src/engine/carriage.ts`, `src/engine/matrix.ts`, `src/engine/run.ts`, `src/engine/schema.ts` and `src/profile/configurations.ts` select, run and trace the binding.
- `scenarios/mortgage-core.json` and `schemas/agent-scenario.schema.json` declare the configuration and its authoring schema.
- `test/fixtures/fixture-digests.json` records the new digest for the intentionally extended mortgage fixture.
- `test/direct-http.test.ts` and `test/direct-http-adversarial.test.ts` cover the baseline comparison, loopback exchange and hostile input. The retry test verifies that a lost reply and a changed replay leave one durable ticket allocation.
- `traces/mortgage-core--transport-direct-http-live.json` and `outlines/mortgage-core--transport-direct-http-live.json` provide the recorded evidence. `traces/index.json` and `scenario-runs.json` index the new run.
- `conformance/01-core.json`, `conformance/10-transport.json` and `conformance/20-baseline.json` cite the Direct HTTP evidence for CORE-L-8, TR-1, TR-4, TR-5, TR-8 and the transport portion of BL-1.

## Verification

The first run of the two new test files failed before implementation. Both mortgage tests reported an unknown configuration. The adversarial suite failed to load because the binding module was absent.

- `pnpm exec vitest run test/direct-http.test.ts test/direct-http-adversarial.test.ts test/conformance-matrix.test.ts` passed 36 tests. The loopback test skipped on `listen EPERM`.
- `pnpm exec tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`, `pnpm run typecheck`, `pnpm run lint` and `node scripts/export-schemas.mjs --check` passed. The package lint reported existing diagnostics and zero RDF pipeline failures.
- `node scripts/run-scenarios.mjs --scenario=mortgage-core --configuration=transport-direct-http-live --record-outlines` recorded one run with no disagreement. I then recorded the worktree version with `--no-linked` so the new evidence consists of files whose formats allow an authorship marker. Existing trace and outline contents were preserved.
- The recorded JSON passed the trace schema check and both recorded and recomputed outlines matched the baseline. `git diff --check` and `pnpm run check:app-duplication` passed.
- The targeted transport confinement comparison returned no differences for the live mortgage run. The added-exchange regression also produced its expected changed verdict on the final code and on `HEAD`. A clean-snapshot Vitest worker exited unexpectedly during the all-scenario confinement sweep. I stopped the full confinement rerun after the targeted checks passed.
- `pnpm exec vitest run --config vitest.browser-platform.config.ts` passed 11 tests. `pnpm exec vitest run --config eval/e0/vitest.config.ts` passed 17 tests.
- A final regression run across direct HTTP, conformance evidence, linked trace stability, graph ingress and attachment carriage passed 59 tests and skipped the loopback test. The 20 adversarial tests also passed after tightening the tamper and correlation assertions.
- `node scripts/migrate-fixtures-jsonld.mjs --check` verified 145 fixture digests. `pnpm exec vitest run test/fixtures-jsonld.test.ts` passed all 10 tests.
- An initial package-wide `pnpm test` run was interrupted after the focused reruns. The focused checks confirmed fixes for legacy description advertisement and fixture digest drift. On the final code, `test/engine.test.ts` passed 10 tests and failed one catalogue count assertion. The manifest has the same 168 baseline run rows as `HEAD`. Five of those rows require the unavailable optional SPARQ result-proof adapter, so the live test counts 163.

## Remaining verification and proposed tracker beads

- Run the mortgage loopback test on a CI worker that allows socket binds. The lane sandbox denied the bind before the socket exchange.
- Make the engine catalogue count assertion account for the five recorded result-proof paths when the optional adapter is absent.
- The workspace gate was omitted because it invokes the package build, which regenerates the trace corpus.

## Review round 1 fixes (60-09-b)

The earlier loopback verification had no passing result. Round 1 reproduced a failure after
a successful bind on Node 24. The engine loaded a dependency that installed a global undici
dispatcher, and the root guarded fetch refused the send. The binding now lazily creates a
guarded fetch with its own DNS-pinning transport on Node. The browser bundle uses the browser
platform implementation. The client requests identity encoding. No dependency or agent-layer
allowlist change was needed.

The inbound deadline now ends after the body is read. Once the runtime starts processing, the
listener holds the work slot and returns the runtime's response when it completes. The listener
caps header and keep-alive time at one second and reserves 32 connections above the in-progress
cap. The regression test for slow runtime processing reproduced the premature 408 before the fix.

The mortgage test and new socket regressions skip only when a standalone loopback bind probe
returns `EPERM`. They cover engine-first sends, identity encoding, a 307, one byte-identical
retry on resets, truncation and timeouts, response size bounds, request framing, slow request
bodies and a burst of idle sockets. The sandbox denied both the standalone bind and the
reviewer's probe, so real-socket verification remains outstanding here.

TR-5 now cites the unit test for retry and one durable effect, along with the new socket cases.
TR-8 cites the signed refusal and reply tests for the synchronous HTTP cases, and the live trace
for deferred 202 exchanges and untrusted metadata. The authoring markers were corrected in the
three conformance files. These files are authored evidence with no pinned digest.

### Verification

- `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` and `pnpm exec tsc -p tsconfig.json --noEmit` passed. The initial test typecheck caught use of `Promise.withResolvers` under the ES2023 target. The regression now uses fake timers with ordinary promises.
- Vitest with `--maxWorkers=1` passed 79 tests across Direct HTTP, conformance, transport bindings, graph ingress, attachment carriage and the browser import graph. Eleven tests skipped on the `EPERM` probe. The final Direct HTTP and conformance rerun passed 37 tests with the same 11 skips.
- `node scripts/check-no-trace-change.mjs` reported 279 runs, zero disagreements and five blocked paths for both scenarios. The traces, outlines and manifest rows were preserved.
- `node scripts/check-agent-layers.mjs` from the repo root, `pnpm exec biome check --diagnostic-level=error src test` and `git diff --check` passed.
- An esbuild smoke check confirmed the browser bundle includes the browser platform and excludes the Node guarded-fetch implementation. The first assertion matched a zero-byte disabled module from a dependency. Checking the included implementation files passed.

## Platform seam (60-09-c)

The listener now obtains its HTTP types and Node's original `createServer` through the
platform module. The browser platform throws a clear error when asked to listen. The
guarded client loads lazily on first use. The Node loader uses `@jeswr/guarded-fetch/node`,
and the manifest and browser Vitest config resolve the browser loader to the root
`createGuardedFetch`. The engine-first socket regression still exercises the real send path.

The listener uses the same capped interval for its header timer and for the expiry
carried into the body read. The socket suite now checks that a stalled body receives
a 408 within the two-second probe window even with a ten-second configured deadline.

- The platform seam and Direct HTTP suites passed 25 tests. Twelve tests skipped
  on the existing loopback bind probe and remain to be run outside the sandbox.
- The browser platform config passed 11 tests. The browser platform, static graph,
  and usage tests passed another 15. An in-memory esbuild check of all three entry
  points resolved the browser platform and browser guarded-fetch loader.
- The no-trace compile, typecheck, agent layer guard, and Biome check passed.
- `check-no-trace-change` reported 279 runs, zero disagreements and five blocked
  paths for each scenario. Both reruns preserved the traces, outlines, and manifest rows.
