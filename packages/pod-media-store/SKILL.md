---
name: pod-media-store
description: Use when storing, listing, editing or deleting a binary plus its RDF description document in a Solid or LWS pod with @jeswr/pod-media-store, wiring its parse/build/locate callbacks, exposure check or delete journal, or maintaining this package.
---
<!-- AUTHORED-BY Claude Sonnet 5.5 -->
<!-- AUTHORED-BY GPT 6.2 Astra (Codex) -->
<!-- AUTHORED-BY Claude Opus 5.6 -->

# @jeswr/pod-media-store

Read README.md before changing this package. It is security critical: keep 100% statement, branch,
function and line coverage (`vitest.config.ts` enforces it) and never auto-merge.

### Read-only folder browser

Use `store.listShards({ signal })` to get years with their month containers. Both have
a `key` and a `url`; each year's `months` array includes the listed `yyyy/mm` keys.
Call `store.list({ shard: month.url, limit, cursor, signal })` with the same month URL on
each page. Use the URLs returned by discovery so equal LWS titles remain distinct. Empty
libraries and years are valid. Propagate a failed listing, including a cycle, a page cap
or an abort. The ordinary and scoped walks use the same candidate and skip rules.

On LWS, `listShards()` trusts the server's year listing to identify month containers
within the storage. Use those URLs for navigation. Make authorisation decisions
independently of a URL's presence in the listing.

Rules that must survive any change:

- Storage I/O only through the public `StorageClient` (`createPodClient`); discovery only through
  `@jeswr/pod-type-index`. No raw `fetch`, no quads, no regex over Turtle, no ACL writes. The generic media store caller injects
  `parse`, `build` and `locate`; if something needs RDF in `src`, stop and extend the caller's model instead.
- Use the URL a create returned, except where the name is exact (Solid) and the URL is known before the create:
  the description at `<shard>/<hash>`, created atomically with its whole body. Never leave an empty description on
  Solid. On LWS the empty shell is filled with a write conditional on its own validator, never on `*`.
- Never delete media on a failed put (no compensation): media are content-named, so retries adopt them. The only
  thing a failed put removes is an empty LWS shell it made itself, and only while still empty. `sweepOrphans`
  (age-gated, media retained across all shards when any description is unreadable) is the cleanup.
- Every outcome is a `Result` with the closed error union. Messages, URLs with queries and credentials never
  appear in an error. An abort is `failed` / `aborted` and outranks other errors. No operation throws.
- Verify an existing binary's SHA-256 before reusing it. Adopt a description only after it parses
  and `locate`s the verified or newly uploaded binary. Preserve the adopted document.
- For a successful `put`, `!existed` is equivalent to `descriptionStatus === "created"`.
  Adopting a valid description gives `"adopted"`, including after losing the create race.
  Filling a pre-existing empty Solid description on its ETag gives `"filled-shell"`. Both
  report `existed: true`. `binaryCreated` records an observed main binary create independently.
  A restored binary under either writer's description gives `"adopted"` and `binaryCreated: true`.
  A verified `findByHash` hit gives `"adopted"` and `binaryCreated: false`.
- `locate` may supply `attributedToWriter` from the parsed model's existing writer provenance.
  Match an exact configured identifier. Return `undefined` for absent or ambiguous attribution.
  Report attribution only for a validated, adopted description, including the winner of a race.
  A creator claim cannot authorize deletion of a shared copy.
- `remove` and `resumePending` delete the description first (conditional on its ETag, still locating the recorded
  binary), and media only after it is confirmed gone and not recreated. Media deletes are limited to the item's own
  shard, never a description-typed resource, never dot names, and on Solid only `<description name>[-thumb].<ext>`.
- `update` may not change which binary or thumbnail a description locates; `attachThumbnail` is the one way to add one.
- Media URLs from a parsed description are trusted only inside a shard of the library (`shardOfMember`). On Solid
  that is a path check; on LWS identifiers are opaque, so containment is proven with `storage.parentOf` or by
  having listed or created the resource this session.
- The journal, cursor, type index and descriptions are untrusted input. `resumePending` acts only inside the library.
- Copies are shared: content-named media serve every record that saved the same bytes. A journalled delete must not
  outlive that. On Solid, `put` attempts to withdraw a copy's pending delete before writing to the copy.
  If withdrawal fails, adoption and shell fills fail closed. The shell stays empty for retry and the error
  reports any binary created before finding the shell. A fresh description can still succeed.
  Everything on one copy (`put`, `remove`, `update`,
  `attachThumbnail`, each `resumePending` entry, `withdrawPending`, each sweep candidate) runs under one per-store
  lock keyed by the canonical URL, which is released only when its queue drains (an aborted waiter never frees it).
  `resumePending` re-reads the journal entry before EACH destructive request, writes phase `deleted` right after
  the description delete, and takes `{ signal?, shouldResume? }`: the veto answers `true`, `false` or `"withdraw"`
  and any other store call on its copy fails with `conflict`/`reentrant`. `withdrawPending(url)` answers
  `withdrawn`, `none` or `incomplete`. `sweepOrphans` skips media a pending entry names and re-checks under the lock.
- Exposure fails closed: the probe must say `private` for the library and for the shard before a write;
  `unknown` refuses unless `allowUnknownExposureFor(containerUrl)` returns exactly `true` for that container;
  `exposed`, a missing probe, a throwing probe and a nonsense answer always refuse (the override is not even
  asked); a throwing or non-boolean override is `false`; the override is asked per refusal and never cached;
  only `private` is cached. Registration is private-index only.
- `ensureLibrary` finds or creates (private-index registration) the library without writing media and RETURNS the
  probe's answer for it (`{ url, created, exposure, probed }`), never refusing. It creates a missing library only
  when the storage root probes `private`, or `unknown` with `allowUnknownExposureFor(root)` exactly `true`; an
  exposed or unprobeable root creates nothing (`url: null`, `probed` is the root). It never writes an access rule.
  `put` is unchanged: it creates the library first and probes after, then fails closed.
- A conditional `update` write that the server answers with a CREATE (`created: true`, CSS does this for an
  `If-Match` on a deleted resource) is undone (conditional delete, best effort) and reported `not-found`.
- The caller's body is read EXACTLY ONCE (a `File` may answer later reads differently). Size, sniff head
  (`SNIFF_BYTES` = 4096, plus the declared extension as `hints.extension`) and SHA-256 come from that one buffer,
  and storage-client is given a fresh `Blob` built from it (also for a `Uint8Array`), so hashed bytes are sent
  bytes and `auth.fetch` replays it above 16 MiB. Never read the caller's `Blob` again, and never claim a
  `Blob` is immutable. A storage 413 is `too-large` / `payload-too-large`, a 507 `insufficient-storage`.
- `exposureFromOwnerOnly` rethrows a throwing or rejecting check (a failed probe, never overridable); only a
  completed "cannot tell" is `unknown`. Discovery cannot tell public-index from private-index registrations:
  the exposure probe of the discovered container is the control. Before a library exists the probe is asked about
  the root with `{ forNewMember: true }`: pass that third argument on to `checkOwnerOnly`. `sweepOrphans` selects by hash name, not type.
- `.spz` accepts any gzip or `NGSP`-prefixed bytes as opaque data; the store never inflates it, a consumer must.
- The default sniffer never returns SVG, HTML or XML types and refuses bytes carrying markup in the first 512
  bytes; MP3 needs an ID3v2 header or two consecutive valid frames. PLY needs `ply` + newline and a `format`
  header line; SPZ (gzip or `NGSP` v4) only when the declared extension is `.spz`. Raw AAC (`audio/aac`) needs
  three consecutive ADTS frames with equal fixed headers; AIFF/AIFC (`audio/aiff`, `.aiff`) a valid `COMM`
  chunk; binary FBX, PMX and PMD their magic and header fields. OBJ (`model/obj`) and ASCII FBX are plain text:
  they need the declared extension, a line grammar, valid UTF-8 and no `<` in the window. PLY, SPZ, FBX, PMX and
  PMD are reported as `application/octet-stream`. No glTF JSON, VMD or BVH.
- Pass the declared extension through as it is (`put({ extension })`, or `defaultSniff(head, { extension })`):
  without it OBJ, ASCII FBX and SPZ are `unsupported`. Pass the SNIFFED type and extension to `put`.
- When adding a format: add it after the existing checks, so no recognised bytes change type; prove every
  comparison in `sniff-audio.ts` and `sniff-model.ts` with a test that fails when it is mutated.
  `sniff-audio.ts` is the same file in `packages/pod-media-loader`; the root parity test fails on drift.

Test pattern: the storage-client memory pod in both `solid` and `lws` modes (`test/support.ts` has the harness,
fault injection `intercept`, `serverNames` for an LWS that picks its own names, and `withoutResponseEtags` for a
server such as CSS whose create responses carry no ETag). Run the put and remove suites under that wrapper too.
`tools/storage-conformance/integration/pod-media-store.test.ts` is the opt-in real-CSS lane (`test:media-store`);
re-run it after changing any storage call or status handling. `src/review.test.ts` holds the regressions for the independent review; mutate the adoption checks, the
conditional-write validators, the containment and delete-scope checks and the exposure gate after edits and
confirm tests fail.

<!-- AUTHORED-BY GPT 6.2 Astra (Codex) -->
## Project document store

Use `openProjectDocumentStore` from `@jeswr/pod-media-store/documents` for mutable JSON
projects. Pass the resolved media library URL, its storage client, type index and exposure
probe. The store owns Turtle serialization and parsing through the
`@jeswr/solid-creative-assets` project-document model. See the README for an example.

- Mint a random ID on first copy, persist it and reuse it. The stable logical names hash
  the storage root and ID. Validate members against that root and enforce the 2 MiB
  UTF-8 JSON limit. Resolve content only through the project’s own listed sibling.
- Updates require both strong ETags. Merge caller-owned fields into the approved model,
  preserve omitted `creator` and `additionalType`, clear them on explicit null and treat
  `hasPart` as a set. Rebuild the model and verify parsed fields after writes.
- Keep the conditional journal until both halves are committed. A caller can retry with
  identical inputs, or recover by ID or listed key. Reclaiming a journal checks its own
  ETag. Compare the merged model and JSON with the target or base before releasing a
  put journal. Limit escaped backups to 256 KiB and journal I/O to 264 KiB. Respect
  the recorded start and last-progress times when deciding whether a writer has stopped.
  Validate backups through the model and condition every repair on observed revisions.
  On `rollbackSkipped`, immediately re-put local board state with fresh validators.
  Defer all `hasPart`-based sweeps until the put succeeds.
- List the directory once, reporting healthy, pending and damaged keys. Read summaries
  with a JSON HEAD. A full get checks the pair and revalidates the negotiated RDF.
- Apply the write exposure policy on both containers for put and backup restoration. Delete stays
  available on exposed or unknown containers. Use a metadata-only journal for every delete.
  Finish deletes whose surviving siblings match the base. Release a journal when the
  gate refuses rollback. Delete JSON first, then RDF. LWS requires listed, bound children and conditional linkset updates.
- BoardMirror and UI callers deleting a healthy board should pass `{ ifMatch: version }`
  from the displayed revision. Bare `delete(id)` is a force-delete of the observed
  revision. Reserve it for damaged boards after explicit user confirmation. Recovery
  preserves a lone sibling when there is no journal.
