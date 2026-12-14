<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6 -->

# 4. Reading and writing data

`@jeswr/storage-client` is one API over a Solid pod or an LWS storage. You get it from
`createPodClient`, with the safe fetch from chapter 3. The package skill,
[storage-client](../../packages/storage-client/SKILL.md), has the full contract.

## Connect to a pod

```ts
import type { PodAuth } from '@jeswr/pod-auth';
import { createPodClient } from '@jeswr/storage-client';

declare const auth: PodAuth;
declare const storageRoot: string; // Selected from identity.storages in chapter 3.

const { storage, description, features } = await createPodClient({
  fetch: auth.fetch,
  storage: storageRoot,
});

console.log(storage.protocol); // 'solid' or 'lws'
console.log(storage.root); // The storage's root container.
console.log(description.protocol === storage.protocol); // true
console.log(features.move.state); // 'available', 'unavailable' or 'unknown'
```

`createPodClient` asks the server what it is and what it supports, then picks the right back end.
If discovery fails it throws; it never guesses.

Each feature has a `state`. Enable optional controls only on `'available'` with the required
details. An absent entry usually means `'unknown'`. An advertised channel the SDK cannot use
can yield `'unavailable'`. Even an available service can refuse this user.

## Containers and listings

```ts
import type { StorageClient } from '@jeswr/storage-client';

declare const storage: StorageClient;

for await (const entry of storage.listAll(storage.root)) {
  console.log(entry.url, entry.kind, entry.contentType, entry.size, entry.modified);
}
```

`listAll` follows pages for you. LWS servers page large containers and may not tell you the total.
If you page by hand with `list`, pass the `next` cursor back unchanged and stop only when it is
`null`.

Use `entry.kind` to tell containers from files. On LWS, a container URL need not end in `/`.

## Read a resource

```ts
import type { StorageClient } from '@jeswr/storage-client';

declare const storage: StorageClient;
declare const url: string;

const result = await storage.read(url);
const text = await result.text(); // Or bytes(), blob(), or the body stream.
const etag = result.etag; // Keep this: you need it to edit the resource.
```

`readRdf` parses RDF for you and returns an RDF/JS dataset. Chapter 5 shows how to turn that into
typed objects. Pass `ifNoneMatch: etag` to skip the download when nothing changed.

## Create a resource

```ts
import type { StorageClient } from '@jeswr/storage-client';

declare const storage: StorageClient;

const folder = await storage.create(storage.root, null, { kind: 'container', name: 'notes' });
const note = await storage.create(folder.url, 'Buy milk', {
  name: 'shopping.txt',
  contentType: 'text/plain',
});
console.log(note.url, note.etag);
```

**Keep the URL that `create` returns.** On Solid, `name` sets the last part of the URL. On LWS,
`name` is only a suggestion and the server picks the URL. Code that builds
`folder.url + 'shopping.txt'` works on one and breaks on the other.

Save the URLs your app needs to find again, such as the container for each collection, somewhere
it can read on the next start. On Solid the standard place is the user's Type Index. On LWS the
server keeps the index itself, so keep the container URL in your app's settings.

## Find and register data with the Type Index

The Type Index is a pod's directory of where each kind of data lives, so apps can find each
other's data: "notes are in `/notes/`". `@jeswr/pod-type-index` reads and writes it on Solid, and
uses the server's own type services on LWS.

```ts
import { createTypeIndex } from '@jeswr/pod-type-index';
import type { PodAuth } from '@jeswr/pod-auth';
import type { Features } from '@jeswr/storage-capabilities';
import type { StorageClient } from '@jeswr/storage-client';

declare const auth: PodAuth;
declare const storage: StorageClient;
declare const features: Features;
declare const webId: string;
declare const notesFolder: string; // The URL `create` returned for your container.

const NOTE = 'https://schema.org/NoteDigitalDocument';
const index = createTypeIndex({ storage, features, profile: webId, fetch: auth.fetch });

// Only consider private registrations for private notes on Solid.
// LWS type search returns matching resources. Keep the app's saved folder URL instead.
const registered = storage.protocol === 'solid'
  ? await index.find(NOTE, { sources: ['private'] })
  : [];
const folder = registered.find((url) => url.endsWith('/')) ?? notesFolder;

// Verify access to this destination and the registration documents before writing.
declare function requirePrivateAccess(folder: string): Promise<void>;
await requirePrivateAccess(folder);

// Solid: adds the registration once, later calls write nothing.
// LWS: writes nothing and returns `links` to send with each create.
const hint = await index.register(NOTE, { container: folder });
await storage.create(folder, 'Remember the milk', { contentType: 'text/plain', ...hint });
```

Things to know:

- `find` returns places, not data. It does not list containers for you, and finding a location
  does not mean the user can read it. It throws, rather than returning `[]`, when an index can't
  be read.
- **On Solid, the WebID profile must be inside this storage.** If it is hosted elsewhere,
  `createTypeIndex` throws a `scope` error.
- **The first Solid registration changes the pod.** It can create `settings/`,
  `settings/prefs.ttl` and the index document, and it links them from the WebID profile. Creating
  those needs Write and Control on the storage root and fails with `forbidden` otherwise; later
  registrations only edit the existing index.
- **Private means unlisted.** `register` defaults to the private index and leaves permissions
  unchanged. `requirePrivateAccess` stands for your app's access checks. Verify the destination,
  settings, preferences and private index before storing sensitive data. For existing Solid
  targets use [`checkOwnerOnly` or `checkOwnerOnlyAuto`](../../packages/pod-access/README.md#checking-owner-only-storage)
  from `@jeswr/pod-access`. A role list can omit partial grants. Stop if privacy is uncertain.
  Only pass `{ index: 'public' }` for locations the user intends to advertise.
- **On LWS**, `register` and `unregister` write nothing, and `{ index }` has no effect. `find`
  needs the `fetch` you gave `createPodClient` and a server that advertises type services;
  otherwise it throws `unsupported`. Use `index.find(NOTE)` without a private-only filter.
  Results can lag a little behind recent creates.

## Edit a resource

Every edit is **conditional**: you pass the ETag you read, and the server refuses the edit if
the resource changed since. This stops two apps, or two tabs, silently overwriting each other.

```ts
import { StorageError, type StorageClient } from '@jeswr/storage-client';

declare const storage: StorageClient;
declare const url: string;

const current = await storage.read(url);
if (current.etag === null) throw new Error('The server gave no ETag');
try {
  await storage.write(url, 'Buy milk and eggs', { contentType: 'text/plain', ifMatch: current.etag });
} catch (error) {
  if (error instanceof StorageError && error.code === 'precondition-failed') {
    // Someone else changed it. Re-read, then reapply the change or ask the user.
  } else {
    throw error;
  }
}
```

When your change can be reapplied safely, `retryOnConflict` does the re-read for you:

```ts
import type { StorageClient } from '@jeswr/storage-client';
import { retryOnConflict } from '@jeswr/storage-client/helpers';

declare const storage: StorageClient;
declare const url: string;

await retryOnConflict(
  async (etag) => {
    if (etag === null) throw new Error('The server gave no ETag');
    const text = await (await storage.read(url)).text();
    return storage.write(url, `${text}\nand bread`, { contentType: 'text/plain', ifMatch: etag });
  },
  () => storage.head(url),
);
```

For RDF documents, `patch` changes individual statements instead of rewriting the whole file, and
`writeRdf` writes a dataset as Turtle. Both need `ifMatch` too.

`ifMatch: '*'` means "whatever is there" on `write` and `writeRdf`. Avoid it: on Solid it skips
the check entirely, and on LWS it cannot create a missing resource.

## Move and delete

```ts
import type { StorageClient } from '@jeswr/storage-client';

declare const storage: StorageClient;
declare const note: { url: string; etag: string };
declare const archive: string;

if (storage.features.move.state === 'available') {
  const moved = await storage.move(note.url, archive, { ifMatch: note.etag });
  console.log(moved.url); // Keep the returned URL. A Solid copy does not carry its ACL.
}
```

On Solid, a move copies then deletes, changes the URL and can fail halfway. On LWS it needs
MoveResource support. For a separate permanent deletion, pass the observed ETag as in
[chapter 2](02-first-app.md#step-5-delete-a-link). Recursive deletion walks the tree from the
bottom up and can stop partway through.

## Versions and trash

Use the public subpaths with the `storage` you already have. The two services are optional
and independent on both protocols.

```ts
import type { StorageClient } from '@jeswr/storage-client';
import { createTrashClient } from '@jeswr/storage-client/trash';
import { createVersionsClient } from '@jeswr/storage-client/versions';

export function recoveryTools(storage: StorageClient) {
  const { versioning, trash } = storage.features;
  return {
    history: versioning.state === 'available' && versioning.detail.endpoint
      ? createVersionsClient(storage) : undefined,
    bin: trash.state === 'available' && trash.detail.endpoint
      ? createTrashClient(storage) : undefined,
  };
}
```

- **Restore a version.** Show `await history.versions(url)` and let the user select a row.
  `history.restoreVersion(url, row.url)` checks membership and writes the snapshot bytes with
  the current live resource's strong ETag. On a 412, reload and ask again. Never substitute
  the snapshot ETag. The advertised history template must contain one `{resource}`.
- **Undo a move to trash.** Keep the `url` from `await bin.trash(url)` or from a row of
  `await bin.listTrash()`. Pass it to `bin.restore(trashedUrl)` and save the result's `url`.
  Solid restores the old URL. LWS assigns a new one. Review any RDF subjects or references
  tied to the old URL. `bin.purge(trashedUrl)` permanently removes a trashed item.
- **Missing service.** Hide the corresponding action. With unknown or unavailable support
  or no endpoint, the operation rejects with `unsupported` before I/O. Never fall back to
  permanent deletion. The [memory tests](../../tools/guide-examples/test/adoption.test.ts)
  enable `versioning: true` and `trash: true` explicitly and also check the defaults.

## Errors

Every storage failure is a `StorageError` with a `code`, a `status` and the `url`. A call with
bad arguments, such as an edit without `ifMatch`, throws a `TypeError` before any request: that
is a bug to fix, not an error to handle. The codes apps usually
handle:

| Code | What happened | What to do |
| --- | --- | --- |
| `precondition-failed` | Changed since you read it | Re-read and reapply, or ask the user |
| `unauthenticated` | Not signed in, or the session expired | Offer sign-in |
| `forbidden` | Signed in, but no permission | Say so; do not retry |
| `not-found` | It is gone | Remove it from the view |
| `conflict` | A name is taken, or a container is not empty | Pick another name, or delete recursively |
| `unsupported` | This server lacks the feature (`error.feature` says which) | Hide the control |
| `network` | Offline, or the request was aborted | Keep local state; retry if `retryable` |
| `scope` | The URL is outside this storage | Treat it as a bug or a hostile link |

On Solid, `result.allow` can hint at the current user's permissions. A `null` value means
permissions are unknown. LWS always returns `null`.

## Rules of thumb

- Keep the URL and ETag the server gives you, exactly as given.
- One small document per record works well for lists of things. Split very large collections by
  date or by hash; see [solid-scale-and-sharding](../../skills/solid-scale-and-sharding/SKILL.md).
- Every URL you pass must be absolute and inside `storage.root`. The client refuses anything else
  before it sends a request.
- Pass an `AbortSignal` to long reads and listings, and abort them when the view goes away.

Next: [modelling data as RDF](05-modelling-data.md).
