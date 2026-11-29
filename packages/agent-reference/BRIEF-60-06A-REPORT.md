<!-- AUTHORED-BY Codex GPT-6.2 Sol -->

# Brief 60-06a report

## Changes

- Added `src/platform/index.ts` with 43 native Node re-exports and package-relative
  `packageFile` and `packageText` helpers.
- Routed imports through the platform module in 55 existing engine files.
  The five bundled reads in `wire/{contexts,document,store-contexts,vocabulary}.ts`
  use the helpers. The JSON-LD contexts still go through the existing pinned-hash checks.
- Added `test/platform-seam.test.ts`, the README's Platform section, and this report.
  The existing package export map and entry points are unchanged. The existing
  wildcard also resolves the new compiled platform file as a deep import.

### Existing files under `src/`

| Directory | Files (all `.ts`) |
| --- | --- |
| `src/` | setup |
| `bindings/` | a2a, bytes, email-mime |
| `core/` | canonical |
| `derive/` | cache, adapters/sparq-aggregate, adapters/sparq-zk-query, adapters/sparq-zk-result |
| `domains/` | purpose-store, scheduling |
| `engine/` | compare, load, refused-values, run |
| `eval/` | faults |
| `fixtures/` | mortgage |
| `gates/` | inbound |
| `mechanisms/` | dataset-query, merkle-log, selective, sparq-policy |
| `model/` | named-values, sparq-query |
| `profile/` | mortgage |
| `reference/` | keys, mortgage |
| `runtime/` | agent |
| `settlement/` | acp/provider, ap2/sdjwt, eip3009, http, mpp/objects |
| `standins/` | did, solid-inbox, storage, webid |
| `store/` | ledger, state |
| `wire/` | attachments, authenticity, bounded-json, carrier-envelope, contexts, did, document, evidence-jws, inspect, jws-compact, message-packet, recorded-message, store-contexts, store-quads, strict-json, vocabulary |

## Tests

Before implementation, all three new tests failed. The TypeScript AST scan found
94 direct Node imports or globals across 55 files. The identity and bundled-file
tests failed because the platform module was absent. All three pass now.

Commands run under Node 24.22.3, from `packages/agent-reference` unless indicated.

| Command | Result |
| --- | --- |
| `pnpm exec tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` | Passed. |
| `pnpm run typecheck` | Passed. |
| `pnpm run lint` | Passed. The RDF pipeline reported zero failures and 216 existing allowances. |
| `pnpm exec vitest run test/platform-seam.test.ts` | Three passed after the change. |
| `pnpm exec vitest run` | Reported four failures and gave no final totals before I interrupted it after 50 minutes (exit 130). The ingress state, catalogue count and labels manifest assertions reproduced on clean `HEAD`. The pod-mirror scenario exceeded its 120-second timeout and passed in a focused rerun. |
| `pnpm exec vitest run test/oracle.test.ts test/scenario-runs.test.ts test/wire.test.ts test/platform-seam.test.ts` | 25 passed across four files. |
| `pnpm exec vitest run --config eval/e0/vitest.config.ts` | 17 passed. |
| `vitest run test/engine.test.ts test/sparq-zk-result.test.ts -t 'loads every declared case\|really proves and verifies'` (isolated copy) | Both selected tests passed with the SHA-verified offline `sparq-org-zk-result-0.1.8.tgz` in the copy's `.sparq/` directory. |
| `vitest run test/labels.test.ts` (isolated copy with the same archive) | Five passed. |
| `pnpm exec vitest run test/pod-mirror.test.ts --maxWorkers=1` | Three passed. |
| `pnpm exec vitest run --reporter=verbose --maxWorkers=4` (seven-minute diagnostic) | Reproduced the ingress failure and reported four timing-sensitive failures. Each of those four passed in a focused `--maxWorkers=1` rerun. |
| `node scripts/check-no-trace-change.mjs` | Passed before and after the change. Both scenario runs preserved the checked traces, outlines and manifest rows. |
| `pnpm run check:agent-layers` (workspace root) | Passes. On review, Claude kept the Sparq aggregate adapter's direct `createRequire` import (the guard's one CommonJS exemption) instead of re-exporting it from the platform module. |
| `git diff --check` | Passed. |

A TypeScript AST comparison against `HEAD` verified the 55 edited files had the
same non-Node imports and source statements apart from the five bundled reads.
Git status was clean for generated sources, traces, outlines, scenarios, the
scenario manifest and scripts.

## Remaining work and proposed tracker beads

- The profile-refused ingress test was reconciled with sender-rate accounting on the
  stop branch (70873f163).
- Provision the pinned result-proof archive for offline full-suite runs. The
  default worktree and a clean `HEAD` snapshot both counted 163 of 168 catalogue
  paths without it. The labels test also expected the manifest to mark those five
  paths as blocked when it inspected them without the archive. Both failed
  assertions passed in the isolated reruns with the archive.
- Confirm PR #694 is merged before integrating this lane. The offline worktree
  starts at `b01420a58`, the local tip of the #694 branch, which is outside the
  local `origin/main` history.

## Review (Claude, round 1)

PASS. Lows carried forward: the seam test does not flag `process.getBuiltinModule(...)`, and the
browser lane must embed the vocabulary files (the `new URL(name, packageRoot)` reads are not
visible to a bundler) and keep the sparq adapters out of the browser build.
