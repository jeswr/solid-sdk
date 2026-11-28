<!-- AUTHORED-BY Codex GPT-6.2 Sol -->

# Brief 60-02 engine stop and limits

## Changes

- `src/mechanisms/statements.ts` defines the signed principal instruction and signing helper. `src/runtime/agent.ts` checks the pinned principal key, target actor, instruction type, validity window and increasing sequence. A stop cancels pending and unused approvals. An approval issued at or before the stop instant cannot authorize a fresh release, even if the same action is proposed again.
- `src/gates/outbound.ts` records `stopped-by-principal` at limits and approval and renders the principal-facing line. Invocations, deliveries, protocol refusals and local effects are held while stopped. The runtime suppresses duplicate replies and pauses provider hand-off of existing outbox entries. Inbound admission and storage continue.
- `src/core/limits.ts`, `src/gates/inbound.ts`, `src/runtime/carriage-gate.ts` and `src/wire/message-packet.ts` add a sliding sender rate limit. It uses a bounded proof hint before verification and the verified key thumbprint afterwards. The default is 64 messages per key per minute, with 256 live key buckets and a shared bucket of up to eight unattributed messages. A refusal returns `bounds-exceeded` without bucket details.
- The outbound gate enforces 64 actions per minute and 128 core proposals per task by default. Hosts may override the limits. An over-budget action can be held for exact approval where the mandate permits. Spend refusals still use `limit-exceeded`. A provider hand-off delivers the same signed action and does not charge its budget a second time.
- `src/store/state.ts` and `src/model/store/state.ts` persist the stop, sequence and counters in the existing RDF snapshots. `src/runtime/retention.ts` retires counters for compacted conversations and local tasks. `src/runtime/transmission.ts` exposes the provider refusal reason.
- Added `test/principal-stop.test.ts`, `test/sender-rate.test.ts`, `test/task-budget.test.ts` and their shared fixture. Extended the durable payment and RDF snapshot tests and updated the generic section inventory.

## Verification

- Before implementation, the four stop tests failed because the runtime had no stop method, the two sender tests failed because traffic beyond the quota was accepted or reached verification, and the three budget tests failed because excess actions went through instead of stopping or asking for approval. The nine tests passed after implementation.
- The new tests also cover provider hand-off after a stop, an unused approval replayed against the same digest after resume, shared limits across compact JWS and RDF Data Integrity, and saturation and expiry of the verified key table.

| Command from `packages/agent-reference` | Result |
| --- | --- |
| `pnpm exec tsc -p tsconfig.build.json` | Passed. |
| `pnpm exec tsc -p tsconfig.json --noEmit` | Passed. |
| `pnpm exec vitest run test/scenario-runs.test.ts test/oracle.test.ts` | Six passed. All 163 oracle path sequences matched, including six SHA-verified aggregate recordings. |
| `pnpm exec biome check --diagnostic-level=error` on the changed source and test files | Passed. |
| `pnpm run check:rdf-pipeline` | Passed with zero failures. The existing 216 allowlisted sites remain. |
| `pnpm exec vitest run --maxWorkers=1` with the three new suites plus `state-file-format`, `state-rdf`, `durable-capabilities`, `approval-release`, `carrier-bounds` and `runtime-packets` | All 85 passed. The RDF timing assertion that exceeded 500 ms in a concurrent run passed in this rerun. |
| Regression run including `test/engine.test.ts` | 38 passed and one catalogue count failed. The same assertion failed on clean `HEAD` with 163 of 168 paths. The five result-proof paths need the offline-unavailable `sparq-zk-result/5` adapter. |
| `git diff --check` | Passed. |

## Remaining work

- A well-formed forged hint naming a pinned key can reach cryptographic verification until the verified key window is full. The wire hint alone cannot distinguish the forgery from the pinned sender. A proposed follow-up to sst-ans.28 is to use an authenticated carriage identity to bound these attempts without giving outsiders a way to exhaust the pinned sender's quota.
- A signed stop blocks new releases after the instruction is applied. I/O already started by a provider can still finish. A proposed follow-up is to expose cancellation and its outcome where a provider supports it.
- The independent review and stop scenario belong to the following lanes. The full workspace gate would rebuild the engine and generate traces. This lane used the package's direct TypeScript compiler and left the scenarios, outlines, traces and generated source unchanged. The changes are uncommitted.
