<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-19) -->
# Brief 60-19 · Errand reload and content security policy

## sst-ans.107 · Mandate ledger

On restore, Errand verifies the ledger and rechecks the mandate and its representation
through the reference runtime. During startup it reuses prior sealed verification and
grant rows when they cover the same signed mandate bytes, payload digest (including
version), representation and implementation statement. A signed spending change still
writes its own pair of rows. A recorded revocation survives reload, and a mismatch
between the saved revocation state and the ledger causes checkpoint discard.

Before the fix, ten idle reloads took each of the 13 runtime ledgers from 3 to 23 rows
(260 extra rows). The changed-mandate test recorded the new pair and then saw that pair
duplicated on the next reload. The revocation test saw the saved session discarded.
The tampered-revocation case caught a reopened session whose saved state omitted a
sealed revocation. The no-reload export test passed on the original implementation
and checks that the exported instruction matches the archived event.

## sst-ans.115 · Restore timing

The Vitest harness uses the normal host open path with a fixed clock, ten prior idle
reloads, one paid order and three searches. It opens the same saved checkpoint five
times with an in-memory storage seam. The timed phases are runtime snapshot decode
(`MemoryStateStore.from`), ledger clone and chain verification (`MemoryLedger.from`),
and the elapsed window across concurrent runtime creation. The harness also counts
full state reads. Total host time includes recovery and checkpoint preparation.
The storage seam excludes IndexedDB transfers and the harness has no browser rendering.

The host hands the already decoded state to the runtime on its first read, tracks the
state head on save, and reads the shopper snapshot for pending-question details when
there are approvals to rebuild. Each ledger read from disk still verifies the full
chain against the saved head.

| Five restore samples | Before | After |
| --- | ---: | ---: |
| Ledger rows in the checkpoint | 491 | 231 |
| Full state reads per sample | 55 | 13 |
| Snapshot decode, median | 6.6 ms | 6.6 ms |
| Ledger clone and verification, median | 8.24 ms | 3.95 ms |
| Runtime re-materialisation, median | 952.2 ms | 921.1 ms |
| Total host restore, median | 1,005.2 ms | 952.7 ms |
| Total host restore, range | 962–1,171 ms | 864–1,086 ms |

Ledger time fell by 52% on this fixture. Runtime re-materialisation dominated both
runs, and the total time ranges overlapped. The measurements cover the Node host.
The Playwright 5 s expectation is unchanged and awaits the browser run.

Run the timing harness with this command.

```sh
NODE_OPTIONS=--max-old-space-size=3072 pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1 \
  --coverage.enabled=false --reporter=verbose --silent=false +  test/host-persist.test.ts -t 'measures checkpoint restore'
```

## sst-ans.111 · Hosted CSP

Production pages carry a CSP meta tag before scripts. Vercel sends the same policy
with `frame-ancestors 'none'`. The single-file artifact deployed by the Explorer
workflow hashes its inline module and stylesheet. The dev server keeps its Vite
refresh preamble. The app uses its existing local font fallbacks.

- Same-origin assets are the only browser resource requests used by Errand. Vite's
  module-preload polyfill can fetch the emitted module URLs on the app's origin.
- `src/main.tsx` uses the hosting environment's `window.claude.use("sample")`
  capability and `src/engine/core.ts` calls the injected function. The app defines
  no live-model HTTP endpoint. The demo counterparties use the in-page direct bus.
- The Explorer link to `claude.ai` and same-origin trace handoff are navigations.
  The handoff uses session storage and the download uses a blob URL.

The bundle test initially failed because the pages build had no CSP meta tag.
The artifact hash assertion also failed before the inliner emitted the artifact
policy. The test checks that the built pages policy precedes same-origin external
scripts, confirms the Vercel header, and recalculates both artifact hashes from
the emitted HTML.

## Verification

- `NODE_OPTIONS=--max-old-space-size=3072 pnpm --filter @jeswr/app-agent-chat test
  --maxWorkers=1 --reporter=verbose --silent=false` passed all 243 tests in 13
  files. Coverage cleared every threshold at 91.98% statements, 86.83% branches,
  96.46% functions and 95.78% lines. The reporter flags display the timing samples.
- `pnpm --filter @jeswr/app-agent-chat typecheck` and
  `pnpm --filter @jeswr/app-agent-chat build` passed. Vite reported mixed static
  and dynamic import notices and its chunk-size warning. The bundle test built
  the GitHub Pages subpath and the single-file artifact within their size budgets.
- `pnpm exec biome check --diagnostic-level=error` passed with all changed paths
  supplied. The RDF discipline, app duplication, Vercel config and local-fonts
  guards and `git diff --check` passed.
- The Git diff for agent-reference, committed traces, outlines and
  `scenario-runs.json` is empty. Verification used the installed reference
  build. The workspace Turbo gate includes the prohibited reference rebuild.
- Playwright remains for the lead. The tracker was left as-is, with proposed beads
  below. There is no commit.

## Proposed tracker beads

- Profile browser restore under load with a long purchase and mortgage history,
  including IndexedDB reads and the runtime's retained-message verification.
- Set retention bounds for browser audit histories and test verifiable pruning.
- Add a production-build Playwright smoke test that collects CSP violations on
  both hosted variants and exercises reload and trace export.
