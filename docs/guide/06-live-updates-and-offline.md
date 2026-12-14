<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6 -->

# 6. Live updates, offline and collaboration

Several apps, tabs and devices can change the same pod. This chapter covers how to notice, how to
keep working without a connection, and how to edit a document together.

## Notice changes

`createNotifications` from `@jeswr/pod-notifications` exposes `subscribe()` for Solid WebSocket
and streaming HTTP channels, LWS subscriptions and polling. Build the storage client for
background reads with `auth.nonInteractiveFetch` too.

```ts
import type { PodAuth } from '@jeswr/pod-auth';
import { createNotifications } from '@jeswr/pod-notifications';
import type { StorageClient } from '@jeswr/storage-client';

declare const auth: PodAuth;
declare const storage: StorageClient;
declare const container: string;
// Your data layer: mark a URL stale so the view re-reads it (one re-read at a time).
declare function markStale(url: string): void;

const notifications = createNotifications({ fetch: auth.nonInteractiveFetch, storage });
const subscription = await notifications.subscribe([container], { depth: 'members' });

subscription.on('change', (event) => {
  markStale(event.object);
  if (event.type !== 'Update') markStale(container); // Something was added, removed or moved.
});
// After a gap (a dropped connection, or polling's first pass) events may have been missed.
subscription.on('resync', () => markStale(container));
// subscribe() can return before push is connected; catch up once it is.
let sawLive = subscription.state === 'live';
subscription.on('state', (state) => {
  if (state === 'live' && !sawLive) {
    sawLive = true;
    markStale(container);
  }
});
markStale(container); // Load now: changes made before subscribing never arrive as events.

// When the view closes, or on logout, before clearing app state:
await subscription.close();
```

The rule: **a notification means "this changed, go and look"**. Do not use the event's contents as
the new data. Re-read through `storage`, and make sure an older re-read cannot overwrite a newer
one. The [package skill](../../packages/pod-notifications/SKILL.md) shows a `watchCollection`
example with error handling and orderly shutdown. For a view that only needs refresh hints,
the package exports `watchInvalidations`.

- Solid container subscriptions and polling cover direct membership. Add individual
  resources to `hot` for edits. LWS push can be recursive. `depth: 'recursive'` never starts
  a client-side tree walk.
- Without a selected push channel the client polls unless `pollIntervalMs: 0`. An LWS
  webhook relay needs a configured origin and `relay.getIdToken`. Configuring the relay
  without that callback leaves the selected channel degraded and retrying. See the
  [relay example](../../skills/lws-vs-solid/SKILL.md#grants-authentication-and-missing-features).
- `state` is `'live'`, `'degraded'` (polling, or reconnecting), `'connecting'` or `'closed'`.
  Show a quiet indicator when degraded; do not block the user.
- `subscription.channel` says which transport is actually in use. `notifications.plan()` only
  says which one the server advertises, without any network traffic.

## Keep the interface fast

Do not make the user wait for the pod. Update the screen first, write in the background, show a
small "Saving…" indicator, and roll back only the fields that failed. The
[solid-optimistic-ui skill](../../skills/solid-optimistic-ui/SKILL.md) covers the details that are
easy to get wrong, such as a late failure undoing a newer edit.

## Work offline

**Cached reads.** `createOfflineClient` from `@jeswr/solid-offline` connects the page to
an origin-served worker importing `@jeswr/solid-offline/worker`. Cache reads by WebID,
mark stale results and revalidate against the pod. See the [worker setup](../../packages/solid-offline/SKILL.md)
and [snapshot patterns](../../skills/solid-offline-patterns/SKILL.md).

**Queued writes.** Choose one way to manage the outbox.

- With [`SuiteSdkProvider`](03-sign-in.md#react), `useStorage()` queues eligible operations
  by default when IndexedDB is available. `requiresOnline: true` or the absence of an outbox
  sends directly. `useOutbox()` exposes `pending` and `conflicts` arrays and a `resolve`
  action. The provider keeps a separate queue per WebID and storage root. It replays
  when the connection is ready and on the browser's `online` event.
- With a plain `StorageClient`, writes go straight to storage. For durable queuing use
  `createOutbox({ webId })` and `withOutbox(storage, outbox)` from
  `@jeswr/solid-offline/outbox`. Await `outbox.ready` for the initial IndexedDB state.
  Opt in with `offline: 'queue'` on each eligible call to the decorated client. Pass the
  original client to `createOfflineClient({ storage, webId, outbox })` and await
  `offline.register()` for replay at registration and on the browser's `online` event.
  If a WebID uses several pods, give each queue its own stable `namespace`.

Only `write`, `writeRdf`, `create` and `delete` can queue on offline or network failure.
HTTP refusals and cancellations still fail. Patch, move and metadata edits require a
connection. A queued write or create returns `queued: true` and `etag: null`. The decorated
client's `delete` returns void. Show pending work until replay confirms it. A queued create
cannot tell you the final LWS URL. A lost response can mean the server already committed
the change. Keep the reading list's create/read/write sequence online.

Replay uses the original validators. A 412 records a conflict and pauses further work on
that URL. Let the user choose `'mine'`, `'theirs'` or `'both'`. Keeping both excludes deletes.
With a caller-owned queue, show `outbox.conflicts()`, await `outbox.resolve(id, choice)`
and then await `outbox.replay(storage)` with the same account's background client.
On logout or account switch, await `offline.logout()` to clear cached reads and stop
replay. `outbox.close()` releases listeners. Unsent writes survive both calls. Only use
`outbox.purge()` to explicitly discard them.

See the [outbox example](../../packages/solid-offline/README.md#write-outbox),
[queue tests](../../packages/solid-offline/test/outbox.test.ts) and
[replay lifecycle tests](../../packages/solid-offline/test/client-outbox.test.ts).

## Edit together

Use [`YSolidProvider` from `@jeswr/y-solid`](../../packages/y-solid/README.md#v2-ysolidprovider-adr-006-d1)
with a Yjs `doc`, a `StorageClient` and the returned `container` URL for that document's update
log. The legacy fetch-based `SolidPersistence` and `SolidUpdateStore` are Solid-only.

| Mode | Requirements and behaviour |
| --- | --- |
| Log | Works on Solid, LWS and both memory protocols. LWS assigns member URLs and confirms containment through `up`. Pass `notifications` to trigger a re-list, or call `sync()`. Edits converge through stored updates without shared cursors. |
| Live | Auto mode needs `storage.features.realtimeCollab.state === 'available'` with the `y-protocol-v1` profile, a ticket endpoint, authenticated `fetch` and WebSocket. Pass `description` from `createPodClient` for the room template. A same-origin ticket opens a relay connection for Yjs sync and awareness. |

Without a compatible service, auto mode uses the log. A socket drop sends edits through the
log during reconnection. Relay denial leaves the provider in log mode until `connect()`.
The notification webhook relay cannot supply Yjs awareness. Check `mode` and `status` before
showing live presence. `whenSynced` confirms the initial log load. Await `flush()` to detect
unsaved edits before `destroy()`, whose final write is best effort.

Compare the [memory log tests](../../packages/y-solid/src/y-solid-provider.test.ts)
and the [in-process relay tests](../../packages/y-solid/src/y-solid-live.test.ts).

Next: [sharing and permissions](07-sharing.md).
