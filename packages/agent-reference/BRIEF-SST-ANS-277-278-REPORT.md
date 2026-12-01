<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278) -->

# CORE-K-3 own-list authority blocks

Base commit `b120fe529` is PR #762's round-one fix. The changes below use the existing own-list resolver at the point where each authority would be relied on.

| Gap | Fix | Regression test |
| --- | --- | --- |
| A · sst-ans.277, finding 4. Federation anchor or superior | Check the verified chain’s anchor and superiors at presentation and again at source or recipient resolution. The existing leaf veto still applies when deciding reliance on the lender. Return the blocking own-list resolution with its basis for linked traces. | Valid chains pass before a block. Blocking the anchor or superior vetoes presentation, source and recipient resolution. The inbound gate records the blocking party, and an unlisted peer still gets `no-route`. [Resolver tests](test/trust-federation-proofs.test.ts), [inbound tests](test/trust-own-list-block-boundaries.test.ts) |
| B · sst-ans.277, finding 5. Ratings service | Check the service before admitting a score and at each use of a cached score. Ordinary source or recipient acceptance remains a prerequisite. | A signed score clears the threshold before the block. Source and recipient decisions return the service's own-list entry after the block. A score presented during a block stays out of the cache. [Rating tests](test/trust-reputation-proofs.test.ts) |
| B · sst-ans.277, finding 5. Quality certifier | Require the own-list policy for a freshness exemption. Check the named certifier before resolving its certificate and again before accepting the signed certificate. Use ordinary fitness checks when the exemption is unavailable. | The mortgage index admits an otherwise stale product under a valid certificate. Blocking the certifier leads to a named own-list refusal and the product fails per-record freshness. The certificate unit test also exercises absent block-policy wiring. [Mortgage test](test/meaning-reliance-alternatives.test.ts), [certificate test](test/meaning-reliance-adversarial.test.ts) |
| C · sst-ans.278, finding 3. Retained evidence | Check a retained statement's source against the current own list before counting it for inbound coverage or outbound prerequisites. Keep the recorded statement and attach the block to the refusal. | Admit signed evidence once, then show it covers a later request or action without new evidence. A later issuer block prevents each use and appears in each gate's refusal. [Coverage tests](test/claim-failures.test.ts) |
| D · sst-ans.278, finding 7. Queued releases | Persist the parties and supporting authorities selected by successful outbound checks. Recheck them and the recipient at hand-off. Cached replies and provider transmissions use the same saved release check. | A queued mortgage acceptance is available before the block. After restart it is withheld and the refusal names the original platform, even with the negotiated-term policy removed. Separate restart cases block the original root and register while the recipient has a direct acceptance. [Platform test](test/meaning-reliance-alternatives.test.ts), [registration tests](test/trust-own-list-block-boundaries.test.ts) |
| E · sst-ans.278, finding 2. Effect recovery | Save the first attempt's authority identities with the durable attempt, including each redeeming register. After authoritative reconciliation and current action checks, recheck those identities before executing again. | The adapter reports an uncertain first attempt after a real status check and redemption. Reconciliation confirms absence. The unblocked retry uses the same key and parameters, while the blocked retry stops and names the first register after restart. [Recovery tests](test/single-use.test.ts) |

An older outbox entry can recover its deliberation platform from the installed operation policy. Complete original route provenance is available for releases written by this change. Legacy effects can recover single-use register identities from retained ledger answers and use the currently configured single-use rules. [CORE-K-3](conformance/01-core.json) remains `partly` pending published evidence across the authority roles.

## Verification

Commands ran from `packages/agent-reference` with `PATH=/opt/node24/bin:$PATH`.

| Verification | Result |
| --- | --- |
| `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` | Passed. |
| `pnpm run typecheck` | Passed. |
| `NODE_OPTIONS=--max-old-space-size=3072 npx vitest run --maxWorkers=1` on the changed and related tests | The 24-file run passed 342 tests and found one federation compatibility regression in the leaf-block control. After correcting presentation to preserve the existing leaf behavior, the four federation and own-list suites passed all 55 tests. |
| Regression tests against the original `b120fe529` source in a temporary copy | All 12 blocked cases failed on their refusal assertions. The unblocked effect retry control passed. |
| Restart regressions with `AWP_STORE_RDF=1` | Four tests passed. The snapshot round trips preserved the original outbox and effect authorities. |
| `node scripts/check-no-trace-change.mjs` | Both runs reported 311 runs, 0 disagreements and 5 blocked. The script confirmed that the traces, outlines and manifest rows matched. |
| `npx biome check` on changed TypeScript and conformance JSON | Passed with 106 warnings and 5 informational diagnostics. |
| `git diff --check` and Git status for the protected artifacts | Clean. |

The test selection excluded `test/state-file-format.test.ts` as requested.

## Merge with PR #762

<!-- AUTHORED-BY Codex GPT-6 -->

First execution and recovery share the same own-list check. The runtime checks the action's supporting authorities and required registers before register requests, after register waits, and after both record flushes. Recovery also checks the first attempt's saved authorities. Missing resolvers and malformed authority IRIs stop reliance, and block refusals carry the named own-list entry. Successful term approval checks save the deliberation platform for queued hand-off.

The merged package passed TypeScript compilation, typecheck, and lint on Node 24. The requested Vitest run passed 177 tests across 13 files, with 10 skips. Sixteen focused cases passed with RDF-backed state enabled, including restart recovery and queued hand-off. Both trace comparisons reported `322 runs, 0 disagree, 5 blocked` and preserved the traces, outlines, and manifest rows.
