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
