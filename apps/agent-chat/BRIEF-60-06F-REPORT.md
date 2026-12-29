<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-b) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-c) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-d) -->

# 60-06f · Errand engine host persistence

## Changes

- `src/engine/storage.ts` adds a version 2 checkpoint beside the legacy gate's version 1 path. An IndexedDB transaction updates the runtime snapshots, ledger deltas, keys, payment settlement history, trace, and generation together. IndexedDB clones the merged checkpoint as one record. The same transaction updates a separate generation watermark and principal pin. The interruption marker and stop inbox live in the control row.
- `src/engine/host/{host,index,persist,world}.ts` adds `EngineHost.open`, checkpoint admission, runtime recovery, Web Lock handover, and standard/demo reset. Non-extractable keys stay in the host's private fields and IndexedDB. The host drains the in-page bus and completes trace projection before publishing. A generation conflict discards the live world, and a queued signed stop goes through the engine before the writer releases another result.
- `packages/agent-reference/src/{runtime/agent,store/ledger,trace/recorder}.ts` enforces the saved head for host-managed ledgers through the structural `reloaded` member, checkpoints startup, and lets Errand drain completed trace events. The file ledger retains its separate verified crash-tail recovery protocol. The email and ingress fixtures now pair state and ledger checkpoints while preserving their original assertions.
- `test/host-persist.test.ts`, the engine's `test/loadable-stores.test.ts`, and `e2e/host-persist.spec.ts` cover the new behavior. The PR #697 storage tests are unchanged.

## Verification

The first host test run failed all 17 tests because the persistence entry points were missing. The first engine run failed the two regressions for a new empty ledger paired with saved state and a missing startup checkpoint. The final tests also exercise signed approval replay, spend and halt after reload, publication ordering, a mid-transaction abort, tampering, lock handover and a stop during a write, separate demo keys, interruption notices, and trace retention.

- `pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1 --coverage.reportsDirectory=/tmp/w-eng-f-final-coverage` passed all 223 tests across seven files, including the 22 persistence tests and the unchanged PR #697 suite. Coverage cleared all thresholds with 95.44% lines, 86.18% branches, 96% functions, and 92.04% statements.
- The reference engine compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`. The tracked trace corpus, outlines, and scenario-run manifest are unchanged.
- The targeted reference Vitest runs passed 77 tests across loadable stores, ingress, email, and sender rate, then 27 across mandate reload, principal stop, task budgets, trace linking, and scenario publication. The browser-platform Vitest configuration passed 11 tests.
- App and engine typecheck and lint passed. The app lint reported six existing CSS warnings. The engine's RDF pipeline reported zero failures and 216 existing allowances. The root RDF and app-duplication guards and `git diff --check` passed.
- A Vite browser library build with the host entry point and writes disabled succeeded. Vite reported two mixed static/dynamic import notices.

## Trust boundary and follow-up

- `sst-ans.73` is implemented. The engine regressions cover a fresh ledger paired with a saved head, an in-process restart after startup, and a structurally marked restored ledger. The host rejects a missing ledger and saves a checkpoint at startup.
- `sst-ans.71` has in-page controls. The model can propose actions through named tools with validated arguments and supply text for display. The import test keeps the model core outside the host and runtime implementation. The persistent host holds the principal signing key in a private field and exposes fixed consent actions. In standard mode, the page's passkey adapter must authorize the exact draft bytes before the host signs a spending change, approval, or resume. Stop needs no passkey. The tests cover inert model text, rejection of a failed passkey check, and the absence of exported private material or assertion bytes. The default mandate at installation requires approval for every payment.
- Proposed bead linked to `sst-ans.71`. At the UI cutover, put the host and runtime behind a dedicated worker with a narrow message protocol. The window owns the WebAuthn ceremony, which uses the digest of the worker's exact draft. The worker owns ordinary signing and verifies the result through that protocol. The headless host and legacy UI have no shared worker protocol in this lane. Private fields and a worker both leave same-origin IndexedDB visible to other same-origin script. If the threat includes arbitrary same-origin JavaScript, isolate the signer and storage on a separately trusted origin.
- The separate watermark detects rollback of the checkpoint row, including an older consistent state, ledger, and head. A browser-origin-wide backup can also restore the watermark and pin. IndexedDB and Web Locks provide no external monotonic anchor. A rollback-resistant counter for that threat would require a trusted service or equivalent external anchor.
- The host's real-browser test is ready for the lead. Playwright was left unrun because the sandbox disallows the loopback server. The production UI continues through the legacy gate until 60-06g.
- Tracker status was left unchanged. No `bd` executable or beads store was available, and the primary checkout is outside this lane's writable paths. No commits, pushes, or PRs were made.

## Review round 1 fixes (60-06f-b)

- The receiver-issued nonce fixture reuses its matching ledger across both restarts. The
  engine's saved-head check and the replay assertions are intact. The restart audit covered
  the reference engine, personal-agent, gate adapter, and daemon test trees and found no
  other runtime fixture that needed the same correction.
- Spending changes, approvals, and resumes require an explicit verified result whose
  challenge matches the base64url SHA-256 digest of the exact signing payload. The passkey
  adapter binds its assertion to that digest. Failure, cancellation, wrong digests, and
  exceptions produce `AuthorizationError` before signing or staging a write. Stop continues
  to work with one tap.
- The control row retains an applied stop independently of the checkpoint. If a stopped
  checkpoint fails verification, the new engine session starts stopped and requires resume.
  Signed approval tests drive both a consumed approval and a pre-stop approval through
  `submitApproval` after reload and assert the engine refuses them.
- The host uses the runtime's save-only checkpoint when its audit head advances. IndexedDB
  appends ledger records by runtime and sequence in the same transaction as the state and
  watermark. A verified version 2 inline checkpoint moves to version 3 incrementally
  stored rows at its first commit. Reload still verifies the chain and saved head.
- The IndexedDB double serializes conflicting transactions. A stop that arrives during a
  tool invalidates its commit. A stop that arrives after commit reaches the engine before
  the caller receives the saved tool result. Subscribers observe the stopped state.

### Regression results

The baseline nonce test failed on the first restart with a saved-head mismatch. It now
passes. The 16 red host regressions covered all 12 action/authorization failure cases, the
lost stop after a corrupted checkpoint, compaction during a save, repeated ledger writes,
and a false stopped error after a successful commit. The 41-test persistence run passed.
The long-session test measured 320 new rows and 320 ledger writes over 32 searches, down
from 5,600 ledger entry writes in the baseline run.

### Verification

- `pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1 --coverage.reportsDirectory=/tmp/w-eng-f-review-coverage`
  passed all 243 tests across seven files and cleared the coverage thresholds. The first
  full run found a type import crossing the core boundary. The import was removed and
  both boundary tests passed on their own and in the full rerun.
- `pnpm --filter @jeswr/agent-gate-adapter test --maxWorkers=1` passed all eight tests
  after restoring the two declared workspace links in ignored `node_modules`. The initial
  attempt could not resolve the reference engine's store and mortgage imports.
- The engine built with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
  Its targeted `vitest run test/proofs.test.ts --maxWorkers=2` passed all 21 tests.
  `vitest run --config vitest.browser-platform.config.ts --maxWorkers=2` passed all 11,
  and `vitest run --config eval/e0/vitest.config.ts --maxWorkers=2` passed all 17.
- App typecheck, engine typecheck (`npx tsc -p tsconfig.json --noEmit --pretty false`),
  `git diff --check`, and `pnpm exec biome check --diagnostic-level=error` over both
  packages' normal lint paths passed. The additional whole-directory Biome
  invocation reported 320 pre-existing formatting differences in checked-in reference
  data. Every diagnostic was in an unedited file.
- `node scripts/check-no-trace-change.mjs` passed both scenario runs. Neither those
  runs nor the worktree diff showed changes to the trace corpus, outlines, or
  `scenario-runs.json`.
- The full reference `pnpm exec vitest run --maxWorkers=2` completed in 65 minutes
  with 1,594 passed, three failed, 37 skipped by the suite, and one unexpected
  worker exit. The sandbox OOM-kill counter increased. Vitest's cache identified
  `test/state-file-format.test.ts` as the file interrupted by the worker exit.
  `pnpm exec vitest run test/state-file-format.test.ts --maxWorkers=2` passed all 43
  tests in isolation.
- The reference catalogue failure in `test/engine.test.ts` also reproduces with the
  HEAD runtime in a temporary copy. The test "loads every declared case and preserves
  every catalogue branch, without claiming blocked paths ran" counts 163 runnable or
  recorded baseline paths against 168 in the checked-in manifest. The optional SPARQ
  result-proof and aggregation packages are absent in this worktree.
- The label test "keeps generated captions and rule explanations free of identifiers
  in every produced scenario trace" also reproduces at HEAD. Its manifest assertion
  expects the five result-proof paths to be listed as blocked when the adapter is absent.
- The default Node configuration also collected the browser-only test "propagates a
  platform signing failure from the comparator". The test passed with the browser
  configuration that aliases the platform module to the browser implementation.

- `pnpm --filter @jeswr/personal-agent test --maxWorkers=1` completed with 520 passed,
  77 failed, and four blocked by a failing setup hook across 58 files. Vitest reported
  two unhandled loopback `listen EPERM` errors in `src/pilot/provider-http.test.ts` and
  `src/guarded-fetch-undici.test.ts`. The latter suite's setup hook timed out. Other
  reported failures included blocked ports, blocked execution of temporary policy
  helpers, a blocked `mkfifo`, and credential-helper failures and timeouts.
- In this sandbox the root process had no effective capabilities. The
  `src/pilot/custody.test.ts` test "colocated compatibility: the runtime works with the
  owner key unreadable (it is never read)" passed. The `src/credentials/credentials.test.ts`
  test "writes are complete before the rename: short writes are finished, a failed write
  keeps the previous record" failed at loopback login, before its directory-permissions
  assertion. The permission tests were left as written.

<details>
<summary>All 77 personal-agent test failures</summary>

- `src/credentials/credentials.test.ts` (20)
  - stores a verified grant privately; the URL carries PKCE/state/nonce but no secret; nothing secret is printed
  - ignores forged/mismatched callbacks (state), then accepts the real one; wrong host or path is not served
  - a denied consent, a timeout or an unreachable provider store nothing and close the listener
  - wrong account, unverified email, bad signature, wrong audience or nonce: refused, and an existing grant is not overwritten
  - no refresh token, or calendar scope not granted: nothing stored
  - answers from the cached token, refreshes after expiry, and checks the request against the profile
  - concurrent callers refresh ONCE (profile lock), and all get the same fresh token
  - defers SIGTERM through persistence of a rotated token and restores signal listeners
  - revoked (invalid_grant): exit 3, grant marked for re-consent with its tokens removed; outage/malformed: grant kept
  - the token command refuses a terminal and prints the token only on its private stdout
  - personal account: consumers tenant, localhost redirect, no secret; rotated refresh tokens replace the old one
  - an account from another tenant or account type is refused
  - refuses a widened directory, a symlinked or widened grant, and reports a corrupt one without replacing it
  - calendar inventory needs the explicit inventory scope; the listing shows ids and roles, never tokens
  - logout (no --revoke) forgets the local grant without any provider call; provider-config is a valid, secret-free action config
  - only allow-listed provider origins are ever called
  - an unreadable stored time is never a valid token: refused by the helper protocol and the inventory path; never written
  - a grant for another account, profile, provider or client is not used (cached or refreshed)
  - replacing the OAuth client needs --force; its grants then stop working until the profile logs in again
  - writes are complete before the rename: short writes are finished, a failed write keeps the previous record
- `src/pilot/demo.test.ts` (1)
  - runs every scenario and every check passes
- `src/pilot/a2a.test.ts` (14)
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
- `src/pilot/public-reply.test.ts` (3)
  - a crash after receipt loses nothing: restart processes the retained reply once; one contribution per retailer; no resend
  - a crash after processing loses nothing: restart processes the retained reply once; one contribution per retailer; no resend
  - a dropped reply and a malformed reply are resolved by ONE identical re-request each; the service returns the same signed response; no duplicate contribution
- `src/pilot/protected-disclosure.test.ts` (4)
  - health: a searchset queued under a grant is not sent after the patient revokes it — live and after restart
  - health: a searchset queued under a grant is not sent once the grant EXPIRES (consent shorter than the session) — live and after restart
  - industrial: the store's data-use grant expires while the release is queued — live and after restart
  - industrial: the pinned SPARQ policy module is replaced while the release is queued (generic usage decision indeterminate)
- `src/pilot/energy-durable.test.ts` (1)
  - compares durable retailers anonymously, isolates incompatible ones, leaks nothing, and survives a restart
- `src/pilot/policy-config.test.ts` (6)
  - init probes the binary: one without three-valued semantics is refused
  - records and pins the probed binary; a changed or missing binary fails closed
  - an unavailable module stops a proposal: nothing is produced to send
  - finding 1: the SAME resolved engine re-checks the pin before every decision
  - finding 1: a running runtime reports current module availability
  - finding 2: inspection uses the runtime's resolution; re-pin is locked and audited
- `src/pilot/conventional.test.ts` (1)
  - extracts, confirms, books deterministically, and resists poisoning, staleness and uncertainty
- `src/pilot/mcp.test.ts` (1)
  - a FIFO stdin reports EOF when its last writer closes (non-blocking fd; the phase-5 hang)
- `src/actions/providers.test.ts` (2)
  - runs the operator's helper without a shell and maps its answers
  - settles once with a typed error when the helper exits early, hangs or floods
- `src/pilot/policy-engine.test.ts` (1)
  - passes the exact typed request on stdin and maps the reply
- `src/pilot/provider-http.test.ts` (1)
  - the deadline covers body consumption (a stalled body times out)
- `src/dashboard/server.test.ts` (18)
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
  - never calls the provider when no key is configured
  - ignores retired provider keys even with hosted triage enabled and consent
  - enforces account restrictions for local and hosted triage (consent never overrides triage off)
  - refuses samples not declared synthetic
  - applies under the settings revision: a stale revision installs nothing
  - refuses calendar settings with unknown references or a foreign agent
  - judges freshness and dates history with the real clock; previews use the demo clock
- `src/dashboard/actions-api.test.ts` (2)
  - needs a session and CSRF; lists the catalogue with the owner's permissions
  - without provider configuration, provider calendars need setup (never free); no execute route exists
- `src/actions/providers/credentials.test.ts` (2)
  - lets a real fake helper finish its atomic rotated-token write on SIGTERM
  - kills a real helper ignoring SIGTERM and never returns its late token

</details>

The recorded reference and personal-agent test failures remain as documented above.
Playwright was left unrun in this sandbox because it requires a loopback server.
All changes are in the worktree.


## Merge of main (60-06f-c)

### Conflict resolution

- `host.ts` combines main's mortgage comparison, evidence release, face-check denial, and
  hidden add-on flows with the branch's serialized IndexedDB steps and save-before-publication
  boundary. The direct bus checks Stop between hops, and the saved host also checks the control
  row before handing off a shopper hop. Stop voids the active purchase and mortgage, while the
  runtime retains the stop cutoff for later approvals and attestations. An expired face-check
  challenge returns `expired`.
- The principal opens with an unsigned mandate draft. The mandate and its scoped representation
  use one authorization challenge over the array of both base64url-encoded drafts, as on main.
  The host checks the returned `AuthorizationResult` and exact JWS payloads. The saved host
  exposes `signApproval` for a caller to authorize and submit a face-check approval or a disclosure
  denial. The three original shopping tool names remain enumerable, and the two mortgage methods
  are available directly.
- `world.ts` retains main's mortgage handlers, product records, identity provider, lender register
  and purpose-specific trust pins. Each runtime uses its saved cursor state and ledger, and loads
  its saved mandate. Fresh counterparties get their mandates from `counterpartyRules`. The saved
  mandate digest must match the latest owner-mandate grant.
- `index.ts` exports both `MandateDrafts` and the persistence authorization types. The engine's
  `runtime/agent.ts` keeps both sides' provenance and save-only checkpoint logic. Its startup
  path now validates the saved mandate's paired representation using the same checks as a mandate
  change. The owner-mandate grant records the representation digest so the host can detect removal
  or replacement of the saved representation.

### Checkpoint contents

The checkpoint transaction retains the runtime state, incremental ledger rows, keys, payment
history, trace, and question text. It saves the exact signed representation beside its mandate.
Reload validates the principal key metadata and signed mandate without a principal signing probe.
The private key's match is verified on use. The control row still retains a Stop independently,
and the existing stop re-sign is used when restoring a stopped session after discarding its
checkpoint.

Pending mortgage applications **continue after reload**. The checkpoint saves the lender and
conversation identifiers, pending bank challenge, signed wallet, requested evidence, and
exclusions. The runtime checkpoints carry the corresponding pending action and challenge. The
face-check adapter consumes and deletes its result within the same step, so its transient result
map starts empty at each recovery boundary. The lender's temporary assessment store is used during
the evidence approval step, which runs through the decision within one host checkpoint.

### Regression tests

- Reloads at the face-check ask and again after narrowing the disclosure, then verifies the
  decision uses exactly the approved fields.
- Changes the mandate, then checks that reload keeps the new representation and triggers neither
  an ECDSA principal signature nor a passkey check.
- Reloads after Stop, resumes, retries the mortgage, and checks the old attestation is refused.
  A second attestation bound to the retry but issued before Stop isolates the cutoff, and a fresh
  proof confirms the retry itself can proceed.

The original mortgage, injection, Stop, persistence, and storage assertions remain in place.
Persistence fixtures explicitly authorize the initial pair where they previously relied on the
host's automatic initial mandate.

### Verification

All Node and pnpm commands used `PATH=/opt/node24/bin:$PATH`.

- `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` in
  `packages/agent-reference` compiled the engine and copied the generated artifacts.
- The first `pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1` passed 259 tests in 10
  files and cleared every coverage threshold. The second run reported 257 passes, then failed
  with an unexpected Vitest worker exit. A single-worker retry with
  `NODE_OPTIONS=--max-old-space-size=1024` passed 240 tests before V8 hit its heap limit.
  Both incomplete runs missed all four coverage thresholds.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1 --reporter=verbose`
  passed all 259 tests in 10 files after the type fixes. Coverage cleared all thresholds
  with 95.47% lines, 85.45% branches, 96.80% functions, and 91.75% statements.
- `pnpm exec vitest run --maxWorkers=1 test/principal-stop*.test.ts test/{loadable-stores,proofs,approval-release,challenge-approval,challenge-record-key,direct-barrier,payment-mandate-reload}.test.ts`
  in `packages/agent-reference` passed 101 tests in 8 files.
- `node scripts/check-no-trace-change.mjs` in `packages/agent-reference` reported
  `278 runs, 0 disagree, 5 blocked` for each scenario invocation. It verified the trace,
  outline, and manifest comparisons.
- `pnpm exec biome check --diagnostic-level=error src test` passed in both packages.
- The first app typecheck reported TS2352 for widening the tools object and TS2394 for both
  control method overloads. The tools object now has its full declared type at construction
  and the Stop and Resume implementations declare the shared return type. The repeated app
  Biome check and `pnpm --filter @jeswr/app-agent-chat typecheck` then passed.

`git diff --check` passed. The conflict files are resolved on disk. The sandbox filesystem
rejected `git add` when Git tried to create the worktree's `index.lock`, so the four index
entries still need to be marked resolved. The merge remains in progress and no commit was made.

## Merge of main with #709 and #710 (60-06f-d)

- Errand uses its saved state and ledger cursors with main's declared scripted core. The
  protection-plan adapter remains registered so the proposal reaches the mandate gate, and the
  adapter cannot execute a purchase.
- Startup defers notification records and persistence while a recoverable ledger is untrusted.
  Ledgers that require a trusted checkpoint save only with a verified audit head. Other ledgers
  retain main's startup save after statement activation. Host checkpoints save state and the
  audit head. Ordinary persistence prepares pruning with the active statement digest and deletes
  segments after saving the resulting head.
- The ledger interface carries the host reload flag and the optional statement argument. Errand
  uses the engine's V2-capable `MemoryLedger`, and the structural test double forwards its bound
  append method. Snapshot v3 stores and restores whole incremental entries, including
  `sealVersion` and `statement`. Restoration still checks that the chain ends at the saved head
  and that the saved mandate and representation match the owner-mandate grant.
- The new reload test verifies a statement activation row in IndexedDB, compares the restored
  ledger prefix and representation, and verifies the sealed records from a new search against
  the saved audit head.

### Verification

- `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` compiled the engine.
  The focused single-worker Vitest run passed 288 tests in 17 files, including every engine
  test file mentioning checkpoint, reload or pruning.
- The full app Vitest suite ran with
  `NODE_OPTIONS=--max-old-space-size=3072` and `--maxWorkers=1`. The first attempt caught an
  assertion in the new test that omitted the verifier's result metadata. The overlapping
  rerun also removed a temporary coverage file from that attempt. After correcting the
  assertion, the full suite passed all 260 tests in 10 files and cleared the coverage
  thresholds. A second full run with a separate coverage directory confirmed the result.
- The app typecheck, both packages' Biome checks on `src` and `test`, `git diff --check`,
  and the conflict-marker scan passed.
- The sandbox returned `EPERM` on a loopback listen probe. The cases in
  `test/direct-http-sockets.test.ts` and “keeps the mortgage-core outline over real loopback
  sockets” in `test/direct-http.test.ts` remain unverified.
- The three conflict resolutions are unstaged, and their index entries still need to be
  marked resolved.
