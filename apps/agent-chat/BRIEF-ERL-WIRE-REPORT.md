<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-wire) -->

# Errand test-real wiring

Beads sst-erl.2 and sst-erl.5 part 2.

## Model and sign-in

- `createModelProxyAdapter({ endpoint, model, fetch })` delegates to
  `createProxySample` from `@jeswr/agent-model-anthropic/client`. The window owns
  the sampler and forwards the turn's abort signal. The live core uses the existing
  tool validators and dispatches catalogue searches to the gated worker.
  Proxy failures display “The live model is unavailable.” and keep the core live.
- Test-real starts the shopping session only after a WebID sign-in or successful
  restore. The header shows the WebID and selected storage. This uses
  `@jeswr/pod-auth`, the browser login SDK used by Suite and Pod Manager. It owns
  OIDC, PKCE, DPoP, session restoration and credential scoping. It supersedes
  `solid-auth-core` and `solid-session-restore` and uses
  `reactive-authentication` internally. Errand selects exactly one verified Solid
  root on the configured pod origin. The popup returns the full callback URL to
  the SDK and clears its response parameters from the popup's current history entry.
- The HTTPS build emits `clientid.jsonld` and `errand-auth-callback.html` under
  the configured base path. The exact origin comes from `VITE_ERRAND_REAL_ORIGIN`.
  A loopback HTTP build uses the SDK's dynamic registration for local providers.
- The proxy refunds an upstream 4xx or an identified Anthropic 5xx with a
  `request-id` header or a matching error envelope. Ambiguous gateway failures
  retain the reservation. The Vercel example sets a /48 rate cap in addition
  to the per-/64 cap.

## Counter and spending

`createRealPodCounter(options)` owns `@jeswr/pod-monotonic-counter` in the
window. The test injection uses a Solid `StorageClient`. Production uses
`auth.nonInteractiveFetch` and the stable `errand-test-real-counter.ttl` resource
at the verified storage root. The worker sends only a check or advance request
with an ordinal, the current ledger commitment, and the preceding commitment.
It receives a status. Auth, WebID, pod URL and ETags stay in the window.

The worker verifies the saved ledgers and the device signature binding the
ordinal and predecessor to `ledgerCommitment` before comparing with the pod.
It advances only after a durable local save changes that commitment. A fresh
local session can initialize a missing record. Verification of atomic
conditional writes runs once per pod per browser session. A newer pod record
or equal-value mismatch stops the session and shows the rollback screen.
A local checkpoint exactly one step ahead can re-advance once during recovery
when its signed predecessor matches the remote commitment. Any unresolved
comparison leaves reading and chat available and blocks purchase dispatch.
The worker also rechecks before purchases and approval submission and keeps
the session stopped when a rollback appears after startup.

Test-real omits Start over because its local ledger is tied to the pod.
Legacy checkpoints without a counter seal cannot initialize a pod counter.
A missing previously used record or an unreconciled gap greater than one
remains unverifiable. The checkout transport remains the integration point
for the separate payment lane.

## Run

Use Node 24 and the [test-real build and hosting settings](README.md#test-real-mode).
The local example uses a Solid server, proxy and test shop on loopback. The
pod must allow owner-only writes to the counter path, support strong ETags and
conditional PUTs, and expose the relevant headers through CORS.

```sh
export PATH=/opt/node24/bin:$PATH
pnpm --filter @jeswr/app-agent-chat run test
pnpm --filter @jeswr/agent-model-anthropic run test
pnpm run lint:root
```

The root lockfile is outside this lane. It needs the following agent-chat
importer entries, each with `specifier: workspace:*` and a
`link:../../packages/<name>` version. The staged lockfile passed a frozen offline
install and is available as `/tmp/erl-wire-lockfile.patch` for integration.

| Field | Package names |
| --- | --- |
| `dependencies` | `@jeswr/agent-model-anthropic`, `@jeswr/pod-auth`, `@jeswr/pod-monotonic-counter` |
| `devDependencies` | `@jeswr/storage-client` |

## Verification

Playwright and a live Solid login require the orchestrator's browser and server
environment. Local Vitest exercises the proxy through the window adapter, the
worker over MessageChannel, and the counter against the SDK's in-memory StorageClient.

- Both lane projects passed lint, build and typecheck. The real Vite build
  succeeded with the static Client Identifier Document and callback. The
  initial scoped Turbo run lost three Vitest forks and reported incomplete
  coverage. A single-worker retry of the entire Errand suite passed all
  392 tests in 29 files, including demo checks. Coverage was 92.38% statements,
  88.03% branches, 96.81% functions and 95.71% lines.
- The 19 focused test-real cases passed. They exercised a full proxy tool turn,
  cancellation, a real proxy HTTP error, public and artifact build exclusion,
  and the test-real worker. Counter cases covered initial creation, unchanged
  checkpoints, an in-sync reload, a one-step recovery, stale and grafted signed
  checkpoints, a missing saved pod record, and spending refusal during a
  failed probe or a transient failed read.
- The model suite passed 123 tests across three files, including budget
  accounting for gateway and provider errors and both IPv6 thresholds in
  the Vercel example. The counter package passed its 20 tests in the
  dependency-inclusive run.
- `pnpm run lint:root` passed, including SDK layers, codegen, RDF discipline,
  app duplication and the 20 icon-button tests. Git permissions did not block
  any root guard.
- The dependency-inclusive Turbo gate exited in
  `@jeswr/reactive-authentication#test` with localhost `listen EPERM`.
  A continuation run also encountered `spawnSync EPERM` in
  `@jeswr/rdf-engine` and localhost/CLI failures in `@jeswr/solid-mcp`
  and localhost failures in `@jeswr/agent-channels`. The codegen case that
  timed out under that run passed on an isolated retry.

## Fix 1

| Finding | Change | Regression coverage |
| --- | --- | --- |
| 1. Switching pods bypassed rollback detection | The window hashes the counter resource URL and signed-in WebID with SHA-256. The worker receives the hash and seals it with the ledger checkpoint. A different hash or an unbound legacy seal pauses spending before any counter request. The bridge also requires a matching remote writer on both reads and conditional advances. | `real-pod-counter.test.ts` restores an older snapshot and seeds a matching counter under a second account on the same server. It also changes the URL and WebID separately, signs a legacy seal, and changes the writer at the original resource. `counter.test.ts` checks that the optional writer check rejects both comparison and advance and that the default still works. |
| 2. Dispatch preceded the pod write | Spending checks the existing checkpoint, commits a uniquely identified pending intent to the local ledger, then writes its commitment to the pod. Dispatch requires a successful conditional write and matching read-back. The outcome is recorded and advances the pod again. | `real-pod-counter.test.ts` inspects the saved local intent and remote commitment inside the dispatch callback, verifies the second advance, blocks dispatch on a failed or ambiguous PUT, and races cloned checkpoints against one ETag. It also closes the host after the intent write and checks that reopening records the interruption without dispatching. |
| 3. Worker inherited the window's connection policy | The real worker loads through a same-origin module entry with its own CSP response header. Its `connect-src` permits only the configured shop and RPC origins. The sign-in window retains its separate policy. Vite preview applies the emitted `_headers` rule. | `test-real-build.test.ts` checks both policies, rejects a worker origin shared with the pod or issuer, opens the real worker and the shared demo bundle, and checks public and artifact exclusion. `worker-csp.test.ts` checks direct loading of the real entry. |
| 4. Authorization popup retained its opener | The window clears `popup.opener` while the initial blank page is still accessible. It polls the retained handle and strips callback parameters from the popup's history entry before closing. | `real-sign-in.test.ts` checks that the opener is already null at provider navigation and that the callback still completes and is cleaned up. |
| 5. Pod origin could fall back to the app origin | `build:real` requires a valid `VITE_ERRAND_POD_ORIGIN`. Sign-in uses that configured origin. | `test-real-build.test.ts` checks that the real build rejects a missing value. |

If the browser closes after saving the intent and before its pod write, the
local checkpoint is one step ahead. Recovery can advance the pod after
checking the signed predecessor. If the browser closes after the pod
write, both copies already contain the intent. Reload records an interrupted
outcome and never replays the request. If dispatch may already have reached
the shop, the UI asks the user to check its status before retrying. The
test-real transport remains a stub in this worktree, so dispatch tests use
an injected shop operation.

The first-party worker can still read same-origin IndexedDB, including pod
session storage. The CSP limits its network connections. A real deployment
must apply the emitted CSP header to the named worker entry. The local preview
does this automatically. See [the test-real setup](README.md#test-real-mode)
for the required build environment and hosting contract.

The app's `createRealPodCounter(options)` now resolves to
`{ binding, request }`. Only the binding and counter statuses travel from
the window to the worker. The counter package exposes optional
`{ expectedWriter }` parameters on `check(local, options)` and
`advance(expected, next, options)`. Neither API requires a new dependency.

### Fix 1 verification commands

```sh
export PATH=/opt/node24/bin:$PATH
VITEST_MAX_WORKERS=1 npx turbo run lint build typecheck test \
  --filter=@jeswr/app-agent-chat... --filter=@jeswr/pod-monotonic-counter... \
  --env-mode=loose --concurrency=2 --continue=always
VITEST_MAX_WORKERS=1 pnpm run lint:root
VITEST_MAX_WORKERS=1 pnpm --filter @jeswr/app-agent-chat run test --maxWorkers=1
```

- Both lane projects passed lint, build and typecheck. The counter package
  passed all 21 tests in three files. All 16 app counter tests passed in the
  single-worker focused run.
- The build-exclusion test passed for public and artifact output and exercised
  the real and demo worker entries. The popup and worker CSP tests also passed.
- All 404 app tests passed across the initial run and persistence retries.
  The first app run passed 29 files and exited after a worker died in
  `host-persist.test.ts`. A fresh worker passed the first 86 persistence cases
  before it also exited. Two smaller runs passed the remaining 25 cases.
  The merged coverage reports exceeded all app thresholds with 90.87%
  statements, 86.45% branches, 95.84% functions and 94.23% lines.
- Root lint passed, including SDK layers, generated model checks, RDF discipline
  and app duplication. No root guard was blocked by read-only Git state.
- The dependency-inclusive run hit localhost `listen EPERM` in
  `@jeswr/reactive-authentication` and `@jeswr/solid-mcp`. A scenario worker in
  `@jeswr/agent-reference#traces` was terminated with `SIGKILL`. The
  dependency-inclusive continuation was stopped after those failures, and the
  app suite was run separately with one Vitest worker.
