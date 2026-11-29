<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09) -->
# Brief 60-09 report

Implemented Direct HTTP for signed messages at `POST /awp/exchange`. The handler accepts plain requests and passes the original bytes to the runtime. The Node adapter enforces framing, size, concurrency and deadlines. The guarded client uses the runtime's pinned endpoints and retries an interrupted delivery once with the same bytes. The runtime verifies `inReplyTo` against the local outbox before dispatching a reply.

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
