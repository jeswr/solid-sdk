<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6 -->

# @jeswr/pod-access

> **Experimental — AI-agent-generated.** Security-critical WAC/ACP translation extracted from Pod Migrator, Solid/LWS sharing and notification delivery.

Offline access-control readers, writers, a neutral policy model, conservative translation,
inheritance composition, and bounded symbolic access proofs. Pod Migrator consumes this package;
migration HTTP, group fetching, planning, decisions, and execution remain in the app.
The `./roles` subpath adds injected-fetch Solid sharing with conditional persistence, and
`./requests-solid` provides the Solid request inbox and decision pipeline on top of it.

Private at version 0.1.0 pending conformance (ADR-001 D5). Requires Node.js >=24 and the root pnpm workspace tooling.
The `./roles` subpath implements the Solid sharing portion of SDK core ADR-003 §9 as standalone
injected-fetch role functions (SDK-APP-04), beside the `createAccessClient` sharing client and LWS grants.

Readers can return resource, member, and combined rules. `translatePolicy` and `assertNotWider`
require every grant and denial to be normalized to resource scope; they throw otherwise.
Use `scopePolicy` to select and normalize each scope, then translate and prove the two separately.
`policiesEqual` likewise requires normalized policies and returns false for invalid scopes.

## Sharing and access requests

Sharing through the public `@jeswr/storage-client` API, implementing SDK core ADR-003 §9
(T-050/T-051). Requires Node.js >=24. The storage client owns authentication, scope checks, RDF
parsing/serialization and transport errors.

```ts
import { createAccessClient } from '@jeswr/pod-access';

// storage is the StorageClient returned by createPodClient.
// Set acpDialect only from independent knowledge of the deployment (here CSS).
const access = createAccessClient({ storage, acpDialect: 'css' });
const grant = await access.share(resourceUrl, {
  agent: 'https://bob.example/profile/card#me', modes: ['read'],
}, { inherit: false });
const grants = await access.grants(resourceUrl);
await access.revoke(resourceUrl, grant.id!);
```

`model()` reports `features.accessControl.detail.model` when available, otherwise `none`.
`grants`, `share` and `revoke` support Solid WAC/ACP and LWS ODRL grants. `requests`,
`requestRecords`, `dismissRequest` and `request` support LWS access-request services; other
protocols return `unsupported`. `createAccessClient` returns an `AccessRequestClient`
(`AccessClient` plus `requestRecords` and `dismissRequest`).
`./testing` remains reserved.

<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
## Checking owner-only storage

```ts
import { checkOwnerOnly } from '@jeswr/pod-access';

const result = await checkOwnerOnly({ storage, url: containerUrl, ownerWebId,
  acpDialect: 'css' }); // ACP dialect must come from trusted deployment knowledge.
if (!result.private) throw new Error('Choose a private container');
```

`checkOwnerOnly(options: OwnerOnlyOptions): Promise<OwnerOnlyResult>` reads raw effective
permissions, before the lossy roles projection. Its result is `{ private: true }` or
`{ private: false, reasons: OwnerOnlyReason[] }`. Each reason contains `subject` (`public`,
`authenticated`, `agent` other than the owner, `group`, `origin/client-scoped`, or `unknown`),
`modes` (lowercase access modes), and `reason` (`non-owner`, `unknown`, `unrepresentable`,
`unsupported-model`, or `not-storage-root`). No policy text, principal identifiers or error messages are returned.
The only allowed owner is the exact supplied WebID; listing another owner is non-owner access.

Use `createOwnerOnlyDestinationVerifier({ podRoot, ownerWebId, openStorage, signal? })`
when a Solid document's parent containers may need provisioning. The factory returns
an async boolean verifier callable as `verify(url)`. It lazily opens storage, creates missing containers
parent-first at their exact URLs, and verifies each resulting container and the policy of
an existing target. It never sends the document body. Use a storage transport that observes
the run signal throughout policy reads. A failed privacy proof resolves to `false`; a scope
violation, abort, or failure while probing or creating a destination can reject. Use
`checkOwnerOnly` directly for an existing resource or container.

Use `createOwnerOnlyDestinationChecks({ podRoot, ownerWebId, openStorage, signal? })` to
verify before writing and confirm the written version afterward. It returns
`verifyPrivateDestination(url)` and `confirmPrivateWrite(url, { etag }, observeEtag?)`.
Both factories expose `beforeWrite(url, guard)` on the verifier. Pass a `MutationGuard`
(`() => Promise<never> | undefined`) to recheck the session immediately before each
missing container is created. A returned promise rejects verification with the refusal.
The factory passes the run signal to `openStorage` for verification and opens storage without
that signal for confirmation. Confirmation requires an exact HEAD 200 with a strong ETag
that matches the supplied write ETag, if present. The resource HEAD during policy discovery
and the final revalidation must see the same version. Confirmation also checks the containing
policy. If supplied, `observeEtag` receives the first strong validator before the policy checks.
Treat false or rejection as a refusal.

`checkOwnerOnly` uses the same public `storage` and optional trusted `acpDialect: 'css' | 'ess'`
inputs as `createAccessClient`, plus `url` and `ownerWebId`. It follows advertised access
links within `storage.root`, including ESS query-addressed ACRs. WAC uses the resource's own
ACL or the nearest existing ancestor ACL's defaults after explicit 404s. ACP adds ancestor
member policies through the storage root. Containers also check their own member defaults;
this covers default access to newly stored children, without traversing existing children or
their overriding access documents. The walk is bounded to 64 resources, and each access
document to 1 MiB of streamed bytes and 10,000 quads; larger documents refuse with `unknown`.
Access documents are read with `storage.read` and parsed by `@jeswr/fetch-rdf`.

<!-- AUTHORED-BY Claude Opus 5.5 -->
Policies above `storage.root` are never examined, and `storage.root` is caller-supplied (apps
may build a storage client over a sub-root). So whenever the walk reaches `storage.root`, its
revalidated HEAD must advertise `Link: <http://www.w3.org/ns/pim/space#Storage>; rel="type"`;
otherwise the check refuses with `not-storage-root`. ACP always reaches the root, so ACP checks
need a storage client rooted at the real pim:Storage. WAC reaches it only when no nearer ACL
exists, because the nearest existing ACL is authoritative.
Each access document needs a usable ETag matching a revalidated HEAD; missing or changed
validators refuse with `unknown`, so stale cached RDF cannot establish privacy. Only a
revalidated WAC HEAD 404 permits inheritance; a later GET 404 refuses instead.

Every non-owner grant is refused, including partial modes such as Control-only, Write-only,
Append-only and public Read+Append. Write implies Append in the offline readers' diagnostics.
Groups and conditional non-owner grants are refused without fetching their identifiers.
Denials and exclusions never cancel a reported grant. Owners may hold any supported modes.
Unknown modes (including Solid Delete), legacy WAC defaults without an established dialect,
unknown constructs, parser complexity limits, unsupported ESS matcher shapes, any omitted
ACP grants, and an `acl:accessTo`, `acl:default` or `acp:resource` target that names the checked
resource only after URL normalisation (scheme or host case, default port) return `unrepresentable`. Empty or unreadable documents, missing ACRs, discovery
failures and network errors return `unknown`; a WAC 404 permits inheritance only if a readable
governing ACL is found. LWS and unavailable/none access models return `unsupported-model`.
This intentionally conservative check can refuse policies that are actually private.

This is a read-time observation of the advertised access documents. Concurrent policy changes
can race a later write; it does not establish the caller's ability to write, validate server
enforcement, or promise transactional protection for existing descendants.

## Solid discovery and conditional edits

The client discovers the associated access document from HEAD: `rel="acl"` for WAC and ACP.
ACP also accepts `rel="http://www.w3.org/ns/solid/acp#accessControl"`. It requires exactly one scoped
link and an existing readable RDF document. It does not guess a suffix, walk parent ACLs,
or create missing access documents: installing an own ACL can replace inherited protection.
See the [WAC discovery rules](https://solidproject.org/TR/wac#acl-link-relation) and
[ACP authorization graph](https://solid.github.io/authorization-panel/acp-specification/index.html#authorization-graph).

Edits clone the complete dataset and call `storage.writeRdf` with the access document's ETag,
preserving unrelated RDF. Missing/empty/wildcard validators fail with `precondition-required`;
412 conflicts propagate without retry. Missing, unreadable or unparsable documents propagate
their storage errors. A reported lack of Control fails locally with `forbidden`; when
WAC-Allow is absent, the server remains responsible for authorizing the conditional write.
Server 401/403 errors propagate unchanged. Named graphs and unexpected 304s are rejected.

## Solid grants

Each `share` creates a new independent authorization or policy and returns its IRI in `id`.
A supplied `grant.id` never updates an existing grant. Agents may be a WebID string,
`{ public: true }`, `{ authenticated: true }`, or (WAC only) `{ group: groupIri }`.
Solid supports `read`, `write`, `append` and `control`; `delete` is LWS-only. Purpose and
expiry constraints return `unsupported` on Solid. Mode lists round-trip explicitly without
adding implied modes.

WAC uses `AclResource`/`Authorization` from `@solid/object`. With `inherit: true` on a
container it writes both `acl:accessTo` and `acl:default`. Listing and revocation return
`unsupported` for matching legacy `acl:defaultForNew` rules, including rules without modern
targets: NSS can activate these inherited grants, and the sharing client has no trusted WAC dialect.
Legacy defaults for other targets are preserved. ACP requires an explicit trusted
`acpDialect: 'css' | 'ess'` assertion; absent or unknown dialects return `unsupported` before I/O.
Never infer the dialect from editable access RDF, hostname guesses, or capability diagnostics.
Mode activation and serialization reuse the offline translation core: CSS uses `acl:*` modes,
ESS uses `acp:*` modes. ACP uses one AccessControl, Policy and Matcher per grant,
with `acp:allOf` matching a single agent. ESS resource Control is inactive, so sharing Control
on ESS is `unsupported`; its ACR access policies require a richer editor.
Inheritance links the control through both `acp:accessControl` and `acp:memberAccessControl`.
Inherited entries here mean defaults on this document; ancestor grants are not resolved.
ACP roots shared by the requested resource and other resources return `unsupported`.
Documents with potentially active grants on foreign roots also return `unsupported`, for both
`acp:accessControl` and `acp:memberAccessControl`, including controls shared with a local root.
Foreign-root placement validation reuses the translation reader before listing or any edit;
revocation cannot succeed after merely unlinking local controls while foreign grants remain active.
Every `acp:resource` association must be an IRI, otherwise the document returns `invalid-response`.
Resource-less roots are accepted only for a typed canonical ESS ACR subject. Resource-less
fragment/blank roots, ACR-self resource bindings, and `acp:access`/`acp:memberAccess` policies
return `unsupported` for listing, sharing and revocation, even when another root could be edited.
Revocation never reports success after silently ignoring those potentially active Control grants.

`revoke` accepts a `RevocationKey`: an authorization/policy IRI, an agent/group IRI,
`{ public: true }`, or `{ authenticated: true }`. Selectors revoke all matching grants,
including blank-node rules that have no stable id. For example,
`await access.revoke(resourceUrl, { public: true })` removes public grants.
A matching rule id takes precedence over the same IRI used as an agent. WAC retains co-agents,
co-selectors and unrelated resource targets; agent or selector revocation on a rule shared
with other targets is `unsupported`. ACP unlinks this resource's control, retaining definitions that other resources
may reference. Revoking one policy of a multi-policy control is `unsupported`. No matching
grant means no write. Public/authenticated grants can also be revoked by their returned ids.
Malformed selector keys fail before storage operations.

Listing never flattens unsupported conditions into unconditional grants: WAC origins/unknown
conditions and ACP deny/anyOf/noneOf/multiple matchers or conditional matchers return
`unsupported`. Malformed typed RDF returns `invalid-response`.

On Solid, `effective(url)` reads only `storage.head(url).allow`. It returns `null` when unavailable,
otherwise `{ me, public: [] }`. The storage interface exposes only caller modes, so an empty
public list means **unknown**, and is not evidence that anonymous access is denied. It does
not infer public access from the caller's permissions or from access-document contents.

## LWS grants and requests

Pass the canonical storage identifier (`description.id` from `createPodClient`) explicitly;
LWS storage identifiers can differ from `storage.root`. Supply `identity` as a synchronous
callback returning the current caller's identifier, or `null` when signed out. Authentication
and transport remain in storage-client; pod-access does not inspect tokens or fetch directly.

```ts
const access = createAccessClient({
  storage,
  storageId: description.id,
  identity: () => currentCallerIdentifier,
});
const submitted = await access.request({
  target: resourceUrl,
  agent: 'https://id.example/agent',
  modes: ['read'],
  purpose: 'https://purpose.example/collaboration',
  expires: new Date('2030-06-09T10:00:00Z'),
  inbox: 'https://id.example/agent/inbox/', // optional notification destination
});
const requests = await access.requests();
const grant = await access.share(resourceUrl, {
  agent: requests[0].agent,
  modes: ['read'], // the controller explicitly chooses the approved scope
  purpose: requests[0].purpose,
  expires: requests[0].expires,
}, {});
await access.revoke(resourceUrl, grant.id!);
```

The [LWS Access Profile](https://w3c.github.io/lws-protocol/lws10-core/#access-profile)
uses `application/lws+json`, the LWS context, and an `access[]` envelope containing
`AccessPolicy` objects. `@jeswr/solid-odrl` builds the policy; pod-access projects the builder's
JSON-LD to that compact envelope. No remote context is fetched. `purpose` becomes an `eq`
constraint; `expires` becomes an inclusive `dateTime lteq` constraint with an ISO timestamp.

| SDK mode | LWS action |
| --- | --- |
| `read` | `read` |
| `write` | `modify` |
| `append` | `create` |
| `delete` | `delete` |
| `control` | `unsupported` |

Modify and delete remain independent. The ODRL builder's add-only `append` action is projected
to LWS `create`; it never becomes `modify`. Agents may be HTTP(S) identifiers or `{ public: true }`
(FOAF Agent). Groups, authenticated selectors, inheritance and Control return `unsupported`
before writes. All identifiers must be clean absolute HTTP(S) URLs without credentials.
Targets match exact resource identifiers; no ancestor or wildcard access is inferred.

Services come from available `features.accessGrants` / `features.accessRequests`, including an
endpoint and the advertised `https://www.w3.org/ns/lws#AccessProfile` profile. Grant operations
also require `accessControl` to advertise `odrl-grants`. Request services work independently of
grant discovery. Endpoints, listing members, resource targets and returned Locations must pass
`storage.isWithinStorage`; no external service is fetched through another transport.

`requests()` returns `AccessRequest` values (`AccessGrant` plus `target` and optional `inbox`). The
server-assigned resource URL is `id`. Listing follows storage-client pagination, reads each
record and preserves purpose/expiry. A multi-policy or multi-target envelope produces separate
entries sharing one `id`. Unrepresentable target matchers, constraints, context overrides,
unknown policy fields and malformed documents fail closed instead of becoming unconditional
grants. Only purpose `eq` and expiry `lteq` constraints fit the current API; other constraints
return `unsupported`. Date strings require a timezone, a four-digit year and at most millisecond precision.

Anyone allowed to POST to the AccessRequestService chooses a request record's content, so the
request listing is decoded per record (grant records, which the controller writes, still fail
the whole listing closed). `requests()` returns the entries of the records that decode and skips
the others. `requestRecords()` returns every listed record as `{ id, etag, status, requests }`:
`status: "pending"` with its entries, or `status: "unreadable"` with none for a record with an
unknown field, an unsupported constraint, a target outside the storage, the wrong media type or
malformed JSON. Behaviour change: `requests()` used to reject when any one record was malformed.
`dismissRequest(id, etag?)` deletes one listed record conditionally on `etag` (default: its
current validator) without decoding it, so an unreadable record can be removed; it returns
`false` when the service does not list `id`, and never deletes a URL the listing does not name.
Transport failures and an untrustworthy listing (a member outside the storage, a container, the
service itself, a duplicate) still reject.

Revocation resolves ids/agent selectors against the advertised grant listing; it never deletes
an arbitrary URL supplied as a key. It requires each record's non-wildcard ETag and uses a
conditional DELETE without retry. Before any deletion it validates all selected envelopes;
revoking a record that also targets another resource, or revoking by agent when it includes
co-agents, returns `unsupported`. No match means no deletion. Server errors propagate unchanged;
a later deletion failure can leave an earlier deletion completed.

LWS `effective()` summarizes only active grants for the current caller plus public grants.
It excludes expired grants and purpose-constrained grants because this method has no asserted
purpose. An absent/anonymous identity, or an identity change during the read, returns `null`.
An empty result does not account for implicit controller privileges or other server policy;
the server remains the authority for actual access decisions.

The sharing API uses `AccessGrant` (`agent`, an explicit mode array, optional purpose/expiry/id).
The existing `Grant` export remains the neutral translation rule (`who`, a mode Set, scope and provenance).
These types serve different APIs; translation mode implication does not change the sharing client's explicit modes.

## Notification delivery and reading

Notification delivery lives at `@jeswr/pod-access/notify`:

```ts
import { assignmentAnnounce, createInboxManager, createNotify } from '@jeswr/pod-access/notify';

const notify = createNotify({ fetch: auth.fetch, webId: auth.webId });
const result = await notify(assigneeWebId, {
  ...assignmentAnnounce(task, tracker, assignerName, title),
  actor: senderWebId,
});
// { delivered: boolean, inbox: string | null,
//   reason?: 'no-inbox' | 'forbidden' | 'lws-no-ldn' | 'network' }
```

Activities support `Announce`, `Offer`, `Accept`, `Reject`, `Create`, `Invite` and `Update`;
`actor` is required, with optional `object`, `target`, `summary` and `content`.
The client binds `actor` to the authenticated `webId` supplied at construction and refuses
mismatches as `invalid-actor`. It builds a typed RDF/JS dataset and serializes with n3.Writer
as `text/turtle`, using the named `<#it>` activity subject so receivers can reference it
relative to the stored notification URL. HTTP 415 retries once with context-free
`application/ld+json` serialized from the same RDF dataset, retaining `@id: "#it"`. Non-HTTPS optional object/target
links are omitted. Issue drafts include PROV-O attribution and generation time.
Delivery failures resolve as values: `no-inbox`, `lws-no-ldn`, `invalid-target`,
`profile-unreadable`, `forbidden` (inbox 401/403), or `network`. HTTP failures retain `status`.

Builders return templates without actor: `shareNotification(resource, role)` announces a share
with summary `Shared with you as {role}`; `assignmentAnnounce(task, tracker, assignerName, title)`
announces the task with tracker target and summary `{name} assigned you '{title}'`;
`mentionNotification(annotation, document)` creates an annotation with the document target;
`roomInvitation(room)` offers a room. `issueAnnounce(issue, recipient, summary)` preserves
an issue event's recipient target and app-provided summary in an Announce draft.
These helpers do not modify grants or resource data.

Notifiers and readers cache positive and missing-inbox discovery for ten minutes, sharing concurrent
profile reads when fetch, pinningFetch and clock identities match. Transient failures are retried. Caches hold at most 256 exact WebIDs and belong
to one caller/session: supply fresh transport wrappers on account changes. `clock` is injectable for tests.

Known LWS recipients should be identified by `recipientProtocol: webId => 'lws'`; this returns
`lws-no-ldn` without network requests. An `application/lws+json` profile response also returns
`lws-no-ldn`. Unknown recipients are treated as WebIDs; the sender's protocol is irrelevant.

Profile and inbox destinations must be public HTTPS without URL credentials; inbox fragments
and ambiguous inbox assertions are refused. The caller transport must honor `redirect: 'manual'`.
All redirects are refused, bodies are capped at 256 KiB, and requests have an eight-second deadline.
Node hostname targets require an authenticated `pinningFetch` explicitly asserted to pin DNS,
in addition to `fetch`; ordinary pod-auth fetch is not silently treated as pinned. Browsers cannot
pin DNS and use guarded-fetch's browser policy. Activity IRIs currently require HTTPS.

React applications can use `useNotify()` from `@jeswr/suite-sdk` under `PodAuthProvider`; it
supplies the current actor/fetch and resets the cache on identity changes.

`createInboxReader({ fetch, pinningFetch?, clock?, maxItems?, onTruncated? })` at the same `./notify` subpath
is a thin browser-safe reader wrapper. `inbox(webId)` discovers the owner's inbox or returns
null (including LWS profiles). `list(inboxUrl, { signal? })` returns `InboxNotification[]`,
newest first with undated items last and URL ties deterministic. Items carry `url`, `type`
and optional `actor`, `object`, `target`, `summary`, `content`, `name`, `published` (ISO string).
The parser requires an ActivityStreams property (including actor, object, summary, content,
published or legacy name) or an ActivityStreams/LDN type. Unrelated self-describing RDF is
skipped; unknown types with recognizable properties remain readable, including blank-node
activities. Legacy names and valid untyped publication dates are retained. `includeUnknownActivities: true`
keeps even empty readable RDF as unknown notifications (Issues opts in); the fallback label
does not assert an ActivityStreams type IRI. `listPage(inboxUrl, { signal? })`
returns `{ notifications, members, truncated }`: `members` includes all eligible direct children read before the byte ceiling,
and `truncated` reports whether the listing exceeded the byte or item ceiling, even when
individual fetched members could not be read.

Reads use the delivery transport's HTTPS, redirect, byte and deadline guards. At most
`maxItems` direct children (default 50, non-negative safe integer up to the exported `MAX_INBOX_ITEMS` of 500) are fetched in listing
order, with concurrency at most six. Foreign, outside-container, nested, query/fragment and
encoded-slash members are never dereferenced; unreadable members are skipped. Container
404 or RDF parse failures return `[]`; 401/403 and other container failures reject. Abort rejects
with `AbortError` and stops new work. `onTruncated(listed, read)` is called once per `list` or
`listPage` whose container holds more eligible children than `maxItems`. `createNotifyFetch({ fetch, pinningFetch? })` exposes
the same transport for notification-linked foreign resources. It also refuses a final response
URL different from the requested document if a caller transport ignored manual redirects.

`createInboxManager({ webId, storageRoots, fetch, pinningFetch?, clock?, maxItems? })`
discovers the owner's inbox, returning `null` if absent or outside the active storage roots
(or query-addressed or equal to a storage root). Supply trusted roots from the authenticated session. The returned
`{ inboxUrl, list, listPage, markRead, dismiss }` pins all writes to direct children of that inbox:

```ts
const inbox = await createInboxManager({
  webId: auth.webId, storageRoots: [storage.root], fetch: auth.fetch,
});
if (inbox) {
  const [notification] = await inbox.list(); // each also has read: boolean
  if (notification) {
    await inbox.markRead(notification.url);
    await inbox.dismiss(notification.url);
  }
}
```

Read state is advisory: a listed, exactly named same-container `<notification>.read.ttl`
sidecar marks its notification read, whatever the sidecar contains. Contents are not fetched;
legacy markers without an actor keep working. A sender with append access can create the
sidecar for its own notification, including one claiming the public owner WebID as actor,
and make that notification appear read. Read state must never gate security decisions.
Encoded filename aliases do not match. Sidecars do not consume the notification fetch budget.
Names containing a literal percent sign remain ordinary notifications.
The manager fetches up to `MAX_INBOX_ITEMS`, sorts newest first, then applies its optional
display `maxItems` (default the package maximum). `listPage()` returns notifications and
`truncated`; apps must surface that flag, since a bounded listing may omit newer items.
Listing overflow retains complete RDF statements already read and sets `truncated: true`;
individual notification bodies still fail at 256 KiB.

Mark-read PUT and notification DELETE are unconditional, idempotent operations: they do
not merge existing data and require no HEAD or ETag. Dismissal tolerates 404 and cleans up
its sidecar best effort. Strong ETag preconditions remain required for read-modify-write
operations elsewhere in this package. Only direct notification children of the owner's
inbox are valid mutation targets; read markers cannot be supplied as notification targets.
Dot-prefixed names and `.acl`/`.acr`/`.meta` suffixes are excluded from mutations and listings;
LDP containers are never parsed as notifications, including the unknown-activity fallback.
Foreign/outside/nested/query/fragment/credentialed/encoded-delimiter targets fail before I/O.

Production delivery permits public HTTPS on port 443 only. All branches reject single-label
hosts, empty DNS labels, trailing dots, private/reserved IPs, userinfo and redirects.
Own-storage GET/HEAD may use any HTTPS port when `ownStorageRoots` comes from the trusted
session. The manager also permits direct-child marker PUT and notification/marker DELETE
on that same own-storage port; foreign requests and POST retain port 443. `devLoopback: true`
is an explicit app opt-in for HTTP(S) on exactly localhost, 127.0.0.1 or [::1], on any port;
it never permits general HTTP or another private host. Issues enables it only when the app
is a development build served on one of those loopback hosts. The exported
`isLoopbackHostname(hostname)` shares the exact host policy with apps. Node public hostnames still require DNS pinning;
browsers retain the documented DNS limitation.

`notificationKind(notification)` classifies builder round-trips as `share` (Announce with
summary starting `Shared with you as `), `assignment` (Announce with target), `mention`
(Create with target), `invitation` (Offer), or `other`. Share summaries take precedence
when an Announce also has a target. React consumers use `useInbox()` from suite-sdk.

`readInvitations<T>({ reader, webId, kind?, normalise, exclude?, limit?, signal? })` shares
inbox discovery, kind filtering, projection and newest-first de-duplication. `normalise(item)`
returns `{ key, value }`, where the key identifies the offered resource; null, empty keys and
validation exceptions discard malformed items. `exclude` contains accepted resource keys.
Omitting `kind` makes it a generic inbox projection, as the shell's mixed tray uses it; the
name and the "Invalid invitation limit" error reflect its first consumer. A `normalise` that
throws drops that item by design, programming errors included, so keep projections small and
tested. The reader's ordering decides duplicate winners. `limit` defaults to 50 and must be a
non-negative safe integer; zero performs no I/O. Missing inboxes return empty. With this
package's `createInboxReader`, every profile discovery failure (network, 401/403, 5xx or an
unparseable profile) is indistinguishable from a missing inbox and also returns empty; an
inbox listing 404 or unparseable container returns empty, and other listing failures
(401/403, 5xx, network) propagate. A custom reader whose `inbox()` rejects propagates that error.
Cancellation is checked before/after each await and projection, including transports that
ignore abort. Reuse one reader per client/session.

`withAbortSignal(fetch, signalOrGetter)` combines the caller's lifetime with each request's
signal (including the guarded transport's deadline), checks cancellation before I/O and fences
late responses. A getter supports committed session fences and superseding refreshes without
replacing the reader's cached transport. Supply this wrapper to readers to cancel discovery too.

## Offline policy translation

```ts
import {
  assertNotWider, readWac, scopePolicy, translatePolicy, unionPolicies, writeAcp,
} from "@jeswr/pod-access";

// Parse RDF with @jeswr/fetch-rdf using the access document URL as baseIRI.
const source = readWac(dataset, sourceResource, sourceAclUrl, "css");
const context = {
  resourceUrl: sourceResource,
  sourceOwner,
  targetOwner,
  targetImplementation: "css",
  groups: new Map(),
} as const;
const sourceResourcePolicy = scopePolicy(source, "resource");
const sourceMemberPolicy = scopePolicy(source, "members");
const resource = translatePolicy(sourceResourcePolicy, "acp", context);
const members = translatePolicy(sourceMemberPolicy, "acp", {
  ...context,
  scopeId: "members:",
});
// Review resource.report and members.report; prove each translated component in its own scope.
assertNotWider(sourceResourcePolicy, resource.policy, context);
assertNotWider(sourceMemberPolicy, members.policy, context);
// Translation returns resource-normalized rules. Restore member scope before serialization.
const policy = unionPolicies(resource.policy, {
  grants: members.policy.grants.map((rule) => ({ ...rule, appliesTo: "members" })),
  denials: members.policy.denials.map((rule) => ({ ...rule, appliesTo: "members" })),
});
const turtle = await writeAcp(policy, targetResource, targetAcrUrl, "css");
// Before persistence, also prove the complete effective target resource and member policies,
// including owner access, retained target rules, and ancestor controls, against their source scopes.
```

The root entry point exports:

- `readWac` / `writeWac`, `readAcp` / `writeAcp`, `AcpDialect`, and `isPolicyTooComplex(error)`.
- `translatePolicy`, `TranslationContext`, `reportItem`, and `optionDescriptions`. Report IDs,
  explanations, options, and default decisions retain Pod Migrator's behavior. Translation scopes
  output to the resource and requires normalized input; callers select scopes and restore member
  scope explicitly.
- `emptyPolicy`, `scopePolicy`, `unionPolicies`, `ownerPolicy`, `effectivePolicy`,
  `effectiveMembers`, `assertNotWider`, `policiesEqual`, `ProofContext`, and `subjectKey`.
- The extracted policy/report types and shared RDF helpers (`ACL`, `ACP`, `RDF`, `FOAF`,
  `modes` (a frozen copy), `modeIri`, `readModes`, `safeIri`, `serialize`, `parent`).

`@jeswr/pod-access/testing` remains reserved and exports nothing.

In-process callers are trusted code. Internal mode lists are private and frozen, and public
offline exports expose no reader or error classes, so one caller cannot alter another caller's proof
through exported state or helper prototypes. Returned policies and reports are caller-owned.
Patching shared JavaScript built-ins or dependencies directly is outside this trust boundary.

Server dialects are trusted caller assertions, never inferred from editable RDF. Source readers
retain conservative permissions; target readers use the widest established interpretation and refuse
unsupported restrictions. Non-CSS ACP targets must fit the closed target allowlist. Unsupported
conditions and denials retain the migrator's narrowing decisions; group expansion needs an explicitly
supplied, publicly readable membership snapshot. Writer output alone does not prove migration safety:
callers must retain owner access, validate decisions, prove effective resource and ancestor policies,
and protect persistence with scope checks and reviewed validators.

Run from the workspace root:

```sh
pnpm --filter @jeswr/pod-access run lint
pnpm --filter @jeswr/pod-access... run build
pnpm --filter @jeswr/pod-access run typecheck
pnpm --filter @jeswr/pod-access run test
```

Package tests require 100% branches, functions, lines, and statements, including adversarial target
shapes, malformed RDF, dialect-specific denials, symbolic proof limits, and writer failures.
The migrator retains its end-to-end engine regression and dialect matrix tests.
Tests also cover the reserved testing entry point, notification builders and a byte-snapshotted
assignment delivered through the real notifier and a fixture fetch. Sharing tests use the public
memory storage backend with a HEAD link seam, independent RDF fixtures and byte snapshots;
no live service is needed. Run `pnpm run gate` after the package checks.

<!-- AUTHORED-BY Codex -->
<!-- AUTHORED-BY Codex GPT-6 -->

`@jeswr/pod-access/roles` exports `rolesToModes`, `modesToRole`, `grantsWithRoles`,
`readGrants`, `readAccessModes`, `setGrants`, `addGrant`, `removeGrant`, `decide`, `movePreservingAccess`,
`isRoleError`, `isGrantableTarget`, `isSealed`, `sealAccess`, `unsealAccess`, `sealDataset`, and
their documented types (`Role`, `ResourceKind`, `AgentRef`,
`RoleGrant`, `GrantSnapshot`, `RoleModes`, `RoleContext`, `RoleError`, `RolesOptions`,
`GrantMutationOptions`, `SetGrantsOptions`, `SetGrantsResult`, `ShareDelivery`, `PrincipalModes`,
`AccessModesSnapshot`, and for LWS `OdrlRoleContext`, `LwsRolesOptions`, `LwsSetGrantsOptions`,
`LwsDecision`, `LwsDecideOptions`, `LwsDecisionResult`, `LwsApprovedGrant`, `LwsApprovalError`).
It does not change the offline root API.

<!-- AUTHORED-BY Claude Opus 5.5 -->
`readAccessModes(url, options)` returns `{ url, resource, members, governedBy, version }`: every principal's
raw modes (`{ agent, modes }`, Write implying Append), including principals whose modes map to no
role (Append only, Write without Read, Control without edit), which `readGrants` omits. Use it,
not the role projection, for security checks such as "only the owner can change this".
`resource` is the effective policy of the resource itself (its own document, else the nearest
ancestor's inherited rules); for a container URL `members` is what its members inherit (its own
member-scope `acl:default` rules, else the inherited ones), and it is empty otherwise. It never
refuses a folder whose scopes differ (it reports both), but refuses conditional policies like
`readGrants`. `governedBy` is the resource whose own WAC document applies (`url` itself, or the
nearest ancestor it inherits from; `null` when none does; `url` under ACP), so a caller can insist
that a document inherits its folder's access instead of carrying its own. Its `version` equals
`readGrants`' token for the same options, so it can guard a later `setGrants`
(`expected: { [url]: version }`).

`sealAccess(url, options)` marks `url`'s OWN access document with the caller's seal
(`<doc> pa:sealedBy <webId>`, `pa:` = `https://jeswr.org/ns/pod-access#`), conditionally on its
ETag and keeping every other statement; `isSealed(url, options)` reads it, counting only the
caller's seal on the resource's own document (never an inherited one); `unsealAccess` removes it
(a no-op without an own document). Only an agent with Control on the resource can write the seal,
so it records that its owner verified what the resource governs (for example that a folder was
empty when it was made owner-only). Seal last, after that verification, so a failure part-way
leaves the resource unsealed. Role edits keep the seal: unseal before widening access.
`sealDataset(dataset, documentUrl, webId, sealed?)` adds or removes the same statement in an
access document built offline (such as a seeded demo pod).

`isGrantableTarget(target, storage, reserved?)` is the shared check behind request approvals:
false for anything outside storage, the storage root (with or without its slash), `settings/` and
any extra top-level folder named in `reserved`, with everything under them, `.acl`/`.acr`/`.meta`
documents, queries, fragments, empty segments, ambiguous percent-encodings and Windows aliases,
compared case-insensitively by decoded path.

```ts
import { readGrants, setGrants } from "@jeswr/pod-access/roles";

const options = { fetch: authFetch, webId, root: "https://pod.example/" };
const snapshot = await readGrants(resourceUrl, options);
const result = await setGrants([resourceUrl], [
  ...snapshot.grants,
  { agent: { type: "webid", id: friendWebId }, role: "viewer",
    inherited: false, source: "" },
], { ...options, expected: snapshot, notify: true, message: "Shared with you" });
// Check result.failed; applied includes only URLs that completed all their writes.
// result.notification.deliveries reports each announcement; a failed one never undoes the share.
```

Roles are `viewer | commenter | editor | manager`; kinds are
`resource | folder | document | chatroom` (default `resource`). `RoleModes` separates
`resource`, `comments`, and `acr` arrays of the existing lowercase neutral `Mode` type.
`rolesToModes(role, kind, ctx)` grants Read to viewers; commenters add Append on
`ctx.commentsContainer` (required for documents; without it other kinds project to viewer).
Editors get Read+Write+Append, or Read+Append for chatrooms. Managers add WAC or CSS ACP
resource Control; ESS ACP managers instead add Read+Write on the own ACR.
`modesToRole(modes, kind, ctx?)` accepts either those split
arrays or an iterable of resource modes, returns the highest fully covered role, and
returns undefined for partial management or odd permissions. Append on a file is not
comment access. WAC is the mapping default; for ACP pass `model: "acp"` and the trusted
`implementation` (`css` by default, or `ess`) to both mapping helpers. Given to the reading and
writing functions (`grantsWithRoles`, `readGrants`, `setGrants`, `addGrant`, `removeGrant`),
`model` pins the access model instead: a resource whose detected model differs is refused with an
`unsupported` `RoleError` before anything is written. Leave it unset to work with either model.
This is a behaviour change: these functions used to ignore `model` and go on with whichever model
the resource used, so a caller that passed it for mapping now gets a refusal on the other model.

`AgentRef` supports WebIDs, public and authenticated agents, WAC groups, and ACP apps
(client matchers). ACP groups require a membership snapshot and WAC cannot express apps;
those combinations are refused. `RoleGrant` includes `agent`, `role`, optional `expiresAt`
and `purpose`, `inherited`, and `source` (governing document URL). WAC/ACP cannot express
expiry or purpose: specifying either rejects the entire call before I/O with a typed
`RoleError` carrying `code: "unsupported"` and `feature: "accessControl"`. This is the
StorageError-compatible local error contract; no storage-client dependency is introduced.
Use `isRoleError` and `code` to classify errors; no error class/prototype is exported.

Discovery uses advertised Link `rel="acl"` endpoints (also the ACP accessControl relation),
RDF vocabulary and ACP type links. WAC stops at the nearest existing ACL, including an
empty one; ACP adds ancestor member controls. ACP modes for each principal are combined
across all contributing documents before role projection. Each contributing source gets
a row with that effective role, including sources with only part of its required modes.
Returned rows retain each document's origin;
odd/partial permissions are omitted, never rounded up. Conditional or richer policies are
refused instead of silently replaced. Comments are read via `commentsContainer` when supplied;
a commenter that depends on inherited Append names that comments ancestor as its source.
Round-tripping those inherited rows preserves explicit Read and sends no writes.
`implementation` is a trusted caller assertion (default `css`; `ess` selects ACP mode
vocabulary, ACR management and client activation; `nss` enables legacy WAC defaultForNew),
never inferred from editable RDF. ACP mode vocabulary must match the implementation
(`acl:*` for CSS, `acp:*` for ESS); inactive vocabulary is refused before normalization.
CSS-inactive ESS management forms and CSS foreign member bindings are refused. Ancestor
bindings back to the selected child are also refused rather than hiding effective access.
CSS ACR-self access controls remain unrelated RDF and do not project as resource access.
Conjunctions of distinct non-public selectors (including named agent with client or
AuthenticatedAgent) are refused by every roles operation. ESS app matchers include the
required PublicAgent activation alongside the client restriction; client-only ESS matchers
and special clients such as PublicClient are refused. Removing an app's last client also
removes its activation marker. ESS policies that combine a public alternative with client
matchers are refused when their role projection would lose the policy's login requirement.
This check covers resource, member and ACR management policies in own, ancestor and comments
documents, for reads and every mutation.

`setGrants` applies the full requested **explicit** set to each resource, preserving
unrelated targets and annotations. With `kind: "folder"` and a trailing-slash URL, each
changed grant covers both the folder and its members: WAC writes `acl:accessTo` and
`acl:default` on the same authorization; ACP links a matching policy through
`acp:accessControl` and `acp:memberAccessControl`. Removal clears both scopes.
`addGrant` and `removeGrant` use the same folder scope. Non-folder operations retain their
resource-only behavior. Descendants' own access documents are never rewritten.

Existing folder permissions must match between resource and member scope, after combining
each principal's modes in the own document. A resource-only, members-only, or differently
scoped permission causes a typed `RoleError` with code `partial-scope`: `readGrants` rejects,
and mutations report the refusal in `failed` without a PUT, including no-op selections.
This conservative boundary prevents an ordinary role row from silently widening or narrowing
legacy folder access. Only ESS own-ACR management (`acp:access` or own-ACR
`acp:accessControl`) is exempt from this comparison. Member management through
`acp:memberAccess` or own-ACR `acp:memberAccessControl` remains scoped and causes
`partial-scope`, even when the same policy also grants own-ACR management.

To view or change such a folder, use the scope-aware pair. `readScopedGrants(folderUrl, options)`
returns `{ url, folder, contents, version }`, the roles on the folder itself and on its contents.
`setScopedGrants(folderUrl, { folder, contents }, { ...options, expected })` sets the full
explicit set for each scope in one conditional write to the folder's own access document. Both
need `kind: "folder"` and the CSS dialect, and refuse a comments container. Setting needs a folder
that already has its own access document, and you must keep Control on both scopes. Equal
roles share one rule. Different roles get separate folder-only and contents-only rules, after
which `readGrants` again reports `partial-scope` until the scopes match. While they differ,
`setGrants`, `addGrant`, `removeGrant`, `movePreservingAccess` and access-request approvals all
refuse the folder with `partial-scope`. Control inherited from an ancestor ACP policy also counts
toward keeping Control. An inherited row in a selection keeps that person's direct rule, as with
`setGrants`; leave it out to change the direct rule. Commenter is refused, because comments need
a comments container.
Inherited rows are read-only and must match their governing source. They never overwrite an explicit selection for the same
principal, regardless of row order. An unchanged role selection preserves that principal's
existing modes, including chatroom Write and partial ACP contributions completed by
inheritance. A changed role is mapped using the requested kind and implementation.
On the first explicit WAC change, effective inherited
authorizations are copied to an own ACL, changing default to accessTo; copied container
defaults also continue protecting descendants. A `pod-access:materializedFrom` annotation
preserves these copied grants across repeated applications even when omitted from the
explicit selection. Explicitly selecting that agent can change the local copy. Ancestors
are never edited. Unchanged documents receive no PUT. Comment changes preserve unrelated
container permissions and refuse to discard Write as if it were only Append.
ACP writes reuse the canonical ACR IRI only when it is unreferenced and either unused or
already a root for the selected resource. Existing ACR-self and foreign bindings, and
identities used by controls, policies or matchers, remain separate from generated roots.

`readGrants(url, options)` returns a JSON-serialisable `GrantSnapshot` with `{ url, grants,
version }`. `grantsWithRoles(url, options)` keeps returning the plain array and is exactly
`(await readGrants(url, options)).grants`. The opaque version token records the own ACL/ACR
ETag or its absence, every governing inherited document's URL and ETag, and the same state
for the comments container. It also binds the resource kind and trusted implementation.
Store or JSON round-trip the token verbatim; its encoding is private. Missing ETags remain
readable but prevent changes that need those validators.

For read-modify-write, pass `expected: snapshot` to `setGrants`, or use a per-resource map
`expected: { [snapshot.url]: snapshot.version, [second.url]: second.version }`. Every selected
URL needs its own token. Planning re-reads raw RDF and requires its validators to match the
snapshot before diffing: the baseline is the state captured by the snapshot, and untouched
RDF retains its full detail. The token is authoritative; editing `snapshot.grants` does not
change the baseline. A stale token, different discovery, or changed governing source reports
a typed `conflict` naming the selected URL, including when an absent own document has since
been created. Conditional PUTs retain that baseline's ETag or absence precondition. Without
`expected`, `setGrants` reads a fresh baseline as before. Reapplying an unchanged selection
against a current snapshot sends no write. A successful changed write consumes its old token;
read another snapshot before the next full-set edit. Stale tokens also fail for no-op selections.

Access-request approvals can use the single-agent operations directly:

```ts
import { addGrant, removeGrant } from "@jeswr/pod-access/roles";

const grant = { agent: { type: "webid" as const, id: requesterWebId },
  role: "viewer" as const, inherited: false, source: "" };
const approval = await addGrant([resourceUrl], grant, { fetch: authFetch, webId });
// Inspect approval.failed before marking the access request approved.
const revocation = await removeGrant([resourceUrl], grant.agent, { fetch: authFetch, webId });
```

`addGrant(urls, grant, options)` reads each URL and adds or raises only that agent's direct
role, preserving all other agents' authorization semantics, shared scopes and annotations.
It never performs a full-set replacement or lowers an existing higher role. An equal or
higher effective role is a successful no-op, including inherited roles; crash-recovery replays
therefore converge. `removeGrant(urls, agent, options)` removes that agent's direct resource
role and its direct commenter Append where applicable; an absent direct grant is a no-op.
Inherited resource grants must be removed at their source (`inherited-grant`); inherited
comments remain intact, and comments Write cannot be discarded as Append. Both operations
use `GrantMutationOptions` (injected fetch, caller WebID and the usual role context), return
the same per-URL `SetGrantsResult` as `setGrants`, preflight caller lockout, and write with
If-Match or If-None-Match: *. Neither retries conflicts. `addGrant` rejects expiry/purpose
before any I/O, just like `setGrants`.

Every replacement uses the fetched ETag verbatim in If-Match (weak tags are passed through);
creation uses If-None-Match: *. Wildcard or malformed response validators are refused.
Governing validators and discovery are re-read before writes.
A 412 produces a typed conflict naming the resource URL, stops writes for that URL, and
appears in `failed: [{ url, error }]`; successful URLs appear in `applied`. Missing validators
refuse writes. Self manager/Control access is checked across the entire batch before any
PUT; removing it rejects with `owner-lockout`. A directly established inherited ACP Control
can preserve the caller's management access. Public, group or app access is not an adequate
substitute for the caller's own identity in this guard.

The batch and resource/comments documents are **not transactional**. A failed URL can have
an earlier successful auxiliary write; inspect failures and re-read before retrying. There
is no automatic retry or rollback. Revalidation reduces races but cannot atomically lock
ancestor documents together with an own ACL/ACR PUT.

#### Share notifications

With `notify: true`, `setGrants` and `addGrant` announce each role they give or change to its
WebID agent through `./notify` (`shareNotification`, an `as:Announce` with the summary
`Shared with you as <role>`; `message` is sent as `as:content`). An announcement is sent only
after that resource's access was written, only for resources in `applied`, never to the caller
and never for an unchanged selection, a removal, or a public, authenticated, group or app
principal. `removeGrant` and `setScopedGrants` accept the options but announce nothing.

`result.notification` is `{ requested, message?, delivered, deliveries }` (`deliveries` is always
set by this package; its type is optional only so hand-built results keep type-checking). Each entry of
`deliveries` is a `ShareDelivery`: `{ url, agent, role, delivered, inbox, reason? }`, with the
notifier's own reasons (`no-inbox`, `forbidden`, `lws-no-ldn`, `network`, `invalid-target`, …) or
`unavailable` when no notifier could be made. `delivered` is true only when at least one
announcement was sent and every one arrived. Delivery never throws, never fails the batch and
never changes or rolls back access: a share whose announcement failed is still shared.

By default the notifier is `createNotify({ webId, fetch })` over the same session fetch. Pass
`notifier` (a `createNotify` result for the same `webId`) to supply `pinningFetch`,
`recipientProtocol` or development options; in Node a hostname recipient without a pinned
transport is reported as `invalid-target`. Behaviour change: `notification.delivered` used to be
the constant `false` and `deliveries` did not exist.

Security caveat: `notify: true` performs network I/O to hosts the recipient chooses. The notifier
GETs each recipient's WebID profile and POSTs to the `ldp:inbox` that profile names, and by
default it does so with the `fetch` you passed for the pod. The notify transport keeps its own
guards (public HTTPS on port 443, no redirects, bounded bodies), but it cannot remove credentials
your fetch adds. The injected fetch must therefore attach credentials only to the origins they
were issued for (a DPoP-bound, per-origin fetch such as pod-auth's does; a wrapper that adds a
bearer token or cookie to every request must not be used here). Otherwise pass a `notifier` built
over a separate fetch, or leave `notify` unset. Before delivery existed `notify: true` only
recorded the request and made no network call.

#### LWS ODRL grants as roles

Pass `{ storage, storageId, kind?, commentsContainer? }` (an LWS `StorageClient` whose
`features.accessControl.detail.model` is `odrl-grants`, and its canonical `description.id`) instead
of the Solid `fetch` options. `grantsWithRoles`, `readGrants` and `setGrants` then work on the
storage's AccessGrantService through the same `share`/`revoke` code as `createAccessClient`
(`addGrant`, `removeGrant`, scoped folders and moves remain Solid only).

| Role | LWS actions on the resource | Other |
| --- | --- | --- |
| viewer | `read` | |
| commenter | `read` | `create` on `commentsContainer` (required for `kind: "document"`) |
| editor | `read`, `modify`, `create` (`chatroom`: `read`, `create`) | |
| manager | `unsupported` | LWS grants cannot express Control |

`rolesToModes`/`modesToRole` take `{ model: "odrl-grants" }` for this mapping; Control or ACR
modes never project to an LWS role. `expiresAt` and `purpose` are supported here: they are written
as the grant's `dateTime lteq` and `purpose eq` constraints (purpose must be an HTTP(S) IRI) and
read back on the row. On WAC and ACP they are still refused with `unsupported` before any request.

LWS has no inheritance: every row has `inherited: false`, `source` is the grant record (the first
one when several records combine), and selecting an inherited row is refused. Grants of one agent
with different purpose or expiry are separate rows and may be selected together. Expired grants
are listed with their `expiresAt`. A grant that maps to no role (Delete, Append alone) is omitted
and `setGrants` refuses to edit it away. Only WebID and public agents are supported. A grant
record holding several grants (several agents or constraints in one envelope) cannot be edited as
one role and is refused; a record that also covers another resource is refused by `revoke`.

The whole selection is validated before any request. Each resource is re-read immediately before
its writes and refused with `conflict` when it changed (`expected` works as on Solid; the version
token covers the listed grants). Per resource, records to remove are revoked first, then each
replaced grant is revoked before its replacement is shared; an unchanged role keeps its records
and sends nothing. The batch is not atomic and is never retried: a failure can leave a revoked
grant without its replacement, which a repeated call restores. Resources sharing one comments
container in a batch report `conflict` after the first one changes it; repeat the call for those.
With `notify`, pass `webId` and `notifier`; without them the attempt is reported `unavailable`.

With a `commentsContainer`, an agent who leaves the selection also loses every grant they hold
on that container under the same purpose and expiry (not only a commenter's `create`), so no
access is left behind a row that no longer exists. Comment `modify` is never removed silently:
that removal is refused with `unsupported` before any write, and the grant has to be revoked
explicitly. An agent who stays in the selection as viewer or editor keeps a separate comments
grant untouched. A comments container shared by several resources is affected for all of them.

#### `decide` for both protocols

`decide(request, decision, options)` from `./roles` dispatches on `options.storage`. A storage root
URL (string) runs the Solid pipeline below, unchanged (`decide` from `./requests-solid`). An LWS
`StorageClient` (with `storageId`) decides a request from `access.requests()` by its `id`:

```ts
const requests = await access.requests();
const reviewed = requests.filter((entry) => entry.id === id); // what the owner is shown
const result = await decide({ id }, { approve: true, role: "viewer" },
  { storage, storageId: description.id, expected: reviewed });
```

- Approve needs `options.expected`: the entries of that request exactly as the owner reviewed
  them (as returned by `requests()`, with `expires` as a `Date`). Without it the call throws a
  `TypeError` before any request; there is no way to approve without it. The record is re-read
  from the AccessRequestService and its agent, resources, modes, purpose and expiry are compared
  with `expected` (order does not matter). Any difference, including an added resource, is
  refused with a `conflict` RoleError and nothing is written: show the owner the fresh request.
  This mirrors the Solid pipeline's `previewDecision` / `expected`. The service is untrusted
  input; whether a requester may rewrite a posted request is server policy.
- Then every requested resource is checked, and one AccessGrant per resource is POSTed for the
  requesting agent with the request's purpose and `decision.expiresAt` (default: the expiry the
  request asked for). The role defaults to the one the requested actions map to; `role:
  "viewer"` narrows it, a wider role is refused, and only requested actions are granted (a request
  for `read` and `modify` gets no `create`; `delete` is never granted). An `expiresAt` after the
  request's own expiry, and an effective expiry that is not in the future (`options.now`,
  default the system clock), are refused. Public requests, requests matching no role, requests
  naming more than one agent, unreadable records and vanished requests are refused before any
  write (`unsupported`, or `conflict` for a vanished one).
- If a grant fails part-way, the grants this call already wrote are revoked again (newest first)
  and an `approval-failed` RoleError (`LwsApprovalError`) is thrown with `cause`, `rolledBack` and
  `grants`: the grants that could **not** be withdrawn and are still in force (empty when
  `rolledBack` is true), with `rollbackErrors` in the same order. Revoke those before treating
  the request as undecided. Grants found from an earlier approval are never withdrawn. A denial
  only deletes the request; it does not revoke grants.
- After every grant is written the request record is deleted with the ETag that was just
  compared (`dismissed: true`), so a decided request is no longer listed as pending. If that
  deletion fails (or the record has no usable ETag) the approval still stands and `dismissed` is
  `false`; approving again finds the earlier grants, writes nothing and retries the deletion.
  Behaviour change: the request used to be left in place, so approving a second time now reports
  `conflict` (the request no longer exists) instead of replaying.
- Deny: the listed request record is deleted with its ETag, without decoding it (`dismissed:
  true`), so an unreadable record can be denied; a request that is already gone is `dismissed:
  false`. Nothing is granted.

The result is `{ status, grants: { target, url, agent, role, expiresAt? }[], dismissed,
expiresAt? }`. Each grant names its agent and the expiry written on it; the top-level `expiresAt`
is set when every grant carries the same one.

Deviations from SDK-APP-04, stated plainly: the spec says the LWS grant references the request,
but the LWS grant envelope this package reads and writes has no field naming a request and the
strict decoder rejects unknown fields, so none is invented: the grant restates the request's
agent, resource, purpose and expiry instead. Since nothing links them, the request is deleted
once it is fully approved, and no decided state is kept in the service. If that deletion failed,
the request is still listed and still approvable; a grant revoked later does not bring a deleted
request back.

All requests use the required injected guarded/authenticated fetch, disable redirects and
caching, and restrict discovery to `root` (default the origin root). Supply the actual pod
root when a host serves several pods. Access RDF is limited to 1 MiB, 10,000 quads and a
64-step ancestor walk; remote JSON-LD contexts and named graphs are refused. No group or
app identifier is fetched. RDF edits use typed wrappers and n3.Writer. The roles tests use
in-memory HTTP fixtures only.

### Moves that preserve sharing

```ts
import { movePreservingAccess } from "@jeswr/pod-access/roles";

const moved = await movePreservingAccess(storage, resourceUrl, destinationContainer, {
  fetch: authenticatedFetch, root: storage.root, webId, name: "renamed.txt", signal,
});
// Persist moved.url. Drive shows its sharing-reset warning only if !moved.preserved.
```

`MovePreservingAccessOptions` extends `GrantMutationOptions`: the guarded authenticated fetch,
caller WebID, root and trusted implementation are the usual role options. As with `storage.move`,
`to` is a destination container; optional `name` is a decoded name hint. Always use the returned
`url`. An advertised native move bypasses access entirely and returns `preserved: true`, with
empty `reapplied` and `dropped` arrays. This supports native LWS moves without treating ODRL as WAC.

Emulated Solid moves run a staged copy inside pod-access; they never call `storage.move`.
Before any write, the destination container must establish caller (`webId`) manager/Control
access, even when the source has no own grants. An advertised WAC-Allow denial refuses too.
Every planned own-access replacement runs the roles lockout check; the moved root and all
moved descendants must retain caller management. `acceptReset` never bypasses these checks.

The snapshot includes each item's resource ETag, advertised own ACL/ACR URL, document ETag
and document presence/absence. All validators must be strong. Own grants must round-trip
through roles without losing modes or folder/member scope. Separate comments-container
moves are refused. Source validators are re-read before each access application and across
the entire source tree immediately before deletion. A changed resource, changed access
document, or an own ACL/ACR appearing/disappearing aborts with `StorageError('conflict')`.

Staging proceeds root first, parents before children:

1. Create an exact-name empty placeholder with `storage.create` (Solid `If-None-Match: *`).
   Resource placeholders retain the source Content-Type; containers use `kind: 'container'`.
2. When the source has an own ACL/ACR, apply its own selection with `setGrants({ ownOnly: true })`
   and read it back. Verify document presence and equality of the own role rows. No content
   is written, and no child is created, until the parent's access has been verified.
3. Stream one source resource at a time through `storage.read` and conditional `storage.write`,
   using the placeholder's ETag. Recheck destination access and caller management after staging.
4. Recheck every source validator, then delete source items bottom-up with `If-Match`.
   Resources use their snapshot ETags. Child deletion changes container ETags, so containers
   require a fresh verified-empty, server-managed RDF representation and its strong ETag.

The traversal cap is 2,000 entries including the root and auxiliaries. As in storage-client,
non-server-managed container RDF is refused; advertised access/metadata documents and
`.acl`/`.acr` descendants are excluded from copying, and describedby metadata is dropped.
Source access auxiliaries are deleted after their protected data; placements that cannot
satisfy that order are refused. The backend's container allow-list is private, so pod-access
mirrors it using public `listAll`/`readRdf` calls with their existing response bounds. Resource bytes stream without
whole-tree buffering. Unlike the backend's private exact-URL helper, public `create` takes
decoded names: names whose encoding cannot be reproduced exactly are refused before writes.

Inherited grants follow the destination ancestors; they are neither copied nor reported as
dropped, and can change. Unsupported own grants refuse before writes. With `acceptReset: true`,
expressible own grants are staged and unexpressible grants appear in
`dropped: [{ url, grant, reason }]`, naming original URLs. `preserved` is false exactly when
`dropped` is nonempty. Unreadable or unrepresentable source policies always refuse.
`reapplied` lists destination URLs whose own ACL/ACR selection was installed and verified;
items without own access documents retain inheritance and are omitted. Empty own ACP
selections still create and verify an own document; empty WAC selections refuse caller lockout.

A `MovePreservingAccessError` is a non-retryable `StorageError('conflict')`, with `from` and
`to` naming both roots and the original failure in `cause`:

- `step: 'reapply'`: staging, verification or cancellation failed before deletion. Sources
  are untouched; destination copies were conditionally removed bottom-up. `url` is `from`.
- `step: 'rollback-failed'`: best-effort cleanup failed; `url` is `to`. An `AggregateError`
  retains the staging and cleanup causes. Content-bearing residuals already have verified
  own access, or inheritance when the source had no own document. An access-installation
  failure can leave only an empty placeholder for that item.
- `step: 'source-delete'`: deletion has started and failed or was cancelled. The destination
  with verified access is retained in full; some source items may remain. `url` is `to`.
  No data is recreated, no move-back is attempted, and no destination cleanup runs.

Cleanup ignores the caller's spent abort signal and never deletes a resource without its
last acknowledged strong write validator, or a container without verifying it is empty.
These operations are not transactional: concurrent ancestor changes and races between the
last access check and deletion cannot be made atomic through the public APIs. No retries
are automatic. Native moves retain the existing storage backend path unchanged.

### Solid access requests

```ts
import { listRequests, previewDecision, decide, accessModel } from "@jeswr/pod-access/requests-solid";

const options = { fetch: authenticatedFetch, webId, storage };
const requests = await listRequests(options);
const request = requests.find((entry) => entry.status === "pending");
if (request) {
  const decision = {
    approve: true,
    role: "viewer" as const,
    dataTypes: request.dataTypes,
    expiresAt: new Date("2027-01-01T00:00:00Z"),
  };
  const preview = await previewDecision(request, decision, options);
  // Show preview.targets (url, dataTypes, role, modes) and preview.model for consent.
  const result = await decide(request, decision, { ...options, expected: preview });
  // result.status, grantUrl, receiptUrl, notified, expiryEnforced, choices
}
// Deny: await decide(request, { approve: false }, options).
// Detect: await accessModel({ fetch: authenticatedFetch, storage, target? }).
```

`listRequests({ fetch, webId, storage, inbox?, profile?, publicFetch?, signal? })` discovers
`ldp:inbox` unless supplied. A WebID profile inside `storage` is read with `fetch`; one hosted
elsewhere is read only through `publicFetch` (never the session), and is skipped without it. It visits at most 100 inbox members and reads at most 256 KiB per RDF document,
including streamed responses. Results can be incomplete at these caps. A malformed, oversized,
missing, or non-request member becomes `{ id, status: "unreadable" }`; containers and ACLs are skipped.
Other statuses are `pending`, `approving`, `approved`, and `denied`. Entries carry `requester`,
notification-local `requesterName?`, `purpose?` (IRI or label), `dataTypes`, `modes`
(`read`, `write`, `append`), `modesByType` (a rule targeting a data type applies to that type
only; a rule with any other target applies to every requested type), `requestedDuration?`, `expiresAt?`, `created?`, and `decidedAt?`.
Foreign dates and durations retain lexical strings. Listing never dereferences requesters or purposes.
Discovery/listing failures and cancellation propagate; an individual bad notification does not.

`decide(entry, { approve, role?, expiresAt?, dataTypes? }, options)` re-reads `entry.id`.
`dataTypes` must be a nonempty requested subset, and each approved type grants only its own
`modesByType` entry on its own targets, granted as a sharing role: a target whose requested
modes include Write is granted Editor (Read, Write, Append), otherwise Viewer (Read); an
append-only request is refused before any write. `role: "viewer"` narrows to requested Read, and no
approval ever grants Control. The owner Type Index resolves classes
to registered instances and bounded, recursively listed instance-container members. Unknown classes
and off-storage targets fail before the Approving CAS, and so do targets an approval may never
share: the storage root itself (with or without its trailing slash), anything under
`<storage>settings/` (Type Indexes, preferences, the access records), and access-control or
metadata documents (`.acl`, `.acr`, `.meta`). Targets are compared by their
decoded path, case-insensitively, never as raw strings, so dot segments, case or encoding cannot
hide a refused path. A target with a query, a fragment, an empty path segment (`//`), or a
percent-encoding a server may decode into another name (an unreserved character, `%`, `/`, `\`, a
control character, or invalid UTF-8), or a segment ending in a dot or space or containing `::`
(names Windows backends alias to another file), is refused outright; ordinary encoded names such as
`John%20Smith.ttl` or `caf%C3%A9.ttl` stay shareable. A requested type that grants no mode (it has no permission of its own, or
`role: "viewer"` drops its only mode) is left out of the approval rather than blocking it. `options.typeIndex` accepts an owner-controlled
dataset or in-storage index URL; otherwise discovery reads profile public/private links and
`pim:preferencesFile` → private index. All authenticated discovered URLs stay in `storage`, with
redirects refused. Options also accept `publicFetch?`, `now?: () => Date`, and `signal?`.

Approval resolves once, then CASes Pending → Approving with a pinned snapshot and deterministic
SHA-256 grant ID. The grant ID is derived from the owner's decision record (below), whose address
names the requester, so identical requests from different requesters never share a grant or receipt
ID; a denial receipt is named the same way. It creates the ODRL grant and DPV receipt under `settings/access-records/` using
`If-None-Match: *`, grants each role with `addGrant` from `./roles`, then CASes to Approved.
The grant deliberately goes through the role layer's single-agent `addGrant`, not the full-set
`setGrants`: `setGrants` replaces every agent's access on the target from a role projection, so a
decision would have to re-submit other people's roles, would refuse targets carrying partial
grants, and could race a concurrent share into removing it. `addGrant` uses the same writer,
preflight and conditional writes while leaving every other principal's statements untouched. The
role layer is additive (it never downgrades an existing role), writes conditionally, materialises a
missing own ACL/ACR keeping the owner's Control, and refuses a legacy `acl:defaultForNew` ancestor on
CSS. Each grant is planned (without writing) before anything is recorded, so a refusal the role
layer can foresee (`owner-lockout`, `unsupported`, an unknown ACL construct) stops the decision while
the request is still pending. A refusal that only appears later (for example a `conflict` from a
concurrent edit) is rethrown unchanged and never retried; the approval stays Approving and can be
retried, and a lost race against another approver that finished reports the approval. Initial CAS races throw `RequestConflictError` with
the re-read winner's status. Explicitly retrying resumes the pinned decision without resolving
again or rolling back access documents. A retry may omit `dataTypes` to keep the pinned subset.
It must repeat the recorded `role` and `expiresAt`, including their absence: adding or omitting
either is a mismatch. Legacy records that stored only `chosen.viewer` infer the applied role
from their pinned modes; omit `role` or repeat that inferred role to resume them. An explicit
different role is refused with the recorded role in the error. Different choices fail with an error saying an earlier approval is still
finishing, rather than silently granting something other than what the owner just chose.
Completed decisions are idempotent; reversing
approval/denial is rejected. Denial receipt writes can also be retried. Requester-supplied grant/receipt
references never select write locations.

Approval results include `choices: { dataTypes, role, targetRoles, expiresAt? }`: the types actually granted,
the strongest applied role, the exact role per target URL in `targetRoles`, and the recorded expiry as
a `Date`. Mixed Viewer/Editor approvals therefore retain both roles explicitly. Completed-decision replays report these recorded values even if the caller supplies
different choices. Denials omit `choices`.

`previewDecision(entry, decision, options): Promise<DecisionPreview>` runs the same resolution,
recovery, records-privacy and grant preflight as `decide`, using only GET/HEAD. It never creates
or seals a records folder, mints a key, updates the request, grants access or sends notifications.
Read/preflight refusals are thrown unchanged. `DecisionPreview` is JSON-serialisable and includes
`requestId`, `webId`, `storage`, `requester`, `approve`, `model`, `dataTypes`, `targets`, and optional
ISO `expiresAt` and `purpose`. Every `DecisionTarget` in `targets` has `url`, `role`, `modes` and
its source `dataTypes`. Several classes can resolve to one URL; that target gets their combined
role. Only legacy pinned records omit target `dataTypes`, because they never saved that provenance;
they are not re-resolved against today's Type Index. Denials have empty targets and data types.

Pass the displayed preview as `options.expected` to `decide`. The shared path checks the resolved
target set, roles, modes, source classes, model, recipient and receipt metadata before any writes.
A changed container listing or registration refuses with exported `DecisionPreviewConflictError`;
show a fresh preview and obtain consent again. The comparison also applies to a concurrent winning
pin and to resumed/completed decisions; recovery previews show the pinned grants. JSON round trips
and set ordering are supported. Exported types are `DecisionPreview`, `DecisionTarget`,
`RequestDecision`, `DecideOptions` and `DecisionResult`. A preview does not lock the server: later
transport failures, conditional-write conflicts and concurrent policy edits can still refuse a write.

Finishing a half-applied approval refuses with exported `ApprovalRevokedError` when its grant
record or receipt says it was revoked; the check runs before the first target and before each
later one. A finish racing a revoke can still re-apply one target: revoke again afterwards.

**WAC/ACP roles do not enforce expiry.** An explicit decision `expiresAt` is receipt metadata, persisted in
the recovery snapshot. It does not expire or automatically revoke WAC/ACP access; results always report
`expiryEnforced: false`. Requested expiry is displayed but never silently adopted. Purpose is DPV
metadata too; this client does not enforce purposes or authenticate the claimed requester identity.
On Solid the expiry therefore exists only in the receipt (`dpv:hasExpiryTime`): the ACL or ACR
written for the requester carries no end date, access continues after that time, and it ends only
when the owner removes the grant. Show the date as "review by", never as a guarantee.

`grantsWithRoles(url, { ...options, receipts: { storage } })` (and `readGrants`) shows this
metadata next to the role: each direct WebID row gains the `purpose` and `expiresAt` of the newest
consent receipt whose `accm:grantRef` grant record targets exactly that resource for that agent,
provided neither record is revoked or withdrawn, the receipt names the same recipient, and the
actions the grant record lists for that resource map to the row's current role (`write` →
editor, otherwise `read` → viewer). A row whose role was changed after the consent (for example
raised to editor with `setGrants`) is therefore shown without a purpose or end date, as is a
commenter or manager row. It reads grant records from `<storage>settings/access-records/` only
when the resource has a direct WebID row, consulting at most 200 records that are not revoked
(revoked history does not use up that budget) and examining at most 1,000 listed records. When
records were left unread, `readGrants` sets `receiptsTruncated: true` on its snapshot and
`receipts.onTruncated()` is called (the signal for `grantsWithRoles`); rows may then lack an
annotation. It is display metadata: it never proves access, is not part of the version
token, and an unreadable folder or record (for example for a manager who is not the owner) leaves
rows unannotated instead of failing the read. Known limit: access that was removed and then
shared again by hand with the same role still matches the earlier receipt, because removing a
grant through `./roles` does not withdraw the consent record. `setGrants` still refuses `purpose`/`expiresAt` on
Solid, so remove both fields from rows read this way before writing them back.

#### Asking for access

```ts
import { request } from "@jeswr/pod-access/requests-solid";

const { url, inbox } = await request(
  { owner: ownerWebId, dataTypes: [contactsClass], modes: ["read"],
    purpose: "https://w3id.org/dpv#ServiceProvision", expiresAt: new Date("2027-01-01Z") },
  { fetch: authenticatedFetch, webId: requesterWebId },
);
```

`request(req, options)` POSTs an access request to the owner's `ldp:inbox`, discovered from the
owner's WebID profile with the `./notify` discovery and sent through its guarded transport (public
HTTPS, no redirects, ten-minute cache; `options` are that transport's options plus the requester's
`webId` and an optional `clock`). The Turtle document describes itself as `<>` (the inbox assigns
its URL): an `odrl:Offer` that is also an `as:Offer`, with `as:actor` and `odrl:assignee` set to
the requester, one permission per data type and mode, `accm:dataClass` per type, `dct:created`,
and the purpose and expiry as ODRL constraints. `listRequests` reads it back as a `pending` entry.
No `accm:AccessRequest` type is written, because the published `accm:` vocabulary has no such
class. Requests name 1 to 32 HTTP(S) data types and `read`/`write`/`append` modes; agent classes are
refused as requester or owner. A purpose is at most `MAX_REQUEST_PURPOSE_LENGTH` (1,024)
characters; a longer one is a `RangeError`. Everything is validated before the first request. It
throws when the owner has no usable inbox or the inbox answers with an error, and nothing is
retried. `url` is the returned `Location` only when it names a resource inside that inbox (same
origin, below the inbox path); any other value, which the inbox chooses and which could steer a
later authenticated read elsewhere, is reported as `null`. Anyone who may append to the
inbox can post such a request, so the owner's `decide` never trusts its content as state.

After committing, requester inbox discovery and ActivityStreams `Accept`/`Reject` delivery are best
effort and happen only when the caller passes an unauthenticated `publicFetch` (forced to
`credentials: "omit"` and `redirect: "error"`); global fetch is never used, since an application
may have patched it with authentication. Requester profile and inbox URLs must be public HTTPS:
IP literals, single-label names, trailing dots, empty labels and local-name hosts (`.local`, `.lan`,
`.home.arpa`, `.internal`, `.localhost`, `.intranet`, `.corp`, `.home`) are refused. That check reads
only the URL: a public name can still resolve to a private address. On a server (Node), pass a DNS-checking fetch
such as `createGuardedFetch()` from `@jeswr/guarded-fetch` as `publicFetch`; in a browser, where
names cannot be resolved, the URL check is the only guard. Failures and a missing `publicFetch`
return `notified: false` without rollback.

Grant records, consent receipts and each approval's pinned decision live in
`<storage>settings/access-records/`. Before writing there, `decide` creates the folder with an
owner-only ACL (WAC) or ACR (CSS ACP), or checks that its existing access document allows only
the owner and gives them Read, Write and Control over the folder and its contents; a shared folder
stops the decision. A folder that exists without its own access document is made private only while
it lists as empty, because anything already in it may have been written by someone else: its new
access document is marked unverified, and the mark is removed (with a conditional write) only once
the folder still lists as empty. A crash or a failed check
leaves the mark, so later calls check again and keep refusing while anything is inside; a folder
that cannot be listed is refused. (A server that lists the folder's own ACL/ACR as a member is fine.)

When the mark is removed, `decide` also stores a random **records key** on the ACL/ACR document
subject. Only the owner can read that access document, and the key is created only after the folder
is known to be private, so nobody else can predict where a decision record lives, and nothing written before the folder was
sealed (or slipped in while it was being sealed) can sit at one. A key found next to the unverified
mark is not trusted and is replaced. A private folder with no key (sealed before keys existed, or
whose key went missing) gets one only while it holds nothing but its ACL/ACR; if it holds other files,
`decide` refuses ("The access records folder has records this version can't read; move them out of
settings/access-records/ first") rather than silently orphaning them. Looking up a decision creates
nothing on a pod that has no records folder access document yet.

Each decision is a **decision record** in that folder, named from the records key, the request URL,
its requester, what it asks for and a generation number. A record says `approving` (the decision is
pinned: targets, modes, expiry and the owner's own choices), `approved` or `denied`. Approval first
pins its decision in a create-only `approving` record, then moves the request to Approving, and
marks the record `approved` once the request is Approved. A retry resumes only from an `approving`
record (even when the crash came before the request changed state, so the Type Index is not read
again): a notification that claims to be Approving or Approved without one was written by the
requester, so `decide` refuses to approve it (it can still be denied). Denying a request whose
approval was pinned but never reached Approving turns that record into `denied`, so it can never be
resumed. A half-applied approval (request Approving, record `approving`) that the owner has since
revoked, so its grant record carries `revokedAt` or its receipt says consent was withdrawn, can be
denied: `decide` then settles the record as `denied` and writes no access. Resuming such an approval throws the exported `ApprovalRevokedError`. Without a revocation
`decide` still refuses to deny an approval that is being applied. A finished record only matches a request in the same state, so when a new request arrives
at a reused notification URL, even an identical one, it is decided afresh under the next generation
and never reuses the old decision. A pinned decision must name this requester, stay within the role
its request maps to, and pass the same target checks as a new one. After 32 decisions at one
request URL, `decide` refuses that URL.

One limit follows from the request status being requester-authored. If a new notification at a
reused URL, asking for the same thing as an earlier approved one, itself claims `approved`, it
matches the earlier `approved` record: `decide` returns that earlier grant and grants nothing new.
The owner also cannot record a denial for that notification, since denying a finished approval is
refused; remove the notification (and revoke the earlier grant if it should end) instead.

Every document the pipeline writes back (including the requester-authored request during CAS) is
serialised with regenerated blank-node labels, validated language tags and no named graphs, so a
foreign JSON-LD label or tag cannot inject Turtle.

`accessModel({ fetch, storage, target?, signal? })` returns `wac`, `acp`, or `unknown`. Both `acl` and ACP
`accessControl` links are checked against the advertised RDF. ACP servers such as ESS also advertise their access control
resources with `rel="acl"` (ESS as `?ext=acr`), so an `acl` link alone is not taken as WAC: the
advertised document is read with the roles layer's detection (its RDF vocabulary and ACP type
links, walking to the nearest existing ancestor) to tell the two apart. Only an existing, non-empty
access document decides: a missing or empty one never counts as WAC. No access link, no deciding
document, or documents that mix models (both vocabularies, or ancestors of different models) are
`unknown`; any other discovery failure propagates. Decisions accept WAC and the roles layer's CSS
ACP subset. Unknown/mixed models, storage/target model disagreement, and unsupported ACP dialects/shapes throw typed `UnsupportedAccessModelError`
with model `unknown` or `acp`. Grants pin the verified target model through `./roles`; the layer
rechecks discovery before its conditional write and refuses a model change. Recovery also pins the
model recorded by the original approval (older records are WAC).

CSS ACP uses `acl:*` modes and resource Control to protect its ACR. The request API uses this same
CSS default as `./roles`; it does not infer ESS semantics from editable RDF. ESS `?ext=acr`
endpoints are detected as ACP but refused because the roles writer cannot write query-addressed
ACRs. ESS `acp:*` modes and `access`/`memberAccess` management forms are also unsupported here.

For ACP records, verification reads raw ACRs through the roles layer's bounded discovery, without
flattening policies into roles. Every reachable control, policy and matcher must be defined inside
that ACR; unknown structure and predicates fail closed. Applicable allow policies must restrict every possible
recipient to the owner; owner-only `anyOf` and additional `allOf` client/issuer constraints are safe.
Public/authenticated/other agents are refused, including readers of the ACR itself. Deny policies
are retained, and denials that could remove owner access refuse sealing. Unconditional owner Read,
Write and Control must cover both folder and members. The folder's own `accessControl` and
`memberAccessControl`, and any controls governing its ACR, are privacy-checked. Ancestors contribute
`memberAccessControl`; direct Read, Append or Write of an ancestor via `accessControl` does not
share the records folder ([ACP resolution](https://solidproject.org/TR/acp#resolved-access-control)).
Control in any ancestor resource or ACR-self policy must still be owner-only: another controller
could rewrite that ancestor's ACR to add inherited access to the records folder and its key.
ACR-self Write and Append must also be owner-only because they can change that ACR's policies.

ACP inheritance is additive, so the proof walks every ancestor through the **origin root**, including
ancestors above a path-based `storage` root. Only initial missing folders (HEAD 404) are skipped to
their nearest existing ancestor, when `settings/` or the records folder has not been created yet.
After the first existing resource, any ancestor 404 refuses the proof. The public roles API
continues to refuse missing resources.
Every existing ancestor must advertise readable access rules; 401/403, server errors or a missing
access link refuse because the server's parent access rules cannot be checked.
The owner must be able to read every ancestor's rules. This holds for single-pod servers and
subdomain pods (`storage` equals the origin root), but not necessarily for path-based multi-pod
servers. For example, on `https://host/alice/`, an owner who cannot read the server's `https://host/.acr`
sees "The server's root access rules are unreadable at https://host/" and approval/preview stops.
The client cannot prove that server-wide policies exclude other readers or controllers, so it
refuses even when Alice's own ACR is private. An own private ACR cannot cancel inherited public access. Shared roles discovery keeps its
existing default of skipping ancestors without access links; strict discovery is specific to this proof.

A missing own ACR follows the WAC sealing protocol: check emptiness, create an owner-only ACR
with the unverified mark using `If-None-Match: *`, then re-read privacy and emptiness before minting
the key. The mark and key are changed together using `If-Match`; unrelated RDF is preserved.
An interrupted check leaves the mark, and a crash after sealing keeps the secret key. A key next
to the mark is replaced; existing records without a key are refused. Nothing written before
privacy was established can predict a key-derived record name. These checks and conditional writes
cannot atomically lock ancestor ACRs together with the folder ACR; deployments must keep the
owner's settings and governing access documents owner-controlled.

Inbox children and `settings/access-records/` must be owner-write-only; public Append to the inbox
is fine. A deterministic hash is an idempotency key, not an authenticity proof for requester-writable
snapshots. Resume only as an explicit user-confirmed decision, never an automatic inbox sweep.

For public profile reads, reuse `publicHttpsUrl(url)` (returns the validated URL or throws) and
`publicTransport(publicFetch, signal?)`. Supply an explicit pristine unauthenticated fetch;
the wrapper forces omitted credentials and refused redirects, rejects 3xx responses, and bounds
successful response bodies to `MAX_NOTIFICATION_BYTES` (256 KiB), even without Content-Length.
It does not remove caller-provided authentication headers or undo a fetch that adds credentials;
never supply those headers or an authenticated fetch. The URL check has the DNS limitation above.
`requireStrongEtag(etag)` throws for missing, weak or malformed validators before a conditional
update. `roleFor(modes)` returns `editor` for Write, otherwise `viewer` for Read, and refuses
append-only/empty modes. It is the same mapping used by decisions, including merged targets.

The subpath exports frozen `ACCM`, `DPV`, `ODRL`, `ACL`, `LDP` and supporting vocabulary constants,
`MAX_MEMBERS`, `MAX_NOTIFICATION_BYTES`, `deriveGrantId`, public option/result types, and canonical/legacy
accm helpers. RDF uses `@jeswr/fetch-rdf`, typed accessors/RDF factories, and `n3.Writer`.
Access Manager imports shared vocabulary and
canonicalisation; its UI-specific request/approval interfaces remain deprecated compatibility code.

`ensurePrivateContainerAccess(session, target, { created, storage, acpDialect? })` from
`./roles` returns a `checkOwnerOnly` verdict for a private app container. `target` must be a
container (ending in `/`) below the storage root. Only when `created` is true, meaning the
caller just created the container and has written nothing into it, does it provision an
owner-only manager grant for the container and its members. Any other container is only
verified, never rewritten, so a folder someone shared on purpose keeps its collaborators
and is refused. Verification reads the effective WAC or ACP policy through `checkOwnerOnly`:
owner grants inherited from ACP member policies are accepted, any other inherited or untyped
rule refuses. `acpDialect` is a trusted assertion and defaults to CSS; ESS pods fail closed
without it. Members that already carry their own ACL/ACR keep it, so callers should only
create new member names inside the container. `verifyPrivateDemoAccess(session, target,
owner)` checks the isolated demo backend; real storage cannot pass that demo check.
