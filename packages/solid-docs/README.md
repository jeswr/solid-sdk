<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
# @jeswr/solid-docs

Browser-safe, generated RDF models for Solid Docs documents, PROV revision history,
Web Annotation comments and immutable version metadata. The Suite app consumes this
package; network requests, ETags, Yjs snapshots, React hooks and editor orchestration
remain in the app.

```ts
import { buildDocument, parseDocument, serializeTurtle } from "@jeswr/solid-docs";

const resource = "https://alice.example/docs/plan.ttl";
const dataset = buildDocument(resource, { title: "Plan", body: "<p>Hello</p>" });
const turtle = await serializeTurtle(dataset);
const document = parseDocument(resource, dataset);
```

## Generated model and facade

The model is a release of the Written documents ontology made in
[Concord](https://github.com/standards-concord/standards-concord), copied into `codegen/concord/`
and pinned in `codegen/concord.json` through
[`@jeswr/concord-models`](../../tools/concord-models/README.md). It defines the `pod-docs`
terms and says which terms of Dublin Core, PROV, the Web Annotation vocabulary, schema.org and RDF
Schema go with them, and in what form. It replaces the earlier draft in
`apps/pod-docs/vocab/pod-docs.ttl`, which nothing reads.
To change the model, change it in Concord, pull the release, then run
`pnpm run codegen --update-lock`. Never edit `codegen/concord/` or `codegen/shapes.ttl`.

From the release and `codegen/codegen.config.json`, `@jeswr/federation-codegen` generates
`src/generated/`. `@jeswr/model-runtime` supplies the field accessors and
guards. Never edit generated artifacts. There is no docs federation sector to compare
with: the profile describes the app's existing IRIs.

- Documents and revisions are sparse: every field is optional. A comment needs its text, author,
  date, reason and target, and a quote needs its text and what is before and after it.
- Every field holds one value, except the people a comment mentions, and has exactly the datatype the
  app writes. Bad optional values are dropped on reading. Only mentions have to be web addresses.
- `oa:hasSource` and `oa:hasSelector` are rules of the annotation here, because a comment's target
  has no type of its own; its fields are read as if it were an annotation. In the same way a version
  is read with a revision's fields without being typed as a `prov:Entity`. So the ontology gives
  `body`, `format`, `snapshot` and `versionKind` no class of their own.
- The older w3id addresses of the `pod-docs` terms, and `http://schema.org/` ones, are read but never
  written (`also` and `olderTypes` in `codegen/concord.json`).

Constants derive from `@jeswr/suite-vocab`; resource identities and written vocabulary
IRIs remain unchanged, including the untyped comment targets and version metadata.

`src/document.ts` composes generated Document and Revision entities; `src/revision-policy.ts` retains the
existing ten-minute/named revision policy, limit of 100 automatic revisions or 4 million characters of them, bigint revision
indexing, cycle guard, defaults, title and word-count errors. `src/comments.ts` uses
generated Annotation/Quote parsing for required fields, nonblank text and closed
motivation/version-kind enums. It retains motivation-dependent anchor checks,
quote/position bounds and Unicode context truncation. `src/versions.ts` uses generated
Revision accessors without marking the historically untyped metadata. No new classes
or type assertions are added to stored data.

Generator gaps retained inside this package:

- Shared `pd:body` / `pd:format` legacy aliases cannot be declared for both Document
  and Revision: closed admission rejects shared canonical predicates with aliases.
  `src/views.ts` adds only this typed alias bridge to the generated wrappers, preferring
  canonical values and clearing legacy values on replacement. Other aliases are generated.
- Conditional comment targets (root versus reply), untyped target/version nodes and
  arbitrary cyclic revision chains cannot be represented by a single finite composite.
  Facades compose generated flat entities/accessors and apply the existing domain policy.
  Closed admission also lacks `sh:maxLength`; UTF-16 quote/position bounds remain in the
  facade, alongside Unicode context truncation. Untyped versions share the sparse
  Revision view, so their required-field presence check remains in the version facade.
  Root optional fields normally drop malformed terms; versions must retain their old
  whole-entry rejection for a mistyped optional creator. A vetted mapper
  preflight check preserves that contract before returning generated values.
- Type Index views are not part of this package: they stay in the Suite app until the
  app-wide move onto `@jeswr/pod-type-index` (bead sst-5wzk), so this package adds no
  new copy of them.

Text sanitization is explicitly disabled in the generation config to preserve rich-text
content and existing user strings. No scheme normalization is added to field IRIs.
The root and `/document`, `/comments`, `/versions`, `/vocab` and `/layout`
entries contain no Node built-ins. `codegen/` and `dist/` ship in the publishable package.
There is no mirror repository configured for this new package.

## Exact divergences

Pinned in `test/compatibility.test.ts` under `Exact divergences`

- Annotations accept optional WebID sets via either Schema.org namespace. New
  mentions use `https://schema.org/mentions`. The facade omits absent sets on read.
- Resolution writes PROV invalidation alongside the original pod-docs fields.
  Reopening clears both. Text edits record `dct:modified` and preserve mentions
  unless the caller supplies replacements.

- `reads the first literal of a language-tagged, duplicated or differently-typed scalar...`:
  the generated getters drop such values, and the Suite rebuilds a whole resource on save,
  so the drop would erase body, revision bodies and the creation date written by another
  tool (review F3). `DocumentDoc` and `RevisionDoc` therefore read the first literal's
  lexical value (an empty fallback literal reads as absent, and an empty `pd:format` parses as the default format), as the hand-written model
  did, when the strict value is absent but a literal is present: document `title`, `body`,
  `format`; revision `body`, `format`. The date scalars `created`, `modified` and
  `generatedAt` read the earliest well-formed `xsd:dateTime`, `xsd:dateTimeStamp`,
  `xsd:date` or ISO-shaped plain string among duplicated values, so a second value never
  resets the creation date. Non-literal objects, malformed `xsd:dateTime` values and other
  datatypes (`dct:created 5`) still drop (defaults apply); a canonical body that is
  present but unreadable never falls back to stale legacy text. Other generated scalars
  (creator, word count, IRIs, `updateLog`) still drop multiple values, wrong term kinds
  and negative or non-integer counts; a dropped `updateLog` falls back to the default
  `updates/` container and is rewritten on the next save. Round trip (parse then
  `buildDocument` with the parsed data) is pinned by `keeps content a metadata-only save...`.
- `drops malformed dateTimes...`: invalid optional dateTimes drop; a malformed revision
  timestamp now uses the existing epoch default instead of failing ISO conversion.
  `drops an invalid supplied creation date...` also pins dropped invalid write dates.
- `recognises annotation and quote types...`: type membership accepts the expected type
  among additional assertions, rather than inspecting only the first assertion.
- `mark migrates the legacy document class...`: marking an existing legacy document
  removes its legacy class instead of retaining both spellings; other types and content
  remain intact.
- `recognises document subclasses...`: data-graph `rdfs:subClassOf` membership also
  recognises a document, using the runtime's bounded traversal.
- `rejects unsafe or relative document and revision subjects`: generated constructors,
  subjects and builders throw `TypeError` (including blank-node subjects); document parsing returns `undefined` for an
  unsafe resource URL. `drops unsafe field IRI writes` pins dropped unsafe field values.
- `drops a mistyped comment or version scalar...`: exact generated datatype/cardinality
  checks also apply to comment and version fields; malformed required metadata fails the
  existing facade validation and is isolated by the app's listing boundary.
  `drops a nonliteral version label...` pins dropping an IRI label instead of returning
  its lexical IRI as the name.

Pinned in `test/divergences.test.ts` (int6 pr532 F5/F6/F11):

- Two legacy-alias policies coexist. For the generated alias fields (`updateLog`, `assets`,
  `comments`, `currentRevision`, `wordCount`) the runtime falls back to the legacy predicate
  when the canonical value is one malformed term, and not when it is ambiguous (two values).
  The `body`/`format` bridge in `src/views.ts` never falls back while a canonical value is
  present. A fallen-back `updateLog` must still pass the app's direct-child check. Choosing
  one policy is a generator decision; the current behaviour is pinned meanwhile.
- Comments: a plain-string `pd:resolved "true"` or two values `true, false` read as
  unresolved (the hand-written model rejected the first and read the second as resolved);
  two `oa:hasTarget` values or an `xsd:date` `dct:created` reject the comment (the old model
  used the first target and accepted the date).
- Versions: two `dct:creator` IRIs read as no creator (the old model used the first); an
  `xsd:date` `dct:created` rejects the version.
- `buildComment` preserves a resolved comment and rejects a root without an anchor
  or a reply with one. Replies point directly at the parent.
- Comment anchors: quotes up to 10,000 UTF-16 units and positions up to 1,024 are accepted,
  longer ones reject the comment, and context is truncated to 32 code points.

The copied `test/document.test.ts`, `test/model.test.ts` and `test/vocab.test.ts` are the
app's original oracle tests with only import paths changed. Additional compatibility
tests pin unchanged alias, content, comment and untyped-version behavior. The app's
original tests remain unchanged and continue through compatibility re-export modules.

## Development

From the workspace root, with Node 24 on PATH:

```sh
pnpm --filter @jeswr/federation-codegen... run build
pnpm --filter @jeswr/solid-docs run codegen --update-lock
pnpm exec turbo run lint build typecheck test --filter=@jeswr/solid-docs --filter=@jeswr/app-suite
pnpm run lint:root
```

A drift test runs `pnpm run codegen --out <tmp>` and compares every generated file,
including the lockfile, byte for byte. Builds copy the generated JavaScript and
precise declarations into `dist/generated/`; `dist/` is never committed.
