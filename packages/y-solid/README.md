<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-5 -->

# @jeswr/y-solid

Bind a Yjs document to a Solid or LWS pod: an append-only update log, and live sync with
presence where the storage offers it.

- **Log mode** stores every Yjs update as its own resource in one container. Two people
  editing at once converge with a few seconds of latency and no cursors.
- **Live mode** connects to the storage's CRDT sync service over the y-websocket protocol
  for sub-second sync and awareness, and falls back to the log whenever the socket is down.

> Experimental. Inject an authenticated client; this package performs no login or token handling.

## Install

```sh
npm install github:jeswr/y-solid#main yjs @rdfjs/types
```

`yjs` is a peer dependency. Requires Node.js 20 or newer, or a modern browser. Live mode
needs a global `WebSocket` (Node.js 22+, browsers) or an injected `socketFactory`.

## Usage (v2, on `@jeswr/storage-client`)

```ts
import { createNotifications } from "@jeswr/pod-notifications";
import { createPodClient } from "@jeswr/storage-client";
import { YSolidProvider } from "@jeswr/y-solid";
import * as Y from "yjs";

const { storage } = await createPodClient({ fetch: auth.fetch, storage: storageRoot });
const doc = new Y.Doc();
const provider = new YSolidProvider({
  storage,
  notifications: createNotifications({ fetch: auth.fetch, storage }),
  container, // the document's update-log container URL
  doc,
  fetch: auth.fetch, // only used for the live-mode sync ticket
});
await provider.whenSynced;
provider.on("status", ({ status, mode, reason }) => showConnection(status, mode, reason));
provider.awareness.setLocalStateField("user", { name: "Alice" });
```

`YSolidProvider` options: `storage`, `container`, `doc`, optional `notifications`,
`awareness` (created when absent), `mode` (`'auto'` default, `'live'`, `'log'`),
`compaction` (`{ afterUpdates: 200, minIntervalMs: 60_000 }`, or `false`), `debounceMs`
(300), `connect` (`true`), and for live mode `fetch`, `roomTemplate`, `socketFactory`,
`allowInsecureLoopback`. Members: `mode`, `modeReason`, `status`, `synced`, `whenSynced`,
`hasPendingWrites`, `awareness`, `store`, `connect()`, `disconnect()`, `destroy()`,
`compact()`, `flush()`, `sync()`, `persistFullState()`, `reconnect()`, and the events
`status`, `synced`, `conflict` and `error`.

On Solid a missing container is created on the first append. On LWS the server chooses
resource names, so the app gets the container URL from its index and creates it first.

### Log mode

- **Layout.** Each resource starts with a 16-byte header: `JYU1` (update) or `JYS1`
  (snapshot), an 8-byte big-endian millisecond timestamp, and 4 random bytes. Resources are
  ordered by that header. Names (`<13-digit ms>-<8 base32>.yupdate`,
  `snapshot-<13-digit ms>-<8 base32>.ysnap`) are hints, because an LWS server picks its own.
- **Load.** Every snapshot and every update in the container is applied, snapshots first,
  whatever their timestamps. An update written offline with an older timestamp than a
  snapshot that lacks it is therefore never lost. If a listed member is gone when read (a
  compactor folded it), the loader lists again and reads what it has not read; after five
  rounds without a clean pass it rejects with `IncompleteLogError` instead of reporting
  `synced`.
- **Write.** Local updates are batched for `debounceMs` and written as one resource with a
  conditional create. A failed batch is kept and retried on the next write, `flush()` or
  notification-driven sync; `hasPendingWrites` tells the app whether anything is unsaved.
- **Ingest.** With a `notifications` client the provider subscribes to the container, reads
  a created member directly, and falls back to listing on `resync`, on a new `live` state
  and on container-level events.
- **Compaction.** When at least `afterUpdates` resources are applied and `minIntervalMs`
  has passed, the provider writes `Y.encodeStateAsUpdate(doc)` as a snapshot and then
  deletes exactly the resources that were applied to that state. Deletes start only after
  the snapshot is confirmed (`created: true`) and always carry `If-Match` with the ETag that
  was read. A 412 fires `conflict` and leaves the resource in place.
- **Untrusted bytes.** Every update is decoded on a scratch document before it reaches the
  live one. A corrupt member is reported on `error`, skipped, and never deleted.

Share-dialog copy for this mode: "Changes sync every few seconds; live cursors need a
sync-enabled storage."

### Live mode

`mode: 'auto'` and `mode: 'live'` use live sync only when
`storage.features.realtimeCollab.state === 'available'`, its endpoint is an `https:` URL on
the storage origin, the service conforms to `https://jeswr.org/ns/solid-sd#y-protocol-v1`,
a `fetch` was supplied and a WebSocket implementation exists. Otherwise the provider runs
in log mode and `modeReason` says why. `mode: 'log'` never contacts the service.

1. `POST <endpoint>` with JSON `{ "room": <container URL> }` through the supplied fetch
   returns `{ "url": "wss://…?ticket=…", "expires": … }`. The socket URL must be `wss:` on
   the endpoint's host. With `roomTemplate` (the service's `extra.roomTemplate`, where
   `{room}` is `encodeURIComponent(container)`) the URL must match the expanded template,
   and a response carrying only `ticket` is completed from it.
2. The socket speaks the y-websocket protocol: sync (0), awareness (1), auth (2) and
   query-awareness (3). The service is the persistence authority, so while the socket is
   open the provider writes nothing to the pod and does not compact.
3. When the socket is lost, local edits are appended to the log, including edits sent in
   the last 30 seconds that the service may not have stored. Reconnects use a fresh ticket
   after a jittered exponential delay (1 s to 60 s); sync step 1/2 then reconciles.
4. A ticket answer of 401, 403, 404, 405, 410, 501 or a redirect, or a socket URL on
   another host, switches the provider to log mode for good and reports it on `status`.
   A permission-denied auth message makes the connection read-only: edits go to the log.

The sync service does not exist in production storages yet. `@jeswr/y-solid/testing`
exports `FakeSyncServer`, an in-process y-websocket-compatible service (ticket endpoint,
in-memory sockets, read-only tickets, dropped connections, optional log persistence):

```ts
import { FakeSyncServer } from "@jeswr/y-solid/testing";

const server = new FakeSyncServer();
const provider = new YSolidProvider({
  storage: server.advertise(storage),
  container,
  doc,
  fetch: server.fetch,
  socketFactory: server.socketFactory,
});
```

## v1 API (unchanged)

```ts
import { SolidPersistence } from "@jeswr/y-solid";
import * as Y from "yjs";

const doc = new Y.Doc();
const provider = new SolidPersistence({
  doc,
  container: "https://alice.example/documents/my-note/",
  fetch: authenticatedFetch,
});

await provider.whenSynced;
doc.getText("body").insert(0, "Hello, Solid!");
await provider.flush();
```

- `SolidPersistence`: `whenSynced`, `sync`, `compact`, `persistFullState`, `flush`, `destroy`, and
  `synced`/`error` events.
- `SolidUpdateStore` from `@jeswr/y-solid/store`: direct update-log operations.
- Scope helpers: `normalizePodBase`, `assertWithinPodScope`, `isContainerUrl`, `PodScopeError`.

With `{ container, fetch }` both classes behave as in 0.1.0: LDP requests through the
injected fetch, headerless resources named `<15-digit ms>-<uuid>`, one write per update,
name-ordered loading, and compaction on request. Call `sync()` after a Solid notification
or on a polling interval. Listing membership parsing uses `@jeswr/ldp-container`. The
update store keeps its capped streaming reads and redirect refusal, skips sub-containers,
and sorts update URLs locally.

Pass `storage` instead of `fetch` (to either class) to run the v2 log described above.
`SolidPersistence` then also accepts `notifications`, `compaction`, `debounceMs`,
`autoPersist`, `now` and `timers`.

## Behaviour changes in v2

Existing `{ container, fetch }` callers:

- `readUpdate`, `loadUpdates` and the provider strip a `JYU1`/`JYS1` header, so a v1 reader
  understands resources written by a v2 client into the same container.
- `SolidUpdateStore.compact` also accepts `{ url, etag }` entries; `deleteUpdate` accepts
  `{ ifMatch }`; `appendUpdate` and `compact` results may carry `etag`. All are ignored by
  the fetch transport.
- `SolidUpdateStoreOptions` is now a union of the fetch form and the storage form.
- `SolidPersistenceEvents` gained `conflict` (never fired on the fetch transport).
- Nothing else: write format, names, write timing, ordering and compaction are as before.

New with `storage`:

- Resources carry the 16-byte header and are ordered by it, with snapshots first.
- Creates go through `storage.create(container, bytes, { name })`; only the returned URL is used.
- Writes are batched (300 ms) and a failed batch is retried instead of dropped.
- A vanished member causes a re-list; an unstable log rejects `whenSynced` (v1 skips it).
- `compact()` writes the document state as a snapshot and deletes with `If-Match` only what
  it applied. It reads new members first and returns `undefined` below two resources.
- Compaction runs automatically unless `compaction: false`.
- `destroy()` hands the open batch to the writer before stopping.
- On LWS the scope guard is membership of the container (a URL that is not a listed member
  is never read or deleted); on Solid it is the container path, as in v1.

## Links

- [Source](https://github.com/jeswr/y-solid)
- [Issues](https://github.com/jeswr/y-solid/issues)
- [Yjs](https://github.com/yjs/yjs)
- [Solid Notifications](https://solidproject.org/TR/notifications-protocol)

## License

[MIT](./LICENSE) © Jesse Wright

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

### Browser mirrors (`@jeswr/y-solid/local`)

The optional `y-indexeddb` peer supplies `IndexeddbPersistence`, `storeState` and
`clearDocument` through this subpath. The main provider entry point does not load it.
`hasUnconfirmedLocalState(mirror, loadConfirmed?)` checks persisted updates, including
pending dependent structs and deletions, against a confirmed full Yjs update.
`loadPersistedLocalState(doc, mirror)` refreshes the whole shared update store after
another tab compacts it. `coversUpdates(confirmed, updates)` exposes the same coverage
comparison for atomic acknowledgement transactions.

Use `prepareLocalMirror(namespace, instanceName)` before attaching the instance mirror
to a live document. Scope both names to the authenticated WebID and resource URL, and
include the immutable resource instance ID in `instanceName`. Obsolete and unversioned
mirrors are read into isolated documents; only unconfirmed state is retained under
`<old-name>:retired`. It is never merged into the replacement. Call
`clearLocalMirrors(namespace)` after closing publishers when the user deletes the
resource. These helpers require IndexedDB and propagate storage failures.

Use `openLocalMirror(name, doc)` to check database access and validate persisted
updates before attaching the provider. This contains initialization rejections
discarded by the pinned y-indexeddb version. `waitForLocalMirror(mirror)`
races readiness against database-open rejection, hydration rejection, provider
errors and database error/abort events. Initialization failure destroys the
provider and rejects with `LocalMirrorError` (including the mirror name and cause).
An app can then continue online and tell the user that offline edits will not be
kept on the device. `retireLocalMirror(namespace, instanceName)` archives only
unconfirmed state after a superseded publisher has closed; the archive stays in
the namespace registry for later explicit deletion.
