---
name: solid-offline
description: Use when implementing or changing the solid-offline service-worker cache, proactive warmer, StorageClient reads, pod-notifications invalidation, app-shell precache, WebID-scoped storage, logout purge, status surface, React offline hooks, or durable compound intent journals.
---
<!-- AUTHORED-BY Codex GPT-5 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- // AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# Work with `@jeswr/solid-offline`

Preserve the central invariant: cached pod data is never authoritative. Serve cached bytes quickly, mark offline hits stale, and revalidate online entries against the pod.

## Page-client workflow

```ts
import { createOfflineClient } from "@jeswr/solid-offline";
import { createPodClient } from "@jeswr/storage-client";

const { storage } = await createPodClient({ storage: storageRoot, fetch: session.fetch });
const offline = createOfflineClient({
  storage,
  webId,
  fetch: session.fetch,
  warm: { seeds: "auto" },
  notifications: true,
  appShell: { precache: shellUrls, fallback: "/index.html", version: buildSha },
  workerUrl: "/solid-offline-worker.js",
});

await offline.register();
// Mandatory when this identity signs out:
await offline.logout();
```

Import `@jeswr/solid-offline/worker` from an origin-served service-worker entry. Import React-only helpers from `@jeswr/solid-offline/react`; React is an optional peer and must not leak into the core entry point.

## Native page adapter

`createPageCache({ webId, storageRoot, fetch, usable, onEvent? })` wraps the bounded
session fetch without a worker. Use it only for native targets; keep the web worker.
It uses `handleFetch` with `strategy: 'network-first'`, the shared IndexedDB body and
metadata stores, `handleNotification`, `resyncSweep` and `purgeForWebId`. Do not fork
those decisions in apps. The default worker delivery remains SWR for compatibility.

Create/start only after commit. `usable()` must include the live account and session
version, not just rendered state. Check around every await and never fallback from
session errors, aborts, HTTP failures or explicit freshness to cached success.
The one exception is `savedOnly()`, for a session opened without a network: reads are answered
from the device (HEADs and `no-store` reads included) and every change is refused unsent. It
ends for good when the network is first seen. Before the first write after that, the access
documents that were answered from the device are asked for again: apps remember access checks, and
an outdated one must not let a write through. If one changed, `onOutdated` fires and the cache
refuses writes: replace the session and its `fetch`. Call `start()` when `savedOnly()` ends.
A cache that replaces another within one session takes it as `after`. `retire()` when the app
closes: requests still finish, and later ones still work.
`start()` owns root and bounded hot-resource subscriptions; invoke again on reconnect
if setup failed. `notify(frame)`/`resync()` also accept externally owned notifications.
Relay `updated` events to session subscribers. `close()` fences permanently and retains
reads; `logout()` fences immediately then purges both bodies and metadata, preserving
outbox writes. On switches and all logout paths, call/await this purge; coordinate
replacement adapters with pending cleanup. Surface blocked/error purge outcomes.

Commit response bytes and metadata atomically after the live session/resource fence.
Notification revisions affect only the resource, membership targets and evicted cursor
pages; matching-ETag no-ops do not fence reads. Network-first/forced read completion uses
`revalidated` for initial fills, unchanged representations and repeated uncacheable reads.
Emit `updated` for a changed cached representation or eviction, and for real notifications,
so an `updated` subscriber can reread without feeding back into another invalidation.

Bound each persisted body to 25 MiB using declared size and a bounded reader; leave
the caller stream available on overflow. Never await cancellation of its tee branch.
Store bodies beside metadata in the same IndexedDB database for worker and page.
Namespaces include full WebIDs to prevent hash collisions. Never persist Requests,
credential-valued Vary keys or sensitive response headers. Purge legacy hash-only
stores too; never serve their abandoned bytes. The new namespace starts empty.

## Security and correctness rules

- Keep the service worker credential-free. Authenticated warming happens in the page through the injected StorageClient. The optional page fetch is used by pod-notifications.
- Scope Cache API and IndexedDB state by WebID. Anonymous and authenticated identities must never share a cache namespace.
- Purge both read-cache stores on logout. Preserve the separate write outbox; only its explicit `purge()` discards unsent changes. A failure in one purge path must not prevent attempting the other.
- Never cache auth, token, OIDC, notification-subscription, WebSocket-upgrade, opaque, `private`, or `no-store` responses.
- Cache response bytes only for GET. Treat HEAD as a network passthrough that may confirm existing
  metadata freshness when its ETag matches; never pass a HEAD request to `Cache.put()` and never let
  it replace a cached GET body, or evict one unless the server answered it with 403, 404 or 410. Keep the bounded negative-cache behavior for 403/404 GETs.
- Respect `Vary`; normalize supported RDF reads to the canonical accept value without collapsing genuinely different variants.
- On an online hit, serve immediately and conditionally revalidate. A `304` refreshes metadata; a changed `200` replaces bytes and broadcasts an update.
- Tag readable in-scope pod GET responses with `X-Solid-Offline-Cache`, exported as
  `CACHE_PROVENANCE_HEADER`. `cacheProvenance(response)` returns `'hit' | 'miss' | 'stale' | null`
  without reading the body. Network bytes are `miss`, even when HTTP policy prevents storage;
  synchronous 304-confirmed bytes and negative entries within their bounded TTL are `hit`.
  Offline positive-cache reads and immediate SWR bytes are `stale`, including when background
  validation fails, is skipped, or later succeeds. Keep the legacy offline `X-Offline` marker.
  Decorate cloned responses only, never cached entries. Leave out-of-scope requests, HEAD,
  app-shell responses, and opaque/opaque-redirect or status-zero responses unchanged.
- Treat notification `state`/ETag equality as a fast no-op, not a universal correctness assumption. Reconcile after disconnects.
- Bound warming by resource count, bytes, depth, and concurrency. Acknowledge the worker budget session before intercepted StorageClient reads, retain HEAD size evidence, and validate streams before Cache.put; never retry guarded failures outside the budget. Prune unreadable subtrees and avoid eager caching of large binary bodies.
- Keep app-shell caches versioned and separate from pod-data caches. Cache only explicitly declared public shell URLs.
- `vitest.config.ts` requires 100% statement, branch, function and line coverage for `src/`
  (`worker.ts`, `index.ts` and `types.ts` excluded). Cover new branches with real tests; delete
  provably unreachable defensive code instead of ignoring it. A `v8 ignore` is allowed only where
  removal would weaken a guard, with a one-line reason (two exist: n3's writer error callback and
  the React hook's window guard).

## Status and React integration

Use `offline.status` or `createStatusSurface()` as a stable `subscribe`/`getSnapshot` store. `useOfflineStatus` and `useOfflineResource` should remain thin `useSyncExternalStore` adapters; caching policy stays in the shared engine, with worker and page drivers.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
The worker broadcasts `OfflineEvent` messages containing only URL, event, and an opaque
random `attemptId` shared by an attempt's start and terminal messages: `revalidating` starts an attempt;
exactly one of `updated` (replacement/purge), `revalidated` (confirmed 304 or matching sweep HEAD), or
`revalidate-failed` (network/offline/storage/non-authoritative response) terminates it.
Keep `UpdatedEvent` source-compatible; do not put ETags, bytes, headers, credentials, or
errors on the channel. Direct delete purges use the same balanced lifecycle without
fetching; purge errors terminate with `revalidate-failed`.

Track URLs with the surface's mark methods. For tracked URLs, start → `pending`,
confirmed 304 → `fresh`, replacement/purge → `updated`, and failure → the prior state.
Parallel observed attempts remain pending until all settle. Correlate completions by ID,
so a missed start before subscription cannot settle newer work (including lazy `offline.status`).
Keep legacy ID-less messages source-compatible with separate URL-based counting; that
older protocol cannot guarantee correct accounting across missed starts.
Keep settled freshness separate from
active-attempt counts: manual marks update the settled state while pending, and failures
retain that state. An unread `updated` survives 304 confirmations until a consumer mark
acknowledges its read. Offline cache hits and no-op/skipped
validations emit no lifecycle events. An unsolicited 304 on an unconditional listing
refresh is a failed confirmation. `markPending` remains supported. `useOfflineStatus`
returns `UseOfflineStatusResult`, which adds `syncing: boolean` (`pending > 0`) to the
snapshot. `useOfflineResource` continues to reload only on `updated` events.

Test decision logic with fake storage clients/transports, Cache API, subscriptions, and real fake IndexedDB seams. A change to worker lifecycle wiring also needs browser-level verification because unit tests do not exercise real service-worker install/activate/fetch events.

Run the package and full workspace gates. For an intentional public API change, rebuild and update the API report before the final gate.

## Storage and subscription plumbing (T-062)

- `WarmDeps.storage` is a StorageClient; use `head`/`read`/`list`, never parse container listings locally. Reserve a shared resource slot before each listing page; preserve the cursor loop guard and 10,000-page ceiling of `listAll`.
- Keep backend-reported container kinds (LWS identifiers may be slashless) and listing size hints.
- All derived/explicit seeds must pass `isWithinStorage`; an external WebID needs explicit seeds or an already-fetched profile.
- `notificationsClient` optionally injects the shared pod-notifications client. Forward normalized changes, including Move and membership parents. Wire `resync` to the ETag sweep.
- Strip both clients and fetch before structured cloning worker config; pass only the storage root and cloneable backend identity. LWS identity comes from authenticated page-side HEAD evidence (or explicit `storageBackend`), so public child reads do not require credential-free root discovery. Keep the worker credential-free.
- Preserve HTTP Cache-Control/Vary/type evidence at the worker transport boundary. Without original policy, evict changed bytes conservatively. Never synthesize cacheability from ReadResult alone.
- A sweep HEAD-confirms equal validators; changed or missing validators trigger reads. HEAD never replaces cached GET bytes. One failed observation must not stop the sweep.
- The duplicated notification discovery, socket, frame-parser and backoff exports are removed. Backoff belongs to pod-notifications; `maxChannels` caps distinct topics and `pollIntervalMs` controls its polling fallback.

## Durable writes and RDF merge

Import `createOutbox`, `withOutbox` and the `Outbox`, `OutboxItem`, `ConflictRecord`,
`QueueingStorageClient` types from `@jeswr/solid-offline/outbox`. Construct one outbox per
active WebID, optionally injecting `idb` and `now`. An application that must not share the
default queue passes `namespace` (`/^[a-z][a-z0-9.-]{0,63}$/`, else `TypeError` before storage
opens): it gets its own database, BroadcastChannel and replay lock for that WebID, and its
replay/retry/purge never touch other queues' records. Await `outbox.ready` before reading the
initial synchronous `pending()` and `conflicts()` snapshots. Queue bodies live only in the
separate IndexedDB queue; `localBody(conflictId)` (or item ID) asynchronously returns a copy.

- Decorate the authenticated StorageClient with `withOutbox(storage, outbox)`. Only `write`,
  `writeRdf`, `create`, and `delete` accept `offline: 'queue'`; patch/move remain unqueueable.
  Without opt-in preserve the original arguments, errors and body identity after checking trusted
  guard requirements. Buffer opted-in
  streams before attempting a request. Queue only offline/network failures, never HTTP errors
  or cancelled requests. Queued writes/creates return `queued: true`; delete returns void.
- Application policy uses `guard: OutboxGuard` (`{ tag, assertions?: JsonValue }`) on enqueue
  or the decorated write/writeRdf/create/delete options (`QueueOption`). Tags match
  `/^[a-z][a-z0-9.-]{0,63}$/`; assertions are plain JSON, at most 16 KiB serialized UTF-8,
  depth 32 (assertion root at zero), and 2,000 visited values. Enforce depth, value-count and
  running byte budgets during copying, including keys, strings, JSON escaping and punctuation,
  before full serialization; stop copying as soon as any budget is exceeded. Key enumeration
  of a same-origin caller's own object is not bounded by these budgets. Check array length
  against the remaining node budget before enumeration; reject hidden/symbol properties.
  Reject lossy values, accessors, sparse arrays, class instances and cycles before enqueue/online
  delivery. Snapshot assertions before asynchronous work and serialize the validated copy once
  at enqueue into a canonical JSON string for IndexedDB. On every hydration, read only the stored
  envelope's `tag` and `assertions` by name (never enumerate its keys), reject a tag longer than
  64 characters before the pattern runs (defence in depth; the anchored pattern already stops by
  the 65th character), and check the stored assertion string's UTF-8 byte
  length (at most 16 KiB) before `JSON.parse`, then revalidate the parsed value
  with the same depth, value-count and byte budgets. Fail closed on legacy object-valued
  assertions, since no guarded records have shipped. Invalid records become failed and cannot
  be delivered by retry or resolution.
- Register trusted scope separately: `registerGuardPolicy(tag, matches: GuardPolicy)` receives
  only `{ op, url, container? }`, returns idempotent cleanup, rejects duplicate/invalid tags,
  and expires on close. Reinstall policies before replay in every session. Matching policies
  require their own guard tag; a throwing matcher counts as a match. Check on hydration and
  immediately before every replay/retry, online attempt and mine/both delivery, including
  transformed resolution requests and policies registered during async preparation. A missing
  or different tag leaves replay waiting with `blocked: 'guard-required'`, holds same-URL
  followers and permits other URLs; online and mine/both reject before delivery. `withOutbox`
  also checks ordinary calls without guard/queue opt-in. Derive the canonical description
  from the actual dispatch arguments, including StorageClient's root alias normalization;
  named Solid creates use the encoded child URL and kind. LWS creates, unnamed ordinary creates
  and advertised trash-command creates describe the container. Never apply Solid child-name
  validation to LWS hints (which can contain `/`); StorageClient validates those hints.
  Snapshot create options before async work. Persist the description and compare it to a
  recomputation on hydration and before replay/retry and mine/both; mismatches fail before
  any storage call. Build conflict copies through that same description function. Delegates
  receive canonical URLs and effective names/options. Bind `withOutbox(storage, outbox)` before
  direct LWS enqueue; detached enqueues use Solid naming. Legacy records acquire their binding
  when a client is attached and still undergo recomputed policy checks. The description checks
  consistency, not authenticity against coordinated IndexedDB edits; trusted policies and
  delegate assertion checks provide authorization. Preserve legacy delivery
  under no matching policy. Policies are never stored alongside records or assertions.
  The shell exposes `registerGuardPolicy(tag, matches)` alongside `registerReplayDelegate`,
  bound to the active session and available while storage is opening. Export `GuardPolicy`
  through suite-sdk/offline. Delegate checks still establish assertion validity.
- `registerDelegate(tag, ReplayDelegate)` returns an idempotent unregister function; duplicate
  tags throw. Registrations are instance/session-local, cleared by close, and never persisted.
  All guarded deliveries, including online attempts and retry/mine/both, go through the delegate;
  never fall back to raw storage. A missing delegate leaves replay waiting with
  `blocked: 'no-delegate'`, holds later same-URL operations and lets other URLs proceed without
  delivery progress. Register later and replay explicitly. Online delivery and mine/both reject
  missing delegates; theirs can drop without one. Guard-only calls enforce policy without queuing.
- `GuardedDelivery` is a defensive snapshot with actual operation/URL, optional container/name,
  content type/validator/create/delete options, `keepalive`, bytes (`Uint8Array | null`) and private assertions.
  Persist keepalive for guarded write/writeRdf/create/delete and preserve it through online,
  replay and resolution snapshots. QueueOption adds keepalive for guarded delete transports;
  the underlying StorageClient delete has no keepalive option.
  Its purpose is `replay`, `resolve-mine`, or `resolve-both`; conflict resolution passes the fresh
  ETag or generated create-only copy name. Delegate context is `{ storage, signal }`, using the
  underlying client and a signal cancelled on close. Use that raw client to avoid recursive
  delivery. Delegate replay failures follow storage classification; failed resolution retains
  its conflict. `pending()` exposes only a defensive read-only `guard.tag`, never assertions,
  and omits an invalid stored tag. `pending()` and `conflicts()` copy the documented
  `OutboxItem` and `ConflictRecord` fields by name and type, never enumerating (or exposing other
  keys of) a stored record, and omit an optional value of an unexpected type rather than return
  it. Hydration (and every send) fails an item whose required field (`id`, `op`, `url`,
  `status`, finite non-negative `size`/`createdAt`) is invalid, with `invalid stored item`; an
  unknown status becomes `failed` and stays listed, and any other such item is withheld from
  `pending()`. `resolve(id, 'mine' | 'both')` refuses such an item (`'theirs'` discards it). A
  conflict with any invalid field, or whose item is invalid, is withheld from `conflicts()`.
- Withheld records are quarantined: `quarantinedRecords(outbox)` lists
  `{ id: 'invalid:<key>', itemId?, conflict, invalid: true }` with nothing else from the record
  body; envelopes whose `item` is missing or not an object are set aside unread and unmutated, so
  hydration and valid writes continue. `retry()` skips invalid items. `discardQuarantined(outbox,
  id)` deletes one, sending nothing. A quarantined conflict still holds its URL (fail closed) until
  discarded or resolved with `'theirs'`; `'mine'`/`'both'` reject. Never surface quarantined
  bodies or read other fields of a quarantined record.
- Stored `body`, `ifMatch`, `keepalive`, `createOptions` and `deleteOptions` are copied field by
  field and type-checked before dispatch; unknown option keys are dropped and a wrong type fails
  the item (`invalid stored request options`). `createOptions.exactUrl` is the bound destination
  of an exact create; keep-both copies drop it and create by name. Hydration rebinds older
  container-bound exact creates only for a canonical direct child of the stored container with
  the matching kind. Replay checks the destination policy against the persisted child URL.
- Queued RDF keeps the requested Turtle or expanded, context-free JSON-LD format; named
  graphs require JSON-LD. Rebuild validated RDF/JS fields before N3 Writer; never trust private
  IDs, unsafe IRIs, language tags or prefix mappings. Omit queued Turtle prefixes. Generated create names stay stable for replay. Use named StorageClient
  creates for conflict copies so Solid sends `If-None-Match: *`; never unconditional overwrites.
- Replay one item at a time in creation order with FIFO ties and recorded validators. Network
  failure or a passed deadline (`sendTimeout`, default 60 s plus 1 s per 32 KB) returns the item to
  waiting and stops. A 412 persists a conflict and holds the same
  URL while other URLs proceed. Other failures become failed items with readable errors.
  `retry(id?)` uses the decorated client or latest replay client. Per-item progress is only
  `(0, size)` and successful `(size, size)`; streaming progress is deferred.
- Only sending and conflict resolution take the queue lock. Never make `enqueue` or `discard` wait
  for it: a hung request would then keep a person's change from being stored.
- To delete an emptied queue's database, hold the queue lock and then `outboxStoreLock(name)`, and
  look inside again under both. The queue lock alone does not keep `enqueue` out.
- An unanswered send is ambiguous. Its repeat may meet its own effect as a 412, so the outbox
  compares the stored bytes and media type before recording a conflict, for unguarded items only;
  delegates check their own outcome. Never resend an unguarded create whose name the server picks
  after an unclear result: it is failed until `retry(id)`. Two queued changes keep their own validators: do not chain ETags.
- Pass `automaticRetry: true` when the application does not schedule its own passes: 408, 429 and
  5xx (except 501/507) then stay waiting and a timer resends after Retry-After or a backoff. Show a waiting
  item's `error`; after a day of refusals it is failed. Without the option they are failed at once,
  until `retry(id)`.
- A delegate's `ctx.storage` ends with `ctx.signal`. Pass `ctx.signal` to every other request the
  delegate makes: the queue moves on at the deadline, and a request that survives it could still
  write a change that was discarded or sent again.
- `enqueue` accepts `initialStatus: 'waiting' | 'failed'` (default waiting; other values throw
  `TypeError` before storing). A failed intent is skipped by replay until `retry(id)`.
  `discard(id)` takes an item ID (a conflict ID matches nothing) and deletes the intent in any
  status, clearing a conflict from `conflicts()`. It skips the replay lock, so an in-flight
  replay, retry or mine/both request elsewhere may still complete; status saves skip records
  that no longer exist, so a late failure never resurrects it and a late success is a no-op.
- `resolve(id, 'mine')` must freshly HEAD and use its ETag (never wildcard when absent).
  `theirs` drops local state; `both` creates binary `-conflict-<ms>` or RDF ` (copy)` siblings
  before the extension. Failed resolution retains local bytes. Keep-both rejects deletes.
  After resolution, explicitly replay to resume the items held behind the conflict.
- Pass `{ storage, webId, outbox }` to `createOfflineClient` for replay after register and on
  window online. Strip the page-only outbox before posting worker configuration. Enforce an
  exact WebID match, abort replay on close/logout and remove online listeners. Logout keeps
  unsent writes; `outbox.purge()` is explicit. `outbox.close()` releases listeners/delegates and
  aborts guarded requests while retaining persisted changes.
- Broadcast only change/conflict indicators on the WebID-specific channel, then refresh from
  IndexedDB. Browser Web Locks serialize tabs; same-realm locking is the fallback. Do not claim
  exactly-once delivery or cross-tab serialization on browsers lacking Web Locks.

Import `mergeRdf` from `@jeswr/solid-offline/merge`: pure quad-set merge
`(remote − (base − local)) ∪ (local − base)`. Compare terms with `.equals`, preserve original
terms, deduplicate inputs, accept DatasetCore/iterables. Blank nodes compare by label; callers
must skolemise for stable identity across independently labelled inputs. Semantic conflicts
(e.g. functional properties) need domain policy and are outside this helper.

Test outbox behavior over fake-indexeddb and fake StorageClients with no network. Pin replay
ordering, durable failures/conflicts, resolution validators and create-only copy headers,
progress, per-WebID isolation, cross-tab refresh, opt-in behavior and logout races. Update the
API report after rebuilding both new entry points.

## Durable compound intent journals

Use `DurableJournal`, `browserIntentStorage`, `withJournalLock` and `IntentStorage` from
`@jeswr/solid-offline/journal` for application-owned multi-document recovery. Keep domain
codecs, pod-scope checks, conditional writes, replay and compensation in the application.
The journal entry has no React, worker or authenticated transport dependency.

- Supply an unambiguous prefix containing the encoded active account and normalized pod or
  collection URL. Decode and validate the version and both identities inside each record too.
  IDs form per-operation keys; `startedAt` determines replay order. Revive only known date fields.
- Checkpoint with `put` before each pod write. `put` returns true for durable persistence and
  false for memory fallback. Remove records only after confirmed completion or compensation.
  Never persist credentials. Read-cache logout cleanup does not retire compound intents.
- Preserve shared fallback state across provider remounts. Synchronize observed deletions,
  including null reads and deletions learned after a quota failure. Do not reload a stale
  persistent checkpoint over dirty memory or discard a never-persisted record merely because
  storage lacks it. Corrupt observed records must fail decoding rather than revive older data.
- Storage failure warns once per prefix. Unreadable storage leaves only the last observed
  snapshot; reload durability is unavailable. Inject a lazy `() => IntentStorage` for tests.
- Wrap foreground and recovery work in `journal.lock`. `withJournalLock(key, work)` also
  coordinates a legacy handoff across pod namespaces. Copy all valid records durably before
  removing the old source; stop migration/replay if put returns false. Use stable imported IDs
  and retain newer checkpoints on retry. Preserve unrelated pods and reject mixed-scope records.
- Test external deletion followed by storage failure, partial observations, quota failures,
  dirty checkpoints, corrupt records, remounts and concurrency. The journal file must retain
  100% statement, branch, function and line coverage. Rebuild and regenerate the API report.
