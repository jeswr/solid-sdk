---
name: suite-sdk
description: Use when building or changing suite app code on @jeswr/suite-sdk, including the ./react facade (SuiteSdkProvider, useSession, useAccounts, useCapabilities and deriveSuiteCaps, useStorage, useResource, useContainer, useSubscription, useProfile, useClientId, useTypeIndex, encodeRef/decodeRef, classifyError), the ./testing fake provider, PWA installation, registration, notifications, smart chips and mentions, server/local search, LocalIndex feeders, useSearch, useNotify, useInbox, the offline outbox, pod-backed preferences, pure notification digests and scheduling, or scoped undo/redo history and useUndoStack.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- // AUTHORED-BY Codex GPT-6 -->

# @jeswr/suite-sdk

Apps import `@jeswr/suite-sdk/react` (one entry point for the provider, every hook and the
pure helpers) and their data models; nothing else from the SDK. The root entry still exposes
`AccountsProvider` / `useAccounts()`, `useRegistration()`, `useNotify()`, `useInbox()` and the
notification builders for code that mounts `PodAuthProvider` itself. Search lives at `./search`,
preferences at `./preferences`, and the pure helpers also at `./refs`, `./errors` and `./caps`
(no React, safe in server code).

## React facade (`./react`, SDK-APP-01)

```ts
import {
  classifyError,
  decodeRef,
  SuiteSdkProvider,
  type SuiteSdkConfigProps,
  useCapabilities,
  useContainer,
  useSession,
  useStorage,
} from '@jeswr/suite-sdk/react';
import { createElement, type ReactNode } from 'react';

// Popup or redirect UI that returns the complete callback URL (see pod-auth).
declare const ui: SuiteSdkConfigProps['ui'];

export function App({ children }: { children?: ReactNode }) {
  return createElement(
    SuiteSdkProvider,
    {
      clientId: 'https://suite.example/.well-known/solid-client-id.jsonld',
      redirectUri: 'https://suite.example/auth/callback.html',
      idp: 'https://login.example/',
      ui,
    },
    children,
  );
}

/** A route such as /drive/f/[ref]; decodeRef throws RefError for a bad segment (render 404). */
export function useFolder(ref: string) {
  const session = useSession();
  const { caps } = useCapabilities();
  const storage = useStorage();
  const folder = useContainer(decodeRef(ref));
  return {
    signedIn: session.status === 'signed-in',
    entries: folder.listing?.entries ?? [],
    offlineCopy: folder.fromCache && folder.stale,
    problem: folder.error === undefined ? null : classifyError(folder.error),
    canTrash: caps?.trash === true,
    // Queued in the outbox when the storage is unreachable; resolves { queued: true }.
    addNote: (name: string, text: string) =>
      storage.create(folder.listing?.url ?? storage.root ?? '', text, {
        name,
        contentType: 'text/plain',
      }),
  };
}
```

**Provider.** `SuiteSdkProvider` takes either `{ clientId, redirectUri, ui, auth? }` (it creates
one `createAccountManager`, calls `restoreAll()`, disposes it on unmount, and renders `fallback`
until the manager exists: the first commit and server rendering) or `{ manager, restoring?,
clientId? }` for a caller-owned manager. Common props: `idp` (issuer for `signIn()` without a
hint), `storageUrl` (instead of the identity's first storage), `client: { name, logo }`,
`capabilities: { hasInbox, selfRegistration }` and `adapters`. It renders `AccountsProvider`,
so `usePodAuth`, `useAccounts`, `useNotify`, `useInbox` and `useRegistration` work underneath
and follow the active account. Everything below `AccountsProvider` remounts when the active
core changes; keep state that must survive an account switch above the provider.

One connection exists per (active WebID, storage, session fetch): a `createPodClient` over that
account's `auth.fetch`, a shared in-memory description cache, an outbox, and lazily a
notifications client, Type Index and preferences store. It opens after commit and closes on
account switch, sign-out and unmount. Facades returned by hooks wait for discovery; a facade
retained from a replaced session rejects with `StorageError('unauthenticated')` (category
`reauth`) and never reaches another account's storage. Never create a second auth path or
storage client beside it.

**Hooks.**
- `useSession()` → `{ status: 'restoring'|'signed-out'|'signed-in'|'expired', account?, fetch,
  signIn({ issuer?, webId? }?), signOut({ all? }?) }`. `signIn` is `accounts.add(hint)`: other
  accounts stay signed in. `expired` lasts from the manager's `expired` event until the next
  sign-in or sign-out, and only while no account is active; re-authenticate in place.
  `account` is `{ webId, issuer, storages, protocol }`; names and avatars come from `useProfile`.
- `useCapabilities()` → `{ caps?, features?, loading, error?, refresh() }`. `caps` is
  `deriveSuiteCaps(features, context)`: a boolean is true only for `state === 'available'`
  (unknown is false). `move` is native move only; `publicLinks`/`authenticatedAgentGrants` need
  model wac or acp; `grantExpiry`/`grantPurpose` need odrl-grants; `notifyAgents` is Solid;
  `accessRequests` is the feature or a Solid identity with `hasInbox`; `selfRegistration` comes
  from the provider prop; `quota` is always false. Flags change only through `refresh()`, which
  drops the cached description and reconnects.
- `useStorage()` → the storage operations plus `client` (resolved client or null), `root` and
  `protocol`. `listAll` returns an array. `write`, `writeRdf`, `create` and `delete` pass
  `offline: 'queue'` unless called with `requiresOnline: true` (share changes, registration,
  purges) or no outbox exists; a queued call resolves `{ queued: true, etag: null }`. `patch`,
  `move` and metadata edits are never queued. Every mutation still needs `ifMatch`.
- `useResource(url, parse)` / `useContainer(url)` → `{ data | listing, etag, error?, loading,
  stale, fromCache, refresh() }`. Earlier data stays while a read runs. `fromCache` and `stale`
  come from the offline worker's `X-Solid-Offline-Cache` header on the GETs of that read
  (`hit` → fromCache; `stale` → both; `miss` or no header → neither; a listing takes the least
  fresh page). A failed revalidation keeps the data, sets `error` and `stale`. Both re-read on
  the browser `online` event. `parse` gets storage-client's `ReadResult`, may be async, and is
  not a dependency. Pass `undefined` to read nothing.
- `useSubscription(url, handler, { recursive?, onResync?, onError? })`: pod-notifications
  `ChangeEvent`s as invalidation hints. The subscription closes while `document.hidden`; on
  return `onResync(hiddenSince)` reports the gap. Re-read on `onResync`. Handlers are not
  dependencies.
- `useProfile(webId)` → `{ displayName?, avatarUrl?, loading, error? }` through `@solid/object`
  `Agent`, cached per WebID and session fetch (256 entries); failures are retried on next mount.
- `useClientId()` → `{ url, name, logo }` from the provider props.
- `useTypeIndex()` → `find`, `findAll`, `register`, `unregister`, `listClasses` of
  `@jeswr/pod-type-index` for the active storage. A Solid profile outside the storage rejects
  with `scope`.
- `useSearch(query)` uses the active storage: server search when advertised, else the index from
  `adapters.localIndex`; neither gives `unsupported`. `useSearch(query, search)` is unchanged.
- `useOutbox()` is the active account's outbox; `useOutbox(outbox | null)` is unchanged.
  The provider replays on connect and on `online`, only while that account is connected.
- `usePreferencesStore()` → the `./preferences` hook for the active connection, or null until
  connected (and for a Solid profile outside the storage). Render its consumers only while it
  is non-null. The provider disposes it.

**Pure helpers.** `encodeRef(url)` is unpadded base64url of the normalised absolute http(s) URL
(TypeError otherwise); `decodeRef(ref)` throws `RefError` unless the ref decodes to a normalised
http(s) URL. `encodeIdentifierRef`/`decodeIdentifierRef` keep an RDF identifier byte for byte.
`classifyError(error, online = navigator.onLine)` returns one of `reauth`, `forbidden`,
`not-found`, `conflict` (412), `name-taken` (409), `unsupported`, `offline`, `unreachable`,
`quota`, `too-large`, `unknown`. It matches structurally on `code`, then `status`, so it also
classifies `CapabilitiesError` and pod-auth errors. `STORAGE_ERROR_CATEGORIES` is the table;
adding a `StorageErrorCode` fails compilation until it has a category.

**Adapters** replace construction for tests and unusual hosts: `createClient`, `createOutbox`
(default: IndexedDB outbox per WebID, none without IndexedDB), `createNotifications`,
`localIndex({ webId, root })` (caller-owned rdf-engine `LocalIndex`; `readRdf`, `listAll` and
`useContainer` then feed it through `createSearchFeeder`), and `readProfile`. They are read
when a connection opens; inline objects do not reconnect.

### Testing apps (`./testing`)

```ts
import { useContainer } from '@jeswr/suite-sdk/react';
import { createFakeSuite } from '@jeswr/suite-sdk/testing';
import { createElement } from 'react';

function Names({ url }: { url: string }) {
  const { listing } = useContainer(url);
  return createElement('ul', null, listing?.entries.map((entry) => entry.url).join(' '));
}

export async function fixture(protocol: 'solid' | 'lws') {
  const suite = createFakeSuite({ protocol });
  const root = suite.storage().root;
  await suite.storage().create(root, 'hello', { name: 'note.txt', contentType: 'text/plain' });
  // Render this element with the test renderer; Alice is already signed in.
  return createElement(suite.Provider, null, createElement(Names, { url: root }));
}
```

`createFakeSuite({ protocol?, accounts?, signedIn?, fetch?, adapters? })` returns `{ manager,
storage(root?), adapters, Provider }`: a fake account manager (no credentials, `expire(webId)`
simulates a lost session) and one memory storage per storage root. `FakeSuiteSdkProvider` is the
same as a component. No outbox is created unless `adapters.createOutbox` is given. Run app tests
in both protocols. Under jsdom, `Blob.prototype.stream` is missing and typed arrays from Node
APIs belong to another realm; restore Node's `Blob`, `Uint8Array` and `ArrayBuffer` globals as
`src/react/react.test.ts` does before reading through the memory backend or using the outbox.

Keep `src/react/**` and the pure helpers at 100% coverage, test hooks against both memory
protocols, and update this skill and the README with every public change.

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
The current solid-offline `onVisit` is observability only and has no dataset, so the warmer
cannot feed the index. Under `SuiteSdkProvider` with `adapters.localIndex`, the facade feeds it:
`useStorage().readRdf` calls `.resource`, and `listAll` / `useContainer` call `.container` with
the complete listing. Other callers invoke the feeder after parsing. This facade does not
modify the warmer or subscribe to notifications.

The caller owns index lifecycle: partition persistence by WebID/storage, dispose and purge
on logout/account switch, and refeed/remove graphs after changes. Local results cover only
fed cached data and are not authoritative. `LocalIndex.put` replaces the resource graph.
Local WASM SELECT has no interrupt API: AbortSignal rejects delivery after completion.

From `./react`, `useSearch(queryOrNull)` takes the search from `SuiteSdkProvider`. From
`./search`, `useSearch(queryOrNull, client.search)` debounces 250 ms and returns `{ status, page, error }`.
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
