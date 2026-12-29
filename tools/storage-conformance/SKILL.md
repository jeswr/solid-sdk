---
name: storage-conformance
description: Work on @jeswr/storage-conformance, the shared storage conformance suite package in the Solid SDK workspace.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# @jeswr/storage-conformance

T-080 implements the shared conformance runner, report generators, and SC-LIST/RW/RDF/DEL/ERR.
T-081 adds CSS, SC-PATCH/MOVE/META/CAP and opt-in storage fixture recording/replay.
SDK-APP-13 adds SC-ROLES/TRASH/VERSIONS/TYPEINDEX/PREFS and shared SQ-8 service cases.
T-082 adds SC-AUTH/NOTIFY/ACCESS/SYNC, the `@sparq` SQ-1..SQ-10 cases (`sparqCases`,
selected by `casesFor(targetName)`) and the `sparq-lws` target gated on `$SPARQ_LWS_BIN`.
Harness facilities (`needs`: authentication, secondIdentity, restart, deployment) skip only
after their witness (`facilities.ts`); undeclared facilities fail. Witnesses read through the
target's `anonymousFetch`, never the owner transport. `appliesTo` marks protocol-specific cases,
which skip elsewhere with `not-applicable:<protocol>`. `SC-AUTH-restore` restores a persisted
session through `auth.restore`; never implement restore as a second login (omit it and accept
`sdk-gap:session-restore`). Absence probes use the protocol's own request format. Known gaps throw
`ConformanceGap("<kind>-gap:<name>")` for a stable report reason; never use it to hide a
regression. A target that cannot run here returns a reason from `unavailable()` and reports a
visible skip. Keep the `notification/v1` context CSS 7.2 bundles. Avoid rewriting it in the harness.
Use `test:live` with loopback available for the local relay inbox and CSS depth and socket
reconnect checks. Keep polling off. Only a matching event on the requested channel proves
delivery. Compare advertised channels against client discovery and record the offered list
for channel-specific skips. Preserve the status of live HTTP absence probes in report evidence.
Skip recording SC-NOTIFY, SC-SYNC-live, SQ-3, SQ-4a and SQ-5 exchanges, including probes.
Tickets and subscription capabilities can appear in bodies.
SC-SYNC-live and SQ-5 require real provider handshakes and fresh edits in both directions.
SQ-5 also checks timing, awareness, log-only recovery and a separate viewer refusal (4403).
Keep in-process transport results separate from server-backed matrix rows.
The root entry exports scenarios, targets, `runTarget`, `evaluateCase`, `compareClaims`,
`generateMatrix`, and `writeReports`; `./testing` exports structured error and RDF isomorphism assertions.

Run `pnpm run conformance -- --target memory,sparq-solid` from the workspace root. It builds
dependencies, writes per-target JSON, regenerates this tool's MATRIX.md, and exits 1 on any
failure. The package Vitest suite defaults to both memory protocols while pinned sparq 0.1.8
(like 0.1.6 before it) cannot complete discovery. `TARGET` explicitly selects targets and requires them to pass;
the CLI still defaults to all targets and reports failures. Keep the 90% coverage thresholds.

Shared listing assertions must follow opaque `list()` cursors and validate complete membership
independently of `listAll()`, without assuming a page size. Configure `paginationWitnessSize`
in target setup when its page size is known, so configured pagination must actually occur.

Every scenario declares `requires`; absent/unknown features need a companion absence check.
Do not interpret arbitrary network/server errors as evidence of absence. An unadvertised
working operation fails with `advertisement-missing:<feature>`. Available features cannot skip.
Compare target claims independently of the derive function; ignore evidence strings only.
Network absence probes must try the real protocol operation, not the SDK's capability guard.

`memory` expands to `memory-solid` (WAC), `memory-solid-acp` (CSS ACP) and `memory-lws`
(ODRL). Memory uses public storage methods plus an in-process role/QUERY transport seam;
do not add sockets or backend-internal access. Trash and versioning default enabled and can
be disabled independently in `memoryTarget` options. Keep their independent feature claims.
HTTP targets supply trusted `serviceEndpoints` routes for absence probes, separately from
discovery. Never interpret authentication/precondition/network errors as absence. SQ-8 aliases
must reuse `optionalServiceCases` run functions, prerequisites and checks unchanged.
Solid role cases use readGrants/addGrant/removeGrant/setGrants, including inherited source
provenance and snapshot replay. ODRL uses the public access client; manager and inheritance
must refuse as SDK-APP-04 specifies. `SC-ROLES-movePreservingAccess` requires move and accessControl,
uses the SDK helper and checks Bob’s own viewer grant and source disappearance after moving.
Unavailable move/accessControl require companion absence probes. Keep the all-green memory integration
assertions and never replace the SDK helper locally.
SC-PREFS tests JSON create/update/stale-412 directly until the preferences facade exists.
SC-TYPEINDEX uses Solid registrations or real LWS QUERY, never client-side container crawling.
Matrix generation retains catalog/app feature rows even when reports have no evidence;
show `not-run`, never fabricated passes. Preserve prior HTTP reports when sockets are unavailable.

`--target css` starts pinned CSS 7.2.0 in process with disposable file storage and one account
per test file, authenticated through pod-auth client credentials. Its root is seeded private;
anonymous reads must fail. Never record account/token exchanges. `RECORD=1` captures storage
traffic per run and scenario under `packages/storage-client/testing/fixtures/<target>/`.
Use the existing recorder's redaction, inspect decoded bodies, and refresh curated baseline
captures with both packages' offline tests. Preserve setup/runner-discovery separation.

SC-CAP must count OPTIONS with a fresh cache when declarations are incomplete, and zero
probes for complete advertisements. Do not claim CSS's OPTIONS reveals WAC: it omits those
headers. CSS metadata lacks ETags; assert conditional edit refusal and keep memory add/remove
coverage. Local SDK refusals have null HTTP status. Do not accept CSS's RDF negotiation 500
as `not-rdf` or skip the existing baseline case to obtain a green report.

Use only public storage-client APIs. Memory uses `createMemoryStorage`; sparq uses
`createSolidPod` with fixed-owner auth, then public `createPodClient` over a dispatcher fetch
adapter. Never supply a fake second identity to the fixed-owner server. Always free WASM after
failed setup. Keep reports free of exception text, credentials and URLs.

Read README.md's current integration limitations before interpreting report failures:
the pinned sparq 0.1.8 WASM server (as 0.1.6) has no discovery link, and Solid move is advertised as emulated
by the stacked SDK (so T-080's requested Solid move skip conflicts with ADR-009 D3).
Do not bypass discovery, synthesize server advertisements or alter SDK security to hide these.
Require semantic JSON-LD PUT round-trips, correct media types, invalid term refusal and stale
validator rejection on all backends, independently of server `rdfConneg`. HTTP 415 must fail
the case. Use the existing context-free serializer. Keep patch formats unchanged.

Before implementation, read SDK core ADR-001 D4 and `ADR-009-test-strategy.md` in
`solid-suite-planning/specs/sdk-core/`, alongside this repository's `AGENTS.md`.

Keep development tool versions aligned with the root manifest. The pinned pnpm 10.4.1 with
`ignore-scripts` requires local tool declarations for filtered scripts.

Validate changes with this package's `lint`, `build`, `typecheck`, and `test` scripts.


SDK-APP-05 registration integration lives in `integration/registration.test.ts` and runs with
`pnpm run test:registration` after dependency-first builds. It reuses cssTarget.start(), drives
real CSS password/OIDC UI controls without mocking the protocol engine, and checks RDF names
plus authenticated private-pod access. Preserve its anonymous 401/403 witness and finally cleanup.
It is a separate socket-based lane per ADR-009, with no skips or environment opt-in flag.
