---
name: solid-creative-assets
description: Use when reading or writing AI-generated creative assets (images, video, audio, 3D models, project documents, collections) and their PROV-O generation provenance on a Solid pod through @jeswr/solid-creative-assets, changing its Concord model or codegen config, regenerating src/generated, or extending the facade.
---
<!-- AUTHORED-BY Claude Sonnet 5.5 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->

# Solid creative assets

The model is a Concord release pinned in [codegen/concord.json](https://github.com/jeswr/solid-sdk/blob/main/packages/solid-creative-assets/codegen/concord.json)
(`tools/concord-models/README.md` at the root). That file, the copied release in `codegen/concord/`
and [codegen.config.json](https://github.com/jeswr/solid-sdk/blob/main/packages/solid-creative-assets/codegen.config.json) are the source of truth. `codegen/shapes.ttl`
(exported as `./creative-assets.shacl.ttl`) is made from them, and `src/generated/` is compiled by
`@jeswr/federation-codegen`; never edit either, or the copied release. After an intentional change
run `pnpm --filter @jeswr/solid-creative-assets run codegen --update-lock` and review the
diff. The drift test and root `check:codegen` fail on a stale generated directory.

Use the facade, never triples:

- `buildAssetDocument` / `parseAssetDocument` / `serializeAssetDocument` / `parseAssetDocumentTtl`
  for an image, video, audio or 3D asset with its optional thumbnail and generation (run, prompt,
  model, settings).
- `editAssetDocument(url, body, contentType, patch)` changes `name` and/or `thumbnail` of an
  existing document and keeps every other quad (checked by a quad diff; no alias migration).
  `undefined` result: not our document, or no change. Output is always Turtle: PUT it as
  `text/turtle`. `TypeError` = invalid patch value; `AssetEditRefusedError` (`reason`:
  `legacy-aliases | ambiguous-name | ambiguous-thumbnail | foreign-thumbnail | too-large |
  unserialisable | invariant`) = this description cannot be edited safely. Never edit by
  parse-then-rebuild.
- `buildProjectDocument`, `buildCollection` and their `parse…` / `serialize…` forms.
- `documentUrl(url)` is a normalised http(s) URL (`new URL(x).href === x`) with no userinfo or
  fragment. The asset is always `<doc#it>`; the other nodes are `#run`, `#prompt`, `#model`,
  `#thumbnail`, `#setting-<n>`. `#thumbnail` is not a library item. Links outside the document
  are never followed, so a parse-and-rebuild of another tool's document drops them (README); edit with `editAssetDocument`.

Rules that bite:

- Only `https://schema.org/` and `http://www.w3.org/ns/prov#` are written. Legacy
  `http://schema.org/` **classes** are read; legacy **predicates** are not (generator gap).
- Seeds and every setting value are strings. Dates are `xsd:dateTime` (SHACL `xsd:date` would
  fail validation). Width and height are integers.
- Writes throw `TypeError` for any supplied value the writer drops, not only required ones; reads return `undefined` for such documents and skip optional malformed fields.
- Adding a field means changing the ontology in Concord, pulling the new release
  (`pnpm run concord pull <release>`), naming the field in `codegen/concord.json`, then
  regenerating. The README "Generator gaps" lists what the generator cannot express; do not
  hand-write accessors around them, file or extend the generator.
