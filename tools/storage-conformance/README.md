<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# @jeswr/storage-conformance

> **Experimental — AI-agent-generated.** Private conformance tool, Node.js >=24.

ADR-009 / T-080–082: shared SC-LIST, SC-RW, SC-RDF, SC-DEL, SC-ERR, SC-PATCH, SC-MOVE,
SC-META, SC-CAP, SC-ROLES, SC-TRASH, SC-VERSIONS, SC-TYPEINDEX, SC-PREFS, SC-AUTH, SC-NOTIFY,
SC-ACCESS and SC-SYNC scenarios run against memory (Solid WAC/ACP and LWS ODRL), CSS, the sparq
Solid WASM pod and the native sparq LWS server. sparq targets also run the `@sparq` SQ-1..SQ-10
acceptance tests (ADR-008).
The package's Vitest suite runs both memory protocols by default, including in `gate:full`.
Set `TARGET=sparq-solid` to require the sparq target to pass once its discovery is compatible.
The CLI selects memory, sparq-solid and sparq-lws by default; it reports sparq-solid's startup
failure and skips sparq-lws unless `$SPARQ_LWS_BIN` is set.

From the workspace root:

```sh
export PATH=/opt/node24/bin:$PATH
pnpm run conformance -- --target memory,sparq-solid
# memory expands to memory-solid, memory-solid-acp and memory-lws; each can run individually.
pnpm run conformance -- --target memory --output /tmp/storage-conformance
TARGET=memory pnpm --filter @jeswr/storage-conformance test
pnpm run conformance -- --target css
pnpm --filter @jeswr/storage-conformance run test:live
RECORD=1 pnpm run conformance -- --target css,sparq-solid
```

The root command builds dependencies first. `TARGET` is the fallback selection; `--target`
takes precedence. Unknown names/flags fail. The default output is this tool's directory.
Every run writes `reports/<target>.json` and regenerates `MATRIX.md` from exactly the selected
targets. Each row gives `test`, `status`, `feature` and `reason`. An absence row for a storage
feature also gives `evidence.state` and, for notification and sync probes, the observed
`evidence.httpStatus` when a response reached the harness. Failure of an absence check fails
its scenario with the same reason. Any failed assertion, target startup,
discovery, capability claim or cleanup makes the command exit 1. Reports omit exception text,
credentials and resource URLs. JSON reports and the full-target matrix are committed evidence;
rerun all targets together when sockets are available. In a restricted environment preserve the
previous HTTP reports and regenerate the matrix with `generateMatrix` over all saved JSON.
The current CSS report predates the expanded JSON-LD and live checks. Its earlier results
apply only to the old assertions. Missing results appear as `not-run`.

`storageCases`, `optionalServiceCases`, `sq8Cases`, `runTarget`, `evaluateCase`, `compareClaims`, `selectTargets`, the built-in target
factories, and report generators are exported from the root. `./testing` exports structured
StorageError assertions and small-fixture RDF graph isomorphism (including blank-node bijections).
Each scenario uses a fresh container; targets start once, are isolated between runs, and stop
in `finally`. The sparq fetch adapter calls `createSolidPod().dispatch()` in process and opens no
ports. It preserves response URLs, repeated headers and binary bytes and refuses foreign origins.
The fixed-owner targets explicitly refuse requests for a different identity; they cannot test 403
with a second principal. HTTP-only errors such as LWS raw unconditional PUT's 428 need a future
LWS HTTP target. Memory exposes its public StorageClient and an in-process fetch seam over its
public methods for the role API and LWS TypeSearch. It never opens sockets or falls back to a network.
The Solid variants seed owner-only WAC or CSS-dialect ACP through the public policy writers;
LWS grant records use the public access client, and TypeSearch derives matches from typed entries.
This is a fixed-owner reference fixture, not a second-principal authorization test.

CSS is pinned to `@solid/community-server@7.2.0`. It runs in this process, on a free loopback
port, with `config/file.json` and a temporary directory. Components.js loads only the pinned
server's dependency graph, avoiding other CSS versions installed in this pnpm workspace.
Each `start()` seeds one account through the account API, obtains a session through
`pod-auth/node`'s `forClientCredentials`, and makes the root owner-only using a conditional
SDK ACL write. An anonymous request must then get 401/403. Credentials stay in memory.
The single `conformance.test.ts` starts one account per file; scenarios use separate containers.
`pnpm --filter @jeswr/storage-conformance run test:media-store` (opt-in, like `test:registration`) runs
`integration/pod-media-store.test.ts`: `@jeswr/pod-media-store` against this same CSS target. Set
`MEDIA_STORE_FACTS_OUT=<file>` to also write the observed HTTP facts as JSON.
CSS remains an explicit manual target. Its full 1,500-member suite takes about three minutes
here on Node 24; Vitest allows ten minutes. Independent fixture creates overlap in batches of 16.

`RECORD=1` writes storage exchanges under
`packages/storage-client/testing/fixtures/{css,sparq-solid}/<run-uuid>/<scenario>/`.
`setup` contains client creation, `discovery` contains the runner's independent resolution,
and recorded scenarios have separate sequences. Account creation, token exchange, and ACL seeding
are outside the recorder. SC-NOTIFY, SC-SYNC-live, SQ-3, SQ-4a and SQ-5 bypass recording even
with `RECORD=1`. Subscription and ticket bodies may contain credentials. Captures use storage-client's header redaction and exclusive files;
normal runs write no fixtures. Inspect public URLs and decoded bodies before committing.
Curated `baseline/` captures exercise six CSS scenarios offline in this tool, and CSS
discovery/patch/metadata plus sparq's discovery failure in storage-client unit tests.
To refresh them, copy a fresh run's `setup` and the existing baseline scenario directories
into `baseline/`, then run both packages' tests. Failed sparq startup still records its real
root provisioning and HEAD; discovery is never fabricated to obtain a larger capture.

PATCH tests compare RDF results isomorphically, check stale validators, JSON Patch and
conditional `where`. Unsupported combinations must fail before HTTP; the JSON absence check
also PATCHes the server directly. MOVE checks content, containment, native/emulated behavior,
the identifier-preservation claim and container cycles. META checks `up` on LWS, custom
relation add/remove and reserved LWS relations; absent documents or validators exercise the
SDK's structured refusal. CAP resolves with a fresh cache, checks OPTIONS only when a Solid
description omits patch/access-control declarations, and requires subsequent cached calls
to make no requests. Complete advertisements have a regression test requiring zero probes.

Every scenario declares `requires`. For an unavailable/unknown feature, a companion probe must
prove absence before the scenario can skip with `target-lacks:<feature>`. A working operation
fails with `advertisement-missing:<feature>`; a missing or throwing probe fails closed. LWS
network move probes PATCH the real linkset, bypassing the SDK's advertisement guard so an
unadvertised server implementation cannot hide behind `unsupported`. Available features must run
and pass; returning or throwing a skip is a failure. Independent target claims compare protocol,
feature state and detail against discovery/derivation; evidence strings are explanatory only.
Memory derives from its synthetic description because it has no discovery HTTP endpoint.

Listing scenarios traverse opaque `list()` cursors and check complete, duplicate-free membership
independently of `listAll()`. They impose no fixed page size. Targets can set
`paginationWitnessSize` to require a page break for fixtures at least that large; memory LWS
sets it from its configured `pageSize` (100 by default).

Baseline read/write/RDF/delete tests have no optional prerequisite. Local RDF parsing of an
opaque LWS body does not require server content negotiation, and recursive client traversal does
not require the separate recursive-delete service. The RDF cases cover Turtle and inline-context
JSON-LD input, Turtle `writeRdf`, and semantic prefix/blank-node preservation. All targets must round-trip expanded,
context-free JSON-LD PUTs independent of `rdfConneg`. `SC-RDF-jsonld-dataset` checks shared
blank nodes across graphs, a language tag, a typed lexical form, empty data, invalid terms
and stale validators. It compares both the parsed JSON-LD representation and `readRdf`
isomorphically. A 415 fails the case with `server-rejected:jsonld`. The deprecated
`jsonLdWrites` setting has no effect. Patch formats are unchanged.
Non-RDF reads must return `not-rdf`. Malformed Turtle may instead be rejected during creation
with HTTP 400 or 422 (`bad-request`); if stored, reading it as RDF must return `not-rdf`.

SC-ROLES exercises commenter/editor/manager reads, additive grants, removal, JSON-serialised
snapshots, stale snapshots and idempotent full-set replay. Comments use their own container.
Inherited WAC/ACP rows retain their governing source and must not edit ancestors. ODRL managers
and inherited grants must be refused with `unsupported`, as SDK-APP-04 specifies.
`SC-ROLES-movePreservingAccess` requires move and accessControl, grants Bob viewer, moves
with the SDK helper to another container, and checks the own grant and old URL’s disappearance.
Memory LWS proves move absence and skips this case because MoveResource is not advertised.
SC-TRASH restores content and protocol-specific identity, then purges it. SC-VERSIONS checks
immutable history, conditional writes, restore and refusal of unrelated version resources.
The sparq CLI also runs SQ-8 aliases sharing these exact run functions and absence checks.
Memory enables trash/versioning by default; target options can disable each independently.
For HTTP absence checks, targets supply trusted fixture routes separately from advertisements;
probes POST the trash command or GET the history Link/route. Authentication, precondition,
transport and unexpected server failures never establish absence.
SC-TYPEINDEX registers and unregisters Solid private/public locations, or uses LWS QUERY,
creation type hints and TypeIndex enumeration. SC-PREFS tests JSON blob creation, conditional
update and a stale-validator 412 without overwriting unrelated preferences. No preferences
facade is present in this checkout. Exact-name Solid creation uses `If-None-Match: *`;
LWS uses POST and the server's returned identifier.

The matrix generator includes the complete scenario catalog and the app feature claim rows,
even for startup failures or older reports; missing evidence is `not-run`. The SDK-APP-13
refresh replaces memory evidence and preserves previous CSS/sparq evidence. New CSS scenarios
remain `not-run` until the socket-enabled CI/manual target is run.

Current integration limitations:

- CSS's root description advertises notification services but no patch/access-control entries.
  OPTIONS supplies neither ACL nor WAC-Allow, so discovery reports accessControl unknown and
  uses the SDK's default N3 patch probe result. SC-CAP witnesses the real OPTIONS request.
  Generated `.meta` documents have no ETag: reads work, and conditional metadata edits must
  fail with `precondition-failed` rather than inventing a validator. Memory covers add/remove.
- CSS returns HTTP 500 when `readRdf` negotiates RDF from the plain-text fixture. The existing
  SC-RDF-not-rdf assertion remains a failure; server errors are not accepted as `not-rdf`.
  Thus the full CSS target is not yet green, although the T-081 scenarios pass. SDK/server
  negotiation policy needs a separate decision; this lane does not change production behavior.
- Pinned `@sparq-org/solid-server@0.1.8` starts with no root. The target provisions it with a real
  conditional PUT. Its subsequent HEAD has LDP/ACL links but no storage-description, LWS storage
  or Updates-Via discovery link. The public `createPodClient` fails with `no-storage-link`.
  Supplying a storage-description Link on root PUT is ignored by this server. No discovery
  headers, advertisements or backend selection are fabricated to make the target pass.
  The bump from 0.1.6 (rerun 2026-12-08) did not change this: the WASM dispatcher's root PUT and
  HEAD differ only in ETag format, and `start` still fails with `start-failed:no-storage-link`.
  0.1.8 adds native Solid/LWS modes, but their platform packages are not on npm, so only the
  WASM mode can run from an install.
- T-080's requested sparq-solid `requires:['move']` skip conflicts with the stacked SDK and
  ADR-009 D3: Solid move is always available as copy/delete emulation. The harness preserves
  that contract. The real `target-lacks:move` skip is exercised on memory-lws and on synthetic
  unknown/unavailable targets in the gating regression tests.

The move operation in SC-ERR remains a capability-gating witness.

## T-082: AUTH, NOTIFY, ACCESS, SYNC, SQ-* and sparq-lws

Some scenarios need a harness *facility* rather than a storage feature: `authentication` (a real
login), `secondIdentity` (a distinct principal), `restart` and `deployment`. A scenario declares
them in `needs`. A missing facility skips with `target-lacks:<facility>` only after its witness:
an uncredentialed read of the private root succeeds (no authentication boundary exists), or
`authFetchFor` refuses another WebID with `unsupported`. A target that challenges, or serves a
second WebID, without declaring the facility fails with `facility-undeclared:<facility>`.
`restart` and `deployment` are declarations about the harness; no server witness exists.
The authentication witness reads through the target's `anonymousFetch`, never the owner
transport: a fixed-owner target (memory, sparq-solid) passes its own in-process transport, and
HTTP targets pass plain `fetch`. The secondIdentity witness is weak by construction: a target
that refuses `authFetchFor` with `unsupported` skips, and nothing on the wire can contradict it.

A case can also name the protocols it is about (`appliesTo`). On any other protocol it skips
with `not-applicable:<protocol>` before any check runs, for example SQ-6 (LWS only) on a Solid
target and SQ-10 (ACP) on an LWS target.

- **SC-AUTH-login-logout** (`needs: authentication`): the private root challenges anonymous
  reads; a fresh login reads it with credentials on the wire; a request to a URL outside the
  credential boundary carries no `Authorization`/`DPoP`; after logout the session is refused or
  challenged. The CSS and sparq-lws targets hand out pod-auth's account-bound `fetchFor` handle,
  which expires on logout (plain agent `fetch` would sign in again from its client credentials).
- **SC-AUTH-restore** (`needs: authentication`): after a login, `auth.restore` must bring back
  the persisted session without a second login, read the private root with credentials, and
  be cleared by logout. A second login is never accepted as a restore. The CSS target logs in
  with a `sessionStore` and restores with pod-auth's `restoreClientCredentials`, which makes no
  token request, so the case passes there. `forCid` keeps its tokens in memory only, so the
  sparq-lws target declares no `restore` and the case fails with `sdk-gap:session-restore`.
- **SC-NOTIFY** (`requires: liveUpdates`): container (members) and resource (update, delete)
  events through `@jeswr/pod-notifications` with polling disabled, so a missing push channel
  cannot pass silently. The absence witness POSTs a real subscription to the target's trusted
  `serviceEndpoints.notifications` route, in the target protocol's own format (a WebSocket
  channel request as JSON-LD on Solid, an LWS `application/lws+json` SSE subscription on LWS).
  A 400/415/422 refusal of that body still proves the route exists; only 404/405/410/501 prove
  absence. The depth case brackets a nested write with direct membership changes. LWS
  delivers the descendant event. Solid delivers only direct changes. The WebSocket case closes
  the live socket and requires rediscovery, a new subscription, resync and another delivery.
  The LWS webhook case runs a disposable loopback inbox and checks delivery over its SSE stream.
  It uses synthetic registration credentials and an opaque inbox path. It tests local delivery
  only and omits production signature verification, replay protection and durable storage.
  Channel-specific cases record the advertised alternatives if their channel is inapplicable.
  Disagreement between independent discovery and the storage client fails the case.
- **SC-ACCESS** (`needs: secondIdentity`): Solid grants viewer through the role API; the
  grantee is refused before, reads after (WAC-Allow user modes include read, not write), and is
  refused again after revocation, with the listing following. LWS: the grantee files an access
  request, the owner sees it, grants, the grantee reads and sees `effective().me`, revoke, and
  the grantee is refused again. The LWS flow, SQ-4a and SQ-4b are exercised in the unit suite
  against scripted targets (`lws-flows.test.ts`, `sparq-cases.test.ts`); no live LWS server
  runs here.
- **SC-SYNC**: y-solid update-log convergence of two clients with concurrent edits, and
  compaction (write-before-delete) with a later append, over a StorageClient-backed
  `SolidUpdateStore` (`StorageUpdateStore`, the ADR-006 §D1 encoding on every protocol). On a
  Solid HTTP target a third client uses y-solid's native fetch store on the same container.
  When a target advertises `realtimeCollab`, `SC-SYNC-live` connects two real `YSolidProvider`
  instances. Both must receive the other peer's fresh edits and converge while connected.
  SQ-5 requires delivery in under 500 ms, matching state from a third log-only reader before
  teardown and awareness appearance and removal within five seconds each. A separate SQ-5
  case needs a second identity and verifies that a read-only update is sent, closes the
  connection with 4403 and leaves the owner's log unchanged.
- **SQ-1..SQ-10** (`tags: ["@sparq"]`, only on `sparq-*` targets): each declares the feature or
  facility its ask delivers, so it skips with a witnessed `target-lacks:<x>` until the ask lands,
  or fails with a stable reason: `sparq-gap:npm-lws-flag` (SQ-7, pinned wasm server has no LWS
  mode), `sparq-gap:cors` (SQ-9),
  `sparq-gap:acp-in-solid-mode` (SQ-10 on WAC). SQ-4a requires the grantee's SSE stream to
  close with reason `forbidden` on revocation and no later change to reach it. SQ-8 shares the SC-TRASH/VERSIONS scenario
  factories and absence checks with its own fixture folders.
- **sparq-lws**: starts `$SPARQ_LWS_BIN` (an absolute path to a prebuilt `sparq-lws-core`) with
  only `PATH`/`RUST_LOG` from the caller's environment plus the variables the
  `@sparq-org/sparq` `solid-lws-server` skill documents: `SOLID_SERVER_PROTOCOL=lws`,
  `PSS_SPARQ_BACKEND=embedded`, `SOLID_SERVER_BIND=127.0.0.1:<port>` (the listener is pinned to
  the loopback interface), `SOLID_SERVER_BASE_URL`, `SOLID_SERVER_TRUSTED_ISSUER` (the base
  origin, as DESIGN.md requires), `SOLID_SERVER_SPARQ_DIR`, `SOLID_SERVER_LWS_OWNER` (the owner's
  CID), `SOLID_SERVER_LWS_ALLOW_INSECURE_FETCH=1` (the CID documents are served over loopback
  HTTP) and the authorization-server and notification key files, all inside a disposable data
  directory. It waits for `/readyz`. Owner and second identity are self-issued CID subjects
  (`forCid`) whose documents a loopback host serves. Notifications use the server's
  `/.lws/subscriptions/` service, and the credential boundary covers `/.lws/`.
  `SPARQ_LWS_ROOT` selects the storage root and must be a path on the server (`/alice/`), not an
  absolute or scheme-relative URL. A port is taken from the OS and then bound by the child, so
  a launch that loses that race is retried on a fresh port (three attempts). The child is killed
  and the data directory removed on `exit`, SIGINT, SIGTERM and SIGHUP as well as on `stop()`.
  Without the variable the target reports `skip (target-unavailable:SPARQ_LWS_BIN)` and starts
  nothing; the Vitest suite skips it. No Rust toolchain exists in this checkout's environment,
  so the target's server-facing behaviour (the variables above, the readiness path, CID
  acceptance, the subscription route) is unverified against a real binary; its lifecycle is
  tested with a stand-in process. `RECORD=1` records its
  storage traffic under `packages/storage-client/testing/fixtures/sparq-lws/`.

T-082 limitations observed here:

- Earlier CSS container and resource checks passed over WebSocketChannel2023. The SDK posts the
  protocol's JSON-LD context `https://www.w3.org/ns/solid/notification/v1`, which CSS 7.2
  bundles. It previously sent `.../solid/notifications-context/v1`, which CSS had to
  dereference and, without outbound DNS, refused with 422.
- The CSS session boundary includes the server-root `/.notifications/` service: without it the
  subscription POST is sent without credentials and refused.
- `test:live` needs permission to bind loopback sockets. It runs the relay with a local LWS
  publisher and the depth and reconnect cases on disposable CSS. It needs no external account or
  sparq binary. Node 24 needs `--experimental-eventsource`, supplied by the package scripts.
- The unit suite connects two live providers through a local, in-process ticket and frame
  transport. It also drops updates, awareness and connections and omits log persistence to
  prove those faults fail SQ-5. These unit runs do not contribute passes to the target matrix.
  A first real `sparq-lws-core` run must confirm the native service routes and capabilities.


`pnpm --filter @jeswr/storage-conformance run test:registration` runs the separate SDK-APP-05
integration lane after dependency-first builds. It reuses cssTarget.start() and the pinned CSS
7.2.0 file configuration, creates a fresh username through pod-auth/registration, drives real
password login/WebID selection/OIDC consent through a local UI driver, checks the RDF names,
and proves the returned Identity's PodAuth session reads an owner-only pod (anonymous 401/403).
`integration/owner-only-above.test.ts` starts CSS in its ACP configuration with different access
documents in the server's root (none, one for every signed-in account, one for everyone, a write-only
one), signs in through pod-auth and checks `accessAboveStorage` and `checkOwnerOnlyAuto` with and
without `signedInAbove` against what a second account can really read.
It has no skips or environment gate and requires permission to open loopback sockets. This lane
is separate from offline unit tests, as required by ADR-009.
