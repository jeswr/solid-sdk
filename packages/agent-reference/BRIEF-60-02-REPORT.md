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

## Remaining work before review round 1

- A well-formed forged hint naming a pinned key can reach cryptographic verification until the verified key window is full. The wire hint alone cannot distinguish the forgery from the pinned sender. A proposed follow-up to sst-ans.28 is to use an authenticated carriage identity to bound these attempts without giving outsiders a way to exhaust the pinned sender's quota.
- A signed stop blocks new releases after the instruction is applied. I/O already started by a provider can still finish. A proposed follow-up is to expose cancellation and its outcome where a provider supports it.
- The independent review and stop scenario belong to the following lanes. The full workspace gate would rebuild the engine and generate traces. This lane used the package's direct TypeScript compiler and left the scenarios, outlines, traces and generated source unchanged. The changes are uncommitted.

## Review round 1

- `src/runtime/agent.ts`, `src/gates/inbound.ts`, `src/runtime/carriage-gate.ts`, `src/wire/message-packet.ts` and `src/core/limits.ts` bound failed signed verification globally. When that window fills, a pinned key or one of the 256 recently verified discovered keys can proceed by proving possession locally. A forged hint alone reaches neither the full integrity gate nor register or WebID discovery at that point. A forged hint for a known key still costs a bounded local proof check. A hard cap on those local checks while preserving genuine traffic for the same public key would require an authenticated carriage signal.
- Exact redeliveries or previously seen message IDs use the duplicate window, capped at four entries or the configured sender limit, whichever is lower. The exact-wire check includes RDF attachments and applies before discovery, including after restart. Replay integrity and conflict checks still run within the duplicate quota. Unsigned messages and address-only email share their own window. The 256 active discovered-sender slots are separate from slots for the actor keys in the pinned trust store.
- Rate refusals emit the reason-only trace and do no runtime snapshot or evidence ledger write. The runtime batches refusal totals into one ledger entry at its next ordinary checkpoint or on `close()`, which also flushes dirty counters. An abrupt crash can lose window increments and aggregate refusal counts since the last checkpoint. For the file-backed ledger, the corresponding uncheckpointed audit suffix can also be lost on recovery. The recent discovered-key cache is process-local and is rebuilt by successful verification after a restart.
- `src/mechanisms/statements.ts`, the runtime and the RDF approval store enforce positive safe-integer sequences and a configurable future skew for signed principal instructions, defaulting to 60 seconds. The approval cutoff is the later of the signed stop time and the runtime receipt time, and successive stops can only advance it. Reconciliation can still observe an uncertain effect after resume. Any new attempt must be authorized without a pre-stop approval. Older approval records without a timestamp are ineligible for retries after a stop.

The pre-change run of `sender-rate`, `principal-stop` and `durable-capabilities` reproduced eight failures. They covered forged hints reaching integrity, replay consuming sender quota, refusal writes, unsigned traffic blocking discovered senders, discovery exhausting pinned slots, a consumed approval allowing an effect retry, and two skew tests. The unsafe-sequence assertion already passed with Zod's integer validation and remains covered at the configured skew boundary. A separate check reproduced a missing RDF attachment reaching full integrity after saturation. It now fails at the local proof check before WebID discovery.

| Verification from `packages/agent-reference` | Result |
| --- | --- |
| `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` | Passed. |
| `pnpm exec tsc -p tsconfig.json --noEmit` | Passed. |
| `pnpm exec biome check --diagnostic-level=error` on changed TypeScript files and `git diff --check` | Passed. |
| `pnpm run check:rdf-pipeline` | Zero failures. The existing 216 allowlisted sites remain. |
| `pnpm exec vitest run --maxWorkers=1` on `principal-stop`, `sender-rate` and `task-budget` | 17 passed. |
| The same Vitest command with the three suites plus `state-file-format`, `state-rdf`, `durable-capabilities`, `approval-release`, `carrier-bounds`, `runtime-packets`, `scenario-runs` and `oracle` | 97 passed across 11 suites, including all six scenario and oracle tests. |
| `pnpm exec vitest run --maxWorkers=1 test/engine.test.ts`, split into the catalogue test and the other ten tests | Ten passed. The catalogue assertion still reports 163 of 168 paths, matching the baseline failure from the five result-proof paths that need the offline-unavailable `sparq-zk-result/5` adapter. |

Deferred tracker items from the review are access withdrawal while stopped, recipient-bound statements still signed while stopped, and a stop waiting behind `exclusive()`.

## Review round 2

- Failed signature verification and duplicate redelivery now checkpoint their ledger entries before returning. File-backed recovery tests reopen the runtime without a graceful close, force suffix recovery, and check that the recorded entries survive. The failed signature test covers the verification result, integrity check, gate decision, and rejection.
- Rate refusals stay in memory until the next checkpoint or normal close. The batch records the total, the number of details dropped, and the last 64 refusal times and wire digests. Address-only email uses the prose digest. Oversized or unrecognized input records a null digest when the bounded wire digest is unavailable.
- Duplicate quotas are keyed by the verified signing thumbprint. The snapshot retains the thumbprint for exact redeliveries across restart. Each key gets up to four duplicates per window, capped by the configured sender limit. Pinned keys have reserved slots, and at most 256 discovered keys get active duplicate buckets. Unsigned traffic and exact replays from old snapshots without a saved thumbprint use the shared duplicate bucket.

An abrupt crash can still lose the uncheckpointed refusal batch, including its total, dropped count and retained digests and times. It can also lose sender-window increments since the last checkpoint. A completed failed-verification or duplicate checkpoint survives suffix recovery.

The baseline sender-rate run reproduced four failures. Another sender's recorded reply was blocked, both crash-recovery tests lost their audit entries, and the refusal batch lacked the bounded details. All four regressions pass with the fix.

The 11 Vitest suites passed all 110 tests. The run covered `principal-stop`, `sender-rate`, `task-budget`, `durable-capabilities`, `state-rdf`, `state-file-format`, `scenario-runs`, `needed-claims-scenarios`, `seam-scenarios`, `oracle`, and `oracle-snapshot`. The oracle matched all 163 paths, including six SHA-verified aggregate recordings. The direct TypeScript compile and generated-file copy, package typecheck, Biome, RDF pipeline check, and `git diff --check` also passed.

Deferred for the tracker are the per-message canonicalisation cost of the local Data Integrity proof check and the stop cutoff that can sit up to the configured skew in the future.

## Review round 3

- Failed signed verification evicts the hinted key from the recent-sender cache. If the shared unattributed window has no capacity, the runtime returns `bounds-exceeded` and defers the refusal to the existing aggregate checkpoint. Verification failure details are written only when there is capacity to checkpoint that failure.
- The compact JWS and RDF document paths check the shared window before invoking the directory for a selected discovery configuration. These configurations require a current directory result, so their traffic resumes as the window frees capacity. Ordinary pinned traffic can still proceed on a valid local proof.
- The README specifies that the refusal list retains the latest 64 entries.

All three new regressions failed on the previous revision. The withdrawn discovered and pinned WebID cases exceeded the window and still performed resolver lookups and state saves. An exact replay after removal of its pinned key also wrote ledger entries and saved state after the window filled. The tests check for `bounds-exceeded` and zero writes in all three cases, plus zero lookups for both WebID cases.

All 118 tests passed across `principal-stop`, `sender-rate`, `task-budget`, `durable-capabilities`, `state-rdf`, `state-file-format`, `scenario-runs`, `needed-claims-scenarios`, `seam-scenarios`, `oracle`, `oracle-snapshot`, `webid`, and `did`. The oracle matched all 163 paths. The direct TypeScript compile and generated-file copy, package typecheck, Biome, and RDF pipeline check also passed.

## Review round 4 (fixed by Claude)

A failed signed verification evicted the cached key named by the unverified header hint, so a forgery naming a recently verified sender's kid could evict it and, once the shared window was full, starve that sender. The cached key is now evicted only when the failed message proves possession of it (`provesSender`), which is the withdrawn-directory-entry case from round 3. New test: "does not let a forged hint evict a recently verified sender's cached key" (fails before, passes after). 89 tests pass across the stop, limit, durability, state, scenario and oracle suites.
