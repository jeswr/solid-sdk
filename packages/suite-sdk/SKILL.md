---
name: suite-sdk
description: Use when working on @jeswr/suite-sdk's ./react entry (SuiteSdkProvider, useSession, useCapabilities, useStorage, useResource, useContainer, useSubscription, useProfile, useOutbox, useTypeIndex, the createFakeSuite test provider), encodeRef/decodeRef route refs, classifyError, deriveSuiteCaps, accounts, resource grants (useResourceGrants), registration, notifications, smart chips and mentions, server/local search, LocalIndex feeders, useSearch, useNotify, useInbox integration with PodAuthProvider, pod-backed preferences and offline preference replay, pure notification digests and scheduling, PWA installation, or scoped undo/redo history and useUndoStack.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- // AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# @jeswr/suite-sdk

The root exposes SDK-APP-02's `AccountsProvider` / `useAccounts()` and `useResourceGrants()`, SDK-APP-05's `useRegistration()` and SDK-APP-07's `useNotify()`, `useInbox()` and
notification builders. SDK-APP-09's search facade lives at `@jeswr/suite-sdk/search`; SDK-APP-11's
pod-backed preferences live at `@jeswr/suite-sdk/preferences`. `./react` adds the SDK-APP-01
façade: `SuiteSdkProvider` and the session, capability, storage, resource, subscription, profile,
outbox, search and type-index hooks (below). Do not infer that other planned SDK APIs (sharing
roles, trash/versions UI) are implemented here.

## One entry point and pure helpers (`./react`, SDK-APP-01)

Apps import `@jeswr/suite-sdk/react` (A-1). It re-exports the root, `./offline`, `./search` and
`./preferences`, plus the pure helpers below. It has no `"use client"` directive, so server routes
can call `decodeRef` and `classifyError`. The hook modules it re-exports keep their own directive.
Keep new hooks in modules that carry `"use client"`, and keep pure helpers free of React.
The pure helpers also have their own subpaths, `@jeswr/suite-sdk/refs` (the ref codecs and
`RefError`) and `@jeswr/suite-sdk/errors` (`classifyError`, `ErrorCategory`, `SessionExpiredError`, `SessionEndedError`). Server components
and framework-free models import those, so they do not load the whole façade (offline, accounts,
search); `./react` keeps re-exporting the same bindings.

- `encodeRef(url)` / `decodeRef(ref)` (A-18): base64url without padding of `new URL(url).href`.
  Only http(s) URLs encode (`TypeError` otherwise). `decodeRef` accepts only canonical refs and
  throws `RefError` for anything else; routes render 404. Canonical means both the base64url
  (non-zero trailing bits are rejected, so each URL has exactly one ref) and the URL
  (`new URL(href).href === href`). `encodeIdentifierRef` / `decodeIdentifierRef` keep an RDF
  identifier verbatim (no URL normalisation) for subject IRIs; decoding rejects aliases and any
  identifier containing control characters, ASCII space or `\`. Unicode spaces are preserved.
  URLs with userinfo never encode or decode (`TypeError` / `RefError`); identifier refs also
  reject `.`/`..` path segments (including `%2e`). An identifier ref is an RDF term to compare
  with data, never a URL to fetch, link or prefix-check (it is not normalised).
  A decoded ref may name any http(s) origin: routes must still scope it to the user's storage before fetching or linking.
- `classifyError(error, online = navigator.onLine)` maps errors to the 01-§9 UI categories that
  suite-ui's `errorStateCopy` renders (A-7). The mapping table:
  - every `StorageErrorCode` by code: `network` becomes `offline` when offline, else `unreachable`;
    428 (`precondition-required`), `not-rdf`, `scope`, `bad-request` and `invalid-response` become
    `unknown`; 405 and 415 become `unsupported`;
  - `CapabilitiesError`: `network` as above; `description-unreachable` becomes `reauth` (401),
    `forbidden` (403) or `unreachable`; other codes become `unknown`;
  - the façade's `SessionEndedError` (a call outliving a deliberate switch or sign-out, or a
    façade kept from an ended session; `code: "unauthenticated"`) anywhere in the cause chain
    is `unknown`, checked before everything else: nothing needs a sign-in;
  - pod-auth `IssuerNotAuthorizedError`, `UnknownAccountError`, the façade's
    `SessionExpiredError` and any error named `SessionExpiredError` or with the message
    `Session expired` become `reauth`, **checked first and through `error.cause`** (up to 8 levels,
    cycles stop): storage-client wraps pod-auth's thrown expiry as `StorageError("network")`.
    A `code: "unauthenticated"` anywhere in the chain is `reauth` too, so the façade's "no
    session" rejection (a plain `StorageError("unauthenticated")`: signed out, expired, restore
    ended without a session) is `reauth` whether it is raised directly or wrapped as `network`;
  - objects with a storage `code`, then an HTTP `status` (0 = network);
  - an error with neither `code` nor `status` is a connectivity error only when transport-shaped:
    a `TypeError` whose message is exactly an engine's fetch failure (`Failed to fetch`,
    `NetworkError when attempting to fetch resource.`, `Load failed`, `fetch failed`) or an
    `RdfFetchError`; these are `offline` while offline
    and `unreachable` while online. Everything else (`RefError`, `SubscriptionClosedError`,
    programming errors) is `unknown`.
  Never inspect raw errors in UI code.
- `deriveSuiteCaps(features, { hasInbox?, selfRegistration? })` is the pure boolean view of the
  ADR-002 `Features`. Every feature-backed boolean is `state === "available"` (unknown and
  unavailable are false):
  - `accessControl` is the model when available, else `none`;
  - `publicLinks` and `authenticatedAgentGrants` require WAC or ACP; `grantExpiry` and
    `grantPurpose` require ODRL grants;
  - `move` requires native move;
  - `notifyAgents` means Solid;
  - `accessRequests` is the one composite: the LWS service feature, or Solid with `hasInbox`.
    `features.accessRequests` describes only the LWS service, so its `unavailable` (normal for an
    authoritative Solid description) does not disable inbox (LDN) requests;
  - `quota` is always false;
  - `patchMediaTypes` is the de-duplicated union of the patch formats.

## React façade (`SuiteSdkProvider` and hooks, SDK-APP-01/02/08/09/10)

Source: `src/react/` (`provider.ts`, `hooks.ts`, `connection.ts`, `context.ts`, `profile.ts`,
`provenance.ts`); fakes in `src/testing.ts`. All exported from `./react`.

**Provider.** `<SuiteSdkProvider manager={…}>` (caller-owned `AccountManager`: restored here,
never disposed here) or `<SuiteSdkProvider clientId redirectUri ui authOptions?>` (the provider
creates and owns the manager; disposed only after a real unmount, not StrictMode's replay).
Other props: `idp` (default issuer for `signIn()`), `storageUrl` (one of the active account's
storages; default `storages[0]`), `clientIdDocument` (`useClientId()`), `selfRegistration`
(`caps.selfRegistration`), `adapters` (service seams, read once on mount). It wraps
`AccountsProvider`, so `useAccounts()` (unchanged, `Identity` snapshots) and `usePodAuth()` work
below it; everything below the accounts boundary remounts when the active account's core
changes. The description cache and the profile cache live above that boundary and are shared
across switches (one discovery per storage, not per switch). The provider splits its context
into stable services (manager, adapters, caches, restore gate; created once) and changing shell
state (restoring, expiries, `clientId` memoised by its `url`/`name`/`logo` fields, idp, …). The
active connection depends only on the account, its storage and the services, so an inactive
account expiring, `dismissExpired` or a parent re-render (even with an inline
`clientIdDocument`) never rebuilds it. A provider-owned manager is created in a ref, so
StrictMode's double render creates one manager, disposed on real unmount.

**`useSession()`** → `{ status, account?, fetch, expired, signIn, signOut, dismissExpired }`.
`account` (`{ webId, issuer, storages, protocol }`, no name/avatar: use `useProfile`) is set
only while `signed-in`. Expiry state is derived from data, never a latch:
- the tracker keeps a set of expired WebIDs (`session.expired`), including inactive accounts and
  accounts that failed start-up restore. A WebID leaves the set when it signs in again (it was
  absent from the manager since expiring, or its `grantId` changed), on `dismissExpired(webId?)`,
  or on `signOut({ all: true })`;
- `status === "expired"` iff the account that was **active** expired, or any account expired
  during start-up restore (even if another restored: pod-auth does not expose which account was
  active last, so the user chooses; `dismissExpired` carries on as the restored account). An
  inactive account expiring only extends `session.expired`. pod-auth's manager auto-selects another account on expiry; the
  façade does NOT follow it: no connection is made, `fetch` rejects `SessionExpiredError`, and
  storage calls reject `unauthenticated` until an explicit action: `signIn({ webId })`
  (re-auth in place), `useAccounts().switchTo/add/remove`, or `signOut()` (which, while expired,
  only dismisses that expiry). Explicit actions acknowledge the active expiry; the set is kept.
- `signIn({ issuer?, webId? })` = manager `add(hint)` (defaults to `{ issuer: idp }`);
  `signOut()` removes the account active when it runs (live state, not the render's),
  `signOut({ all: true })` every account.

**Interactive vs background fetch (pod-auth `nonInteractiveFetch`).** Only imperative
`useStorage()` calls (user actions) use the account's interactive `fetch`. Everything that
fetches on render or in an effect uses `nonInteractiveFetch`: discovery (run once, over
`nonInteractiveFetch`; the interactive client is built from that discovery's recorded responses,
falling back to `nonInteractiveFetch` for anything it did not send, and switches to the
interactive fetch only once built, also on `refresh()`: no interactive request before the app's
first `useStorage()` call, whatever the description cache holds),
`useResource`/`useContainer` (`connection.backgroundClient()`), `useSearch`, outbox replay,
notifications (subscribe and poll), the type index, inbox detection and `useProfile`. None of them
opens a sign-in or authorization popup without a user gesture. A read that would need one gets
the server's 401: `StorageError("unauthenticated")`, and `ReadState.category` (=
`classifyError(error)`, set whenever `error` is) is `reauth`. Offer a button: while signed in,
retry with `useStorage().read` from the click (interactive, no new login; `signIn()` would run a
full new login and remount the subtree); while signed out or expired, `useSession().signIn()`. `useProfile` reads the active account's
own profile with its `nonInteractiveFetch` and any other WebID with `credentials: "omit"`.

**`useCapabilities()`** → `{ caps?, features?, loading, error?, refresh }`. `caps` is undefined
until features are known (gate on `=== true`). `hasInbox` comes from the active profile's
`ldp:inbox` (Solid only; unreadable profile = false). `refresh()` re-resolves in place
(`cache.delete` + discovery) on the same connection: data, outbox and subscriptions are kept and
the previous `caps` stay until the new ones arrive; a failed refresh keeps them and sets
`error`; on a connection that failed it retries, and every `useResource`/`useContainer`/
`useSubscription` of that connection reads or subscribes again (snapshot `attempt`). An account
with no storage reports an error.
`caps.move` is false on Solid (emulated move): do not gate the move action on it.

**`useStorage()`** returns one stable façade per account session (identity does not change on
connection or discovery). Calls made while restoring or connecting wait for the connection;
calls made during restoring are handed to the restored account (no previous identity existed).
After the session ends calls reject and never reach another account: after a switch or
sign-out (the slot or connection closed) with `SessionEndedError` (`unknown`); while signed out,
expired or without storage, or once restore ends without a session, with a plain
`StorageError("unauthenticated")` (`reauth`). Both have `code: "unauthenticated"`. `client`, `root`,
`protocol` are getters of the current client. `listAll` collects every page (≤ 10 000, repeating
cursors fail `invalid-response`). `write`, `writeRdf`, `create` and `delete` default to
`offline: 'queue'` when an outbox exists; `requiresOnline: true` sends directly. `patch`, `move`
and `setMetadata` are never queued (solid-offline does not queue them; recorded deviation from
SDK-APP-01's "move" wording).

**Outbox.** One outbox per (WebID, storage): solid-offline `createOutbox` with namespace
`suite.<64-bit hash of the storage root>` (`outboxNamespace`), so a storage's queue is never
replayed against another storage. No IndexedDB → no outbox (direct sends). Replays when the
connection is ready and on `online`; stops on close. `useOutbox()` without an argument reads it;
`useOutbox(outbox | null)` keeps its old behaviour. `resolve` accepts a `ConflictRecord` or ID.

**`useResource(url, parse)` / `useContainer(url)`** → `ReadState` (`etag, error?, category?,
loading, stale, fromCache, refresh`) plus `data` / `listing`
(`{ url, etag, entries, total }`). One read per (connection, URL), stale-while-revalidate:
`refresh()` keeps data while loading; a failed refresh keeps data and sets `error`. State is
tagged with its target, so another account's data is never rendered. `fromCache`/`stale` come
from the worker's `X-Solid-Offline-Cache` header **of this read's own responses**: each read
sends a private tag header (`x-suite-sdk-read`, 128 random bits per read: `crypto.randomUUID`,
or `crypto.getRandomValues` hex outside secure contexts) that the connection's
fetch wrapper strips before the request leaves the page (from `init` and from a `Request` input)
and uses to record provenance per read; tags it did not open are stripped and ignored. Overlapping reads of
one URL (another hook, `useStorage().read`, a model's `readRdf`) cannot change it. `parse` may be
async and may change between renders.

**`useSubscription(url, handler, { recursive?, onError?, onResync? })`** over pod-notifications
(`depth: 'recursive'` when asked). Events map to `{ url, type: create|update|delete, at, actor?,
change }` (Create/Add → create, Delete/Remove → delete, else update). Closed while the document
is hidden; on becoming visible `onResync(pausedAt)` fires, then it resubscribes. `onError` gets
refusals and a `SubscriptionClosedError(reason)` when the server closes an established
subscription (never for the hook's own close).

**`useProfile(webId)`** → `{ displayName?, avatarUrl?, loading, error?, refresh }`, cached per
(fetch, WebID); failures are not cached; `refresh()` reloads every reader of that WebID.
Chains: name `vcard:fn` → `foaf:name` → `schema:name`; avatar `vcard:hasPhoto` → `foaf:img` →
`schema:image` (http(s) named nodes without userinfo); names lose bidi/zero-width characters
and are capped at 80 code points. The default reader uses fetch-rdf (no redirects, 256 KiB,
10 s). The profile model is a local `ProfileAgent` over `@rdfjs/wrapper`'s `TermWrapper`, not
`@solid/object`'s `ProfileAgent`: a recorded deviation from SDK-APP-01's wording.

**`useSearch(query)`** without a second argument searches the active storage: server ACQ when
`serverSearch` is available, else `adapters.createLocalSearch` (default: none, empty results).
**`useTypeIndex()`** is pod-type-index's `createTypeIndex` for the active storage (same waiting
rules as `useStorage`). **`useClientId()`** → `{ url?, name?, logo? }`.

**Testing (`./testing`).** `createFakeSuite({ protocol?, accounts?, signedIn?, expiredOnRestore?,
memory?, adapters? })` → `{ Provider, manager, adapters, storage(webIdOrRoot?), setOnline,
setCacheProvenance, notify, closeSubscriptions, subscriptions, requests }`. `Provider` takes
`storageUrl`, `idp`, `clientIdDocument` and `selfRegistration`. Each account has its own
transport and a distinct `nonInteractiveFetch`; `requests` records `{ method, url, account
(null = anonymous), interactive, headers }`; a signed-in account's request into another fake
account's storage gets 403 (the fake client throws `forbidden`), so tests can assert that no
request for one account carries another's session. `requireInteraction(prefix | null)` makes
`nonInteractiveFetch` answer 401 under `prefix` (fake client: `unauthenticated`) while `fetch`
succeeds, to test the reauth path of render-time reads. Every storage call
of the fake client first goes through the account's fake transport, so offline
(`setOnline(false)` → `network`), cache provenance and expiry (`manager.expire(webId)` emits
`expired`, then removes and auto-selects like pod-auth) behave as in production. Profiles are
read from the memory storage (fallback: the account's `name`/`avatarUrl`). Queued writes need
IndexedDB: install `fake-indexeddb/auto`. In jsdom, stub `Blob` with Node's and `Uint8Array`
with `TextEncoder`'s constructor so bytes and streams share one realm.

Keep `src/react/*` at 100% coverage; every review finding (M1–M4, L1–L10) has a named test in
`src/react/{facade,hooks,units}.test.ts`, `errors.test.ts` or `refs.test.ts`; the second
review's findings (M1, L1–L6, I1, I3, probes 1–5) are in `src/react/regressions.test.ts` and
`src/react/manager.test.ts` (StrictMode manager); interactive vs non-interactive paths in
`src/react/interaction.test.ts`.

## PWA installation (`./pwa`)

`installPrompt` is a shared browser install-prompt store. Call `installPrompt.start(window)`
in a root provider effect and return its cleanup. It captures `beforeinstallprompt` before
Settings mounts and shares one listener set across roots. `useInstallPrompt()` exposes
`status`: `unavailable`, `available`, `prompting`, `ios` (Safari Share instructions), or
`installed` (standalone/iOS standalone/window controls overlay, or installation accepted).
Call `installPrompt.install()` directly from a user gesture; it returns `accepted`,
`dismissed`, or null when no prompt is available, and propagates browser errors. Prompts
are consumed once, including dismissal or failure. `appinstalled` and display-mode changes
clear deferred prompts. Render install controls only in Settings; installed apps hide them.
`createInstallPromptStore()` provides isolated stores for tests or independent roots;
`useInstallPrompt(store)` accepts one. No listeners or browser globals are used during SSR.

## Accounts (`SDK-APP-02`)

`AccountsProvider({ manager, children })` takes `createAccountManager(options)` from
`@jeswr/pod-auth/accounts`. `useAccounts()` returns `{ accounts, active, switchTo, add, remove }`.
The caller restores/disposes the manager. Switching persists only the active WebID and performs
no network/navigation. Reuse `PodAuthProvider` with the manager's real active core, replacing its
component boundary when the core changes (also for same-WebID re-login). Never duplicate credential
or session state here. Existing usePodAuth/useNotify/useInbox/registration consumers follow that
core and its fetch. Empty managers use the anonymous lifecycle adapter; login delegates to add.
Subscribe only after React commit, refresh immediately after subscribing to cover render races,
and unsubscribe on replacement/unmount. Keep snapshots cached between change events.

`useResourceGrants()` returns `{ supported, grants, grant, revoke, isWithinGrantedScope }` for the
active core's pod-auth resource grants (the one consented foreign-grant mechanism). It subscribes to
the core's `grants` event through `useSyncExternalStore`; the signed-out adapter reports
`supported: false`. Call `grant` only from a consent click naming the origin.

A single account is a manager with one account; no single-session fallback is needed. Existing
PodAuthProvider usage remains supported. Read pod-auth's skill for per-account boundaries, scoped
logout, cancellation, persisted public pointers, refresh locking and expiry.

## Offline (`./offline`)

Also re-export `createPageCache`, `PageCache`, `PageCacheOptions`, `purgeForWebId`
and `cacheProvenance` from solid-offline. These are thin exports: cache policy stays
in solid-offline. Native consumers supply their existing live session fence, create/start
after commit, and purge on account switch and every sign-out path. Web keeps its worker.

Re-export `createOutbox`, `withOutbox`, `mergeRdf`, all outbox types and `useOfflineStatus`
from solid-offline. `useOutbox(outbox: Outbox | null)` returns
`{ pending, conflicts, retry, retryAll, resolve, replay }`. Cache the combined snapshot between
events: solid-offline's getters return fresh arrays. Subscribe to both `change` and `conflict`,
refresh after subscription to cover hydration/render races, and unsubscribe on replacement or
unmount. Server rendering and null use empty snapshots; null actions are inert. Actions remain
stable until the outbox changes and propagate failures. `retryAll()` delegates to `retry()`.

The caller owns the per-WebID outbox and authenticated StorageClient. Never create another auth
path here. Replay only during that account's active session, cancel on sign-out/switch, and
preserve unsent writes (close releases listeners; purge is explicit). Replay after resolving a
conflict to resume held operations. Read `packages/solid-offline/SKILL.md` for queue opt-in,
conflict-copy and merge behavior. Keep this hook's tests at 100% coverage.

Read `packages/pod-access/SKILL.md` for notification API details. Use `PodAuthProvider` from
`@jeswr/pod-auth/react`; never create another auth session or modify credentials in this facade.
The notifier cache belongs to the current identity and must reset on lifecycle/account changes.
Bind notifications to the session WebID; an explicit activity actor cannot replace it.
Missing session WebIDs return `reason: "unauthenticated"` without sending.
Recipient protocol hints describe the recipient, independently of the current identity's protocol.
Preserve the explicit DNS-pinning requirement for Node transports and all redirect refusals.

## Inbox reading

`useInbox({ clock?, maxItems?, pinningFetch? })` returns `{ status, items, error, refresh }`.
It loads the current WebID automatically; no WebID is idle, missing/LWS inboxes are ready
and empty. refresh is stable within a session, resolves ordinary failures into error state,
and rejects retained/stale calls with `Notification session changed`. `InboxNotification`
and `notificationKind` are re-exported; classification lives in pod-access.

Use the same committed-render fence as useNotify, including the pinned transport. Never
activate authority during render. Reset items immediately on identity changes (including
same-account logout/login), abort all reads on replacement/unmount, and discard superseded
refresh settlements even if transports ignore cancellation. Do not add mark-read/delete.
Keep lifecycle, error and cancellation tests at 100% coverage.

## Search (`./search`)

`createSearch({ capabilities: storage, fetch: auth.fetch, local: createLocalSearch(index) })`
accepts a StorageClient's public `root` and `features` fields as capabilities. No discovery or
auth session is created here. Only `serverSearch.state === "available"` selects the advertised
ACQ-profiled endpoint; missing endpoints are errors. Scope endpoints to the storage origin
(services can be outside the root path), reuse guarded-fetch, and refuse every redirect.
Server failures propagate; do not silently replace permission/transport errors with local data.

`search(query, { signal? })` returns `{ source, results, next? }`. Queries support `text`,
`types`, `within`, `orderBy`, `limit` (1–1000, default 50), and opaque offset `cursor`.
`recent({ within?, limit? }, options?)` searches without text, sorted by modified time.
`buildSearchQuery` is the one shared named-graph SELECT: escape string literals, validate all
HTTP(S) IRIs, group by subject, and keep deterministic ordering and lookahead paging identical
on both paths. Container prefixes gain a trailing slash. Parent URLs use path containment;
they are not LWS logical `up` links. Pagination reflects the current index and is not a snapshot.

`createSearchFeeder(index).resource(url, dataset)` is the plain async dataset callback for
cached RDF; `.container(url, entries)` replaces a separate synthetic graph from a **complete**
successful StorageClient listing. Build synthetic quads through ldp-container's typed
`buildListingDataset` accessors, preserving the shared n3 terms. Include decoded member names
and listing metadata so binary names and recents work without fetching binary bytes. Do not pass an incomplete page
as a complete listing. `containerSearchDataset(url, entries)` exposes the same RDF/JS builder.
The current solid-offline `onVisit` is observability only and has no dataset; the page's cache
pipeline calls the feeder after parsing, and calls `.container` after collecting all listAll
entries. This facade does not modify the warmer or subscribe to notifications.

The caller owns index lifecycle: partition persistence by WebID/storage, dispose and purge
on logout/account switch, and refeed/remove graphs after changes. Local results cover only
fed cached data and are not authoritative. `LocalIndex.put` replaces the resource graph.
Local WASM SELECT has no interrupt API: AbortSignal rejects delivery after completion.

`useSearch(queryOrNull, client.search)` debounces 250 ms and returns `{ status, page, error }`.
Null is idle; a non-null query is loading during debounce. Keep the callable stable. Query
values may be inline objects. Abort on replacement/unmount and ignore late success or failure,
even when the supplied implementation ignores its signal. Do not add app shell integration here.

Run `lint`, dependency-first `build`, `typecheck` and `test`; coverage thresholds are 100%.

## Registration (`SDK-APP-05`)

`useRegistration({ accountApi, podHost?, fetch?, allowInsecureLoopback? })` delegates the entire
`@jeswr/pod-auth/registration` API to the current PodAuthProvider core. With no options it uses
accountApi:null. Read pod-auth's registration contract for preview, async availability/username
checks, password-only methods, per-call signal/onStep, Identity and typed partial progress.
The optional fetch is pristine, not the provider's credentialed fetch; only profile writes use
that authenticated fetch. The hook does not own credentials or another auth session.

Activate actions only in committed layout effects. Retained actions and late probe results must
fail after session/lifecycle/options changes or unmount, including logout while already anonymous.
Abort registration work and fence every dispatch/settlement. Its own matching login is an expected
transition for that one run, allowing the protected profile write and Identity result, while old
retained actions still lose authority. Logout, expiry, restore or an unrelated login abort the run.
Keep StrictMode/suspended-render, cancellation and own-login tests at 100% coverage.

## Preferences (`./preferences`, SDK-APP-11)

`const usePreferences = createPreferences({ storage, typeIndex, webId, profile?, ensureOwnerOnly? })`
returns a callable hook with `flush(): Promise<void>` and `dispose(): void`.
`usePreferences<T>(key, schema, defaultValue)` returns `{ value, set, loading, pending, error }`.
`schema` is structural `{ parse(unknown): T }`, compatible with zod; no zod dependency.
The default is required. Values/defaults must be JSON; sets reject lossy values and payloads over
64 KiB UTF-8 with `PreferencesError` (`invalid-json`, `too-large`). Keys match
`[a-z0-9][a-z0-9.-]{0,63}`; camelCase names such as `recentSearches` must become `recentsearches`.
Schema/JSON read failures return the default and warn once per key per store.

Create one factory per authenticated session using the existing StorageClient and TypeIndex;
create no auth session or implicit discovery client. Dispose it on logout, identity/fetch/client
replacement, and same-account re-login; retained setters reject `session-changed`.
Hook effects activate I/O only after commit; key/account changes fence retained setters, and
disposal aborts/fences reads and writes even when an underlying transport ignores cancellation.
Disposing a store is permanent. It leaves its WebID-scoped durable pending values for a later
session of that same WebID. Memory, database keys/envelopes and `suite-prefs` channel messages
include both WebID and storage root. Foreign/malformed messages are ignored.

Read `pim:preferencesFile` on the exact WebID subject and use its directory. Otherwise resolve
`pim:ConfigurationFile` through the Type Index, or create `settings` and register the returned
container URL. Use `suite/<encoded-key>.json` on Solid. LWS identifiers are server-assigned:
creation uses type links for ConfigurationFile, the suite container
(`https://jeswr.org/ns/suite/preferences`), and each key (that IRI plus `/` and the encoded key).
Listings rediscover the actual returned suite/file URLs; never predict LWS identifiers from Slugs.
Ambiguous locations and out-of-storage pointers fail closed. Pass `profile` (a parsed
StorageClient `RdfReadResult`) when the WebID profile is outside the selected storage. Missing or
non-RDF native LWS profiles have no RDF preference pointer; other profile errors propagate.

The public SDK has no profile-pointer reader or exported owner-only container provisioner.
Small local equivalents read the parsed profile and use pod-access's `ownerPolicy` and `writeWac`
for WAC. Provision the suite before any JSON access: an owner-only ACL is created only when the
container has no ACL of its own; an existing ACL (for example one the owner changed to share
settings) is never rewritten. Use only the advertised ACL URL and conditional
storage operations, never guessed ACL suffixes. For ACP/LWS, pass an idempotent
`ensureOwnerOnly(url, signal)` that provisions/verifies private container and descendant access
using the deployment's trusted access model. Unsupported defaults refuse before JSON writes.
Only a successfully provisioned suite is reused within the store.

Files use `application/json`, observed ETags for updates, exact-name `create` (If-None-Match: *)
on Solid and typed POST creation on LWS. One write runs at a time; concurrent setters coalesce
to the latest whole value per key. On 412 (or a Solid create-name conflict), re-read and retry
once with the local whole value winning; another conflict sets error and retains pending data.
`set(next | updater)` optimistically changes memory, persists pending JSON in IndexedDB, and
attempts delivery. Validation/session errors reject; persistence/transport errors populate
`error` and keep `pending`. Awaiting an offline set means it is queued, not delivered.

SDK-APP-08's outbox is pending: the internal `ReplayQueue` in `src/preferences/cache.ts` isolates
the temporary durable latest-per-key queue. Replay runs on the next committed mount/explicit
flush and on `online`, ordered by each key's latest set sequence. Acknowledgements compare tokens
and cannot clear a newer pending value; stale persistence cannot replace a newer record.
IndexedDB absence falls back to memory (no restart durability). BroadcastChannel absence disables
tab updates. Test preferences source with real memory Solid/LWS operations and fake-indexeddb;
keep the explicit `src/preferences/**` 100% statement/branch/function/line threshold.

Public API changes must update this skill and README together.

## Notification summaries (`./digest`)

Pure, transport-independent and without React or I/O. Adapt source records to
`DigestNotification`: epoch-millisecond `time`, stable id, kind/category, app, title, read,
optional actor, target, urgent and blocking. `classifyUrgency` recognises access requests,
security/sign-in, direct mentions, blocking agent approvals and explicit urgent flags.
`buildDigest(records, { since, now })` includes `(since, now]`, deduplicates ids and emits
app/thread/category groups ordered urgent, unread, newest, id, with agent activity/approval
counts and an English headline. Output is capped at 50 groups / 100 ids per group; counts
include all eligible records. `summarise(digest): Promise<string>` is explicit opt-in and
makes the call async; failures propagate. Never invoke a remote summariser implicitly.

Delivery adapters pass `digestedIds: []` initially, then the prior digest's `digestedIds`.
When present, receipts replace the lower timestamp boundary so older, late-loaded items are
included back to `since - lateWindow` (default 7 days). Invalid/future times remain excluded.
Output `digestedIds` is an LRU of at most 500 receipts: every listed record is refreshed, and
within one listing the least urgent/read/oldest are dropped first, so absent receipts never
displace listed ones. Persist it per account. Items carry `key` (`digestGroupKey`) for matching
live records to a group; never match a whole group through the capped `notificationIds`.
`unread` counts all unread eligible records, including omitted groups, for desktop delivery.

`nextDigestTime(schedule, now, tz = 'UTC')` returns a Date strictly after now, null for off.
Modes: off, hourly, daily (`time`), twice-daily (`times: [first, second]`). Times use HH:MM.
Quiet-hour slots defer until the period ends, including midnight wrap; equal endpoints
mean no quiet interval. IANA zones use Intl: daily folds choose the first occurrence and
spring gaps shift forward by their duration. Hourly schedules include both occurrences of a repeated hour. `isDue(lastDelivered, schedule, now, tz?)`
uses the same slots, catches up missed delivery and treats null or future delivery times as immediately due outside
quiet hours. Applications own account lifecycle, durable watermarks, wake-up and delivery.
Keep all branches covered at 100%; update this skill and README with public API changes.

`inQuietHours(quiet, now, tz = "UTC")` exposes the same quiet-hours predicate for delivery
adapters; reuse it rather than duplicating midnight-wrap rules in applications.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
## Smart chips (`./chips`, `./chips/tiptap`)

`./chips/core` is a dependency-free leaf for chip types, validation, text helpers and routes.
Tiptap is an optional peer used only by `./chips/tiptap`.

`ChipRef` carries `{ iri, kind, label, app? }`. `chipCandidates(query, { search, contacts,
limit?, signal? })` consumes the existing `Search` callable, merges contacts/known WebIDs,
ranks label prefixes first and deduplicates exact IRIs. Search errors propagate.
`resolveChip(iri, { fetch, label?, kind? })` reads display metadata through fetch-rdf and
wrapper accessors. Its bounded 30-second cache belongs to the supplied session transport.
Unreadable resources keep the stored label and a lock icon; non-RDF files retain their
stored metadata. Use `podScopedFetch(fetch, roots)` from `./pod-scoped-fetch`: only
`isOwnPodIri(iri, roots)` descendants of a root use the session transport, with redirects
refused. Chips pass only the user's storage; extra roots are for containers an opened resource
owns. Foreign reads bypass it with credentials omitted, no referrer, no native cache, and follow
redirects. Mount resolution is for own-pod resources only;
foreign resources resolve on explicit hover/focus. Server callers still need DNS pinning.

`createChipExtension()` on the separate `./chips/tiptap` entry is a framework-neutral inline
atom with `{iri, kind, label}` attributes and ordinary anchor HTML. Pasted person chips, and
those dropped from outside the editor, become plain links (`downgradePastedPeople`), so a paste
never sends mentions. Consumers provide picker
and node-view integration. No new domain model or search index is created. `chipQuery`,
`chipText` and `textChips` support plain-text composers, preserving kind and resource IRI.

`mentionNotification(resource, mentionedWebId, title)` sends a title bounded to 120 characters;
never pass body text or raw chip markup. `addedChipRefs(before, after)` diffs exact person IRIs.
`htmlChipRefs` reads raw absolute HTTP(S) href attributes, never browser-resolved URLs.
`notifySavedHtml/Text(session, resource, before, after, title)` diff loaded/last-saved content
before invoking a transport/actor-scoped notifier. Call only after acknowledged local writes,
never on imports or remote merges. Rich collaborative editors track local transaction deltas
and pass those to `notifySavedChips(session, resource, beforeRefs, afterRefs, title)`.
`createChipPeople` caches contact/profile candidates per loader; supply the app's contact-model
adapter. `createChipSearch` adapts shell results and known people without a new index.
`chipHref(ref, encodeRef)` builds suite routes using the caller's resource encoder.

`createMentionNotifier({ actor, notify, receipts })` validates/builds each draft before claiming,
skips self/nonpeople, isolates per-ref failures and never retries an ambiguous send. Receipts
must be durable and account scoped. Browser receipts provide at-most-once attempts on that
browser, without cross-device guarantees; distributed deduplication needs a shared receipt store.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

## Shared items (`./shared`, sst-iool)

`sharedItemsFromInbox(notifications, { storageUrl?, now? })` projects only share Announce
notifications into `SharedItem` records. Pass the user's `storageUrl`: resources inside it
(pod-scope containment, not origin) are never "shared with me". Announced resources outside it
must be public HTTPS (`isPublicHttpsUrl`: no `http:`, credentials, loopback, private or
link-local addresses, `.local`/single-label/cloud-internal names; judged by name and IP literal,
no DNS); anything else is dropped. Every projected item carries `announced: true`, which
`mergeSharedItems` keeps even when a local "opened" record merges in, so callers keep such items
preview-only (`previewOnly: item.announced`) however the record was later merged. A `published` claim later than
`now + SHARED_CLOCK_SKEW_MS` (5 minutes) is dropped, so a future date can neither pin an item to
the top nor outrank a hide. Sender, title and role are unverified assertions. `fromAnotherPod`
flags an actor that cannot be placed in the resource's pod: different origins always, and on
the user's own host pod roots at the user's storage depth (path-based multi-pod hosts). Callers
display the resource origin first and label announcement senders and roles as unverified. No
grants or resource reads occur here.

`isShareNotification(n)` is the share Announce test `sharedItemsFromInbox` applies (summary
`Shared with you as …` and an http(s) object without credentials), regardless of storage.
`shareNotificationUrls(candidates, { fetch, webId, storageUrl, publicFetch?, inbox?, pinningFetch?, signal?, maxItems? })`
returns the candidate inbox members that are share Announces, read through the pod-access inbox
reader. It requests only the profile (skipped when `inbox` is given), the inbox container and
the candidates; every other URL is answered locally with 404, which the reader skips. Home's
Requests page uses it so share notifications, which `listRequests` reports as unreadable, are
not counted as unreadable requests. An abort rejects, even one during discovery. Credentials stay
inside `storageUrl` (`podScopedFetch`: session fetch, redirects refused); a profile outside it is
read through `publicFetch` (or a credential-free global fetch), and an inbox outside it is never
read.

`readSharedInbox({ webId, storageUrl, fetch, publicFetch?, pinningFetch?, signal?, maxItems? })`
is the Shared with me read, confined the same way. It returns `{ status: "ok", notifications,
truncated, limit }`, `{ status: "none" }` (a profile naming no inbox, or a missing inbox) or
`{ status: "failed", reason }` with `reason` one of `network`, `forbidden`, `lws-no-ldn` (an LWS
profile has no LDN inbox) or `outside-storage`, so callers can show an error with Retry instead of
an empty state. The bound is `SHARED_INBOX_LIMIT` (100, Requests' bound); one extra member is read
to set `truncated`, and the newest `limit` notifications read are returned (the container listing
order decides which members are read at all). Aborts reject.

`resolveSuiteResource(hints, { encodeRef, encodeContactRef?, shared?, storageUrl?, previewOnly?, hints? })`
is the single resource-to-app/route resolver for search and Shared. RDF types match canonical
`@jeswr/suite-vocab` IRIs (including known legacy aliases), never arbitrary local names.
MIME, filename and path hints supply display classifications; search passes `hints: false` so
only RDF types choose an app and generic rows stay in Drive (and in Drive-scoped search). A hint
never turns a container into a file: untyped containers are Drive folders, except Sheets'
native `sheets/<name>/` workbook layout. Shared routes require native formats and routers that
can open shared resources: Tasks trackers (`wf:Tracker`, or untyped `.ttl` directly in
`tasks/projects/`), and native Docs documents / Sheets containers inside the user's storage
(pod-scope containment, never origin). Other resources fall back to Drive: containers open the
folder view, files the preview. Callers set `previewOnly` for unverified inbox resources outside
the user's storage or with an actor from another pod. Document references omit fragments; Tasks search keeps
the task subject. `classifySharedItem` delegates to this resolver. `sharedApps` exports the
runtime list underlying `SharedApp`.

`isDirectChild` is the common fail-closed document layout check; `isSuiteDocsDocument` applies
it to Drive's native Docs scope. `mergeSharedItems(...sources)` deduplicates exact URLs newest
first (undated last), fills missing fields, and prefers names from local app/open sources over
inbox titles regardless of date. Inputs are never mutated. `latestSharedEntries` preserves
Drive's stable insertion order for equal dates and its existing NaN comparison behavior.

Storage belongs to callers: `sharedAccountKey` keeps Tasks' encoded WebID key convention,
`parseSharedEntries` validates stored lists, and `sharedItemsForAccount` prevents fallback
memory from crossing accounts. `hideSharedItem` stores `{ url, hiddenAt }`; `visibleSharedItems`
suppresses only records with no `sharedAt`/`openedAt` later than `hiddenAt`. Hide with
`sharedHiddenAt(record)` (the later of now and the record's own dates) so a skewed sender date
cannot outrank the hide. Persist hidden
entries per WebID, validate with `isHiddenSharedItem`, and clear them when the user reopens a
resource. Tasks removal must forget its cache entry and remove its preference entry. Reject
stale callbacks on session replacement. `removeSharedItem` and `isSharedUrlEntry` remain generic
URL-list helpers. Only `shareNotificationUrls` performs I/O.

## Undo (`./undo`, UX-6)

`createUndoStack({ limit?: number, now?: () => number, isRetryable?: (error) => boolean })`
is framework-independent. Push `UndoEntry` (`label`, `scope`, async `undo(signal)`, optional
`redo(signal)` and epoch-ms `expiresAt`) and retain its ID for the toast. `undo(scope)` and
`redo(scope)` select latest live history; `undoById(id)` addresses one pending undo.
Results: `done` (with the entry's `id` and `label`), `nothing`, `busy`, `expired`, or `failed` with `error`.
`canUndo(scope)`/`canRedo(scope)` report live entries; subscribers are notified on expiry. One operation runs
at a time across scopes. Failed entries are dropped unless explicitly retryable; retries
keep their original position. Expired entries never run. Push clears only its scope's
redo history, including a running undo's future redo. History defaults to 50 entries per
scope (undo plus redo); the positive integer limit drops oldest entries.

`entries(scope?)` lists pending undo entries oldest first; `canRedo` means a redo callback
exists. Unfiltered snapshots are stable between changes. `subscribe` returns cleanup.
`useUndoStack(stack)` is exported from the existing React root and uses
`useSyncExternalStore`, with an empty server snapshot. Keep this hook and stack at 100%
coverage. `UndoItem`, `UndoStackOptions`, `UndoEntry`, `UndoStack` and `UndoResult` are
exported from `./undo`. There is no API report in this package.

Own the stack per authenticated session; clear on replacement/sign-out. `clear()` aborts
in-flight work and fences late settlements. Callbacks must pass/check the signal before
I/O and local mutations. No auth, React, toast or app policy belongs in the stack module.
The shell's `useUndo()` injects the current app scope and supplies the toast and shortcuts.
Shell-level actions (notification tray) use `pushShell`, filed under the `shell` scope that
Ctrl/Cmd+Z consults after the route's scope, with a short `expiresAt`. The shortcut only
consumes the key when a live entry exists and the event is not already `defaultPrevented`;
an app that owns undo marks the event handled (capture-phase listener) or declares
`data-undo-scope="native"` on its surface (whiteboard, spreadsheet grid).
Capture completion state before a Tasks change, push only after success, and undo/redo
through the existing persistence adapter (see README). Do not duplicate app undo logic
in this package. Update README and this skill together for public API changes.
