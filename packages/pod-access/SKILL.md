---
name: pod-access
description: Use when maintaining @jeswr/pod-access Solid WAC/ACP or LWS ODRL sharing, access grants and requests, offline policy translation, bounded access proofs or notification delivery and inbox reading.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6 -->

# @jeswr/pod-access

This package implements Solid WAC/ACP and LWS ODRL sharing via `createAccessClient` (T-050/T-051),
the offline ACL translation core extracted from Pod Migrator, and notification delivery.
`./testing` remains reserved. The `./roles` subpath owns the injected-fetch Solid role client
from SDK-APP-04 (role/mode mapping, `readGrants`, `setGrants`, `addGrant`, `removeGrant`). The `./requests-solid` entry adds Solid request
listing and decisions ported from Access Manager, granting through `./roles`. Sharing uses `AccessGrant`; the existing neutral policy `Grant`
keeps its Set-based modes, conditions, scope and provenance for translation consumers.
Design of record:
SDK core ADR-001 D4 and `ADR-003-storage-client.md` §9 in `solid-suite-planning/specs/sdk-core/`.
Read this repository's `AGENTS.md` and the package README before edits.

## Sharing client

<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
Use root `checkOwnerOnly({ storage, url, ownerWebId, acpDialect? })` before storing sensitive
data. It returns the discriminated `OwnerOnlyResult`: `{ private: true }` or
`{ private: false, reasons: OwnerOnlyReason[] }`, with subject kind, modes and refusal code,
never raw policies, identifiers or error text. Never build a privacy assertion on `readGrants`,
`grantsWithRoles`, or caller-only `effective()`: roles omit odd/partial grants.
Read raw WAC/ACP through the existing offline readers, validate omitted/unknown modes and
constructs, and fail closed on every parser/discovery/transport uncertainty. WAC inherits
defaults only after explicit 404s; ACP adds ancestor member policies through storage.root.
Revalidate access-document HEADs and bind RDF to matching usable ETags; absent/mismatched
validators refuse. Only HEAD 404 permits WAC inheritance, never a GET 404 after HEAD 200.
Containers include their own member defaults, without claiming to inspect existing children.
Only the exact supplied owner WebID may have any modes; groups, public/authenticated agents,
other agents and conditional non-owner grants must refuse. Unsupported models report that
fact. ACP requires a trusted CSS/ESS dialect. Keep unsupported matcher forms, partial ACR
management, parser complexity and missing/unreadable documents closed.
Policies above `storage.root` are never examined: reaching the caller-supplied root requires
its HEAD to advertise `rel="type"` pim:Storage, else `not-storage-root`. Read access documents
through `storage.read` and the roles 1 MiB bounded reader; refuse targets equal to the resource
only after URL normalisation. Preserve 100% coverage
and document read-time races; this check neither locks policies nor proves caller write access.

For nominal Solid document destinations whose parents may be missing, use root
`createOwnerOnlyDestinationVerifier({ podRoot, ownerWebId, openStorage, signal? })`.
It returns an async boolean verifier, lazily opens the selected storage, and may create
empty parents at exact URLs before checking each parent and an existing target's own policy.
For a session guard, use the verifier's `beforeWrite(url, guard)` variant. It checks
the guard immediately before each missing container is created and propagates any refusal.
Treat false or rejection as a refusal. Keep policy reads on the signal-aware run transport.
For already existing resources and containers, use `checkOwnerOnly` directly.

Use [storage-capabilities](../storage-capabilities/SKILL.md) to inspect access-control models
and request/grant service features. Availability describes server support, not caller permission.
`ReadResult.allow === null` means no usable hint; it establishes neither denial nor access.
Read [LWS app differences](../../skills/lws-vs-solid/SKILL.md) for grant versus token semantics;
WAC documents do not apply to LWS grant services.

Use the public StorageClient interface. Never fetch directly or reach into backends. `model()`
comes from available `features.accessControl`; Solid methods use HEAD's advertised ACL/ACR
link, readRdf, then writeRdf with the access document's non-wildcard ETag. No automatic retries,
suffix guesses, ancestor resolution or creation of missing access documents. Preserve unrelated
RDF. Refuse advertised lack of Control; absent WAC-Allow leaves authorization to the server.

Read and author access graphs using `@solid/object` AclResource/Authorization and
AccessControlResource/AccessControl/Policy/Matcher, with typed `@rdfjs/wrapper` accessors for
multi-valued WAC fields. Never hand-build triples. Reject unsupported conditions rather than
represent conditional grants as unconditional. Named graphs and malformed typed RDF fail closed.

Every share creates a separate rule; caller-supplied ids never overwrite rules. Inheritance
requires a container and writes both direct and default/member control. WAC revoke preserves
co-agents, co-selectors and other targets. Before filtering WAC rules, reject matching
`acl:defaultForNew` with `unsupported` for listing/revocation, even without modern targets:
the NSS translation reader recognizes these legacy inherited grants, but sharing has no trusted
WAC dialect. Preserve unrelated legacy defaults. ACP revoke unlinks local controls, preserving shared
definitions; multi-policy control revocation is unsupported. RevocationKey accepts grant ids,
agent/group IRIs, `{ public: true }` and `{ authenticated: true }`. Explicit selectors also
revoke blank-node rules, which have no stable grant id. Validate and snapshot selector keys
before storage operations; shared WAC targets still fail closed.
On Solid, purpose/expiry and ACP groups/reserved agent IRIs passed as WebIDs are unsupported.
ACP operations require `acpDialect: 'css' | 'ess'` from trusted deployment knowledge;
never infer it from editable RDF. Sharing reuses the translation core's mode activation and
serialization: CSS `acl:*`, ESS `acp:*`. Unknown dialects refuse before I/O. ESS resource
Control sharing is unsupported. Refuse `acp:access`/`acp:memberAccess`, ACR-self resource
bindings and resource-less fragment/blank roots before listing or any edit; these must never
be silently skipped during revocation. Resource-less canonical roots require the ESS dialect
and `acp:AccessControlResource` type. Before omitting foreign roots, run the translation reader's
placement validation: potentially active foreign `accessControl` and `memberAccessControl` grants
must fail with `unsupported`, including shared controls. Keep the shared translation semantics in sync.

On Solid, `effective()` uses only HEAD's caller `allow` booleans, without adding implied modes. It returns
null when absent; `public: []` means unknown because StorageClient exposes no anonymous modes.
On LWS, `effective()` instead summarizes active grants for the injected caller identifier plus
public grants, excluding purpose constraints. It returns null for absent/anonymous or changed
identity. Testing fakes remain reserved.

LWS uses available AccessGrantService/AccessRequestService feature endpoints advertising
`lws:AccessProfile`. Request services work independently of grant discovery; grant operations
also require `odrl-grants`. Require an explicit canonical `storageId` (description.id), which
can differ from storage.root, and an `identity: () => string | null` callback for effective().
Use only storage.create/read/listAll/delete. Every service, target, member and Location must
pass storage.isWithinStorage. Never guess endpoints or reach into backends.

Build with @jeswr/solid-odrl policyToJsonLd and project its permissions into the LWS
AccessGrant/AccessRequest envelope with the fixed LWS context and application/lws+json.
Read maps to read; write maps only to modify; append maps to create; explicit delete maps to
delete. The builder's add-only append is deliberately converted to LWS create. Control,
inheritance, authenticated and group selectors are unsupported. Solid rejects delete mode.
Purpose maps to eq and expiry to inclusive dateTime lteq. Never drop an unknown restriction:
reject context overrides, unknown fields, unsupported matchers/operators and malformed records.
No remote JSON-LD context loading. Read only timezone-qualified dateTimes representable by Date.

AccessRequest extends AccessGrant with target and optional inbox; server resource URLs become ids.
Listing can project multiple entries from one envelope. Revoke resolves ids/selectors through
the grant listing and conditionally deletes each record with its own safe ETag. Validate all
selected records before any deletion; refuse envelopes spanning other resources, or co-agents
for agent/public selector revocation. Grant listings fail closed on any bad record. Request
records are requester-writable: decode them per record, skip undecodable ones in `requests()`,
list them as `unreadable` in `requestRecords()`, and let `dismissRequest(id, etag?)` delete a
listed record without decoding it. Listing-level faults and transport errors still reject. Preserve public/modify/create/delete distinctions and
snapshot mutable inputs before the first await. No retry or automatic request approval.

This package is security critical. Keep coverage thresholds at 100% and add behavioral and
adversarial tests with implementation changes. Tests use the public memory storage backend
with a HEAD link seam, independent RDF fixtures and byte snapshots; no live service is needed.
Keep development tool versions aligned with the root. Validate `lint`, dependency-first `build`,
`typecheck` and `test`, then the repository gate.

## Offline policy translation

The root exports WAC/ACP readers/writers, neutral policy/report types, conservative translation,
inheritance composition and bounded access proofs. See README.md for exports. Keep the migrator's
conservative source readings, widest target readings, target ACP allowlist, bounded complexity,
report IDs/options and dialect behavior. Server implementation is a trusted caller assertion,
never derived from editable access RDF. Normalize resource/member scopes before translation
and proof, then restore member scope before serialization.

In-process callers are trusted code. Keep internal mode lists private and frozen and helper
classes out of public exports; no export may let one caller alter another caller's proof.
The public mode list is a frozen copy; returned policies and reports are caller-owned.
Patching shared JavaScript built-ins or dependencies directly is outside this trust boundary.

The migrator owns HTTP, public group snapshots, review decisions, effective target phase proofs,
scope checks, conditional persistence and execution. Serializing a translated policy alone does
not establish safe migration. Run its regression suite when changing the translation core.

## Notification delivery and reading

`createNotify({ webId, fetch, clock?, recipientProtocol?, pinningFetch? })` returns
`notify(agentWebId, activity)`; supply the pod-auth fetch and session `webId` (a different actor is
refused). Builders return actorless templates: `shareNotification`, `assignmentAnnounce`,
`mentionNotification`, `roomInvitation`, `issueAnnounce(issue, recipient, summary)` (Issues'
recipient target and summary as an Announce draft). Preserve Tasks §5.7's assignment summary
exactly. Delivery failures return structured values and never throw; never change permissions.
Discovery caches exact WebIDs for ten minutes per identical fetch/pinningFetch/clock; supply fresh
transport wrappers on account/session changes. Known LWS recipients use `recipientProtocol(webId)`
(never infer it from the sender's storage); LWS media types also short-circuit. Accept only one
unambiguous NamedNode inbox on the exact WebID subject. Profiles and inboxes use public HTTPS and
refuse redirects. Node hostname targets require an authenticated `pinningFetch` (never label an
ordinary auth fetch as DNS-pinned); browsers keep the guard's DNS limitation. Parse via fetch-rdf
with remote contexts refused.

`createInboxReader({ fetch, pinningFetch?, clock?, maxItems?, onTruncated? })` wraps the client
reader. `inbox(webId)` returns the owner's inbox or null (LWS too). `list(inboxUrl, { signal? })`
returns `InboxNotification[]` newest first, undated last, deterministic URL ties. Reuse the shared
pure scope/parser/ordering helpers and discovery cache; never import the Node transport into the
client entry. Fetch at most maxItems children (default 50, maximum 500; sidecars excluded), six
requests at a time; refuse foreign/outside/nested/query/fragment/encoded-slash members and skip
unreadable ones. Container 404 and parse failures return []; 401/403 and other container failures
reject; aborts reject with AbortError and start no further requests. `listPage` adds the complete
eligible `members` and `truncated` (ceiling exceeded, even when fetched items are unreadable);
`onTruncated(listed, read)` fires once per over-limit `list`/`listPage` and a throw fails it.
Activities may carry `content`, `object`, Pod Manager `Invite`/`Update` verbs; legacy `as:name` and
valid untyped dates stay readable. Require an ActivityStreams property or an `as:`/`ldp:` type
(unrelated RDF is skipped; unknown types with recognizable properties are kept).
`createNotifyFetch(options)` guards notification-linked foreign resources alike, rejecting a changed
final URL if the transport ignored manual redirects.

`createInboxManager({ webId, storageRoots, fetch, pinningFetch?, clock?, maxItems? })` returns null
unless the discovered inbox is strictly below a trusted active storage root (from the authenticated
session, never notification RDF) and has no query. It exposes `inboxUrl`, `list()`, `listPage()`,
`markRead(url)` and `dismiss(url)`. `read` comes from an exactly named listed
`<notification>.read.ttl` sidecar, whatever its content (never fetch it; legacy actorless markers
work). Read state is advisory, since a sender can create its own sidecar even claiming the owner as
actor, and must never gate security decisions. Hide reserved sidecars, keep ordinary `%` names;
encoded aliases do not match. Mutations target direct children only, rejecting foreign origins,
nesting, credentials, queries/fragments and encoded slash/backslash before I/O. Mark-read PUT and
DELETE are unconditional and idempotent (no HEAD/ETag; only read-modify-write needs strong ETags);
missing resources dismiss idempotently, sidecar cleanup is best effort. It fetches up to
`MAX_INBOX_ITEMS` (500), sorts before its display cut and exposes `truncated`; sidecars never use
the fetch budget; byte-limited listings keep complete statements with `truncated: true`; bodies keep
the hard 256 KiB cap. Listing 401/403 must reach app error states. `includeUnknownActivities: true`
keeps even empty readable RDF as unknown notifications without inventing an AS type IRI.

Delivery writes a typed RDF/JS dataset as n3.Writer Turtle with the named `<#it>` subject; HTTP 415
retries once with JSON-LD from the same dataset (`@id: "#it"`). Read activity subjects as RDF/JS
terms, blank nodes included. Issue drafts add PROV-O attribution and generation time; optional
non-HTTPS object/target links are omitted. Results distinguish invalid targets, unreadable profiles,
network failures and real HTTP status. All branches refuse dotless hosts, empty labels and trailing
dots. Public delivery is HTTPS/443; trusted `ownStorageRoots` only relax HTTPS ports for scoped
GET/HEAD, plus the manager's marker PUT and child DELETE within its inbox. Dot-prefixed and
`.acl`/`.acr`/`.meta` resources are excluded from mutations and listings, and LDP containers never
enter the unknown-activity fallback. `isLoopbackHostname` shares the host policy with apps, which
gate their opt-in on development builds; `devLoopback` admits HTTP(S) on localhost/127.0.0.1/[::1]
only, any port. Never propagate a development-discovered cache entry into a strict transport policy.

`notificationKind(n)`: Announce share summaries, then Announce targets, Create targets and Offer map
to share/assignment/mention/invitation; all else is other. Keep wrapper/builder coverage 100%.
`readInvitations` (inbox projection, de-duplication, capping) and `withAbortSignal` (request
deadline plus caller lifetime; use it rather than copying transport wrappers) are specified in the
README. With `createInboxReader`, discovery failures read as no inbox (empty); listing 404 is empty;
listing 401/403, 5xx and network failures reject. Fence every await; reuse the reader.

For `./requests-solid`, preserve resolve-once target pinning before the Approving CAS, deterministic
grant IDs, create-only records/receipts, ACL writes after the CAS, and forward-only snapshot recovery.
On 412 re-read and observe the winner. Require strong ETags for request updates; grant through
`./roles` `addGrant` (roles, additive, conditional) and rethrow its refusals unretried. Reject off-storage targets and credentialed discovery links.
Keep parsing lenient, byte/member work bounded, and requester metadata notification-local.
Approvals grant Viewer or Editor only (append-only requests are refused). Accept WAC and the
roles layer's CSS ACP subset, requiring the storage root, records folder and targets to agree.
Detect models from the advertised documents, never from `rel="acl"` alone (ESS uses it too).
Pin each grant to its detected model; refuse changed/mixed/unknown models with
`UnsupportedAccessModelError`. CSS ACP uses `acl:*` modes and resource Control. The request API
keeps the roles layer's CSS default; do not infer a dialect from RDF. ESS query-addressed ACRs,
`acp:*` modes and `access`/`memberAccess` management are unsupported and must refuse before grants.
WAC/ACP expiry is receipt metadata only: report `expiryEnforced: false`, never imply revocation.
`RolesOptions.receipts: { storage, onTruncated? }` annotates direct WebID rows with the newest
live receipt's purpose/expiry (matched through `accm:grantRef`, grant target, recipient, not
revoked, and recorded actions mapping to the row's current role); it is display-only, bounded to
200 non-revoked grant records (1,000 examined), signals truncation (`receiptsTruncated`,
`onTruncated`), never throws and never enters the version token.
`request(req, options)` POSTs a self-describing (`<>`) `odrl:Offer`/`as:Offer` to the owner's
inbox through `./notify` discovery and transport; validate everything before I/O, mint no new
`accm:` class, and keep it readable by `listRequests`. Return the inbox's `Location` only when
it is inside that inbox, and keep the purpose within `MAX_REQUEST_PURPOSE_LENGTH`. Approvals keep using single-agent
`addGrant`, never full-set `setGrants` (see README for why).
Delivery through unauthenticated `publicFetch` is best effort and cannot roll back committed decisions;
it never falls back to global fetch, and requester URLs must be public HTTPS (a URL check only: in
Node pass a DNS-checking `publicFetch`, e.g. `createGuardedFetch()` from `@jeswr/guarded-fetch`).
Records live in an owner-only `settings/access-records/` folder (created or verified before any
write); resume only from the owner's pinned decision there, never from the requester's notification.
Sealing the folder stores a random records key on its ACL/ACR document subject (minted only after
the folder is shown private; a key found next to the unverified mark is replaced; a private folder
with no key is given one only while it holds nothing but its access document, and otherwise
refused so its records are never silently orphaned). Decision records are named from that key, the request URL, the requester, what was asked and a generation number, and say `approving`,
`approved` or `denied`; a finished record only matches a request in the same state, so a new request
at a reused URL starts a new generation. Grant and denial-receipt IDs derive from the record URL, so
they are bound to the requester. Never grant the storage root (slashless form included) or anything
under `<storage>settings/`, whether discovered or pinned; compare the decoded path
case-insensitively, never raw strings, and refuse any target with a query, fragment, empty segment
or an ambiguous percent-encoding (unreserved characters, `%`, `/`, `\`, controls, invalid UTF-8),
and segments ending in a dot or space or containing `::`;
ordinary encoded names (spaces, non-ASCII) stay shareable; access-control and metadata documents
(`.acl`, `.acr`, `.meta`) are never targets. A resumed approval
(pending or Approving) compares role and expiry including their absence; only `dataTypes` may
be omitted to keep the pinned subset. Legacy records with only `chosen.viewer` infer their role
from pinned modes; omit `role` or repeat that role to resume, preserving the older API's default.
New records distinguish an omitted role explicitly. Explicitly different legacy
roles refuse with the inferred role in the error, in both `decide` and `previewDecision`.
Different choices refuse. Approval results include `choices`
with the actual granted types, strongest applied `role`, exact roles per target URL in
`targetRoles`, and recorded expiry (`Date`), including on
completed replays that ignore new choices. A lost pin or CAS reports the request's re-read status
in `RequestConflictError`.

For ACP records, use the roles layer's raw bounded ACR discovery, preserving all triples rather
than projecting conditions to role rows. Verify every reachable local control/policy/matcher and
all additive ancestor ACRs through the origin root, including ancestors above storage. Privacy-check
the folder's own accessControl/memberAccessControl and ACR access, plus every ancestor's
memberAccessControl. Ancestor own-resource accessControl does not reach descendants: public Read,
Append and Write are safe. Still privacy-check Control in every ancestor direct and ACR-self
policy: non-owner Control can rewrite the ACR to add inherited access to the records and key.
Privacy-check ACR-self Write and Append too, because they can change the ACR's access policies.
Skip only initial nonexistent folders (HEAD 404) to the nearest existing ancestor; a 404 after
any existing resource refuses. Public roles APIs still refuse missing resources. Preview and decide
both check this parent when the records folder is missing, including WAC. Require every existing
ancestor to advertise readable rules; missing links, 401/403 and server errors refuse with an
explanation that the server's parent access rules cannot be checked. Owners
must be able to read every ancestor's access rules. This holds on single-pod servers and subdomain
pods, but not necessarily on path-based multi-pod servers. An owner on `https://host/alice/` who
cannot read `https://host/.acr` sees "The server's root access rules are unreadable at https://host/";
approval and preview refuse because server-wide inherited access and ACR controllers cannot be
proven owner-only, even when the pod's own ACR is private. Keep strict discovery opt-in for this
proof; shared roles discovery retains its default. Refuse external definitions, unknown
predicates/structure, public,
authenticated or other-agent allows, including access to the ACR itself. Owner-only alternatives
and further client/issuer restrictions may narrow grants; only unconditional owner Read, Write
and Control establish full access to folder and members. Denials are safe only while owner rights
remain. Create a missing private ACR with the unverified mark and If-None-Match, re-read privacy
and emptiness, then atomically replace the mark with a fresh key using If-Match. Crashes keep the
mark or sealed key; records without a key refuse rather than being orphaned. ACP inheritance is
additive, and ancestor/folder changes cannot be locked atomically: governing settings access must
remain owner-controlled. Never edit ancestors to make a records folder private.

`previewDecision(entry, decision, options): Promise<DecisionPreview>` shares `decide`'s resolution,
pinned recovery, privacy checks and grant preflight, but sends only GET/HEAD. Never seal records,
mint keys, notify or write during a preview. Throw the same read/preflight refusals. The JSON-safe
preview binds request/owner/storage/requester, approve, model, actual dataTypes, optional ISO expiry
and purpose, and `DecisionTarget[]` targets (url, role, modes, source dataTypes). A target can have
several source classes; only legacy records without saved provenance omit target dataTypes.
Denials have no targets. Resuming previews use the persisted target set, never a new resolution.

`decide` accepts `options.expected: DecisionPreview`; compare the resolved targets, roles, modes,
provenance, model, identity and metadata before any write, and compare again on a concurrent pin.
Refuse mismatches with `DecisionPreviewConflictError` so the consent UI must show a fresh preview.
Resuming an approval the owner revoked throws `ApprovalRevokedError`; deny it to clear the request (an approving request that is not revoked cannot be denied).
Preserve JSON round trips and order-independent set comparisons. Export DecisionPreview,
DecisionTarget and the conflict class from requests-solid/index.ts; document public API changes
in README and this skill together. Conditional-write and transport failures can still occur later;
a preview is not a server transaction.

Finishing a half-applied approval refuses with exported `ApprovalRevokedError` when its grant
record or receipt says it was revoked; the check runs before the first target and before each
later one. A finish racing a revoke can still re-apply one target: revoke again afterwards.

Public profile UIs reuse exported `publicHttpsUrl(url)` and `publicTransport(publicFetch, signal?)`.
The former validates public HTTPS URLs (URL classification only; DNS-checking fetch is required in
Node). The latter forces `credentials: "omit"` and `redirect: "error"`, refuses 3xx and bounds
successful bodies to exported `MAX_NOTIFICATION_BYTES` (256 KiB). Pass only a pristine public fetch
and no authentication headers: it cannot undo credentials added by its underlying fetch or remove
caller-supplied headers. Reuse exported `requireStrongEtag(etag)` before updates and `roleFor(modes)`
for decision role wording (Write → editor, otherwise Read → viewer; append-only/empty refuses).
Do not duplicate these policies in consuming apps.

Known limit: a requester-authored `approved` notification at a reused URL that matches an earlier
`approved` record returns that earlier grant (nothing new is granted), and the owner cannot record a
denial for it. Each approved data type
grants only its own requested modes (`modesByType`); a type that grants no mode is dropped.
Request/record documents must be owner-write-only; retries are explicit user-confirmed recovery.
Internal RDF wrappers remain private; the request subpath exports only its typed error classes.

Validate changes with this package's `lint`, dependency-first `build`, `typecheck`, and `test` scripts,
plus the migrator's regression suite and the repository gate.

<!-- AUTHORED-BY Codex -->

The public `./roles` API is documented in README.md: role/mode mapping, neutral AgentRef and
RoleGrant types, `grantsWithRoles`, `readGrants`, `setGrants`, `addGrant`, `removeGrant`, and branded `RoleError` classification via
`isRoleError`. Export helpers through `src/roles/index.ts` only; no mutable reader/error
classes may escape. New public API changes must update this skill and README together.

Preserve the Drive sharing prior art credited in source: nearest WAC replacement versus
additive ACP inheritance, separate ACR management, comments-container permissions, shared
scope/principal splitting, copied inherited ACLs, owner lockout and conditional writes.
Do not flatten denial/exclusion/conditional policies to unconditional role grants. Partial
or odd grants never round up; edits refuse lossy projections. Groups remain symbolic WAC
agents; ACP groups and WAC apps are unsupported. Never derive a server dialect from RDF.

Before every batch, reject expiry/purpose and preflight every URL for caller lockout before
any PUT. A batch is not atomic: report all per-URL failures, stop that URL's remaining writes,
and retain successful results accurately. Re-read discovery and governing validators before
conditional persistence; never retry a 412 silently. Copy WAC defaults through typed setters
and preserve materializedFrom provenance across reapplication, including descendant defaults.
Do not edit ancestor documents. Keep the HTTP body/quad/ancestor bounds, root checks,
redirect refusal and fetch-rdf remote-context refusal. No network in tests. A pinned
`options.model` refuses (`unsupported`, before any write) a resource whose detected model
differs (a behaviour change: these functions used to ignore it); `detectModel` is
read-only and the only path that admits a query-addressed access document (ESS `?ext=acr`).
Writing paths keep refusing queries. `detectModel` fails closed: only an existing, non-empty
access document decides the model, otherwise it reports `unknown`; `isMixedModel` tags its
mixed-model refusals, which requests-solid reports as `UnsupportedAccessModelError("unknown")`.

<!-- AUTHORED-BY Codex GPT-6 -->

`readAccessModes` returns the raw per-principal modes (`resource`, and `members` for containers)
with `readGrants`' version token; it keeps principals that map to no role and is the API for
owner-only/no-other-writer checks; its `governedBy` says whose WAC document applies (own vs
inherited). `isGrantableTarget(target, storage, reserved?)` is the one target check for approvals
and other grant callers (root, `settings/`, reserved folders, access documents, ambiguous
encodings); requests-solid approval uses it. `sealAccess`/`isSealed`/`unsealAccess` keep an
owner's seal in a resource's own access document (only Control can write it): seal last, after
verifying what it governs, and trust contents only while sealed; `sealDataset` seals an offline
document. Limits: anyone who held Control on the resource before it was secured can forge the
owner's seal and then drop their own access (inherent to seals), and the owner widening then
narrowing a sealed resource elsewhere keeps the seal. A seal can be dropped by any editor that
rewrites the document without unknown statements, so treat "unsealed" as "ask the owner", never
as "delete". Keep all of these documented in README.

`readGrants` returns `{ url, grants, version }` as an opaque JSON-serialisable `GrantSnapshot`;
`grantsWithRoles` remains `(await readGrants(url, options)).grants`. Preserve the version token
verbatim: it binds own-document presence/absence, own and inherited ETags, discovery, comments,
resource kind and trusted implementation. `setGrants` accepts `expected: snapshot` or a complete
per-resource map of snapshot version tokens. Compare the re-read validators with the token before
diffing raw RDF against that baseline; never silently switch a stale caller to a newer baseline.
Keep the matching snapshot's If-Match / absent If-None-Match: * preconditions through persistence.
Stale tokens fail even for no-op selections. A changed write consumes its old token; unchanged
reapplication with a current snapshot sends no PUT. Without expected, retain fresh-read behavior.

Single-agent operations must never route through full-set replacement. Add/raise only the selected
agent, keeping every other agent's modes, shared scopes, policy semantics and metadata intact;
an equal/higher effective role sends no write. Removal is idempotent for absent direct grants and
refuses inherited resource removal; retain inherited comments and refuse lossy comments Write
revocation. WAC splits shared principals; ACP splits only that principal's policy/matcher/control
paths while preserving member and foreign references. Both operations use the existing batch
preflight/results and conditional conflict contract, with no automatic 412 retry. Reject addGrant
expiry/purpose before any I/O. Test snapshots after JSON round trips, stale own/source validators,
absence races, preservation of unrelated RDF, creation/replacement preconditions and replay no-ops.

With `notify`, `setGrants`/`addGrant` announce each new or changed WebID role through `./notify`
(`shareNotification`, `message` as `as:content`) only after that URL's access was written; never
the caller, an unchanged selection, a removal or a non-WebID principal. Keep delivery non-fatal:
record every attempt in `notification.deliveries` (`unavailable` without a notifier), never throw,
never roll back access. `notifier` overrides the default `createNotify({ webId, fetch })`.
Caveat: delivery sends that fetch to recipient-chosen hosts (profile GET, inbox POST); it must
attach credentials only to the origins they were issued for, or a separate `notifier` is needed.
`decide()` in `./roles` dispatches on `options.storage`: a URL string runs `./requests-solid`
unchanged; an LWS storage client approves by POSTing one AccessGrant per requested resource and
denies by deleting the listed request with its ETag (no decoding, so unreadable records can be
denied). LWS approval is bound to the owner's review: `options.expected` (that request's
`requests()` entries) is mandatory, the re-read record must equal it (agent, target, modes,
purpose, expiry) or the call refuses with `conflict` before any write. Never add a bypass.
Refuse several assignees, an expiry after the request's or not in the future (`options.now`).
On a part-way failure revoke what the call wrote and throw `approval-failed`
(`LwsApprovalError`: `grants` still in force, `rolledBack`, `cause`, `rollbackErrors`); never
withdraw grants found from an earlier run. After full success delete the request with the
compared ETag (`dismissed`; failure leaves the approval standing). Results name each grant's
`agent` and `expiresAt`. Deviation from SDK-APP-04: the grant cannot reference the request (no
such envelope field), so the request is deleted instead of marked decided.

LWS roles (`{ storage, storageId }` options; `src/roles/lws.ts`) cover `readGrants`,
`grantsWithRoles`, `setGrants` and `decide` only, through `createLwsAccess` share/revoke. Mapping
uses `{ model: "odrl-grants" }`: manager is `unsupported`, Control/ACR never project, Delete maps
to no role. `expiresAt`/`purpose` are supported there (still refused before I/O on WAC/ACP).
Group by agent+purpose+expiry; no inheritance; validate the whole selection before any request;
re-read before applying (`conflict`); revoke before share; refuse records holding several grants
and partial grants rather than rounding or splitting. An agent leaving the selection also loses
their grants on the comments container (comment Write refuses instead). LWS approvals re-read
the request, never exceed requested actions, role or expiry, refuse public requests, and replay
idempotently while the request is still listed. Do not add
fields to the LWS envelope without the spec text: the strict decoder rejects unknown fields.
`movePreservingAccess` is exported from `./roles` (see README.md). The root remains the migrator's offline API;
its security and proof semantics must remain unchanged. `@jeswr/fetch-rdf` is an existing
workspace runtime dependency for role HTTP parsing. Keep exactOptionalPropertyTypes enabled.

`RoleContext.implementation` applies to both mapping helpers as well as HTTP options.
CSS ACP managers use resource acl:Control; ESS uses acp:Read+Write on the own ACR.
Validate the active mode vocabulary before normalization (CSS acl:*, ESS acp:*).
Refuse inactive management forms, foreign CSS member controls and ancestor bindings back
to the selected resource. Preserve CSS ACR-self controls as unrelated RDF using the same
dialect-aware target invariant for reads, full-set detachment and single-agent splitting.
ESS app matchers require PublicAgent alongside client; remove this activation marker when
removing the last client so revocation cannot create public access. Client-only ESS input
and special clients such as PublicClient are unsupported. Conjunctions of distinct non-public
selectors must be refused, never treated as empty principal intersections. These refusals
apply to reads and all three mutation operations.

ESS client matching carries a policy-level login requirement. The shared policy projection
must refuse any public result from a policy containing client matchers, including mixed
anyOf alternatives; splitting the policy or removing its last client must never produce
anonymous access. Apply the invariant to resource/member/management policies across own,
ancestor and comments documents and generated-document validation. Independent public
and client policies remain supported.

Allocate ACP roots through one shared writer invariant for full-set and single-agent edits,
including comments: reuse the canonical ACR IRI only when it is unreferenced and either
unused or an existing root bound to the selected resource (or the implicit canonical ESS
root). Otherwise allocate a fresh root. Preserve ACR-self/foreign bindings and identities
used as controls, policies or matchers, including references with no outgoing statements.

Combine each ACP principal's resource modes across documents before role projection, and
emit its effective role for every contributing source. Keep partial source provenance visible.
Inherited rows validate sources only; an explicit selection for the same principal always
takes precedence regardless of input order. Preserve existing modes for unchanged role
selections (including chatroom Write and partial ACP contributions completed by inheritance),
even when another principal changes. Never reconstruct an unchanged selection solely by
inverting the many-to-one role mapping.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

For `./roles`, `kind: "folder"` with a trailing-slash URL edits resource and member scope
together: WAC uses accessTo + default on the same authorization; ACP uses accessControl +
memberAccessControl with the same policy. All three mutations use both scopes;
revocation removes both. Non-folder operations preserve their resource-only contract.
Before reads and every mutation, refuse own-folder permissions whose per-principal modes
differ between resource and member scope with typed `partial-scope` (mutations report it
in `failed`, without writes). This includes members-only rules and no-op selections.
Track each policy placement's management provenance: exempt only ESS own-ACR `access`
and own-ACR `accessControl` management. Member `memberAccess` and own-ACR
`memberAccessControl` management must still cause `partial-scope`, including policies
shared with own-ACR management. Never rewrite descendant access
documents. Test shared principals, foreign targets, metadata, both scopes, owner lockout
and ETag races; preserve 100% coverage.

`readScopedGrants(url, options)` and `setScopedGrants(url, { folder, contents }, options)` are the
scope-aware folder editor (sst-uo4.4): folders only (`kind: "folder"`, URL ending `/`), CSS dialect
only, no comments container. Reads show both scopes instead of refusing `partial-scope`; the token is
the same opaque version as `readGrants`. Writes need the folder's own document (an inherit-only
folder is `unsupported`), the caller's Control on both scopes (or inherited ACP Control), valid
ETags, and pass `expected` from `readScopedGrants` for a conflict check. Equal per-principal modes
share one rule (WAC `accessTo`+`default`, ACP `accessControl`+`memberAccessControl`); different modes
get a resource-only and a members-only rule (`replaceWac(..., memberModes)`,
`appendAcp(..., "only")`). Generated RDF is re-read per scope before the PUT; ACP removals run
`pruneAcp`. Unrelated principals, unprojectable rules and inherited rows keep the same rules as
`setGrants`. Malformed selections (metadata, duplicates, Commenter) throw before any request. A
split folder stays `partial-scope` for every other role operation, moves and request approvals.

`movePreservingAccess(storage, from, destinationContainer, options)` extends the role mutation
options with `name?`, `acceptReset?`, and `signal?`. Native moves bypass access. Emulated Solid
moves snapshot own roles across at most 2,000 resources including the root, refuse lossy source
policies, preflight destination expressibility and lockout, then use `setGrants` with
`ownOnly: true` (no WAC ancestor materialisation). Inherited access follows destination ancestors
and is not reported as dropped. Folder roles require equal direct/member scopes; separate
comments-container moves refuse. No auxiliary access or describedby documents are role targets.
Unsupported destination grants require `acceptReset` and return `preserved: false` with original
URL/grant/reason entries in `dropped`; warn only on that result. `reapplied` contains destination
resource URLs. Reapplication failure/abort moves back and restores the snapshot without the
caller signal. Typed StorageError conflicts expose `step: reapply | rollback-failed`, `from`,
`to` and last known `url`; rollback failures retain both causes. Never retry or widen a grant.


`movePreservingAccess` emulation stages inside pod-access, never through `storage.move`:
preflight destination caller Control even for an empty own selection, and lockout-check every
planned own ACL/ACR. Snapshot resource and own-document ETags, endpoint and presence/absence;
require strong validators. Create exact-name empty placeholders top-down, install own grants
with `ownOnly: true`, read back and verify own rows/document presence, then stream content
with the placeholder ETag. Verify parents before creating children. Preserve inheritance for
items without own documents; preserve the presence of empty own ACP documents too. Re-read source validators before each access application and
across the whole source before any deletion; any change is conflict, including ACL appearance
or disappearance. Verify destination access and caller management before deleting sources.

Mirror storage-client's private container-RDF allow-list and 2,000-entry cap through public
storage APIs; exclude auxiliary access/metadata documents and drop describedby metadata.
Refuse names public decoded-name `create` cannot reproduce exactly. Read one resource stream
at a time. Delete sources bottom-up with snapshot resource ETags; after child deletions change
a container ETag, require verified-empty server-managed RDF and its fresh strong validator.
Delete listed source access documents after their protected data; refuse incompatible placements.
Before deletion, failure/cancellation leaves sources untouched and conditionally cleans up
copies bottom-up, ignoring the caller signal (`step: reapply`); cleanup failures are
`rollback-failed` with both roots and all causes. Content-bearing residuals have verified own
access (or source-equivalent inheritance); an access-installation failure may leave an empty
placeholder. Once deletion begins, stop on failure with `step: source-delete`, retaining the
whole verified destination and any remaining source items. Never recreate data or move it back.
Native moves still delegate unchanged. Keep ordering, validator races, cleanup/deletion failures,
lockout, aborts and both WAC/ACP transports covered at 100%. README documents non-atomic ancestor
and final-check races; never promise transactional visibility.

`./roles` exports `verifyPrivateDemoAccess(session, target, owner)`, the shared fail-closed
check for the isolated demo backend, and `ensurePrivateContainerAccess(session, target,
{ created, storage, acpDialect? })`. The target must be a container below the storage root.
Provisioning (owner manager grants for resource and members, `setGrants` with `ownOnly`) runs
only when `created` is true for a container the caller just made; never pass `created` for an
adopted container, because `ownOnly` replaces every existing grant. A WAC seal keeps only the
selected principals in every rule (public/authenticated Append included) and drops rules left
without one, so the result verifies owner-only; conditional or conjoined rules are refused unchanged.
Every call then returns
`checkOwnerOnly`'s verdict on the effective policy, so inherited owner-only ACP member policies
pass and any other grant, untyped rule or unknown model refuses. Existing members keep their
own ACL/ACR: write only new member names. The dialect defaults to CSS (ESS fails closed).
