<!-- AUTHORED-BY Codex GPT-6.2 Sol -->

# Brief 60-06c report

## Files changed

- `src/store/ledger.ts` loads a verified copy of saved entries, restores its head
  and range-commitment mode, and returns entries after a known checkpoint. The
  optional `expectedHead` also detects a truncated or mismatched saved chain.
- `src/store/state.ts` normalises a saved state object or snapshot text. It
  exposes the stored JSON text and counts saves from zero for each store instance.
- `src/host.ts` exposes the runtime, stores, signing, trust, tracing, carriage,
  and the settlement and mortgage pieces an embedding host needs.
- `src/domains/purpose-store-core.ts` holds the shared purpose-bound enforcement
  logic. `src/domains/purpose-store.ts` retains the existing file-backed
  constructor and storage operations. The mortgage handlers in
  `src/domains/mortgage.ts` and `src/engine/handlers.ts` depend on the shared store.
- `src/fixtures/credentials.ts` holds the fixture helpers used by
  `src/fixtures/mortgage.ts`, `src/reference/fixtures.ts`, and
  `src/reference/main-fixtures.ts`. The scenario helper in
  `src/scenarios/common.ts` preserves its existing exports.
- `src/profile/mortgage.ts` imports the packaged mortgage profile as JSON.
  `src/engine/schema.ts` and `src/engine/load.ts` share the same profile validation
  for the packaged document and file-loaded profiles.
- `test/loadable-stores.test.ts` exercises the reload and host import contracts.
  `test/helpers/payment.ts` shares the payment fixture with
  `test/durable-capabilities.test.ts`.
- `README.md` documents the host checkpoint sequence.

## Tests

The new tests were written before the implementation. All 14 failed in the
first run. I corrected the mortgage fixture wiring and confirmed that the
finished tests also fail against the original engine source in a temporary
copy. That run reached the missing snapshot API in the mortgage, monthly spend,
stop and budget cases. The other failures were the missing revision, ledger
load and delta methods, and host module. All 14 tests now pass.

All package commands used Node 24.22.3.

- `pnpm exec tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`
  passed. A Node import through `@jeswr/agent-reference/host` passed.
- `pnpm run typecheck` and `pnpm run lint` passed. The RDF pipeline reported
  zero failures and 216 existing allowances.
- `pnpm exec vitest run test/loadable-stores.test.ts test/platform-seam.test.ts`
  passed all 17 tests.
- The full `pnpm run test` reported failures in `test/engine.test.ts` and
  `test/labels.test.ts`. Both reproduced against the original source in a
  temporary copy. The engine test counts 163 runnable or recorded paths and
  the manifest expects 168. The labels test expects those same five paths to
  appear as blocked in the committed manifest when the optional SPARQ
  result-proof adapter is absent. The mounted archive
  `sparq-zk-result-7a56f943.tgz` passed its checksum check, but the engine
  rejected its exports because the required `testIssue` function was missing.
  The full run remained active without final totals after 45 minutes. Its
  output is in `/tmp/awp-loadable-suite.log`.
- `pnpm exec vitest run test/oracle.test.ts test/seam-scenarios.test.ts`
  passed all 23 tests. The oracle matched decisions, reasons, and check
  positions for all 163 paths it covers.
- `pnpm exec vitest run --config eval/e0/vitest.config.ts` passed all 17 tests.
- `AWP_STORE_RDF=1 pnpm exec vitest run test/loadable-stores.test.ts -t 'normalises a loaded snapshot'`
  passed.
- The downstream `personal-agent` purpose-store and industrial tests passed
  all 11 cases using the compiled engine and the installed dependencies in a
  temporary copy. The downstream protected-disclosure tests require a loopback
  listener.
- `node scripts/check-no-trace-change.mjs` passed. Both checked scenarios
  preserved their traces, outlines, and manifest rows.
- `git diff --check` passed. No tracked traces, outlines, generated sources,
  or scenario manifest changed.

## Follow-up

IndexedDB integration belongs to 60-06f. The full workspace gate includes the
trace-generating build, so verification used the package commands above.
A proposed tracker bead would make the offline catalogue and labels tests account for the
five manifest paths that require the optional SPARQ result-proof adapter.

## Review round 1 fixes


- Runtime saves now record the memory ledger head in the state snapshot. Creation
  rejects a restored ledger paired with a snapshot whose head is missing or differs.
  A successful reload checkpoints the startup records as well.
- `MemoryLedger.from` requires `expectedHead`. The README explains that the
  unkeyed chain detects corruption and can be recomputed by someone with write
  access to storage. Detecting rollback of a complete older checkpoint requires
  a monotonic counter outside browser storage, deferred to 60-06f.
- The shared `PurposeBoundStore` validates versioned snapshots returned by any
  persistence backend before restoring items, tombstones, or audit evidence.
  Removed the duplicate author marker from the payment test helper.
- `MemoryStateStore.from` still checks the version and fills in missing fields.
  The legacy JSON file-state loader has no shared snapshot schema to reuse.

Before the fix, seven regression checks failed. They covered both mismatched
state and ledger directions, a missing state checkpoint, a missing ledger head,
invalid purpose-store versions and tombstones, and the mortgage round trip's
comparison of the saved state head with the ledger head.

- The trace-safe compile (`npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`),
  the Node import of the host entry point, `pnpm run typecheck`, and `pnpm run lint`
  passed. The RDF pipeline reported zero failures and 216 existing allowances.
- `AWP_STORE_RDF=1 pnpm exec vitest run test/loadable-stores.test.ts` passed all 20 tests.
  The e0 suite passed all 17 tests. The downstream purpose-store and industrial
  suites passed all 11 tests against the compiled package.
- The loadable-store, durable-capability, platform seam, and file-ledger suites
  passed all 69 tests with `--maxWorkers=1`. The oracle and scenario seam suites
  passed in the combined run, which lost a worker in the file-state suite. A
  single-worker rerun of `test/state-file-format.test.ts` with a 6 GiB Node heap
  passed all 43 tests after a 2 GiB attempt exhausted its heap.
- The full `vitest run --reporter=dot` reached its eight-minute limit before
  producing totals. Running `test/labels.test.ts` separately passed four tests
  and reproduced the known manifest failure for the five paths that require the
  optional SPARQ result-proof adapter.
- `node scripts/check-no-trace-change.mjs` passed. The mortgage and payment runs
  preserved their traces, outlines, and manifest rows. `git diff --check` passed.

## Review (Claude, round 2)

PASS. Lows filed as sst-ans.73 for the host persistence step (60-06f): the head check covers only
reloaded ledgers, so a stale state with a fresh `MemoryLedger` still starts; the check uses
`instanceof MemoryLedger`; a just-created runtime has no saved head until its first step.
