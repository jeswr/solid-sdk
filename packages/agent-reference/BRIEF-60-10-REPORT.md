<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-c) -->
# Brief 60-10 report

## Implementation

- `src/runtime/agent.ts`, `src/runtime/operations.ts`, `src/runtime/transmission.ts` and `src/gates/outbound.ts` sign the runtime's implementation statement at startup, record activation before the gate uses it, and issue a new statement when the host installs a handler. The outbound gate refuses unlisted operation versions and effect adapter IDs before mandate evaluation. Readings refer to the active statement.
- `src/store/ledger.ts`, `src/model/store/record.ts` and `src/mechanisms/forum.ts` seal the statement digest into V2 entries, preserve older seals, and carry both forms through durable storage and signed record exports. Whole-record disclosure verifies the inline implementation signature before allowing it through the existing release checks.
- `src/profile/description.ts`, `src/index.ts` and `src/bindings/email-footer.ts` implement CF-10 claims, shared CF-12 validation at startup, and configuration-matched named footer wording. Legacy descriptions may retain their old claim shape. A host supplies baseline evidence through `AgentRuntimeOptions.scenarioRuns`.
- `src/engine/run.ts` and `src/trace/types.ts` add `generated.statement` for the first runtime in trace agent order. It is the digest of that runtime's signed statement. Trace events have no new statement field.
- New tests in `test/implementation-statement.test.ts` and `test/conformance-claim.test.ts` cover statement signatures, activation, unsupported-tool refusals, pre-V2 ledger migration, and both claim sources. The footer, transport and trace tests cover the new wording and header. The corpus spy forwards the ledger seal argument. The personal-agent email test fixture signs a matching CF-10 email claim.

## Red tests

The initial focused Vitest run had 13 failures and four passes. The failures covered CF-10 field and level validation, the shared scenario table and helper, host descriptions and CF-12 startup refusal, configuration-matched footer wording, the signed activation and unlisted-tool gate, and migration of both legacy seal modes.

## Verification

All commands used Node 24 from `/opt/node24/bin`. No package or Turbo build ran.

| Command | Result |
| --- | --- |
| `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` | Passed. |
| `pnpm run typecheck` | Passed. |
| `node scripts/export-schemas.mjs --check` and `node scripts/check-rdf-pipeline.mjs` | Passed. |
| `pnpm exec biome check --diagnostic-level=error src test` | Passed. |
| `pnpm exec vitest run --maxWorkers=2 --exclude test/platform/scenarios.browser.test.ts` | Full reference Node run returned 1,617 passed, 17 failed and 37 skipped across 174 files. It began during implementation. Fresh reruns and remaining blockers are listed below. |
| Focused Vitest on implementation statements, conformance, footer, forum, linked traces and `scenario-runs.test.ts` with `--maxWorkers=1` | 38 passed in six files. |
| `node scripts/check-no-trace-change.mjs` | Exit 1 for the two mortgage-core and three pay-an-invoice trace files. Both scratch runs reported 278 runs, zero disagreements and five blocked paths. A scratch copy of the checker passed when it ignored only the added `generated.statement` field in addition to its normal normalization. |
| `test/complete-model.test.ts` rerun with `--maxWorkers=1` | Passed after the corpus spy and test-only bound updates. |
| `test/record-corpus.test.ts` isolated rerun with `--maxWorkers=1` | Passed. |
| Statement Vitest after the live-availability compatibility change | Six passed, including both file-ledger seal modes. |
| Focused Vitest on `oracle.test.ts`, `engine.test.ts`, `branch-comparison.test.ts` and the statement tests with `--maxWorkers=1` | 169 passed, 1 failed. The oracle passed across all 163 paths. The engine totals test is described below. |
| Reference eval and browser Vitest configurations with `--maxWorkers=1` | 17 and 11 passed. |
| `pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1` | 202 passed in six files. |
| `pnpm --filter @jeswr/personal-agent test --maxWorkers=1` | 518 passed, 79 failed, four skipped, and two unhandled listener errors. The detailed failure list follows. |
| Personal-agent email suite with `--maxWorkers=1` | 17 passed after replacing the named-footer fixture's legacy claim. |
| Personal-agent Biome and typecheck | Typecheck and Biome on `src` passed. The requested `src test` lint invocation reports that the package has no `test/` directory. |
| `pnpm --filter @jeswr/agent-gate-adapter test --maxWorkers=1` | Two files could not load `@jeswr/agent-reference` subpaths. No tests ran. |
| `pnpm --filter @jeswr/app-agent-daemon test --maxWorkers=1` | 19 files failed during import and the production dependency-list test failed. |
| `git diff --check` and status for `scenarios/`, `traces/`, `outlines/` and `scenario-runs.json` | Clean. |

### Reference reruns

The full default run started during implementation. Separate runs used fresh transforms for the changed test files. The invoice byte comparison, the three whole-record forum tests, the four statement tests, the conformance helper, the footer test, the oracle, and the two state-corpus cases for `fee-dispute/baseline` and `onward-leak/baseline` passed on those reruns. Those same forum scenarios had stopped before requesting approval in the earlier run.

The corpus spy initially forwarded only two arguments to the ledger. After it forwarded the seal argument, the model corpus found a whole-record forum claim over its 256 KiB expanded test string bound. The round-trip test now uses a 512 KiB expanded string bound after retaining its existing default-limit and attachment checks. The model corpus passed on rerun. The first fresh record-corpus run timed out reading a synthetic Solid inbox at its 10-second guard deadline. The isolated rerun passed.

### Environment failures

- Reference `test/engine.test.ts`, “loads every declared case and preserves every catalogue branch, without claiming blocked paths ran,” found 163 runnable or recorded paths against the manifest's 168. The five additional paths require the optional pinned `sparq-zk-result/5` package. The local archive's SHA-256 differs from the repository pin. The test's package-block check and runnable outline checks passed. The same optional dependency accounts for the manifest expectation in `test/labels.test.ts`, “keeps generated captions and rule explanations free of identifiers in every produced scenario trace.”
- Gate adapter imports failed in `test/adapter.test.ts` (reference store state) and `test/setup.test.ts` (reference mortgage domain).
- Daemon imports failed in `demos/d2-spending-limits.test.ts` and the following files under `test/`: `cli`, `cloud`, `composition`, `css`, `daemon`, `exports`, `gate-channels`, `gate-setup`, `gate`, `halt-sequences`, `host`, `instrumentation`, `memory`, `outbound`, `polling-executor`, `resume`, `workspace-storage` and `workspace`. Workspace links for audit, reference, channels, executor and model could not resolve, and the daemon entry point was missing. The `production.test.ts` test “packages the locked production dependency graph without build or test tools” received empty output for its dependency JSON.

### Personal-agent failures

The email parity failure passed in the 17-test email rerun. The remaining failures occurred in the sandboxed full run. Their diagnostics included unavailable loopback sockets, helper and policy-binary execution failures, filesystem or FIFO `EPERM`, and timeouts. The policy availability scenario is also covered by the passing injected reference-runtime test.

The credential tests “an unreadable stored time is never a valid token: refused by the helper protocol and the inventory path; never written” and “writes are complete before the rename: short writes are finished, a failed write keeps the previous record” were left as written. The run hit `listen EPERM` in their setup, before it could isolate root-specific filesystem behavior.

Two unhandled `listen EPERM` errors came from `src/pilot/provider-http.test.ts` and `src/guarded-fetch-undici.test.ts`. The latter file skipped all four tests after its setup hook timed out.

<details>
<summary>Failed personal-agent tests and suite setup</summary>

**`src/actions/providers.test.ts`**

- runs the operator's helper without a shell and maps its answers
- settles once with a typed error when the helper exits early, hangs or floods

**`src/actions/providers/credentials.test.ts`**

- lets a real fake helper finish its atomic rotated-token write on SIGTERM
- kills a real helper ignoring SIGTERM and never returns its late token

**`src/credentials/credentials.test.ts`**

- stores a verified grant privately; the URL carries PKCE/state/nonce but no secret; nothing secret is printed
- ignores forged/mismatched callbacks (state), then accepts the real one; wrong host or path is not served
- a denied consent, a timeout or an unreachable provider store nothing and close the listener
- wrong account, unverified email, bad signature, wrong audience or nonce: refused, and an existing grant is not overwritten
- answers from the cached token, refreshes after expiry, and checks the request against the profile
- concurrent callers refresh ONCE (profile lock), and all get the same fresh token
- defers SIGTERM through persistence of a rotated token and restores signal listeners
- revoked (invalid_grant): exit 3, grant marked for re-consent with its tokens removed; outage/malformed: grant kept
- the token command refuses a terminal and prints the token only on its private stdout
- refuses a widened directory, a symlinked or widened grant, and reports a corrupt one without replacing it
- calendar inventory needs the explicit inventory scope; the listing shows ids and roles, never tokens
- logout (no --revoke) forgets the local grant without any provider call; provider-config is a valid, secret-free action config
- only allow-listed provider origins are ever called
- an unreadable stored time is never a valid token: refused by the helper protocol and the inventory path; never written
- a grant for another account, profile, provider or client is not used (cached or refreshed)
- replacing the OAuth client needs --force; its grants then stop working until the profile logs in again
- writes are complete before the rename: short writes are finished, a failed write keeps the previous record
- no refresh token, or calendar scope not granted: nothing stored
- personal account: consumers tenant, localhost redirect, no secret; rotated refresh tokens replace the old one
- an account from another tenant or account type is refused

**`src/dashboard/actions-api.test.ts`**

- needs a session and CSRF; lists the catalogue with the owner's permissions
- without provider configuration, provider calendars need setup (never free); no execute route exists

**`src/dashboard/server.test.ts`**

- refuses a foreign Host (DNS rebinding) for pages and API
- serves the page with a strict CSP and security headers and never sends CORS headers
- requires a session for every private API call
- exchanges a one-time code for an HttpOnly SameSite=Strict session once
- stops accepting codes after repeated wrong guesses
- requires the CSRF token, an Origin and a JSON body for writes
- caps bodies, refuses unknown fields and malformed JSON with sanitised errors
- serves only the allowlisted static files
- round-trips a record, keeps hostile labels as data and refuses stale revisions
- keeps imported records read-only except for the owner's own settings
- never reports a provider-backed connection from inventory or Codex evidence
- applies under the settings revision: a stale revision installs nothing
- refuses calendar settings with unknown references or a foreign agent
- judges freshness and dates history with the real clock; previews use the demo clock
- never calls the provider when no key is configured
- ignores retired provider keys even with hosted triage enabled and consent
- enforces account restrictions for local and hosted triage (consent never overrides triage off)
- refuses samples not declared synthetic

**`src/guarded-fetch-undici.test.ts`**

- Suite setup failed before any test ran.

**`src/pilot/a2a.test.ts`**

- runs a complete scheduling conversation over A2A, every send through the transmission boundary
- services run without owner private material: separate custody leaves no owner key in any service directory
- refuses unauthenticated, oversized, non-loopback-host and browser requests; only SendMessage
- verifies carried envelopes like any binding: tamper, wrong audience and replay
- mandate revoked after the message was signed
- the signed message expired while queued
- the pinned policy binary was replaced (policy module unavailable)
- the owner mandate expired while the message was still valid
- a lost reply is uncertain (not unsent); an identical re-authorised resend is a duplicate — one business effect
- an uncertain message whose authority is revoked is not resent and stays uncertain
- connection refused is not-sent; no reply by the deadline is uncertain; later delivery resolves it
- strict acknowledgements: wrong/missing ids, unknown dispositions, extra parts, tasks and garbage never retire a message
- two agents sending to each other at the same moment do not deadlock
- mortgage: a disclosure whose owner approval expired while queued is not sent (zero requests)

**`src/pilot/cli.test.ts`**

- negotiates between two separately initialised agents via Gmail payload files

**`src/pilot/conventional.test.ts`**

- extracts, confirms, books deterministically, and resists poisoning, staleness and uncertainty

**`src/pilot/demo.test.ts`**

- runs every scenario and every check passes

**`src/pilot/email.test.ts`**

- checks each footer variant exactly and rejects different plain and HTML variants

**`src/pilot/energy-durable.test.ts`**

- compares durable retailers anonymously, isolates incompatible ones, leaks nothing, and survives a restart

**`src/pilot/mcp.test.ts`**

- a FIFO stdin reports EOF when its last writer closes (non-blocking fd; the phase-5 hang)

**`src/pilot/policy-config.test.ts`**

- init probes the binary: one without three-valued semantics is refused
- records and pins the probed binary; a changed or missing binary fails closed
- an unavailable module stops a proposal: nothing is produced to send
- finding 1: the SAME resolved engine re-checks the pin before every decision
- finding 1: a running runtime reports current module availability
- finding 2: inspection uses the runtime's resolution; re-pin is locked and audited

**`src/pilot/policy-engine.test.ts`**

- passes the exact typed request on stdin and maps the reply

**`src/pilot/protected-disclosure.test.ts`**

- health: a searchset queued under a grant is not sent after the patient revokes it — live and after restart
- health: a searchset queued under a grant is not sent once the grant EXPIRES (consent shorter than the session) — live and after restart
- industrial: the store's data-use grant expires while the release is queued — live and after restart
- industrial: the pinned SPARQ policy module is replaced while the release is queued (generic usage decision indeterminate)

**`src/pilot/provider-http.test.ts`**

- the deadline covers body consumption (a stalled body times out)

**`src/pilot/public-reply.test.ts`**

- a crash after receipt loses nothing: restart processes the retained reply once; one contribution per retailer; no resend
- a crash after processing loses nothing: restart processes the retained reply once; one contribution per retailer; no resend
- a dropped reply and a malformed reply are resolved by ONE identical re-request each; the service returns the same signed response; no duplicate contribution

</details>

## Follow-up

- Proposed tracker follow-up under `sst-ans.76`. This checkout's manifest has passing baseline rows for five of the required IDs. It has no rows for `mortgage-stale-evidence`, `mortgage-forged-source`, `mortgage-withdrawn-mandate` or `mortgage-replay`. A complete fictional manifest exercises the successful claim path. The checked-in manifest fails closed.
- The orchestrator must regenerate the trace headers and linked views and re-import them. Git confirms the committed scenarios, traces, outlines and scenario run manifest match the base.
- Proposed verification follow-up. Supply the pinned optional proof adapter in the offline lane and make the listener-dependent tests report an explicit sandbox skip on `EPERM`.

## Review round 1 fixes (60-10-b)

- Errand now installs a simulation-only protection-plan adapter. Before this change the tool gate refused the unlisted adapter before the mandate evaluated the proposal. Errand's intervention summary requires the mandate rule text, so it displayed only the unrelated purchase approval. The existing test now sees the mandate's `stop` / `not-authorised` decision and the purchase still completes.
- A runtime with no core signs `{ kind: "undeclared" }` and refuses readings with `missing-context`. This preserves startup for existing callers. The scenario engine already declares its scripted core. The daemon gate declares its local program and accepts a trusted model declaration from its host. Both personal-agent hosts declare the programs they run. The scheduling fixture no longer publishes the legacy free-text claim.
- Ledger verification rejects a legacy seal after V2 activation and a V2 entry outside the active statement's interval. Each pruning checkpoint carries the signed activation row in force at its boundary. This preserves statements across repeated pruning, including when retained entries span a change in implementation. Previously pruned V2 chains that already lost their activation evidence fail verification.
- All startup claims use the same CF-10 schema and per-configuration evidence check. A manifest with passing scenario runs supports level 1. The manifest has no evidence of independent interoperation or deployment. Legacy claims are recognized by shape and refused on publication. The named email footer requires a matching level-1-or-higher claim that lists the required scenarios. The model corpus uses the production forum string limit of 1 MiB.

### Guard mutations

Each guard was changed on its own in a scratch copy. The corresponding test failed on the expected assertion.

| Mutation | Assertion that failed |
|---|---|
| M2 accepted a `statement` on a legacy seal | Verification accepted the altered header under the original seal. |
| M6 removed the `ctx.record` check for the gate-owned activation type | The core write was expected to throw. |
| M10 made `verifiedImplementationRecord` return true | The forged activation reached the approval boundary. The test expected an `evidence-invalid` stop. |
| M11 removed `validSealHeader` from the witness fallback | The fallback accepted the malformed header. |
| M14 removed the shared unlisted-operation refusal from `transmissionRefusal` | Preflight passed and transmit called the provider stub. Both were expected to refuse the queued action. |

### Verification

All round-one Vitest runs used `--maxWorkers=1`.

The unchanged Errand assertion failed on the starting branch. The pre-fix reference run had 17 failing cases covering undeclared-core provenance, reading refusal, ledger continuity and pruning, claim validation, and footer eligibility. Those cases passed on the fixed code.

| Check | Result |
|---|---|
| Reference compile with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` | Passed. |
| Focused statement, claim, footer, ledger, forum, transport, content and record suites | 241 passed in 14 files. Two overlapping runs loaded the new pruning assertion against the earlier implementation. Each had that one failure. The isolated and full focused reruns passed. |
| `test/complete-model.test.ts` and `test/record-corpus.test.ts` | Both passed. The record corpus ran in one of the overlapping runs described above. |
| Schema export check and RDF pipeline check | Passed. |
| Personal-agent package compile | Passed. |
| `test/oracle.test.ts` and `test/scenario-runs.test.ts` | 6 passed. |
| Full agent-chat Vitest suite with `NODE_OPTIONS=--max-old-space-size=3072` | 215 passed. |
| Personal-agent email and CLI suites | 19 passed. |
| Daemon `test/daemon.test.ts` | 110 passed. |
| `pnpm run typecheck` in the four changed workspaces | Passed. The daemon's first test typecheck could not resolve its own entry points. Emitting the daemon's TypeScript declarations fixed the retry. |
| Biome `src test` in the four changed workspaces | Zero errors on retry. Personal-agent has no `test/` directory, so Biome reported a missing path. The `src` invocation passed. |
| `node scripts/check-no-trace-change.mjs` | Expected exit 1 on five traces. The reviewer's comparison confirmed that only `generated.statement` differed after normalizing commit and linked fields. Both scenarios reported 278 runs, zero disagreements and five blocked paths. |

The five differing trace files were `mortgage-core--authenticity-data-integrity.json`,
`mortgage-core--baseline.json`, `pay-an-invoice--baseline.json`,
`pay-an-invoice--branch-1--baseline.json`, and `pay-an-invoice--branch-2--baseline.json`.
All regenerated comparisons ran in scratch directories. The tracked scenarios, traces, outlines
and manifest stayed untouched. Trace regeneration and re-import remain for the orchestrator.

The first daemon test and Biome invocations could not find their executables from the app
directory. Both passed after adding the workspace's existing binaries to PATH. The initial
mutation run failed during transform because the scratch copy could not resolve the base
tsconfig. The retry used the absolute base config and caught all five mutations. An initial
formatting invocation found a misplaced provenance marker above the personal CLI's shebang.
The marker was moved below the existing one and the CLI suite passed.

## Review round 2 fixes (60-10-c)

- Whole-ledger verification accepts the legacy implementation and reading rows emitted on main. A V2 activation establishes the active digest. Subsequent legacy rows and V2 rows outside the current activation's interval fail verification. The migration tests reopen the old ledger in memory and on disk, receive a signed message, audit the new release, and reopen against the new head.
- `verifyLedgerRange` uses the same continuity rules. The forum takes the starting digest from the peer's signed anchor receipt. A range can also establish or change the active digest with a disclosed V2 activation row. The exporter keeps those signed activations available and continues redacting unrelated records. A range whose V2 rows precede any disclosed activation needs the digest in its anchor receipt.
- The daemon passes the trusted `proposerImplementation` declaration from its configuration through the durable gate. Without a declaration the runtime signs `{ kind: "undeclared" }`. The D-2 configuration identifies its scripted proposer as a program, and the daemon README documents the setting.
- Claim validation parses the manifest's row fields and raises `ConformanceClaimError` for malformed evidence. Baseline and suite scenario requirements follow the existing rules.

### Verification

The failing-first tests reproduced the legacy verification and audit rejection, the memory import failure, the file-backed write failure, and the acceptance of a range naming an unactivated statement. The manifest tests reproduced plain `TypeError`s for invalid `paths` and `configuration`, and acceptance of rows with invalid `scenario` or `status`. Both daemon cases initially signed the fallback program. These regressions pass with the fixes. The existing legacy approval witness test caught an intermediate regression and passed after the witness resumed checking the individual seal.

All commands used Node 24. Vitest used `--maxWorkers=1`.

| Check | Result |
|---|---|
| Reference `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`, and `pnpm exec tsc -p tsconfig.json --noEmit` | Passed. |
| Reference `pnpm exec vitest run test/implementation-statement.test.ts test/conformance-claim.test.ts test/ledger*.test.ts test/content.test.ts test/forum.test.ts test/forum-range.test.ts test/record-rdf.test.ts test/record-audit.test.ts test/email.test.ts --maxWorkers=1` | 213 passed across 10 files. |
| Reference `pnpm exec vitest run test/regulator-claim-alternative.test.ts --maxWorkers=1` | 4 passed, including the witnessed range claim and the missing-entry refusal. |
| Daemon `pnpm exec tsc -p apps/agent-daemon/tsconfig.json` and `pnpm exec tsc -p apps/agent-daemon/tsconfig.test.json` | Passed. |
| `pnpm -w exec vitest run --root apps/agent-daemon --maxWorkers=1` | 313 passed, 42 failed in the sandbox. See the failures below. The initial filtered daemon command from the app directory could not find the workspace Vitest binary. The workspace invocation ran both regressions. |
| Agent-chat `NODE_OPTIONS=--max-old-space-size=3072 ../../node_modules/.bin/vitest run --maxWorkers=1` from `apps/agent-chat` | 215 passed. The initial invocation from the workspace root failed two `host-boundary.test.ts` checks that use the working directory. Both passed on the app-directory rerun. |
| `pnpm exec biome check --diagnostic-level=error` | Whole daemon package and changed packages' source, tests and demos passed. Checking the entire reference directory also surfaced 320 existing formatting errors outside this scope, including the committed traces and JSON-LD vocabulary. |
| `node scripts/check-no-trace-change.mjs` | Both scratch runs reported 278 runs, zero disagreements and five blocked paths. Exit 1 reflected the existing `generated.statement` addition in the same five traces listed above. A scratch comparison confirmed that field was the sole difference after the guard's normalizations. Git verified that scenarios, traces, outlines and `scenario-runs.json` match `HEAD`. |

The daemon's loopback `listen EPERM` affected 37 cases in `test/cloud.test.ts`, the in-memory CSS composition test in `test/css.test.ts`, and the D-2 end-to-end test in `demos/d2-spending-limits.test.ts`. `test/host.test.ts` failed to spawn Python for the launchd plist validation. The packaged CLI test in `test/cli.test.ts` and the production dependency test in `test/production.test.ts` both received empty subprocess stdout. A minimal Node subprocess reproduced that behavior. Both the CLI help and the production dependency listing printed normally when invoked directly. The lead can rerun these tests outside the sandbox. The trace header regeneration and re-import remain with the orchestrator.
