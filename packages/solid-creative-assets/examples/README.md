<!-- AUTHORED-BY Claude Opus 5.6 -->
# Example documents

For testing another reader or writer of the same documents, such as one in Rust. Each `.json` is an
input, and the `.ttl` of the same name is the document this package writes for it. Dates in the JSON
(`dateCreated`, `dateModified`, `startedAtTime`, `endedAtTime`) are ISO 8601 text: the package takes a
`Date`, and writes an `xsd:dateTime`. Compare them as RDF
graphs, not as text. Every document is at `https://pod.example/creative/assets/sunset`.

`project` and `collection` hold the input of `buildProjectDocument` and `buildCollection`; the others
hold an `AssetDescription`. The remaining files are
written by hand and have no input. A reader must not return an asset for the documents in `refused/`.
`ambiguous-name.ttl` and `legacy-classes.ttl` are read: the first without its name, the second in full.

`test/examples.test.ts` keeps them current. To add one, add it there and run
`pnpm --filter @jeswr/solid-creative-assets exec vitest run test/examples.test.ts -u`.
