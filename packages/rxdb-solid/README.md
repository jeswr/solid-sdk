<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-5 -->
<!-- AUTHORED-BY Codex GPT-6 -->

# @jeswr/rxdb-solid

An RxDB replication plugin that synchronizes one pod resource per document with a Solid container.

It supports incremental pull, conditional push, tombstone deletes, RxDB conflict handlers, and an
optional RDF serialization seam.

> Experimental. Inject a StorageClient or authenticated fetch; this package performs no login or token handling.

## Install

```sh
npm install github:jeswr/rxdb-solid#main "rxdb@^16" @rdfjs/types
```

`rxdb` is a peer dependency. Requires Node.js 24 or newer, or a modern browser.

## Minimal usage

```ts
import { replicateSolid } from "@jeswr/rxdb-solid";
import { createPodClient } from "@jeswr/storage-client";

const { storage } = await createPodClient({ storage: "https://alice.example/app/items/", fetch: authenticatedFetch });

const replication = replicateSolid({
  collection: items,
  container: "https://alice.example/app/items/",
  storage,
});

await replication.awaitInitialReplication();
await items.insert({ id: "a", title: "Hello, Solid!" });
```

`SolidDocStore` and `replicateSolid` accept an existing `StorageClient`. The legacy `fetch`
option discovers a client lazily through `createPodClient`; discovery errors propagate.
Reads, paginated listings and conditional mutations use the public storage interface.
The `SolidDocStore` option `maxResponseBytes` (64 MiB by default) also caps every raw listing page before
parsing, through StorageClient's `maxBytes`, including when a client is injected. Overflow
cancels the body; injected clients reject with `StorageError.code === 'payload-too-large'`,
while the legacy fetch path retains its existing transport errors. Incomplete listings never
return a partial document URL set. Existing backend hard limits still apply.
Keys round-trip as UTF-8, including a leading U+FEFF. Invalid Unicode keys and malformed
UTF-8 names are rejected. Replication requires strong ETags to update an existing resource.
GC reads an ETag before deleting and refuses deletion when no validator is available.

The persisted layout requires stable child names. Both memory protocols support this layout;
an LWS server that replaces a name hint with another identifier is refused. Such a failed create
may leave an unindexed resource; the adapter never deletes an unfamiliar returned identifier.
Supporting opaque identifiers needs a separate persistent key index and is outside this migration.

The return value is an RxDB `RxReplicationState`; subscribe to its streams or call `reSync()` and
`cancel()` using the normal RxDB replication API.

## When replication stalls

One corrupt or foreign document at a pushed key blocks the entire push batch, including
unrelated rows. RxDB reports the error on `replication.error$` and retries the batch until
you repair the pod data or stop replication. The adapter cannot repair the document
automatically. Pulls skip individual corrupt documents and advance the checkpoint past them.

Corrupt `meta.json` blocks both pulls and index updates. Repair the metadata while preserving
the counter and index so existing checkpoints remain valid. A missing or weak ETag blocks
updates to an existing document or `meta.json` until the server supplies a strong ETag.
If a push already wrote a document before it stalled, the retry can index the unchanged
body without writing it again.

## Key API

- `replicateSolid(options)`: configure pull, push, batching, retries, live mode, and RDF codecs.
- `SolidDocStore`: lower-level pod document and metadata store from `@jeswr/rxdb-solid/store`.
- `keyToResourceName`, `resourceNameToKey`: reversible resource-name encoding.
- Scope helpers and `PodScopeError`: re-exported fail-closed pod-boundary checks.
- `SolidCheckpoint`, `SolidReplicationOptions`, `RdfSerialization`: public configuration types.

## Links

- [Source](https://github.com/jeswr/rxdb-solid)
- [Issues](https://github.com/jeswr/rxdb-solid/issues)
- [RxDB replication](https://rxdb.info/replication.html)
- [Solid Notifications](https://solidproject.org/TR/notifications-protocol)

## License

[MIT](./LICENSE) © Jesse Wright
