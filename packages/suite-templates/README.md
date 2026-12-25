<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
# @jeswr/suite-templates

Reusable templates for Docs, Sheets, Notes and Tasks. Built-ins are neutral Markdown,
task titles, or for Sheets just an id: Sheets builds that workbook itself. Consumers convert
these through their own app models.

A release of the Templates ontology made in [Concord](https://github.com/standards-concord/standards-concord), copied into `codegen/concord/` and pinned in `codegen/concord.json` through [`@jeswr/concord-models`](../../tools/concord-models/README.md), and `codegen.config.json` generate the metadata
model in `src/generated/`. No federation sector currently describes app templates.
The profile uses `https://jeswr.org/ns/templates#Template`, a subclass of
`schema:CreativeWork` (also an extra type on metadata); `schema:about` is narrowed to four app slugs,
`schema:genre` stores category, `schema:text`/`schema:image` preview, `schema:url` content,
and Dublin Core stores author and timestamps. Regenerate with `pnpm run codegen`;
the drift test compares every artifact byte for byte.

`createTemplateStore({ storage, profile, fetch, ensurePrivateAccess, onEntryError? })` lists, reads, saves and deletes
metadata in the dedicated-class collection, conventionally `<storage>/templates/`. Each save creates an independent content snapshot
through the caller's `(resourceUrl, { copyImages }) => { body, contentType, previewText? }` builder, then publishes
metadata. All writes use observed strong ETags. Pass a profile to register the container
in the private Type Index. Discovery and permissions errors propagate; only 404 is empty.
Deletion conditionally removes metadata, its in-collection content snapshot and its copied
images (siblings named `<id>.asset.*`; LWS keeps those names in resource metadata). Only
`*.template.ttl` metadata (including LWS display names) counts toward the 1,000-record
limit. Invalid entries are skipped and reported to `onEntryError` (default: console.warn).
Discovery is cached per account store; LWS collection names alone are never adopted.
Registrations that are missing, outside the storage or not containers are skipped, so a
deleted collection is recreated. A new collection is registered before access is verified,
because Solid servers drop the creation type link and the index is then the only way back.
Registration is best-effort: a failure never blocks saving, listing or reading, only its
error code is kept (`store.registration` is `pending`, `registered`, `unavailable` or
`failed`), `onRegistrationError(reason)` is called, and `retryRegistration()` tries again.
Access is still verified before any content write, and registration only ever targets the
private index. A Solid WebID outside the storage cannot use this pod's Type Index (the SDK
throws a `scope` error at construction); the store then opens with registration
`unavailable`.
Index lookup failures fall into three groups. `not-found`, `scope` and `unsupported` mean there
is no index entry: the collection is located by convention, created if needed, and registered.
Network, timeout, 5xx, 401, rate-limit and unknown errors are transient: they propagate, and
nothing is created or registered. `forbidden`, `invalid-response` and `not-rdf` are a degraded
lookup, which may have missed an existing registration (the lookup reads the public index too,
and fails as a whole). The store then reads the private index (and LWS search) alone, through
`findTolerant` from `@jeswr/pod-type-index`: a collection registered there is used as in a clean
session. Otherwise it still uses or creates the conventional collection so work can be saved,
but registers nothing, so no second collection is indexed from an incomplete view.
On the first save it sets `registration` to `{ state: "failed", reason: <lookup code> }` and
calls `onRegistrationError(reason)` once, because anything saved in that session is in an
unregistered folder. `retryRegistration()` registers only after a clean lookup that is empty
or already lists this collection. If the lookup still fails it reports that code. If it lists
only another collection it reports `registered-elsewhere` and registers nothing: this store
keeps using the folder it located for the rest of the session, a later session opens the
registered collection, and templates saved in the conventional folder stay there until moved.
On Solid, which drops the creation type link, a collection whose registration failed or was
skipped is found again by a later session only at the conventional `<storage>/templates/`
path: that folder is adopted untyped once verified owner-only, and registered then. A
collection the server created under another name is not rediscovered without its
registration, so registration should be retried until it succeeds.
`ensurePrivateAccess(url, { created })` must establish or verify owner-only access before
any content write; `created` is true only for a collection this store just created, which
alone may be provisioned. The suite uses pod-access's `ensurePrivateContainerAccess`, which
verifies an adopted collection and never rewrites its access. A refusal throws
`TemplateAccessError` with a user-facing message. `copyImages(json, from)` copies only images
that are direct children of `from` (the source's own assets container) into collection
siblings, deduplicating and relocating editor JSON URL attributes; other in-pod images are
kept as references and never fetched, and missing or non-image resources are skipped.
Only raster types in `TEMPLATE_IMAGE_TYPES` (PNG, JPEG, GIF, WebP, AVIF; never SVG) are copied,
and each read is capped at `MAX_TEMPLATE_IMAGE_BYTES` (10 MiB); a larger or other image keeps
its reference. Read paths (`list`, `read`, `container`) never throw for an untyped
conventional `templates/` folder that is not owner-only (for example an unrelated shared
folder): it is not used, and only `save` reports it with `TemplateAccessError`.
`copyTemplateImages` also supports instantiation through a caller's image uploader with
`outside: "refuse"`, which throws `TemplateImageError` before copying anything.
`relocateAttributes` is shared with Docs copy/import. `templatePreview` bounds plain text
previews to 160 characters. `container` and `assertContains` expose the located collection
and logical-parent scope validation for nested template data. Failed
saves may leave an unpublished content resource; they never publish incomplete metadata.
