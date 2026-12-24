<!-- AUTHORED-BY Claude Sonnet 5.5 -->
<!-- AUTHORED-BY GPT 6.2 Astra (Codex) -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
# @jeswr/pod-media-store

**Experimental, AI-agent-generated. Security critical.** A generic, framework-free store for
"a binary resource plus one RDF description document" in a Solid or LWS pod. It knows no
vocabulary: the caller injects `parse`, `build` and `locate` for its own description model.
It generalises the app-private store in `apps/pod-photos/src/photos/store.ts`.

All storage I/O goes through `@jeswr/storage-client`; discovery through `@jeswr/pod-type-index`.
There is no raw `fetch`, no RDF construction and no ACL write in this package.

```ts
import { createPodClient } from '@jeswr/storage-client';
import { createTypeIndex } from '@jeswr/pod-type-index';
import { exposureFromOwnerOnly, openMediaStore } from '@jeswr/pod-media-store';
import { checkOwnerOnly } from '@jeswr/pod-access';

const { storage, features } = await createPodClient({ fetch: auth.fetch, storage: storageRoot });
const opened = await openMediaStore<MyModel, MyInput>({
  storage, features,
  typeIndex: createTypeIndex({ storage, features, profile: webId, fetch: auth.fetch }),
  classes: ['https://schema.org/ImageObject'],
  defaultContainerName: 'pictures',
  parse: async (url, body, contentType) => myParse(url, body, contentType), // undefined: not mine
  build: async (url, binaryUrl, input, ctx) => ({ body: myTurtle(url, binaryUrl, input, ctx), contentType: 'text/turtle' }),
  locate: (model) => ({ binaryUrl: model.contentUrl, thumbnailUrl: model.thumbnail }),
  exposure: exposureFromOwnerOnly((url, signal, question) =>
    checkOwnerOnly({ storage, url, ownerWebId: webId, signal, ...question })),
});
if (!opened.ok) throw new Error(opened.error.kind);
const store = opened.value;

const put = await store.put({ bytes: blob, contentType: 'image/png', extension: '.png',
  createdAt: new Date(), description: { title: 'Sunset' }, thumbnail: { bytes: thumb }, signal });
if (put.ok) console.log(put.value.descriptionUrl, put.value.binaryUrl, put.value.existed);
```

Every operation returns `Result<T>`: `{ ok: true, value }` or `{ ok: false, error: { kind, reason, orphans? } }`.
`kind` is the closed union `not-found | conflict | offline | forbidden | too-large | unsupported |
exposed | failed`. `reason` is a fixed vocabulary (a storage 413 is `payload-too-large`, a 507
`insufficient-storage`, any other storage failure `storage`); no server message, URL query or credential is ever
included. An abort is `failed` / `aborted`. No operation throws, whatever it is given.

## Layout and discovery

- The library container is found through the Type Index for the first of `classes` that has a container.
  The Type Index API merges the public and private indexes, so **discovery cannot tell a public-index
  registration from a private one** (a follow-up in `@jeswr/pod-type-index`). Any app that can write the
  public index can therefore register a container that wins the preference below and silently takes over
  as the library (new items go there, and the old library disappears from `list`). The **exposure check on
  the discovered container is the control**: nothing is written into it unless the probe says private, so
  the effect is a library switch or a refused `put`, not a leak. Callers that must pin the library should
  check `store.library` against their expected URL after open. The store compensates in three ways: it registers only in the **private** index (`index: "private"`); when
  several containers are registered it prefers the one called `defaultContainerName`, then the first in
  URL order; and it never writes into a container (the library or a shard) before the exposure probe has
  said it is private (below). A planted registration therefore cannot receive media silently; at worst it
  makes `put` fail closed.
- Nothing is created or registered on open; the first `put` creates `<root>/<defaultContainerName>/` and
  registers every class. On LWS the class is declared in the container's create hint instead. That
  `put` creates and registers the library **before** it asks the probe about it, so on a pod whose root is
  exposed it leaves an empty container behind and then refuses (`exposed`). To decide first, call
  `ensureLibrary` (below) and put only when the answer is acceptable.
- When `classes` gains a class after a Solid library was made, the next `put` also registers the library
  for that class in the private index, so other apps find the new kind of item. It does so only after the
  exposure check, only when the private index already names the library, and best effort: a failure
  never fails the `put`.
- Month shards `<library>/<yyyy>/<mm>/` by the item's UTC creation time, created as needed. Binary,
  thumbnail and description sit side by side in the shard. On Solid shards are matched by URL segment. On
  LWS identifiers are the server's, so after creating a shard the store checks the identifier and, if the
  server picked another, stores the name as the container's title (`setMetadata`); if it cannot, the put
  fails with `failed` / `shard-title` rather than creating shards no later session can find.
- **Not supported: an existing flat or differently laid-out library.** Anything outside `<yyyy>/<mm>/`
  shards (including Pod Photos' present data) is not listed; it is counted as `foreign` in `skipped`. A
  migration is outside this package (known limit, tracked for the Pod Photos port).

## ensureLibrary

`ensureLibrary({ signal? })` returns `Result<LibraryStatus>` with `{ url, created, exposure, probed }`. It finds
the library through the Type Index, or creates it and registers it in the **private** index, without writing any
media, and runs the exposure probe on it. The probe's answer is **returned, not enforced**, so an app can show
the user that exact URL (and its `exposure`) before the first `put`. `put` still fails closed on its own.

- A registered library returns `{ url, created: false, exposure, probed: url }` without writes.
  Adopting an existing unregistered Solid container registers it and also returns `created: false`.
  Concurrent initialisation in one store shares the library and shard containers.
- No library: the storage root is probed first, with `{ forNewMember: true }` as the probe's third argument: a new
  container inherits its parent's access, so the probe may answer for what one would inherit instead of for the
  root's own listing, which many servers make public. Pass it on to `checkOwnerOnly`; a probe that ignores it
  refuses under a publicly listed root. A listed root that passes nothing on is `unknown`, not `exposed`. Only a `private` root, or an `unknown` one for which `allowUnknownExposureFor(root)` returns exactly `true`, allows creation:
  `{ url, created: true, exposure: <probe of the new library>, probed: url }`. An `exposed` root (the override is
  not even asked), an unknown root the caller has not allowed, a missing probe, a throwing probe or a nonsense
  answer create nothing: `{ url: null, created: false, exposure, probed: <root> }` (a failed probe reads as
  `unknown`).
- The library's own probe is the answer after creation (`unknown` if a probe fails); the approval for the root does
  not carry to the library. A `private` answer is cached for `exposureTtlMs`, so the following `put` does not ask
  again. It never writes an access rule, and storage failures are a `failed` result, never a throw. An abort is
  `failed` / `aborted`.

## put

`put({ bytes, contentType, extension, createdAt, description, thumbnail?, signal? })`:

1. The size is checked first (`maxBytes`, `too-large`, from `Blob.size` before any read), then the body is
   read once (see "Large bodies") and its leading bytes are sniffed. The declared type and extension are not trusted: the injected `sniff` (default
   `defaultSniff`) decides; an `undefined` answer is `unsupported`, and a declared type that disagrees with the
   sniffed one is `unsupported` too. A thumbnail is sniffed and validated the same way and must be an image.
   A sniffer receives at most the first `SNIFF_BYTES` (4096) bytes, never the whole body, and the declared
   extension as `hints.extension` (it selects one additional candidate, SPZ, OBJ or ASCII FBX below, whose bytes must check out too; it never
   changes a type that has its own signature). `.jpeg` counts as `.jpg`, and `.aif` and `.aifc` as `.aiff`.
2. SHA-256 (WebCrypto). Names: `<hex><ext>` for the binary, `<hex>-thumb<ext>` for the thumbnail and
   `<hex>` for the description.
3. The probe is asked about the library and the shard (see Exposure) before anything is written into them.
4. The binary is created (on Solid with `If-None-Match: *`). A name already taken is adopted only if the bytes
   there hash to the expected value; otherwise `conflict` / `hash-mismatch` and nothing is overwritten.
5. **Solid: one atomic create.** The description's URL is known (`<shard>/<hash>`), so `build` runs first and the
   complete document is created at that name with create-if-absent. No empty or half-written description is ever
   visible. If the name is taken, the existing description is adopted when it parses and `locate`s our binary
   (`conflict` / `description-mismatch` otherwise); an empty shell left by an older writer is taken over with a
   write conditional on its own ETag.
6. **LWS: create, then fill.** The server picks the identifier, so an empty description is created, `build` runs on
   the returned URL, and the body is written with `If-Match` on that document's own validator (the create
   response's, or a `HEAD`'s when the response had none). A follow-up validator must still match
   a verified empty document before the write. Never `*`. A server that can give no validator fails
   with `no-validator`. If anything fails in between, the empty shell is removed (conditional on the ETag just
   observed, and only while still empty); one that cannot be removed is listed in `error.orphans`, remains
   visible as `pending` in `list`, can be removed with `remove`, and is collected by `sweepOrphans`.
7. **A failed put deletes no media.** Media are named by their content, so on Solid a retry adopts what was left.
   Nothing is deleted by guesswork, so there is no window in which one writer deletes bytes another writer's
   description is about to point at. What a failed put created and left is reported in `error.orphans`; the
   `sweepOrphans` maintenance call removes media no description references (below).

### What a successful put created

`existed` follows the **description**. For a result from this store, a mirror can use `!existed` or
`descriptionStatus === "created"` to record that this call created the description.
`binaryCreated` reports whether this call observed a successful create of the main binary.
The store supplies all three provenance fields on success. They are optional in `PutOutcome`
so older fixtures and producers remain source-compatible.

| Outcome of this call | `existed` | `descriptionStatus` | `binaryCreated` | `attributedToWriter` |
| --- | --- | --- | --- | --- |
| Created the pair | false | `created` | true | `undefined` |
| Created the description over a verified existing binary | false | `created` | false | `undefined` |
| Adopted a complete pair | true | `adopted` | false | From the stored description |
| Restored the binary under another writer's description | true | `adopted` | true | false if identified |
| Restored the binary under this writer's description | true | `adopted` | true | true if identified |
| Filled an existing empty Solid shell using its ETag | true | `filled-shell` | Whether this call observed a binary create | `undefined` |

Earlier 0.1.0 builds returned `existed: false` for a binary repair or a Solid shell fill.
Both now return `existed: true` on success. A repair preserves the existing description.
If the journal cannot withdraw a pending delete, both puts now return `failed` / `journal`.
A retry after journal recovery can fill the still-empty shell.

Filling a shell grants no ownership of the copy. A mirror that deletes only descriptions it
created may therefore leave this copy on the pod.

The same flags apply when different puts win the binary and description creates. The losing
description writer reports the winning document's attribution. On LWS, a new server-named pair
counts as created, and a verified `findByHash` hit counts as adopted.

The store delegates provenance to the model. If your model stores the writer IRI in
`schema:creator`, the typed `@jeswr/solid-creative-assets` model can report it through `locate`.

```ts
locate: ({ asset, thumbnail }) => ({
  binaryUrl: asset.contentUrl,
  thumbnailUrl: thumbnail?.contentUrl,
  attributedToWriter: asset.creator === undefined ? undefined : asset.creator === writerIri,
}),
```

Use a configured writer identifier that the model actually records. Two apps using the same user
WebID as creator cannot distinguish their writes by that value. Omit the flag for missing or
ambiguous attribution. The store accepts only boolean answers from an adopted, parsed description
with validated media links. A rejected thumbnail link leaves attribution unknown.
Any pod writer can assert a creator. Even `attributedToWriter: true` grants no deletion authority,
and a description created by this call can subsequently be shared by other records.

**Thumbnails for items that already exist.** If the description already exists and does not link a thumbnail, the
put adopts it and returns `thumbnailMissing: true` and `thumbnailUrl: undefined` (no thumbnail is uploaded in
that case). Call `attachThumbnail(descriptionUrl, { bytes, mutate })` to store the image and link it through a
conditional edit; `mutate(current, thumbnailUrl)` returns the new description body and must `locate` that URL.

**LWS gap.** The server chooses names, so two puts of the same bytes make two pairs and the store cannot find
the first by name. Inject `findByHash(sha256, signal) => { descriptionUrl } | undefined` to dedupe. A hit is
used only if it is a member of the library, its binary hashes to the expected value and its description
parses. A missing description or a lookup outside the library counts as a miss. Once the store
finds the description, an unreadable or missing binary fails verification and the put returns an error. The same
bytes with `createdAt` in two different months are stored twice (one shard per month).

## Large bodies: memory and size limits

`put` and `attachThumbnail` read the caller's body **exactly once** into one buffer (a `File` is a handle to a
file on disk and may answer a second read differently, which would break content addressing; no engine
guarantee is assumed). The size check, the sniffed head, the SHA-256 and the length used for `build` all come
from that buffer, and what is uploaded is a **fresh `Blob` constructed from that same buffer**, so the bytes
that are hashed are the bytes that are sent. Nothing in the store reads the caller's `Blob` again, and a
caller's `Blob` that answers differently on a later read has no effect. A `Uint8Array` body is hashed in place
and wrapped in a fresh `Blob` the same way.

`@jeswr/pod-auth`'s `auth.fetch` replays a `Blob` body as it is and rejects other body kinds above
`maxReplayBodyBytes` (16 MiB default); because the store always uploads a `Blob`, uploads above 16 MiB work.
storage-client forwards a `Blob` body to `fetch` unchanged on both backends (`create` and `write`).

Real memory behaviour for a body of `n` bytes: one buffer of `n` bytes (the body as read), plus the `Blob`
built from it (the engine may copy rather than share, so count another `n`), plus whatever `crypto.subtle.digest`
copies internally (WebCrypto has no streaming digest and this package adds no hashing dependency). Plan for
about two to three times `n` during a `put`; the buffer is released when the digest is done, and the `Blob`
lives until the upload finishes. A `Uint8Array` input is not copied for the digest but is copied into the `Blob`.
Sizing is checked before reading (`Blob.size`) and again on the length actually read, so a body that lies about
its size is refused after at most one read.

- "Already exists" checks keep their bounded read: an existing binary is read through `maxBytes` (a thumbnail
  through `maxThumbnailBytes`), buffered in chunks and joined, so while that check runs it holds up to the size
  of the existing file, briefly twice. It happens only when a name is taken.

Effective limits: `maxBytes` (default 50 MiB; raise it for larger uploads) and `maxThumbnailBytes` (5 MiB) bound
what is accepted. Above that, the practical ceiling is the largest `ArrayBuffer` the runtime can allocate
(about 2 GiB in some browsers, larger in Node), the memory above, and the server's own upload limit. A server
refusal is reported as `too-large` with reason `payload-too-large` (HTTP 413, will not succeed for this body) or
`insufficient-storage` (HTTP 507, quota; may succeed after space is freed). A `Uint8Array` the caller mutates
during a `put` is the caller's bug.

## Browse library folders

`store.listShards({ signal? })` returns a `Result<readonly YearShard[]>`. Each year has
`{ key, url, months }`, including years with an empty `months` array. Each month is a
`MonthShard` with `{ key, url }`, for example `{ key: "2026/05", url: monthUrl }`.
Years and months are newest first, with URL ordering for duplicate labels. Solid uses
direct child container URL segments. LWS uses the listed display name, falling back to
the URL segment when the server omitted the title. A month URL listed under multiple
years appears once, under its newest year/month key. Folder discovery reads container
listings only and returns an empty array for a missing library.

Pass the exact month URL as `shard` on every page. The store verifies it against the
library listings. Duplicate LWS labels can be selected separately. Both modes count foreign entries encountered during folder discovery.
Item skip counts cover the months visited on that page. An unlisted URL in an existing library fails
with `not-found` / `out-of-scope`. A cursor for another month URL fails with `invalid-cursor`.

```ts
const folders = await store.listShards({ signal });
const month = folders.ok && folders.value[0]?.months[0];
if (month) {
  let cursor: string | undefined;
  do {
    const page = await store.list({ shard: month.url, cursor, limit: 50, signal });
    if (!page.ok) throw new Error(page.error.reason);
    for (const item of page.value.items) show(item);
    cursor = page.value.next ?? undefined;
  } while (cursor);
}
```

Both listing modes stop on a repeated storage page or a chain exceeding 10,000 pages per
container (`failed` / `storage`). Cancellation between pages yields `failed` / `aborted`.
The store keeps the page history for the eight most recently used continuations, keyed by
month URL and page URL. After eviction or reopen, it fetches the saved page directly if its
origin and path match the month's. Cycle detection and page counting then start with the
container and the saved page. A cold cursor for another path fails with `invalid-cursor`.

## list, get, update, remove, attachThumbnail, sweepOrphans

- `list({ shard?, cursor?, limit?, signal? })`: newest shard first, newest first within a shard, `concurrency` description
  reads at a time. The cursor is opaque and carries the shard container's URL, so two containers with one label
  (LWS) are both listed and resume correctly. Each member is checked and fails closed: unparseable descriptions
  are skipped and counted, an empty document counts as `pending`, sub-containers and non-shard children count as
  `foreign`, members outside the shard as `outOfScope`. A media URL a description gives is accepted only inside a
  shard of the library. An offline pod, or one that answers a description with 429, 502,
  503 or 504, fails the page rather than hiding its items.
- `get(descriptionUrl)`: the URL must be a direct child of a shard of the library.
- `update(descriptionUrl, mutate, { signal? })`: conditional on the observed ETag, re-read and reapplied up to
  `updateAttempts` times. `mutate({ url, body, contentType })` returns the new serialised body (or `undefined` for
  no change). The store never rebuilds a description from a parsed value. The result must still parse, and must
  `locate` **the same binary and thumbnail**: an edit cannot repoint an item at another item's media (use
  `attachThumbnail` to add a thumbnail). If the description was deleted after it was read and the server
  answers the conditional write with a **create** (CSS does; see below), the write is taken back (deleted
  conditionally on the version just written, best effort) and the result is `not-found`, never success.
- `attachThumbnail(descriptionUrl, { bytes, mutate, signal? })`: see above. It probes exposure first.
- `remove(descriptionUrl)`: a journalled two-step delete. The entry is recorded with `phase: "intent"`; the
  description is deleted conditionally on its ETag (and only while it still locates the recorded binary); only
  once it is confirmed gone, and not recreated, are the binary and thumbnail deleted (HEAD, then `If-Match`
  delete) and the entry cleared. A definitive failure of the description delete (forbidden, ETag race lost
  repeatedly) withdraws the entry and leaves the item whole; being offline keeps it for `resumePending`.
  An empty (`pending`) description can be removed.
- Only an item's **own** media are ever deleted: in the description's shard, never the description itself or a
  description-typed resource, never an auxiliary name (`.acl`, `.meta`, any dot name), and on Solid only names
  of the form `<description name>[-thumb].<ext>`. On LWS names are opaque, so a description that a writer with
  access to the pod crafted to name another item's media in the same shard can still make `remove` delete
  that media; `update` and `put` never create such a description. This is a known limit.
- `resumePending(signal | { signal?, shouldResume? })`: treats the journal as untrusted (shard and description
  must be inside the library). For an `intent` entry it deletes the description first (if it still locates the
  recorded binary; otherwise the entry is dropped as `rejected`), then the media. The result is
  `{ completed, failed, rejected, skipped, entries }`, with one `{ descriptionUrl, outcome, reason? }` per entry.
  See "Shared copies" below for `shouldResume`.
- `withdrawPending(descriptionUrl, signal?)`: `"withdrawn"` (the record was dropped and the copy stays), `"none"` (no
  record: not an error) or `"incomplete"` (the description is already gone, a half-finished delete: nothing can
  save the copy now, so the record is kept, as phase `deleted`, for a later `resumePending` to clean up the
  leftover media, or for a later `put` of the same bytes to repair the copy and withdraw it). It deletes nothing in
  the pod. `resumePending` with a bad argument (not a signal or `{ signal?, shouldResume? }`) is `failed` /
  `invalid-input`, never a throw.
- `sweepOrphans({ minAgeMs = 24 h, signal? })`: in every shard, deletes media no description references and
  empty descriptions, only if older than `minAgeMs` (the grace period that protects a concurrent put), and
  leaves a shard alone if any description in it cannot be read or understood (`shardsSkipped`).
  Descriptions can link to media in other months. If the sweep skips any shard, it retains
  media in **all** months. It can still remove old empty descriptions in readable shards.
  Retry after restoring access or repairing the descriptions to resume media cleanup.
  A candidate is selected by
  the store's hash name (64 hex characters, optionally `-thumb`, then an extension), whatever its content type, so
  the `application/octet-stream` formats (PLY, SPZ, FBX, PMX, PMD) are collected; on LWS, where the server picks names, a
  resource whose name or display name matches, or one with an `image|audio|video|model` type, is a candidate
  (an LWS orphan with a server-chosen name and an `application/octet-stream` type is not collected).
  Returns `{ deleted, retained, shardsSkipped }`.

### Shared copies: a pending delete can outlive its reason

Resources are named by content hash, so every record that saved the same bytes shares one pod copy (on Solid
`<shard>/<hash>`; on LWS when `findByHash` converges them). A delete is journalled before it is carried out, and
`resumePending` finishes it on a later start. The hazard: a delete is interrupted; the same bytes are saved again
under another record (the copy is adopted); the next start resumes the old delete and destroys a copy that is in
use again. Defences, from innermost out:

1. **The store withdraws the intent when `put` takes the copy.** On Solid the copy's URL is known after hashing,
   so the store attempts to delete the journal entry before writing to the copy. If the journal fails, a
   complete pair stays intact. A binary repair can restore the bytes before returning the journal error.
   An empty shell keeps its ETag and stays empty. Any binary created before the store found that shell
   is reported in `error.orphans`. A freshly created description succeeds (the residual window is a
   journalled intent whose description was already deleted, on a pod whose journal is down). On LWS a created
   pair has a server-chosen identifier, so the journal is not touched (this assumes a server never reuses the
   identifier of a deleted resource for another); a `findByHash` adoption withdraws before it reports success.
2. **One copy, one operation at a time (per store instance).** `put`, `remove`, `update`, `attachThumbnail`,
   `resumePending` (each entry), `withdrawPending` and `sweepOrphans` (each candidate medium) take the copy's
   lock, keyed by the canonical URL. A `remove` racing a `put` of the same bytes cannot leave a description
   without its binary: the put waits, then finds the copy gone and writes a whole new pair. A waiter that aborts
   leaves the queue without releasing the copy. A request that hangs holds its copy until it settles or its
   caller aborts (there is no store-side timeout; pass `signal` and abort). `resumePending` re-reads the journal
   for each entry and again immediately before EACH destructive request, so a withdrawal (by a put, by
   `withdrawPending`, or by another instance sharing the same journal) ends the entry as `skipped` /
   `withdrawn`. Two instances with SEPARATE journals, or two devices, have only the server's conditional
   requests: the description delete is conditional on its ETag but a re-created description has identical URLs,
   so share one journal (or use the veto) across instances.
3. **`shouldResume(entry)`: a per-entry veto**, for the caller who knows better than the journal (it keeps its own
   records of what is in use). It is called with `{ descriptionUrl, shardUrl, binaryUrl?, thumbnailUrl?, phase,
   sha256? }` (frozen; `sha256` is the content hash from the name on Solid and absent on LWS), immediately before
   each destructive request: the description delete (not asked when the description is already gone), then each
   media delete. `true` proceeds; `false` skips the entry and leaves its journal record untouched
   (`skipped` / `vetoed`); `"withdraw"` skips it AND drops the record (`skipped` / `withdrawn`); a throw, a
   rejection, or any other answer counts as `false` (`skipped` / `veto-error` when it threw) and does not stop
   other entries; an abort is honoured, including while the veto is pending. The description delete is the
   point of no return: the store records phase `deleted` right after it, so a veto that then says no leaves the
   entry (and, on LWS, a restart still finds it). While a veto runs, any other store call on the same copy fails
   fast with `conflict` / `reentrant` instead of queueing; keep it quick and answer from memory.
4. **`withdrawPending(descriptionUrl)`** when the caller decides outright that a copy must live: call it as the
   record that now uses the copy is saved. See its result values above.
5. **`sweepOrphans` respects both**: it re-checks, under the copy's lock, that no description now names the
   medium (Solid), and never deletes media a pending journal entry (vetoed or not) still names.

A skipped entry stays in the journal, so a later `resumePending` without the veto (or with one that now answers
`true`) finishes it. Lock keys and journal keys are the canonical URL form (`new URL(url).href`).

## Exposure

`@jeswr/pod-access` has a read-only effective-access query, `checkOwnerOnly`. `exposureFromOwnerOnly(check)`
adapts it (structurally) to `(containerUrl) => 'private' | 'exposed' | 'unknown'`. The store **fails closed**:
before writing into the library and before writing into a shard (`put`, `attachThumbnail`) the probe must say
`private`. `exposed` refuses with `exposed` / `library-exposed`. Anything else (`unknown`, a probe that throws,
any other value, or no `exposure` option at all) refuses with `exposed` / `exposure-unknown`, unless the one
exception below applies. A `private` answer is cached per container for `exposureTtlMs` (default 60 s); an
inconclusive answer is never cached. `checkExposure()` runs the probe on demand (on the library or, before one
is known, for what a container made in the storage root would inherit; a failed probe reads as `unknown`). An
existing unregistered folder can have rules of its own, so after `ensureLibrary` show the `exposure` it returned. `exposureFromOwnerOnly` returns `unknown` only for a
check that completed and could not tell; a check that throws or rejects is rethrown, which the store treats
as a failed probe that `allowUnknownExposureFor` can never lift. The package never writes `.acl` or `.acr`. On LWS the
adapter answers `unknown`, so LWS needs `allowUnknownExposureFor` or a probe of the caller's own.

`allowUnknownExposureFor?: (containerUrl: string) => boolean | Promise<boolean>` is the per-container override.
It is consulted only when the probe answered exactly `"unknown"` for that container (the library or one shard):
never for `"exposed"` (not even asked), and never for a missing probe, a probe that threw or an answer that is
not one of the three states (those stay refused). Only the value `true` lets the write proceed; `false`, a
throw, a rejection and any other value (a string, a number, `undefined`, an object) count as `false`, and its
errors are never surfaced. It is asked afresh for every refused write and the answer is never cached, so
approving the library does not approve its shards, or the reverse. There is no store-wide switch.

## Default sniffer

`defaultSniff(bytes, hints?)` is a short allowlist of magic bytes: PNG, JPEG, GIF, WebP, AVIF, HEIC, MP4, M4A,
QuickTime, WebM, GLB, MP3, WAV, Ogg Vorbis/Opus, FLAC, raw AAC, AIFF/AIFC, PLY, binary FBX, PMX, PMD and, only
when the declared extension names them, SPZ, OBJ and ASCII FBX. SVG, HTML, XML
and script types are never returned, and bytes carrying markup in the first 512 bytes (an XML prolog in the
first 64) are refused, with NULs ignored so UTF-16 markup is seen. It looks at the first 4096 bytes only, and
takes fewer than that for the whole file. What lies beyond them is not checked, for any format.

| Format | Stored type | Extension | Recognised by |
| --- | --- | --- | --- |
| Raw AAC (ADTS) | `audio/aac` | `.aac` | Consecutive frames, at least three |
| AIFF, AIFC | `audio/aiff` | `.aiff` | `FORM` kind and a plausible `COMM` chunk |
| OBJ | `model/obj` | `.obj` | Declared `.obj` and a line grammar |
| FBX, binary | `application/octet-stream` | `.fbx` | Magic, version and first node record |
| FBX, ASCII | `application/octet-stream` | `.fbx` | Declared `.fbx` and its opening statements |
| PMX, PMD (MikuMikuDance) | `application/octet-stream` | `.pmx`, `.pmd` | Magic, version and header fields |
| PLY | `application/octet-stream` | `.ply` | Magic and `format` line |
| SPZ | `application/octet-stream` | `.spz` | Declared `.spz` and a container header |

- **Raw AAC.** Every ADTS header in the window must be valid, repeat the 28 fixed bits of the first and sit where
  the previous frame's length puts it, from the first byte on. At least three are needed: 36 sync bits plus the
  repeated fields. MP3 cannot match (its layer bits are never 00). Behind an ID3v2 tag the same
  frames are looked for where the tag ends; three of them must fit in the 4 KB window. Behind a
  longer tag, or a second one, the file is still taken for MP3, and `@jeswr/pod-media-loader` then refuses to play it. AAC in MP4 is `.m4a`. A short file with a trailing ID3v1 tag is refused.
- **AIFF and AIFC.** The chunks are followed by their own lengths to `COMM`, which must lie whole within the
  window and state at least one channel, a sample size and a rate from 1 Hz to 4 MHz that the format allows.
  A file with more than about 4 KB of other chunks first is refused. AIFC is stored as `.aiff` too, because
  AIFC data under an `.aif` or `.aiff` name is common and players read the form's own kind.
- **OBJ.** The text must be valid UTF-8 with no control character and no `<` anywhere in the window, so no markup
  fits in it. Each complete line must be a comment or a well-formed `v`, `vn`, `vt`, `vp`, `f`, `l`, `p`, `o`,
  `g`, `s`, `usemtl` or `mtllib` statement, or one of the display statements (`lod`, `bevel`, `usemap` and so on);
  one leading byte order mark is allowed. Three vertices are needed, and an element too when the whole file is
  seen. Free-form surfaces, line continuations (`\`), names in another encoding and a header comment that
  leaves no room for three vertices are refused.
- **FBX.** Binary: the 23-byte magic, a version from 6000 to 7999 and a first node whose name and lengths are
  consistent. ASCII: plain text (the OBJ rules) that opens with `; FBX 7.x.y project file` (or 6), then
  `FBXHeaderExtension: {` and an `FBXVersion` within the window.
- **PMX and PMD.** PMX 2.0 or 2.1 with its eight setting bytes in range. PMD 1.0 with a vertex count its indices
  can address.
- **One file only.** OBJ, FBX, PMX and PMD can name material and texture files. The store keeps the model file
  alone, and a consumer must not fetch the names in it.
- **Still refused.** glTF JSON (it usually needs separate `.bin` files that nothing in the window rules out, so
  the copy could be an empty model; use GLB), the motion formats VMD and BVH and CSV (the asset model has no
  kind for them), BMP, TIFF, AVI and Matroska.

- **PLY** (`.ply`): the ASCII magic `ply` and a newline (`\n` or `\r\n`), then complete printable-ASCII header
  lines in which, after any `comment` / `obj_info` lines, the `format ascii|binary_little_endian|binary_big_endian
  1.0` line appears within the bytes sniffed (4096). Anything else before `format`, a cut-off format line or
  a non-printable header byte is refused; the markup guard applies as for every type.
- **SPZ** (`.spz`, compressed 3D Gaussian splats): accepted **only** when the caller's declared extension is
  `.spz` (any case, dot optional), never as a general gzip type. The public format documentation
  (nianticlabs/spz) specifies version 4 as a plaintext 32-byte header starting `NGSP` with version 4 (little endian) and an SH
  degree of at most 4, followed by ZSTD streams, and versions 1 to 3 as one gzip member. Both are accepted for
  `.spz`: the gzip form needs the deflate method byte and no reserved flag bits; the `NGSP` form needs a
  version of exactly 4.
- **Content type.** No IANA registration was found for PLY, SPZ, FBX, PMX or PMD (the registry itself was not
  reachable from the authoring environment; the copy of it in the `mime-db` package lists none). They are
  therefore reported as `application/octet-stream`, told apart by the extension (on a server
  that picks its own names, such as LWS, the stored URL may not carry it), and that is the declared type
  `put` expects. `application/octet-stream` is also the type a browser never renders; `model/fbx` and
  similar names are in use but unregistered. `audio/aac` and `model/obj` are registered. `audio/aiff` is not
  (nor is `audio/x-aiff`): it is the name the WHATWG MIME Sniffing standard gives AIFF.
- **Older readers.** Descriptions are unaffected (`schema:encodingFormat` is free text) and listing never sniffs, so
  an older version lists, reads, updates and removes these items. An older `@jeswr/pod-media-loader` answers
  `unsupported-type` for them, or an opaque blob with `inert`. An older store refuses to `put` them.
- **Why a gzip that inflates to markup is acceptable.** The sniffer sees only the compressed bytes, so a
  `.spz` gzip whose inflated head is markup is accepted as opaque bytes. Likewise `.spz` accepts **any**
  gzip member or any bytes with an `NGSP` version 4 prefix as opaque data, not only valid splats: the store
  never inflates, decodes or renders it, and a consumer that does inflate it must bound the output (a small
  gzip can inflate to far more than `maxBytes`) and validate the inner header. That is harmless for a type that is never
  rendered as a document: it is stored and served as `application/octet-stream` (a browser does not sniff
  that into HTML, especially with `X-Content-Type-Options: nosniff`), and its only consumer decodes it as
  gaussian-splat data, not markup. The markup guard still refuses compressed bytes that carry markup in their
  first 512 bytes. Consumers must keep serving it as `application/octet-stream` and must not inflate it into
  a document.

## Against a real server (Community Solid Server 7.2.0)

`tools/storage-conformance/integration/pod-media-store.test.ts` runs this package against the file-backed CSS the
conformance tool already starts (`cssTarget`), with the real DPoP `auth.fetch`, `createPodClient`, `createTypeIndex`,
SDK-serialised Turtle descriptions and `exposureFromOwnerOnly(checkOwnerOnly)`. It is opt-in:
`pnpm --filter @jeswr/storage-conformance run test:media-store` (not part of `test`). What a real server does
that the memory pod does not:

- **Access model unknown.** CSS 7.2.0 advertises no access-control model, so with discovered capabilities
  `checkOwnerOnly` answers `unsupported-model` and the store sees `unknown` (it fails closed, and `ensureLibrary`
  creates nothing). The test tells `pod-access` the model (WAC, as `acpDialect` is given) and the probe then says `private`.
- **ETags.** Strong on GET and HEAD of resources and containers; **none** on the PUT, POST and DELETE responses,
  so storage-client follows with a `HEAD` (`etagSource: "follow-up"`).
- **Status codes.** Create 201; overwrite and delete **205**; create-if-absent (`If-None-Match: *`) on an existing
  name 412; a stale `If-Match` on PUT or DELETE 412; creating a container that exists 409 (mapped to `conflict`).
  `If-Match: "<etag>"` on a **missing** resource is a 201 create, not a 412: see the `update` note above.
- **`Slug`.** Honoured on POST (percent-encoded in `Location`); a taken slug is not an error, the server picks a UUID
  name; `..` is 400. The store creates Solid resources with a conditional PUT at a known name and does not use POST.
- **Listings.** Turtle for `text/turtle` and `*/*`, also JSON-LD and N-Triples. Members carry no auxiliary resources
  (`.acl` and `.meta` are not listed), and `modified` is present, so `sweepOrphans` ages candidates correctly.
  Deleting a resource leaves no `.meta` or `.acl` behind.
- **Type Index.** The first private registration creates `settings/`, `privateTypeIndex.ttl` and `prefs.ttl` and edits the
  profile card (205).
- **Large bodies.** A 20 MiB PNG goes through `put` as a `Blob` (201, byte-identical on the server). The same
  size as a `Uint8Array` straight to `auth.fetch` is refused above its 16 MiB replay limit.

## Containment

`isInsideLibrary(libraryUrl, url)` is the pure path check (Solid): same origin, a real segment boundary, absolute
`http(s)`, no credentials, query, fragment or backslash, no percent-encoded `.` `/` `\` `?` `#` or control
character, no `.`/`..`/empty segment, no dot-prefixed name below the library (`.acl`, `.meta`), and not the
library itself. `store.isInsideLibrary(url)` uses it on Solid. LWS identifiers are opaque, so there it answers
`true` only for URLs this store created or listed itself; the async operations prove containment through
`storage.parentOf`.

## Limits

- No offline outbox (writes fail with `offline`); no collection membership clean-up on delete.
- The cursor is positional within a shard, so items inserted while paging can shift a page by one.
- A cursor, a journal entry, a type index entry and a description are all untrusted input.
- Fit for Pod Photos: its `PodStore` is dataset based, flat and holds description-only items (albums); this
  package needs a binary and `yyyy/mm` shards, so porting it needs a data migration and a model for
  description-only items. Not done here.
- Each `list` page re-lists the library and year containers; large libraries cost listing requests.

<!-- AUTHORED-BY GPT 6.2 Astra (Codex) -->
## Project documents

Use `@jeswr/pod-media-store/documents` for an editable JSON board, scene or timeline. The
store uses the project-document model from `@jeswr/solid-creative-assets` and writes Turtle.
The description and its JSON sibling keep their URLs across edits.

```ts
import { openProjectDocumentStore } from "@jeswr/pod-media-store/documents";

const library = await mediaStore.ensureLibrary();
if (!library.ok || !library.value.url) throw new Error("Library unavailable");
const opened = openProjectDocumentStore({
  storage, typeIndex, exposure, libraryUrl: library.value.url,
});
if (!opened.ok) throw new Error(opened.error.reason);
const documents = opened.value;
const board = {
  localId: copyRecord.id, // persisted when this board was first copied
  name: "Colour studies", hasPart: [savedPhotoDescriptionUrl + "#it"],
  dateCreated: createdAt, dateModified: editedAt, schemaVersion: "1",
  json: JSON.stringify({ sections: [], items: {} }),
};
const saved = await documents.put(board);
if (!saved.ok) throw new Error(saved.error.reason);
const edited = await documents.put({
  ...board, name: "Evening colours", dateModified: new Date(), ifMatch: saved.value.version,
});
if (!edited.ok && edited.error.kind === "conflict") showConflict();
```

Mint a random ID with `crypto.randomUUID()` on first copy. Persist it in the caller’s copy
record before writing and reuse it across devices copying the same board. Machine-local
board numbers can collide. For a nonempty, well-formed Unicode ID the key is the lowercase
SHA-256 of the UTF-8 encoding of `JSON.stringify([storage.root, localId])`. The storage root
namespaces the key independently of the signed-in WebID. On Solid the files are
`<library>/projects/<key>.ttl` and `<key>.json`. A key listed from the older ID-only
layout still works with `get`, `recover` and `delete`.

- `put(input)` writes a `schema:CreativeWork` at the description’s `#it`, with name,
  dates, a sorted set of `hasPart` IRIs, optional `schemaVersion`, `encodingFormat`
  and the JSON sibling’s `contentUrl`. The caller supplies JSON object text up to
  **2 MiB measured in UTF-8**. Member IRIs must belong to the storage root and may
  have a fragment such as `#it`. The store never fetches members.
- Omit `ifMatch` for a create. For an update, pass both strong ETags from the last
  successful put or read. The store reads the approved model under those validators,
  then replaces the description. ArtCraft owns the whole description. Omitting
  `creator` or `additionalType` preserves that field, passing an IRI sets it, and
  passing `null` clears it. Other triples, including foreign `schema:text`,
  `schema:keywords` and statements about other subjects, are discarded on update.
  Verification compares the parsed model and the exact JSON text.
  A read-back mismatch returns `conflict / verification-failed`.
- `get(localId)` returns the parsed JSON object as `content`, the parsed `description`,
  both URLs, the hashed `key` and both validators. An active journal returns
  `conflict / description-pending`. The error includes the journal’s `startedAt` and
  `lastProgressAt` when available, in Unix milliseconds from the writer’s clock.
- `list()` follows the listing pages once. An `ok` item has the key, both URLs, the
  description and the version. It gets the JSON validator by HEAD. A `pending` or
  `damaged` item carries its key. Pending items also carry the journal timestamps
  when available. If a listed sibling returns 404 during the description GET or JSON
  HEAD, the listing skips that key. Authentication, permission and transient storage
  errors fail the listing. Summaries reflect the listing observed during the walk.
  Use `get` to validate and read the payload. Any listed `{ key }` works with `get`,
  `recover` and `delete`.
- `delete(id, { ifMatch?, signal? })` deletes JSON first, then RDF. BoardMirror and UI
  callers deleting a healthy board should pass `{ ifMatch: version }` from the revision
  the user saw. A newer edit then causes a conflict. Bare `delete(id)` is a force-delete
  of the revision the store observes, which can include another device’s latest edit.
  Reserve it for a damaged board after explicit user confirmation. Delete uses
  a JSON HEAD and a negotiated RDF GET without parsing either body, so an out-of-profile
  description or corrupt payload can still be removed. It only deletes this key’s
  listed siblings. Deleting an absent board succeeds. As with media removal, **delete remains available when either
  container is exposed or its exposure is unknown**. Access control on the pod still applies.
- `recover(id, signal?)` (also `abandon`) reclaims an interrupted operation without its
  original input. A successful recovery of a readable journal returns the timestamps
  observed before recovery. A successful recovery with no readable journal returns `undefined`.
  `startedAt` records the reservation and `lastProgressAt` refreshes on each claim.
  Legacy journals may omit these fields. BoardMirror should allow several minutes
  since `lastProgressAt` before reclaiming a journal (for example, five minutes).
  The timestamp can stay fixed throughout a live upload. Allow for a slow 2 MiB
  upload and clock skew between devices when choosing the threshold. Read the resulting version
  before submitting another edit. All operations return the media store’s `Result`.

**Exposure and discovery.** Before a put or recovery that republishes a backup, the store
checks the library and the projects container, including the media store’s per-container override for unknown
exposure. The probe covers containers only. An individual JSON file, description or journal
can have its own ACL granting broader access. On Solid the store registers the projects
container for `https://schema.org/CreativeWork` if the private type index lacks it.

**Interruption and recovery.** A temporary `<key>.txn` reserves the pair. A writer prepares
the reservation after checking the preconditions. It records a hash of the exact JSON
and the merged model, including inherited fields. Updates save the prior JSON and
model when their combined, JSON-escaped backup fits in **256 KiB of UTF-8**. Larger
boards can still be updated up to the **2 MiB JSON** and **1 MiB description** limits.
A journal read or write is limited to **264 KiB**. Deletes always use a metadata-only
journal. An identical put or delete can resume using its original inputs.

Recovery releases an unprepared reservation without changing either file. For a
prepared put, it keeps a pair matching the target or base and removes remnants of an
incomplete create. For a torn update it restores the saved base if the write gate
permits. When the backup is absent, unreadable or too large, or the gate refuses,
recovery releases the journal and leaves the siblings as found. For a readable update
journal, `rollbackSkipped: true` tells the caller that recovery could neither verify
nor restore the pair. The JSON can contain the new board while the description still
lists the old `hasPart` members, even when `list()` reports `ok`. On this signal,
BoardMirror and other callers must read the current version and immediately re-put
the board and its members from local state using that version as `ifMatch`. Suspend
all `hasPart`-based reference counting and media sweeps until the put succeeds,
including if a read or write fails. Retrying the original put before recovery can
also finish a large update that has no backup.

Recovery finishes a prepared delete if each remaining sibling still has its recorded
validator. A changed sibling causes recovery to release the journal and leave the
survivors alone. All repairs check the journal ETag, current bindings and member
validators. With no journal, a lone JSON sibling, a lone description or an invalid
pair returns `failed / description-invalid`. Recovery preserves the surviving files.
Use an explicit `delete(id)` to remove them. Clients reading
individual files directly can observe the interval between writes.

Solid named creates use `If-None-Match: *`. On LWS the server assigns identifiers on POST.
The store binds logical names to those URLs with `If-Match` on the parent linkset and checks
both listing and parent before using a binding. Recreating a missing sibling during rollback
can give it a new LWS URL. The restored description links to that URL. An uncertain publication
reports known unconfirmed resources in `error.orphans`.
