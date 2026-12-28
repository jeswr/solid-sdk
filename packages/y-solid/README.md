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
- Errors: `SolidUpdateStore` request and capped-read failures throw `SolidStoreError` with
  `operation` (`appendUpdate`, `list`, `readUpdate`, `deleteUpdate`), `reason` (`status`,
  `too-large`, `redirected`), `status` and `url`. A skipped undecodable update is reported on the
  `error` event as `CorruptUpdateError`. Classify by these fields, not by message text.

Call `sync()` after a Solid notification or on a polling interval to apply remote updates appended
since the last load.

Listing membership parsing uses `@jeswr/ldp-container`. The update store keeps its capped
streaming reads and redirect refusal, skips sub-containers, and sorts update URLs locally.

## v2: `YSolidProvider` (ADR-006 D1)

<!-- AUTHORED-BY Claude Opus 5.5 -->

`YSolidProvider` (root export, or `@jeswr/y-solid/provider`) runs on `@jeswr/storage-client`, so
it works on Solid and LWS storages and on the memory backend in tests.

**Deliberate deviation from T-060.** The task asked to re-platform `SolidUpdateStore` and
`SolidPersistence` onto storage-client under their existing names. They are kept as the v1,
fetch-based stack instead, so existing callers (notably `apps/suite`) keep their API. The
storage-client path is the v2 stack: `SolidLogStore` and `YSolidProvider`. The v1 classes
therefore still lack the ADR-006 D1 amendment's `If-Match` deletes and vanished-member re-list.
Their one behaviour change: `SolidUpdateStore.readUpdate` strips a v2 `JYU1`/`JYS1` header when
the framed payload decodes, so v1 readers can share a container with v2 writers. Headerless
bodies are returned unchanged.

```ts
import { createPodClient } from "@jeswr/storage-client";
import { YSolidProvider } from "@jeswr/y-solid";
import * as Y from "yjs";

const { storage, description } = await createPodClient({ fetch: auth.fetch, storage: podRoot });
const provider = new YSolidProvider({
  storage,
  description, // lets auto mode expand the advertised roomTemplate
  container: "https://alice.example/docs/note-1/", // the document's update-log container
  doc: new Y.Doc(),
  notifications, // optional @jeswr/pod-notifications client: ingests new members
  fetch: auth.fetch, // needed only for live mode's sync ticket
});
await provider.whenSynced;
provider.on("status", ({ status }) => console.log(status));
```

**Modes.** `mode: "auto"` (default) goes live only when `storage.features.realtimeCollab` is
available with the `y-protocol-v1` profile and a fetch and `WebSocket` are present. Otherwise it
uses log mode, and sets `fallbackReason` when live was requested. `mode` is the effective mode.
The room template comes from `live.roomTemplate`, else from `features.realtimeCollab.detail.roomTemplate`
(storage-capabilities carries the chosen service's `ssd:roomTemplate` there once it validates
it). For the endpoint `features` chose, a template the feature dropped is never taken back from
`description`; the `description` entry is used only for another endpoint (`live.endpoint`).
Without a template, the socket URL only has to be on the ticket endpoint's host. A template
without `{room}`, that does not expand to an absolute `wss:` URL (loopback `ws:` for an `http:`
loopback endpoint) on the ticket endpoint's host, or that carries credentials, a query or a
fragment keeps the provider in log mode with that `fallbackReason`, and `requestTicket` refuses
it before any credentialed request.

**Log mode.**

- *Loading.* Load lists the container and applies every `.ysnap` snapshot and `.yupdate` update,
  snapshots first, then in header order. A member that vanishes mid-load (on LWS too, where
  its `up` lookup then returns 404) triggers a re-list; after 5 unclean rounds the load fails.
  One load, sync or compaction pass buffers at most `maxLoadBytes` (default 256 MiB) and fails
  beyond it. A log whose members total more than the budget cannot be compacted: after one
  over-budget pass automatic compaction is suspended (reported once as a `LoadBudgetError`)
  until an explicit `compact()` succeeds. Give such logs a larger `maxLoadBytes`.
- *Format.* Each body starts with a 16-byte `JYU1`/`JYS1` header (magic, 8-byte ms, 4 random
  bytes); names are only hints. Headerless v1 members still load.
- *Writing.* Local edits are merged and appended after a 300 ms debounce (`debounceMs`). A failed
  write stays queued and is retried with backoff. A 401/403 instead sets status `read-only`
  (and `writesRefused`): the edits stay local, without retries, until `flush()` or `connect()`
  succeeds. The status stays `read-only` through reconnects and then returns to the current
  connection status.
- *Compaction.* `compact()` runs automatically once there are `compaction.afterUpdates`
  recognised log members, at most once per `minIntervalMs` (`compaction: false` disables it). It
  writes a snapshot, waits for `created: true`, then deletes only members it read, folded and
  recognises as log members. Recognised members are those with a v2 header, and on Solid also
  v1-named members (`<15-digit ms>-<uuid>`). Each delete uses `If-Match` with the ETag it read.
  Compaction keeps:
  - members appended meanwhile;
  - members with no ETag, or whose ETag changed;
  - any other file, even one whose bytes happen to decode as an (empty) Yjs update.
- *Bad members.* Malformed, oversized or non-Yjs members are reported on `error`, never applied
  and never deleted.
- *Containment.* On Solid, only canonical direct children of the container are read, written or
  deleted. On LWS, a listed member must be on the container's origin and the server's `up` link
  must name the container; these confirmations are cached. Notifications only trigger a re-list.

**Live mode.**

- *Connecting.* After the log loads, the provider POSTs `{ "room": container }` to the
  `CrdtSyncService` endpoint, which must be on the container's origin and use `https:`. It checks
  the returned socket URL (`wss:`, matching the expanded room template or the endpoint host). It
  then speaks the y-websocket protocol: sync, awareness, auth and query-awareness.
- *Presence* uses `awareness`, which is created and destroyed with the provider when not
  supplied.
- *Writes.* While connected, the provider writes nothing to the pod. It keeps watching the log:
  updates from log-mode writers are ingested and forwarded to the relay.
- *Untrusted input.* Sync step 2 payloads (one per connection) go through the same
  scratch-document path as log members, so the live document only receives a Yjs-generated
  diff. Incremental updates (one per remote keystroke) are decoded on an empty throwaway
  document and then applied directly. The scratch path costs O(document): about 4 ms per
  update on a 1 MB document, against about 0.14 ms for the decode-then-apply path. Malformed or
  oversized messages close the socket and reconnect. `live.timeoutMs` (off by default) also
  reconnects a socket that receives nothing for that long. Half-way through a silence the
  provider sends a query-awareness ping, so a relay that answers it keeps even a solo client
  connected; a relay that ignores pings relies on peers' awareness renewals (every 15 s). About
  30 000 suits y-websocket relays.
- *Drops.* The relay acknowledges nothing, so the state it is known to hold is its own sync
  step 1 state vector, or this client's state at socket open if step 1 never arrived. When the
  socket drops, and on every `flush()` while connected, everything beyond that (and beyond what
  this session already wrote) is appended to the log. A local deletion always forces such a
  write, because state vectors do not show deletions. Only deletions this session has not
  written yet travel with such a write, so a live-mode `flush()` costs the size of the new edits,
  not of the document's whole delete set. It is a durability barrier rather than a save button:
  remote edits the relay sent are also written once by each client that flushes. The trade-off:
  each live deletion is written to the log once, in one member. A y-solid compaction folds that
  member before deleting it, but if anything else removes it (manual cleanup, another tool),
  that deletion is lost from the log. Later edits
  use log mode, and a reconnect with backoff (reset only after a completed sync) resynchronises.
- *Denial.* A `4403` close, an auth permission-denied message or a 401/403 ticket switches to log
  mode (status `denied`) until `connect()` is called again.

**Lifecycle.** The methods are `connect()`, `disconnect()` (closes the socket and the
subscription, then flushes), `flush()`, `sync()`, `compact()` and `destroy()`. `destroy()`
releases every timer, socket, listener and subscription. It then makes one final best-effort
append of queued and unconfirmed live edits and returns a promise that settles (never rejects)
when that write has finished, failed or been aborted. It can still be called without awaiting,
as y-protocols and React cleanups do. It also waits for a compaction already running. `await flush()` first to learn whether edits were
written. `destroy({ signal })` aborts the final write. `destroy({ flush: false })` discards
queued edits and aborts any write in flight, including one an earlier `destroy()` started.

**Deleting a document.** Call `await provider.destroy({ flush: false })` (or `await
provider.destroy()` to keep the last edits) before deleting the container. A write still in
flight could otherwise land after the deletion and, on Solid, recreate the container. A
compaction already in flight is aborted by `{ flush: false }` as well.

## Presence without a document (`@jeswr/y-solid/presence`)

An app that keeps its edits by other means can still show who else is there:

```ts
const room = new PresenceRoom({ container, relay: { endpoint, fetch } });
room.awareness.setLocalState({ name: "Ada" });
room.awareness.on("change", () => render(room.awareness.getStates()));
room.destroy();
```

Between devices it uses the same relay as `YSolidProvider` and exchanges awareness messages only;
without `relay` it connects the windows of one browser through a `BroadcastChannel`. It never reads
or writes the pod. Every state but one's own comes from someone else: check it before showing it.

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
mirrors are read into isolated documents. Only unconfirmed work gets an archive at
`<old-name>:retired`. It is never merged into the replacement. Call
`clearLocalMirrors(namespace)` after closing publishers when the user deletes the
resource. These helpers require IndexedDB and propagate storage failures.
Pass an instance-name predicate as the final argument to `prepareLocalMirror`,
`retireLocalMirror` and `clearLocalMirrors` when a namespace has its own naming scheme.
It should accept only the exact instance names for the same account and resource.
The helpers check the registry before following a stored name or deleting any database,
including the original instance behind each retired copy.

Use `openLocalMirror(name, doc)` to check database access and validate persisted
updates before attaching the provider. This contains initialization rejections
discarded by the pinned y-indexeddb version. `waitForLocalMirror(mirror)`
races readiness against database-open rejection, hydration rejection, provider
errors and database error/abort events. Initialization failure destroys the
provider and rejects with `LocalMirrorError` (including the mirror name and cause).
An app can then continue online and tell the user that offline edits will not be
kept on the device. `retireLocalMirror(namespace, instanceName)` archives only
unconfirmed state after a superseded publisher has closed. Until the first such archive,
the old mirror keeps one confirmed Yjs state in `retiredBase`, outside the live update
stream. An edit from a tab that was still open can depend on any part of that state.
A later acknowledgement from the old log cannot move that baseline. The registry tracks
those sources in `retainedMirrors` so cleanup can check them for late writes.
The archive and its registration commit before the source is cleared. Once the archive
holds the base, an empty Yjs state marks the retired source. Concurrent registrations
merge in one IndexedDB transaction.
Switching the active instance checks the previous pointer again in that transaction. A
competing switch leaves the newer pointer in place and asks the caller to reopen.

`openLocalMirrorWithState(name, doc)` returns the mirror and the encoded state captured before
opening. This lets a caller compare against the pod's state without encoding a long document
again. The older third argument of `openLocalMirror(name, doc, state)` still requests this
optimisation. Both paths take their bytes from the document itself.

Each opening adds the whole document to the mirror. Before replay, a copy fully covered by the
current state can be folded into one record. Larger copies (over 1 MiB and four times the
document) can also be folded after replay. Both check the original records again in the same
transaction as the swap. A concurrent rewrite cancels the fold, later appends survive, and
stores with unknown update keys stay untouched. Retirement keeps unrelated metadata.
