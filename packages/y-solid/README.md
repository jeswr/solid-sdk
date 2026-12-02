<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-5 -->

# @jeswr/y-solid

Persist a Yjs document as an append-only update log in a Solid pod.

Local updates are written automatically; initial hydration, incremental sync, and explicit
compaction preserve Yjs convergence without a last-write-wins snapshot race.

> Experimental. Inject an authenticated fetch; this package performs no login or token handling.

## Install

```sh
npm install github:jeswr/y-solid#main yjs @rdfjs/types
```

`yjs` is a peer dependency. Requires Node.js 20 or newer, or a modern browser.

## Minimal usage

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

## Key API

- `SolidPersistence`: `whenSynced`, `sync`, `compact`, `persistFullState`, `flush`, `destroy`, and
  `synced`/`error` events.
- `SolidUpdateStore` from `@jeswr/y-solid/store`: direct update-log operations.
- Scope helpers: `normalizePodBase`, `assertWithinPodScope`, `isContainerUrl`, `PodScopeError`.

Call `sync()` after a Solid notification or on a polling interval to apply remote updates appended
since the last load.

Listing membership parsing uses `@jeswr/ldp-container`. The update store keeps its capped
streaming reads and redirect refusal, skips sub-containers, and sorts update URLs locally.

## v2: `YSolidProvider` (ADR-006 D1)

<!-- AUTHORED-BY Claude Opus 5.5 -->

`YSolidProvider` (root export, or `@jeswr/y-solid/provider`) runs on `@jeswr/storage-client`, so
it works on Solid and LWS storages and on the memory backend in tests. The v1 `SolidPersistence`
and `SolidUpdateStore` classes are unchanged and still take a fetch.

```ts
import { createPodClient } from "@jeswr/storage-client";
import { YSolidProvider } from "@jeswr/y-solid";
import * as Y from "yjs";

const { storage } = await createPodClient({ fetch: auth.fetch, storage: podRoot });
const provider = new YSolidProvider({
  storage,
  container: "https://alice.example/docs/note-1/", // the document's update-log container
  doc: new Y.Doc(),
  notifications, // optional @jeswr/pod-notifications client: ingests new members
  fetch: auth.fetch, // needed only for live mode's sync ticket
  live: { roomTemplate }, // from liveServiceFrom(description), when advertised
});
await provider.whenSynced;
provider.on("status", ({ status }) => console.log(status));
```

**Modes.** `mode: "auto"` (default) goes live only when `storage.features.realtimeCollab` is
available with the `y-protocol-v1` profile and a fetch and `WebSocket` are present; otherwise it
uses log mode and sets `fallbackReason` when live was requested. `mode` is the effective mode.

**Log mode.** Load lists the container and applies every `.ysnap` snapshot and `.yupdate` update
(snapshots first, then by header order); a member that vanishes mid-load triggers a re-list, and
after 5 unclean rounds the load fails. Each body starts with a 16-byte `JYU1`/`JYS1` header
(magic, 8-byte ms, 4 random bytes); names are only hints. Headerless v1 members still load, and
v1 readers strip v2 headers. Local edits are merged and appended after a 300 ms debounce
(`debounceMs`); a failed write stays queued and is retried with backoff. `compact()` (automatic
past `compaction.afterUpdates`, at most once per `minIntervalMs`; `compaction: false` disables)
writes a snapshot, waits for `created: true`, then deletes only the members it folded, each with
`If-Match` the ETag it read. Members appended meanwhile, members without an ETag and members
that changed are kept. Malformed, oversized or non-Yjs members are reported on `error`, never
applied and never deleted. Only canonical direct children of the container (Solid) or listed
same-origin members inside the storage (LWS) are read, written or deleted; notifications only
trigger a re-list.

**Live mode.** After the log loads, the provider POSTs `{ "room": container }` to the
`CrdtSyncService` endpoint (same origin as the container, `https:`), checks the returned socket
URL (`wss:`, matching the expanded `roomTemplate` or the endpoint host) and speaks the
y-websocket protocol (sync, awareness, auth, query-awareness). Presence uses `awareness` (created
and destroyed with the provider when not supplied). While connected nothing is written to the
pod. When the socket drops, edits since the last state the relay is known to hold are appended to
the log, later edits use log mode, and a reconnect with backoff resynchronises (and forwards log
members written meanwhile). A `4403` close or an auth permission-denied message switches to log
mode until `connect()` is called again. Malformed or oversized messages close the socket and
reconnect; untrusted updates are decoded on a throwaway document first.

**Lifecycle.** `connect()`, `disconnect()` (closes socket and subscription, then flushes),
`flush()`, `sync()`, `compact()` and `destroy()`. `destroy()` releases every timer, socket,
listener and subscription; await `flush()` or `disconnect()` first to keep unsaved edits.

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
