<!-- AUTHORED-BY Codex GPT-5 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- // AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# @jeswr/solid-offline

An offline-first service-worker layer for Solid apps with stale-while-revalidate caching, bounded
warming, notification invalidation, and optional React hooks.

> Experimental. Cached pod data is never authoritative and must be revalidated against the pod.

## Install

```sh
npm install github:jeswr/solid-offline#main
```

Requires Node.js 22 or newer for package tooling. Install `react` separately only when using the
`@jeswr/solid-offline/react` entry.

## Minimal usage

```ts
import { createOfflineClient } from '@jeswr/solid-offline';
import { createPodClient } from '@jeswr/storage-client';

declare const authenticatedFetch: typeof fetch; // Supplied by your Solid session.

const { storage } = await createPodClient({
  storage: 'https://alice.example/',
  fetch: authenticatedFetch,
});
const offline = createOfflineClient({
  storage,
  webId: 'https://alice.example/profile/card#me',
  fetch: authenticatedFetch,
  warm: { seeds: 'auto' },
  notifications: true,
  workerUrl: '/solid-offline-worker.js',
});

await offline.register();

// Mandatory when this identity signs out.
await offline.logout();
```

Put the following in a separate worker source file and configure your build to emit it as
`/solid-offline-worker.js` on the same origin and scope as the app:

```js
import '@jeswr/solid-offline/worker';
```

## Key API

- Page client: `createOfflineClient`, `createStatusSurface`, `createWarmController`, `warm`.
- Invalidation and reconciliation: `handleNotification`, `resyncSweep`.
- Identity cleanup: `purgeForWebId`; `offline.logout()` purges both Cache API and IndexedDB data.
- Durable writes: `createOutbox`, `withOutbox`, `Outbox`, `OutboxItem`, `ConflictRecord`, and
  `QueueingStorageClient` from `@jeswr/solid-offline/outbox`.
- Intent journals: `DurableJournal`, `browserIntentStorage`, `withJournalLock` and
  `IntentStorage` from `@jeswr/solid-offline/journal`.
- RDF merge: `mergeRdf` from `@jeswr/solid-offline/merge`.
- Worker entry: `@jeswr/solid-offline/worker`.
- React entry: `useOfflineStatus` and `useOfflineResource` from `@jeswr/solid-offline/react`.

The service worker stores no credentials. Authenticated warming happens in the page through the
transport already injected into `storage`, and cache state is scoped by WebID.

Warming uses `storage.head`, `read`, and paginated `listAll`; explicit `warm.seeds` are
combined with profile/type-index seeds inside the storage boundary. For a WebID outside
that boundary, supply explicit seeds (or a pre-fetched profile to the low-level warmer).
Large binary members remain lazy. Pod bodies and metadata now share the account-scoped IndexedDB database; the Cache API remains for public app-shell assets.

Notifications use `@jeswr/pod-notifications` for transport selection, polling, scope checks,
and reconnect. Pass an existing `notificationsClient` to share the app's client; otherwise
one is created from `storage` and the authenticated `fetch`. Changes invalidate resources
and membership listings; `resync` performs fresh HEAD observations and conditionally reads
changed entries. Backoff is owned by pod-notifications; the old socket/discovery helpers and
backoff config fields are removed. The worker receives `storageRoot` and cloneable backend
identity, never either client or the authenticated fetch. It uses page-side backend evidence
or discovers its own credential-free StorageClient when that evidence is absent.

HTTP cache policy remains authoritative: invalidation retains original response headers at
the worker transport boundary. A low-level injected storage without that HTTP evidence
conservatively evicts changed bytes instead of inventing cacheable responses.
Delete notifications invalidate every variant even when the last ETag matches.
A 410 response during revalidation removes cached data. Only 403 and 404 responses
are eligible for the bounded negative cache. Changing the URL passed to
`useOfflineResource` clears the previous URL's data and errors immediately.

## Native page cache (MOB-P3e)

```ts
import { createPageCache } from '@jeswr/solid-offline';

const offline = createPageCache({
  webId: account.webId,
  storageRoot: account.storageUrl,
  fetch: authenticatedFetch,
  usable: () => isCurrentLiveAccount(account),
  onEvent: event => { /* Re-read views on event.event === 'updated'. */ },
});
await offline.start(); // Optional built-in pod-notifications subscriptions.
const response = await offline.fetch(resourceUrl);
// On logout or account switch, fence immediately and await shared cleanup:
const purge = await offline.logout();
if (purge.dbBlocked || purge.errors.length) { /* Surface incomplete cleanup. */ }
```

This driver needs IndexedDB and no service worker or Cache API. It uses the worker's
`handleFetch`, cache policy, canonical keys, metadata builder, notification handler,
ETag sweep and `purgeForWebId`; it does not implement a second cache policy.
Native reads are network-first with conditional ETag validation. The existing worker
keeps its default stale-while-revalidate delivery mode over the same engine and store.
Both drivers commit response bytes and their metadata in one IndexedDB transaction.
The page adapter checks the live session and resource revision after buffering and before
that transaction. Notifications fence their resource and membership targets, including cached
cursor pages; unrelated resources and matching-ETag no-ops leave pending reads valid.
Offline or a transport TypeError may return provisional bytes marked
`X-Solid-Offline-Cache: stale` and `X-Offline: stale`. HTTP failures, cancellation,
session errors and explicit freshness requests never become stale successes.
Outside `savedOnly` (below), `no-store` bypasses reads and writes even offline and HEAD is
a network passthrough;
mutations, ranges, auth endpoints and requests outside the storage boundary bypass caching.
Redirected, opaque, credential-varying, private and no-store responses are not stored.
Neither request credentials nor sensitive response headers are persisted.

A change notice that arrives while a resource is being read makes that read start again, up to
three times; a resource that keeps changing is then read past the cache. A read never fails
because something changed.

### Opening without a network

An app cannot open on ordinary reads alone: it also asks who can open a folder, whether a
file exists and where the storage's settings are, with HEAD, OPTIONS and `no-store` reads that the
shared cache never keeps. Given `savedOnly`, the page cache keeps the last answer to each of those too (GET, HEAD
and OPTIONS within the storage, `private` answers, and `/.well-known/solid`), in the same per-account
database, so `logout()` removes them. Answers the server marks `no-store` are never kept, and a
403, 404 or 410 (to any read of it) or a `Delete` notice drops what was read before it, in the
shared cache as well. Answers count in the order their requests were sent, so a slow one cannot
undo a refusal. `start()` drops reads older than 90 days, and the oldest beyond 100 MiB.

They are handed out only while the optional `savedOnly()` holds. Then every GET, HEAD and OPTIONS is
answered from the device, the newest copy first, whatever freshness it asks for, and marked
`stale`; every other method is refused with a `TypeError`, as a lost connection would, before
anything is sent (except that a create with `If-None-Match: *` of something known to exist gets the
412 the server would give); and a read that was never made here goes to the network. Pass a
function that holds for a session opened without a network, until the network is first seen, and
never again for that cache.

Apps remember for some minutes that a folder is private. Learnt from a saved answer, that must not
let a later change through unchecked. So when `savedOnly()` has ended, on `start()` and at the
latest before the first change, the cache asks again for every access document that it answered from
the device, and for what the server said others may do (`WAC-Allow` on a HEAD). If they are the
same, the session goes on and nothing on screen is lost. If one differs, no change is sent any more
and `onOutdated()` is called: start a new session, with a new `fetch`.

When the page replaces the cache of a session that goes on, pass the earlier one as `after`: what it
handed out is compared too.

`retire(graceMs, rested)` is for an app that closes while it may still be saving: subscriptions and
events end at once. Requests go on, however long they take. After `graceMs` without one the cache
lets go of its database and calls `rested`; a request after that ("Try again") opens it again.

What is kept about a changed resource, the shared cache's copy after this account's own change
included, is read back about two seconds after the last change, or on the next `start()`. Until then
the phone still has what was there before the change.

`usable()` is mandatory: pass the session's live account/generation fence, including
changes React has not committed. It is checked around network and disk awaits and before
delivery. `close()` permanently fences this adapter and releases subscriptions/DB handles,
but retains its reads for reopening by the same identity. `logout()` fences synchronously,
then deletes the same database (bodies and metadata) as the worker; it retains the outbox.
The database namespace includes the full encoded WebID, so 32-bit hash collisions cannot
cross accounts. Old hash-only databases and Cache API copies are also purged on logout.
Old stores are not migrated or served; the first online read populates the new namespace.

`start()` watches the root plus up to 49 read resources using pod-notifications; resource
subscriptions cover edits that Solid container subscriptions cannot observe. Access rules and
descriptions (`.acl`, `.acr`, `.meta`) are not watched. The root's subscription reconciles every
kept read after a gap (resync), and those not confirmed in the last ten minutes on setup and
first-live; a resource's own reconciles that resource. The
storage's services are found once per 30 seconds and shared by all of them. Call it again on reconnect if initial setup failed/offline.
You may instead feed normalized changes through `notify(frame)` and call `resync()` yourself.
`indexedDB`, `isOnline`, `now` and `notificationsClient` are injectable test seams. Individual bodies are limited to 25 MiB (declared and streamed); larger reads stay
network-only. Cache storage failure preserves an available network answer; offline disk failures fail closed.
Actual WebView persistence and service-worker lifecycle still require device/browser checks.

## Response cache provenance

For readable pod GET responses inside the configured storage root, the worker sets
`X-Solid-Offline-Cache` (`CACHE_PROVENANCE_HEADER`):

| Value | Meaning |
| --- | --- |
| `miss` | Network bytes, stored when HTTP cache policy permits. Includes readable `no-store`/`private` responses and network fallbacks. |
| `hit` | Cached bytes confirmed by a synchronous conditional 304, or a cached 403/404 still within its bounded negative TTL (including offline). |
| `stale` | Provisional cached bytes served offline or immediately while background revalidation is pending, skipped, or fails. |

An immediate SWR response stays `stale` even if its background revalidation later succeeds;
its header describes the bytes at serving time. Ordinary offline positive-cache reads remain
`stale`. The legacy `X-Offline: stale` marker is retained on those offline reads.
Headers are added to cloned responses; stored entries are never tagged or mutated.
Out-of-scope requests, HEAD, and app-shell responses are unchanged. Opaque/opaque-redirect
and status-zero responses pass through unchanged because browsers hide their headers.

```ts
import { cacheProvenance, CACHE_PROVENANCE_HEADER } from '@jeswr/solid-offline';

const provenance = cacheProvenance(response); // 'hit' | 'miss' | 'stale' | null
const fromCache = provenance === 'hit' || provenance === 'stale';
const stale = provenance === 'stale';
// null means the response has no recognized marker; the body remains unread.
```

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

## Compound intent journals

`@jeswr/solid-offline/journal` provides synchronous per-operation JSON persistence for
application-owned multi-document workflows. It is separate from the write outbox: the app
owns replay, compensation, validators and pod writes. Calendar and Contacts use this entry.
It has no React, service-worker, RDF or authenticated transport dependency.

```ts
import { DurableJournal } from '@jeswr/solid-offline/journal';

type Intent = { id: string; startedAt: string; webId: string; pod: string; step: string };
declare const webId: string;
declare const pod: string;
declare const decode: (value: unknown) => Intent; // Validate account, pod, version and domain fields.
declare const warn: (message: string) => void;
const prefix = `example:intent:${encodeURIComponent(webId)}:${encodeURIComponent(pod)}:`;
const journal = new DurableJournal<Intent>(
  prefix, decode, warn, 'Recovery cannot survive a reload. Keep this tab open.',
);
await journal.lock(async () => {
  const intent: Intent = { id: crypto.randomUUID(), startedAt: new Date().toISOString(), webId, pod, step: 'prepared' };
  journal.put(intent); // Checkpoint before the first pod write.
  // Apply and checkpoint domain steps, then remove only after completion or compensation.
});
```

`list()` decodes records in `startedAt` order and rejects corrupt JSON or mismatched IDs.
The caller supplies version/account/pod validation and date revival; generic storage never
interprets domain payloads. One key (`prefix + id`) stores each record. Inject a lazy
`() => IntentStorage` as the fifth constructor argument for tests or another storage seam;
the default `browserIntentStorage` acquires `localStorage` lazily. Persist no credentials.

`put(intent)` returns `true` only when the checkpoint reached persistent storage, and
`false` for memory-only fallback. `remove(intent)` removes its record. Successful observations
refresh memory, including deletions by other tabs and keys disappearing during a read.
Storage failures warn once per namespace and share fallback state across remounts. Readable
storage can still evict a previously persisted record in fallback mode; its stale checkpoint
cannot overwrite dirty memory, and never-persisted records remain available. If storage is
unreadable, only the last observed snapshot is available. Fallback cannot survive a reload.

`lock(work)` serializes cooperating tabs with Web Locks and instances in the same realm
without them. `withJournalLock(key, work)` supplies the same coordination for handoffs spanning
namespaces, such as migrating an old account-wide envelope to per-pod journals. Copy every
checkpoint durably before removing its source; if `put()` returns false, retain the source
and stop the handoff before replay. Stable operation IDs let retries retain newer checkpoints.
No helper promises exactly-once delivery or cross-tab serialization without Web Locks.

## Write outbox

```ts
import { createOutbox, withOutbox } from '@jeswr/solid-offline/outbox';

const webId = 'https://alice.example/profile/card#me';
const outbox = createOutbox({ webId });
await outbox.ready; // Hydrate the synchronous pending()/conflicts() snapshots.
const queuedStorage = withOutbox(storage, outbox);
const offline = createOfflineClient({ storage, webId, outbox });
await offline.register(); // Replay now, then on window online events.

await queuedStorage.write(documentUrl, bytes, {
  contentType: 'text/turtle',
  ifMatch: documentEtag,
  offline: 'queue',
});
const unsubscribe = outbox.on('change', () => renderQueue(outbox.pending()));
// Later: unsubscribe(); offline.close(); outbox.close();
```

`write`, `writeRdf`, `create`, and `delete` queue only with `offline: 'queue'`, when the
browser reports offline or the operation fails with a network error. Other failures still
throw. A queued write/create returns `{ url, etag: null, created: false, queued: true }`;
`delete` continues to return void. Calls without `offline` or `guard` pass through to storage
when no registered guard policy requires a guard.
`patch` and `move` remain unqueueable in v1. Bodies, including streams, are captured before
an opted-in attempt, so a failed upload cannot consume the only local copy. This buffers
the complete body in memory. Queued `writeRdf` bodies retain Turtle or expanded, context-free JSON-LD as requested.
Named graphs require JSON-LD. Serialization validates RDF/JS term fields and does not trust
private N3 IDs; prefixes are omitted from queued Turtle because they affect only presentation.
Creates without a name receive a stable `offline-<uuid>` name. Named Solid creates use
`If-None-Match: *`; LWS retains its server-assigned identifier behavior.

`pending()` includes waiting, replaying, failed and conflicted items, ordered by creation time
with FIFO ties. `replay(storage, { onProgress, signal })` sends sequentially with the original
validators. A network failure, or a send that passes its deadline, leaves the current item
waiting and stops the pass; other errors mark it failed with a readable error. A 412 records a conflict and holds all items for that
URL while other URLs continue. `retry(id?)` requeues one or all failed items and replays using
the client supplied by `withOutbox` or the most recent `replay`. Progress is reported per item
in bytes at start `(0, size)` and successful completion `(size, size)`; streaming upload
progress is a later improvement. Deletes have size zero.

Enqueueing, `discard` and `discardQuarantined` never wait for a request. Only sending takes the
queue's lock, so one that never answers cannot keep a new change from being stored. Every send,
opted-in online attempt and conflict resolution has a deadline: 60 s plus 1 s per 32 KB of body, or
`createOutbox({ sendTimeout: (size) => ms })`. A change queued during a pass goes out in that pass,
after earlier changes to its resource. Each keeps its own validator: a second change made against
the same version as the first is refused with 412 and becomes a conflict. The queue cannot tell
whether its author had seen the first one, so it never overwrites it in silence.

A send without an answer (a dropped connection, a deadline, a tab closed mid-send) may have been
applied. If sending it again is refused with 412, the outbox reads the resource: identical bytes
of the same media type mean that the change arrived, and the item is removed instead of becoming a
conflict. A repeated
delete of a missing resource, and a repeated create of a folder that now exists, also count as
done. A server that rewrites RDF still yields a conflict. Guarded items are left to their delegate.
A create whose error carries `committedUrl` did commit and is never sent again. An unguarded create
whose name the server picks (LWS, or no name) cannot be checked, so after any unclear result
(everything except 429) it becomes `failed` with a reason and is sent again only by `retry`. Do not
queue a write with `ifMatch: '*'` that a newer save can overtake: its repeat overwrites that save.

`createOutbox({ webId, automaticRetry: true })` treats 408, 429 and 5xx as temporary, except 501
and 507 (storage full), which time does not mend. The item stays waiting, the pass stops, and a
timer sends again after `Retry-After` (at most 15 minutes) or a backoff from 5 seconds to 5
minutes. The waiting item's `error` holds the reason of its last refusal or passed deadline. After a
day and at least ten such sends the item becomes `failed` with that reason; a lost connection never
counts, so being offline fails nothing. All tabs wait for the retry time; `retry()` does not. The timer also covers network failures
and changes queued while online, stops at `close()`, when the last `replay`'s signal aborts and
while the browser is offline, and uses the client of the last `withOutbox` or `replay`. Items
that were refused least go first, so one refused resource does not hold up the rest, but never ahead
of an earlier change to the same resource or to a folder above or below it. A lost connection keeps
the order as it was. An opted-in online
write joins the queue while an earlier change to its resource waits. Without this option such a
refusal marks the item failed until `retry`, for applications that schedule their own passes.

`enqueue({ ..., initialStatus: 'failed' })` stores an intent that replay skips until an explicit
`retry(id)`, for imports that must keep a failure visible; the default is `'waiting'`, and any
other value throws `TypeError` before anything is stored. `discard(id)` takes an item ID (not a
conflict ID) and deletes that intent in any status, including a conflict, which then leaves
`conflicts()`. It does not wait for the replay lock, so another tab's in-flight replay, retry or
`'mine'`/`'both'` resolution cannot be cancelled: an already-started request may still complete.
A late status update from that request never resurrects the discarded record, and a late
success removes nothing else. A late result for a discarded record raises no `change` or
`conflict` event either: the discard already announced the change.

`discard` is a required member of the `Outbox` interface. Code that implements or hand-mocks
`Outbox` against an older pin must add it when it moves to a pin that has it.

For application policy checks, pass `guard: { tag, assertions? }` to `enqueue` or to the
decorated `write`, `writeRdf`, `create`, and `delete` options alongside `offline: 'queue'`:

```ts
// Trusted application scope, registered independently of the editable queue records.
const stopPolicy = outbox.registerGuardPolicy('app.policy-v1', ({ url, container }) =>
  (container ?? url).startsWith(protectedContainerUrl),
);
const unregister = outbox.registerDelegate('app.policy-v1', async (delivery, { storage, signal }) => {
  await verifyPolicy(delivery.assertions, delivery.url, signal);
  // Dispatch delivery.op using delivery's actual URL, bytes, validators and create/delete options.
  return deliverVerifiedOperation(storage, delivery, signal);
});
await queuedStorage.write(documentUrl, bytes, {
  contentType: 'text/plain', ifMatch: documentEtag, offline: 'queue',
  guard: { tag: 'app.policy-v1', assertions: { policyEtag: capturedPolicyEtag } },
});
// Later: unregister(); stopPolicy();
```

`OutboxGuard` tags match `/^[a-z][a-z0-9.-]{0,63}$/`. Assertions must be plain JSON
(`JsonValue`), at most 16 KiB serialized as UTF-8, depth 32 (assertion root at depth zero),
and 2,000 visited values. Depth, value-count and byte budgets are enforced during copying;
the byte budget counts keys, strings, escaping and punctuation before full serialization.
Enumeration of keys on a same-origin caller's own objects is not bounded by these budgets.
Array lengths are checked against the remaining value budget before enumeration. Undefined,
non-finite numbers, sparse arrays, accessors, class instances and cycles are rejected.
Guards are snapshotted at enqueue, with validated assertions serialized once into a canonical
JSON string for IndexedDB. Hydration reads only the stored envelope's `tag` and
`assertions` fields, without enumerating its keys, and ignores any other stored key.
As defence in depth it rejects a stored tag longer than 64 characters before the tag pattern
runs (the anchored pattern would already stop by the 65th character), and checks
the assertion string's UTF-8 byte length against 16 KiB before `JSON.parse`,
then applies the same depth, value-count and byte validation to the parsed value. Legacy object-valued assertions fail closed; no guarded records have shipped.
Invalid stored guards become failed items and cannot be sent, including through retry.
`pending()` exposes only the read-only `guard.tag`, never assertions, and omits a stored tag
that fails tag validation (that record is already failed). `pending()` and `conflicts()` copy
only the documented `OutboxItem` and `ConflictRecord` fields, by name, so other stored keys are
neither enumerated nor exposed. An optional field whose stored value has an unexpected type
(such as an object `label`) is omitted rather than returned by reference. Required fields
(`id`, `op`, `url`, `status`, and `size`/`createdAt` as finite non-negative numbers) are never
omitted: hydration marks an item with an invalid required field failed (`invalid stored item`),
so replay, retry and `resolve(id, 'mine' | 'both')` never send it (`'theirs'` still discards
it). An unknown `status` becomes `failed` and the item stays
listed; an item with any other invalid required field is withheld from `pending()`. A stored
conflict with any invalid field, or whose item is invalid, is withheld from `conflicts()`.

Withheld records are quarantined, not lost. `quarantinedRecords(outbox)` lists each one as
`{ id, itemId?, conflict, invalid: true }`: `id` is a surrogate (`invalid:<key>`) derived from the
IndexedDB key, `itemId` appears only when the stored item ID has the shape the outbox generates,
and nothing else is read from the record body. A record whose `item` is missing or not an object
is set aside the same way: hydration neither mutates nor deletes it, so `ready` still resolves and
valid queued writes still replay. `retry()` skips items that are invalid by construction.
`discardQuarantined(outbox, id)` deletes one quarantined record and sends nothing. A quarantined
conflict keeps holding later writes to its URL (fail closed) until it is discarded, either that way
or with `resolve(id, 'theirs')`; `'mine'` and `'both'` reject with `invalid stored conflict`.

Stored dispatch fields are copied by name and type before use: `body` (`Uint8Array` or null),
`ifMatch` (string), `keepalive` (boolean), `deleteOptions.recursive` (boolean) and the
`createOptions` fields `exactUrl`, `contentType`, `kind`, `name`, `keepalive` and `links`
(`{ rel, target }` strings). Unknown option keys are dropped; a present field of the wrong type
fails the item with `invalid stored request options` before any storage call. An exact create
(`createOptions.exactUrl`) is described and bound by its `exactUrl`, so policies see the real
destination and a moved stored `exactUrl` fails as `invalid stored request destination`; its
keep-both copy is a named create without the exact target.

`registerGuardPolicy(tag, matches: GuardPolicy)` binds a trusted requirement to operations
described only by `{ op, url, container? }`. On hydration and immediately before delivery,
each matching policy requires its own tag; a throwing matcher counts as a match. Stripped
guards and guards with another tag leave replay waiting with `blocked: 'guard-required'`,
hold later same-URL work and allow other URLs to proceed. Online calls through `withOutbox`
reject before network I/O, even without queue opt-in; `mine`/`both` reject and retain conflicts.
Checks also cover the transformed conflict-copy request. URLs use StorageClient's canonical
destination (including dot segments and the slashless storage-root alias). Named Solid creates
describe the exact encoded child and its kind; LWS creates describe the container because the
server chooses the identifier. LWS names such as `Report 2026/2027` remain hints, validated by
StorageClient. Unnamed ordinary creates and advertised trash-command creates also describe the
container. Bind the backend with `withOutbox(storage, outbox)` before direct LWS enqueues;
enqueues without a client use Solid naming. Policies are
session-local, never persisted, and must be reinstalled for each active session before replay.
The shell session exposes the same `registerGuardPolicy(tag, matches)` lifecycle alongside
`registerReplayDelegate`. No registered matching policy preserves legacy unguarded delivery.
Delegates still verify assertions against trusted application state.

Enqueue snapshots the dispatch options and persists a canonical request description, using the
effective `createOptions.name` and `kind` rather than a preview URL or display name. Hydration
and every replay, retry and mine/both delivery recompute it from the dispatch arguments. A
mismatch fails the item before storage calls, including resolution HEADs. Legacy records acquire
the description when a StorageClient is attached; policies still check their recomputed scope.
This consistency check does not authenticate IndexedDB against coordinated edits of all fields;
trusted session policies and delegate assertion checks remain the authorization boundary.

Every guarded delivery uses the registered `ReplayDelegate`, including online attempts and
conflict resolutions. Its `GuardedDelivery` snapshot contains `op`, `url`, optional `container`,
`name`, `contentType`, `ifMatch`, `keepalive`, `createOptions`, `deleteOptions`, private `assertions`, and a
`Uint8Array | null` body. `purpose` is `replay`, `resolve-mine`, or `resolve-both`. Resolution
supplies the actual overwrite or copy request, with the fresh validator or create-only name.
Delegates receive the underlying StorageClient and an AbortSignal; use that client rather than
the queue decorator to avoid recursive delivery. The signal aborts at the deadline and on `close()`,
and ends every request of that client. Pass it to any other request the delegate makes: the queue
moves on at the deadline, and a request left running could write a change that was since discarded. Body, options and assertions are defensive copies.
Delegate network, precondition and other replay errors follow the usual queue classification.
Failed resolution retains the conflict, as it does for unguarded requests.
`keepalive` survives guarded write/writeRdf/create/delete online attempts, queuing and conflict
resolution. Guarded delete accepts it for delegate transports; the underlying StorageClient
delete API does not itself provide a keepalive option.

Registrations belong to one outbox instance and session. Duplicate tags throw; unregister is
idempotent. Missing delegates leave replay items waiting with `blocked: 'no-delegate'`, hold
later work for the same URL, and allow other URLs to proceed without reporting delivery progress.
Register later and replay explicitly to deliver them. Online guarded attempts refuse a missing
delegate; guarded `mine`/`both` resolutions refuse and retain the conflict. `theirs` needs no
delegate. Guard enforcement also applies when queue opt-in is omitted, without queuing failures.
`close()` clears delegate and policy registrations and aborts guarded requests. Delegates and credentials are never persisted.

`conflicts()` returns metadata; `await localBody(conflictId)` retrieves the local bytes without
putting bodies in snapshots or broadcasts. `resolve(id, 'mine')` HEADs for a current ETag and
conditionally overwrites (or deletes); an absent ETag or a failed request retains the conflict.
`'theirs'` discards the local change. `'both'` creates a sibling: binary `photo-conflict-<ms>.jpg`,
RDF `note (copy).ttl`, preserving the extension. A name collision retains the conflict rather
than replacing an existing copy. Keep-both does not apply to deletions. Resolution removes
only the conflicted item; call `replay(storage)` to resume items held behind it.

The queue and its BroadcastChannel use the full WebID in a separate namespace. Reopen the same
WebID's outbox to recover unsent changes; `await outbox.purge()` explicitly discards them.
`createOutbox({ webId, namespace })` opens an application's own queue for that WebID: its own
database, BroadcastChannel and replay lock, so its `pending()`, `replay`, `retry` and `purge`
never see or change records of the default queue or of another namespace (and a shell sync UI
over the default queue never lists them). Namespaces match `/^[a-z][a-z0-9.-]{0,63}$/`; anything
else throws `TypeError` before storage opens. Omitting it keeps the default queue.
**Logout purges read caches but retains the outbox.** `offline.close()`/`logout()` removes online
listeners and aborts replay; instantiate/register the next client only for its active session.
The configured queue's WebID must match `createOfflineClient`'s WebID. `outbox.close()` releases
its listeners and delegates without purging persisted items. Browser Web Locks serialize sending across tabs
(not enqueueing), and the browser releases the lock of a closed tab. Storing a change takes a second lock,
`outboxStoreLock(databaseName)`, which is never held during a request; code that deletes an emptied
queue's database must hold both, the sending lock first;
without Web Locks, only same-realm instances are serialized. Cross-tab changes refresh snapshots
and emit `change`/`conflict` events without broadcasting bodies, credentials, URLs or ETags.
Network failures after a server commits a mutation remain ambiguous; the queue does not promise
exactly-once delivery, especially for LWS creates.

`mergeRdf(base, local, remote)` accepts RDF/JS datasets or quad iterables and returns a deduplicated
quad array using `(remote − (base − local)) ∪ (local − base)`. It compares all four terms with
`.equals` and preserves the input terms. It does not detect vocabulary-level conflicts such as
two values for a functional property. Blank nodes compare by their supplied labels; skolemise
first if independently parsed documents do not share stable labels.

## Revalidation status

Background SWR reads, forced `Cache-Control: no-cache` reads, notification updates,
container-listing refreshes, and reconnect sweeps broadcast on `solid-offline` (or the
configured channel). Every started attempt emits `{ url, event: 'revalidating', attemptId }`, followed
by exactly one terminal message:

| Event | Meaning | Status for a tracked URL |
| --- | --- | --- |
| `revalidating` | Revalidation started | `pending` |
| `revalidated` | A conditional 304, matching sweep HEAD, or completed authoritative read without a cached representation change | `fresh`, preserving an unread `updated` |
| `updated` | Replacement, deletion, revocation, or a purge completed | `updated`; re-read |
| `revalidate-failed` | Network/offline, storage, or non-authoritative HTTP failure | Retain settled freshness, including manual marks |

Messages contain only `url`, `event`, and an opaque random `attemptId` shared by the start
and its terminal message; no response bytes, headers, credentials, or error details.
`OfflineEvent` includes all messages. `UpdatedEvent` and `offline.onUpdated`
remain available; its optional `etag` field remains type-compatible but is not emitted.
Direct delete purges also emit balanced `revalidating` / `updated` events (or
`revalidate-failed` if the purge fails), without fetching. Offline cache hits,
ETag notification short-circuits, and skipped SWR validations emit no lifecycle events.
An unsolicited 304 on an unconditional listing refresh fails confirmation.
Network-first and forced reads emit `updated` only when a previously cached representation
changes (ETag, status, content type or bounded body comparison) or is evicted. Initial cache
fills and repeated uncacheable reads complete with `revalidated`, so subscribers can reread
on `updated` without creating a refresh loop. Real notifications retain their change events.
Custom invalidation drivers can supply `InvalidateDeps.beforeChange(url)` to fence pending
reads before resource, membership or cursor-page invalidation; ETag no-ops skip that callback.

The status surface updates only URLs already tracked by `markFresh`, `markStale`, or
`markPending`. Parallel observed attempts keep a URL pending until all settle. Attempt IDs
ensure a completion whose start predates subscription cannot settle newer observed work,
including when `offline.status` is created lazily. Older senders without IDs retain URL-based
counting; they cannot provide this subscription-race guarantee. Settled freshness
records manual marks made during those attempts, so failures preserve the latest observation.
An unread `updated` survives later 304 confirmations until the consumer marks its read.
`markFresh` acknowledges a fresh read, including during pending work. `forget` drops its status history.
Manual `markPending` calls still count toward pending work.

```ts
import { useOfflineStatus } from '@jeswr/solid-offline/react';

const { syncing, pending, online } = useOfflineStatus(offline.status);
// syncing === (pending > 0); use it to render a “Syncing…” indicator.
```

## Testing

`pnpm test` runs the Vitest suite headlessly (fake IndexedDB, mocked Cache API and fetch, jsdom
for the React hooks) and fails below 100% statement, branch, function or line coverage of `src/`.
`worker.ts` and `index.ts` are excluded: they bind real ServiceWorker and page globals, and the
decision logic they call is covered directly.
Edge tests pin two behaviours: a navigation whose URL has an empty path (an opaque `foo:`
request) never matches an unparseable configured shell entry, and `createWarmController`
calls `onReconnect` as a method of its options, read when the `online` event fires.

## Links

- [Source](https://github.com/jeswr/solid-offline)
- [Issues](https://github.com/jeswr/solid-offline/issues)
- [Service Worker API](https://developer.mozilla.org/docs/Web/API/Service_Worker_API)

## License

MIT © Jesse Wright
