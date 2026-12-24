<!-- AUTHORED-BY Claude Sonnet 5.5 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->

# @jeswr/solid-creative-assets

A generated, typed model for AI-generated creative assets saved to a Solid pod by apps such as
ArtCraft: images, video, audio, 3D models (mesh or gaussian splat), project documents and
collections, with PROV-O provenance of how each asset was produced.

Only real vocabularies are used and no term that appears in data is minted: `schema:` is `https://schema.org/`
(written form; the legacy `http://schema.org/` classes are read aliases) and `prov:` is
`http://www.w3.org/ns/prov#`.

## Usage

```ts
import {
  parseAssetDocumentTtl,
  serializeAssetDocument,
  type AssetDescription,
} from "@jeswr/solid-creative-assets";

const doc = "https://alice.example/creative/assets/fox"; // no fragment
const description: AssetDescription = {
  kind: "image", // "image" | "video" | "audio" | "model3d"
  asset: {
    name: "Sunset fox",
    contentUrl: "https://alice.example/creative/files/fox.png",
    encodingFormat: "image/png",
    width: 1024,
    height: 768,
    keywords: ["fox"],
    creator: "https://alice.example/profile/card#me",
  },
  thumbnail: { contentUrl: "https://alice.example/creative/files/fox-t.webp", width: 128, height: 96 },
  generation: {
    prompt: "a red fox at sunset",
    model: { name: "Flux Pro", identifier: "flux-pro-1.1", provider: "https://bfl.ai/" },
    settings: [{ propertyID: "seed", value: "18446744073709551615" }],
  },
};

const turtle = await serializeAssetDocument(doc, description); // then PUT it
const back = await parseAssetDocumentTtl(doc, turtle); // typed AssetDescription | undefined
```

`buildAssetDocument` returns the n3 `Store` and `parseAssetDocument(doc, dataset)` reads a
dataset you already hold. `buildProjectDocument` / `parseProjectDocument` and
`buildCollection` / `parseCollection` do the same for the other two document kinds, each with
`serialize…` and `parse…Ttl` forms (Turtle or JSON-LD through `@jeswr/fetch-rdf`).

## Document layout

One description document per asset. The asset is `<doc#it>`; the other nodes are hash IRIs in
the same document, never blank nodes. A node exists only when its data was given.

| Node | IRI | rdf:type | Properties |
|---|---|---|---|
| Image | `#it` | `schema:ImageObject` | name, description, contentUrl (required IRI), encodingFormat, width, height (integer, at least 1), contentSize, dateCreated (dateTime), keywords (set), thumbnail, creator, prov:wasGeneratedBy, prov:wasDerivedFrom (set), schema:isBasedOn (set) |
| Video | `#it` | `schema:VideoObject` | the Image set plus duration (`xsd:duration`, such as `PT5.5S`) |
| Audio | `#it` | `schema:AudioObject` | the Image set without width and height, plus duration; its thumbnail is cover art |
| 3D model | `#it` | `schema:3DModel` | the Image set without width and height; mesh and splat differ by encodingFormat, or by the extension of contentUrl, where the server kept it, when that is `application/octet-stream` |
| Thumbnail | `#thumbnail` | `schema:ImageObject` | contentUrl, width, height, encodingFormat |
| Run | `#run` | `prov:Activity` | startedAtTime, endedAtTime, prov:used (set: prompt, source assets, settings), prov:wasAssociatedWith (set: model, user WebID) |
| Prompt | `#prompt` | `schema:CreativeWork` and `prov:Entity` | text |
| Model | `#model` | `schema:SoftwareApplication` and `prov:SoftwareAgent` | name, identifier, softwareVersion, provider (IRI) |
| Setting | `#setting-<n>` | `schema:PropertyValue` | propertyID, value (a string, because a 64-bit seed does not fit a JS number) |
| Project document | `#it` | `schema:CreativeWork` | name, contentUrl, encodingFormat, schemaVersion, additionalType, hasPart (set), dateCreated, dateModified, creator |
| Collection | `#it` | `schema:Collection` | name, hasPart (set), dateCreated |

The two second types (`prov:Entity`, `prov:SoftwareAgent`) are added through the generated
wrapper's `types`, as `solid-sheets` does; they are written and survive a round trip, but the
SHACL profile does not state or check them. Width and height must be integers of at least 1.

Audio was added after the first release. A reader built before it returns `undefined` for an audio
document (as for any document that is not one of its kinds) and reads every other kind as before.

**The library asset is always `<doc#it>`.** `#thumbnail` is a second `schema:ImageObject` in the
same document (the object of `schema:thumbnail`); it is not a library item. A reader that lists
by type must skip nodes that are the object of `schema:thumbnail`, or it counts each asset twice.
The type of a node is also not a trust boundary: the runtime follows `rdfs:subClassOf` asserted
in pod data, so a document can make a node read as a video by declaring a subclass.

The generated field for `schema:value` is `settingValue` because `value` is a reserved
accessor name in the runtime; the facade exposes it as `value`.

The facade follows a link (`schema:thumbnail`, `prov:wasGeneratedBy`, `prov:used`,
`prov:wasAssociatedWith`) only to the conventional hash node of the same document. A link to
another document is never fetched, and is not carried through a parse.

[`examples/`](https://github.com/jeswr/solid-sdk/blob/main/packages/solid-creative-assets/examples/README.md) holds documents this package writes, each
with its input, and some it must read or refuse, for testing another reader or writer of the format.

## Document URLs

`documentUrl` accepts only an `http(s)` URL in normalised form (`new URL(x).href === x`) with no
userinfo and no fragment: a non-ASCII path must be percent-encoded, the host lower-case, and
default ports and dot segments absent. The generated writer normalises link values, so the node
subjects must already share that spelling or the links would not meet their nodes. Builds also
re-read the finished document and throw if any node the caller supplied (thumbnail, run,
prompt, model, each setting) is missing, so a build never returns a disconnected graph.

## Compatibility with pod-photos

`apps/pod-photos` reads `schema:Photograph` documents with `https://schema.org/` predicates.
An image written here, with its `rdf:type` replaced by `schema:Photograph`, is read in full:
name, description, contentUrl as an IRI, keywords, integer width and height, and a dateTime
dateCreated (`test/photograph.test.ts`). The compatibility is property-level; the type is the
only difference. That test mirrors the reader's accessors and can drift from it: calling the real
`parsePhoto` needs a test inside `apps/pod-photos` with this package as a devDependency, which
is still to be added.

## Generated, not hand-written

The model is a release of the "AI-generated creative assets" ontology made in
[Concord](https://github.com/standards-concord/standards-concord). The release is copied into
`codegen/concord/` and pinned by version and hash in `codegen/concord.json`, which also holds the
field names, the links limited to `http(s)` and the older `http://schema.org/` classes
([`@jeswr/concord-models`](https://github.com/jeswr/solid-sdk/blob/main/tools/concord-models/README.md)). Nothing is fetched on build or
install. The ontology mints two datatypes for its own checks (`PixelCount` and `NonBlankText`),
which never appear in data; every class and property is a schema.org or PROV-O term. Its
restrictions sit on those terms but are meant only for files that follow this profile, so do not
load it to reason over other data.

`codegen/shapes.ttl` is made from the release and is what the package exports as
`./creative-assets.shacl.ttl`. It and `codegen.config.json` drive `@jeswr/federation-codegen`, which
writes `src/generated/`. Never edit `codegen/concord/`, `codegen/shapes.ttl` or `src/generated/`.
`src/assets.ts` and `src/documents.ts` are the facade: they choose fragments, link nodes,
and refuse a write whose required value the generated guards dropped. All RDF goes through
the generated entities, `@jeswr/fetch-rdf` and the runtime's `n3.Writer` boundary.

```sh
pnpm turbo run build --filter "@jeswr/solid-creative-assets..."
pnpm --filter @jeswr/solid-creative-assets run codegen
# after a new Concord release (a URL or a path, without the file ending):
pnpm --filter @jeswr/solid-creative-assets run concord pull <release>
# after a new release, or a change to codegen/concord.json (run concord sync first) or the config:
pnpm --filter @jeswr/solid-creative-assets run codegen --update-lock
```

`test/codegen.test.ts` regenerates into a temporary directory and compares every file
byte for byte, and checks the pinned release; `check:codegen` at the root requires it. Both
`codegen/shapes.ttl` and the release's own SHACL are used to validate everything the package writes (`test/shape.test.ts`), which is what catches a
wrongly typed literal such as an `xsd:date` where a dateTime is required.

### What the model leaves out

- A prompt's second type (`prov:Entity`) and a model's (`prov:SoftwareAgent`), which the facade adds;
  the class of what a link points to; and older `http://schema.org/` addresses of properties. See
  [Generator gaps](#generator-gaps).
- A project document and a prompt are both `schema:CreativeWork`, so they share one shape and every
  property in it is optional.
- `schema:duration` is an `xsd:duration`, such as `PT5.5S`. ISO 8601 week forms such as `P1W` are not,
  and are dropped on read.
- Width and height are whole numbers of at least 1. schema.org allows more.
- The release's own SHACL says nothing about `http(s)` links or the older classes, which Concord
  has no way to state. `codegen/shapes.ttl` adds both.

## Behaviour on malformed data

Reads are fail-closed per the runtime. A document with no `contentUrl`, a literal where an IRI
is expected, or a non-http(s) IRI parses to `undefined`. An optional field with the wrong
datatype (`schema:width "wide"`, a decimal height, an `xsd:date` for `dateCreated`) is skipped
and the asset still parses. A singleton with two values is dropped. Set members of the wrong
kind are filtered. A document with more than 256 settings, or one whose parse budget runs out,
parses to `undefined` rather than a partial description. Setting nodes are only the fragments
`#setting-0` to `#setting-999` with no leading zeros; any other IRI in `prov:used` is an
ordinary used IRI. Links are followed only to the conventional hash node of the same document.

Writes are fail-closed for every supplied value, not only required ones. A value the generated
writer drops (a non-integer or zero width, an invalid date, a non-http(s) IRI, a bad set member)
throws a `TypeError` naming the field, as does a missing required value (`contentUrl`, a
setting's `propertyID` or `value`, a prompt's text, a project's `contentUrl`, a collection's
`name`), an unknown `kind`, more than 256 settings, and a caller IRI in `usedAssets`,
`associatedWith`, `wasDerivedFrom` or `isBasedOn` that names this document's own `#it`, `#run`,
`#prompt`, `#model`, `#thumbnail` or `#setting-<n>`. Only the keys of the declared types are
copied; anything else on the input object is ignored.

### What `parse(build(x))` normalises, and what a rebuild loses

`parse(build(x))` equals `x` except for these normalisations, each pinned in
`src/hardening.test.ts`:

- `contentUrl` and every other IRI come back in URL form (`HTTPS://Pod.Example/a b` becomes
  `https://pod.example/a%20b`).
- `keywords` are trimmed, de-duplicated and sorted; blank keywords and an empty list vanish.
- The other sets (`wasDerivedFrom`, `isBasedOn`, `usedAssets`, `associatedWith`, `hasPart`) are
  de-duplicated.
- Control characters are stripped from text, including a prompt.
- `xsd:duration` is validated: week forms such as `P1W` are rejected.

Parse-then-rebuild also loses what the facade does not follow: a `schema:thumbnail` or
`prov:wasGeneratedBy` that points outside the document is not returned and so not rewritten, a
second `prov:wasGeneratedBy` value makes the whole generation disappear, and a `prov:used` or
`prov:wasAssociatedWith` link to a missing node is dropped. An app that parses and rebuilds a
document written by another tool will delete that tool's links. To change a field of such a
document use `editAssetDocument` (next section) instead.

### Preserving edits

```ts
try {
  const turtle = await editAssetDocument(url, body, "text/turtle", {
    name: "New name", // non-blank string sets, null removes, undefined leaves alone
    thumbnail: { contentUrl: "https://pod.example/t.webp", encodingFormat: "image/webp" },
  });
  if (turtle !== undefined) await put(url, turtle, "text/turtle"); // undefined: not ours, or no change
} catch (e) {
  if (e instanceof AssetEditRefusedError) showCannotEditSafely(e.reason);
  else throw e; // TypeError: an invalid patch value or document URL
}
```

`editAssetDocument(url, body, contentType, patch)` parses `body` exactly as
`parseAssetDocumentTtl` does, applies `patch` through the generated wrapper and entity
builders, and returns Turtle in which every quad outside the patched fields is as it was:
foreign predicates on `<doc#it>`, other subjects, incoming links, links that leave the
document, blank nodes, and legacy `http://schema.org/` terms elsewhere (nothing is migrated).
Before returning, it checks that the removed and added quads are only `<doc#it>`'s
`schema:name` and `schema:thumbnail`, and the thumbnail node's `contentUrl`, `encodingFormat`,
`width`, `height` and class, and that the model reads back as the original plus the patch.
It returns `undefined` when the document is not one of our asset documents or the patch
changes nothing, so a second identical patch returns `undefined`.

- **Output is always Turtle**, even for a JSON-LD body: write it back as `text/turtle`. Input
  prefixes are not carried over (the output uses `schema:`, `prov:`, `rdf:`, `xsd:`). A body
  with named graphs (TriG, N-Quads, JSON-LD `@graph`) rejects with the RDF parser's error,
  as `parseAssetDocumentTtl` does.
- **Invalid patch values throw `TypeError`** and write nothing: non-object patch, unknown or
  non-string fields, a `name` or `encodingFormat` with nothing left after trimming (only
  whitespace, zero-width or format characters), an unusable `contentUrl`.
  Values get the builder's normalisation (`name` and `encodingFormat` trimmed of
  leading and trailing whitespace and zero-width characters, control characters stripped,
  `contentUrl` normalised, no name length limit, no bidi stripping; control characters are
  stripped before trimming). A stored value that is padded is rewritten trimmed when a patch
  sets the same text. Only own enumerable
  `name` and `thumbnail` keys are read.
- **`AssetEditRefusedError`** (`reason` is one of `AssetEditRefusal`) means this description
  cannot be edited safely; nothing is written:
  `legacy-aliases` (`<doc#it>` or the thumbnail node carries a legacy `http://schema.org/` class,
  which a write would migrate), `ambiguous-name` (several `schema:name` values, or one that is
  not a plain string literal; asked only when `name` is patched), `ambiguous-thumbnail`
  (several `schema:thumbnail` values), `foreign-thumbnail` (see below), `too-large` (over the
  model's read budget), `unserialisable` and `invariant` (the output could not be written
  safely, the quad diff left the allowed set, or the result did not read back as the original plus the patch).
- **Thumbnail.** Only a `schema:thumbnail` link from `<doc#it>` to `<doc#thumbnail>` is the
  model's. Setting replaces that node's four fields and class (it is set to exactly the given
  `contentUrl` and `encodingFormat`; an omitted format clears it; `width` and `height` are
  kept while the normalised `contentUrl` is unchanged) and leaves every other triple on the
  node. `null` removes the link and the four fields and class, including for an invalid own
  node. Setting over an invalid own node (for example two `contentUrl` values) rewrites its
  four fields from the patch: the extra values go, and `width` and `height` are dropped
  because the old `contentUrl` cannot be compared. A foreign thumbnail (a link to another IRI or a blank node) is never replaced or
  removed: setting is refused (`foreign-thumbnail`), `null` is a no-op (`undefined`). A
  `<doc#thumbnail>` that `<doc#it>` does not link is not ours: it is never touched, and setting a
  thumbnail while it exists is refused (`foreign-thumbnail`).

Reading with legacy `http://schema.org/` class IRIs works; serialising writes the canonical
`https://schema.org/` class. Legacy `http://schema.org/` **predicates** are not read, only
classes: this is a known generator gap (gap 1) to be fixed in the generator, not a choice of
this package. `documentToTurtle` throws rather than write a document that still holds legacy
predicates, so a canonically typed but unreadable document is never produced.

## Generator gaps

Each item is a limit of `@jeswr/federation-codegen` that shaped the model; none is worked
around with hand-written accessors. Paths are under `packages/federation-codegen/src`.

1. **No `http://schema.org/` predicate aliases.** A predicate alias is accepted only when no
   other shape uses the same canonical predicate (`shapes.ts:529-540` rejects an alias that
   overlaps another field's predicate or alias, and `sharedAliasPredicates`, `shapes.ts:148`,
   enforced at `admission.ts:94` and `compile.ts:501`, rejects a canonical predicate shared by
   two shapes when either carries an alias). `schema:name`, `contentUrl` and the rest are
   shared by several shapes, so only the class aliases (multiple `sh:targetClass`) are
   declared. A document with legacy predicates parses to `undefined` (pinned in a test). The
   fix belongs in the generator and runtime: allow a shared canonical predicate when every
   owner declares the identical alias list.
2. **One canonical `rdf:type` per generated entity.** `compile.ts:301` and `:486` emit
   `typeIris: [targetClass]`; extra `sh:targetClass` values become read-only aliases. The
   prompt's `prov:Entity` and the model's `prov:SoftwareAgent` are therefore added by the facade
   through the generated wrapper's `types`, not stated or checked by the profile.
3. **One NodeShape per class.** `shapes.ts:411` rejects two shapes for one canonical class.
   The project document and the prompt are both `schema:CreativeWork`, so they share one shape
   with every property optional. The facade requires `contentUrl` for a project and `text`
   for a prompt.
4. **Composite entities cannot express the document.** A composite requires a distinct class
   per node (`compile.ts:337`), claims each class exclusively across composites
   (`compile.ts:535-536`), fixes each node's fragment in config (`compile.ts:488`; no
   `#setting-<n>`), allows only single-valued nested links (`compile.ts:415`), rejects
   aliases on links (`compile.ts:401`), and so cannot reuse run/prompt/model nodes across
   image, video, audio and 3D, nor type a thumbnail with the root's class. The model is instead one
   flat entity per class with `subject.convention: "self"` (`manifest.ts:651` offers only
   `hash-it` and `self`), and the facade passes each node's own fragment IRI.
5. **No class check on IRI links.** `sh:class` on a flat property needs a composite link
   (`admission.ts:267`; only advisory hints are dropped). Links are plain http(s) IRIs, so the
   run, thumbnail and prompt classes are checked by following the link in the facade, not by
   the generated guards.
6. **`schema:value` as a field name.** `value` is reserved by the runtime
   (`model-runtime/src/manifest.ts:190-212`), so the SHACL `sh:name` is `settingValue`.
7. **Provider is an IRI only.** A nested `schema:Organization` node would be one more
   flat entity and fragment; the model's `name` and `identifier` identify the model and
   `provider` takes an IRI.

## Licence

MIT © Jesse Wright
