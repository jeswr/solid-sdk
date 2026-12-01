<!-- AUTHORED-BY Codex GPT-6.2 Sol -->

# Brief 60-06b report

## Changes

- Added `src/platform/browser.ts` and its Buffer, crypto, gzip and DEFLATE helpers.
  The gzip reader measures and validates each member before allocating output, then
  uses fflate to inflate and verifies the CRC. The private-key operation supports the
  synthetic Ed25519 PKCS#8-to-JWK path. The async store also supports the runtime's
  synchronous `exit` call for late transmission responses.
- Added `scripts/embed-package-files.mjs` and its generated `src/platform/package-files.ts`.
  They cover the mortgage profile, two Turtle files and six JSON/JSON-LD contexts.
- Updated the package manifest with the browser map, `embed` script and browser test
  configuration. Updated the package's `biome.json` to ignore the single generated asset
  module and documented the platform in `README.md`.
- Added `vitest.browser-platform.config.ts` and four test files in `test/platform/` for
  differential checks, asset drift, the TypeScript usage audit, and browser-aliased
  scenario and runtime tests. The audit identifies the Node-only `Buffer.compare` and
  `process.kill` calls in the file-store code.
- The worktree has no changes to engine source outside `src/platform/`, dependencies,
  package exports, the build command, traces, outlines or `scenario-runs.json`.

## Verification

Before implementation, the differential suite, usage audit and browser scenario
config failed to import the missing browser platform. Both asset tests failed
because the generator or platform was missing. The stored-block regression failed
against the initial fflate wrapper, which accepted a corrupt DEFLATE `NLEN` field.
It passed after the structural validation was added.

Commands below ran from `packages/agent-reference` with Node 24.22.3, except the
agent layer guard, which ran from the workspace root.

| Command or check | Result |
| --- | --- |
| `npx --no-install tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` | Passed |
| `pnpm run typecheck` | Passed |
| `pnpm run lint` | Passed, including the RDF pipeline check with zero failures |
| `pnpm run check:agent-layers` | Passed |
| `node scripts/embed-package-files.mjs --check` | Passed. The drift test also compares every embedded file byte for byte |
| `pnpm exec vitest run test/platform/{browser,embed,usage}.test.ts test/platform-seam.test.ts test/{principal-stop,task-budget}.test.ts` | 27 passed, including the 60-06a seam tests and the new seeded platform tests |
| `pnpm exec vitest run test/{oracle,scenario-runs,wire,platform-seam}.test.ts` | 25 passed. The Node oracle matched all 163 recorded paths |
| `pnpm exec vitest run --config eval/e0/vitest.config.ts` | 17 passed |
| `pnpm exec vitest run test/platform/scenarios.browser.test.ts` | 9 passed on the unaliased Node platform |
| `pnpm exec vitest run --config vitest.browser-platform.config.ts` | 3 direct runtime tests passed. All 6 scenario cases failed at the same startup call |
| `node scripts/check-no-trace-change.mjs` | Passed. Both isolated scenario reruns preserved the traces, outlines and manifest |
| In-memory Vite library build of `dist/runtime/agent.js` | Passed. Vite used the manifest's browser map and included `dist/platform/browser.js` |
| Standalone seeded gzip matrix on the compiled platform | 2,000 cases passed in both directions across Node's compression levels and strategies |

The browser-aliased config includes both committed `mortgage-core` configurations,
`mortgage-injected-fee`, `mortgage-out-of-limit`, `mortgage-over-ask` and
`shopping-agent` with its branches. All reach the eager import of
`src/profile/mortgage.ts` through `src/domains/mortgage.ts`.
The first stopping call is
`fileURLToPath(new URL("../../profiles/mortgage.json", import.meta.url))`
at `src/profile/mortgage.ts:7`, which throws `Error("not available in a browser")`.
The following `loadProfile` call also requires `readFileSync`. A temporary diagnostic
alias supplied only that profile through the embedded asset and passed all nine
tests, including every requested outline. The shipped config exercises the actual
browser module and still exposes the startup failure.

The no-trace compiler command was used throughout. The full Turbo gate runs
the package's trace-generating build, so validation used the commands above.
An optional full Vitest run was interrupted without totals. The 60-06a report
records that the same sweep ran for 50 minutes without a final result.

## Fixed on review (Claude)

The eager mortgage profile now loads through `packageText("profiles/mortgage.json")` with a new
`loadProfileText` that runs the same schema and rule checks as `loadProfile`. The browser-aliased
scenario suite passes (9 of 9), and `scripts/check-no-trace-change.mjs` still reports both scenario
runs preserve the traces, outlines and manifest rows.

## Review round 1 fixes

- The browser platform now derives Ed25519 public JWK and DER SPKI from its PKCS#8
  private keys and supports `sign(null, bytes, key)`. The comparator skips malformed
  mandate evidence during slot matching and propagates unexpected failures.
- The embed test checks literal `packageFile` and `packageText` arguments against the
  generated list, which the drift test verifies against the generator. Pinned context
  reads now use literal paths and retain their hash checks. The seam test flags
  `process.getBuiltinModule`.
- The static graph test walks the package source from the browser platform and all
  three Errand entry points. The optional SPARQ aggregate, ZK query and ZK result
  archive loaders load lazily. The browser map substitutes a throwing stub for them,
  so the browser bundle also resolves without the optional archives on disk.

Before the fixes, the differential and unsupported-key tests hit the browser crypto
stub, the invoice baseline failed with “an effect followed a stop,” and the comparator
hid the injected signing error. The graph test found the aggregate adapter's `module`
import, and the embed test found two computed names. A negative fixture confirmed
that the guards reject `process.getBuiltinModule`, a missing asset and a computed name.

| Verification | Result |
| --- | --- |
| Browser scenario config | 11 passed, including every `pay-an-invoice` baseline outline and the comparator error regression |
| Platform and seam tests | 21 passed, including 2,001 Ed25519 differential vectors |
| Node branch comparison, recorded joint, SPARQ, scenario-runs and wire tests | 184 passed, 23 existing skips |
| Node oracle with the hash-verified live SPARQ aggregate adapter | 2 passed. All 163 recorded paths matched |
| `eval/e0` | 17 passed |
| No-trace compile and `node scripts/check-no-trace-change.mjs` | Passed. Both scenario reruns preserved the traces, outlines and manifest |
| Package lint, typecheck and workspace agent layer guard | Passed |
| Compiled Node SPARQ loader smoke tests | Loaded the hash-verified ZK query and ZK result archives |
| In-memory Vite client bundle of all three Errand entry points | Passed with no Node built-in imports. The bundle used `solid-vc`'s existing browser mapping for the lazy `@jeswr/guarded-fetch/node` import |

The documented JSON-like scope of `isDeepStrictEqual` and the two-pass gunzip design
remain in place. The full package suite and Turbo gate were outside this verification
run. No dependency or committed trace artifact changed, and no commit was made.
