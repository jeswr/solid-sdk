<!-- AUTHORED-BY Claude Opus 5.6 -->
# Example documents

What this package writes, for testing another reader or writer of the same documents (such as one in
Rust). Each `.json` is the input, each `.ttl` is the document written for it. Compare them as RDF
graphs, not as text. Every document is at `https://pod.example/creative/assets/sunset`.

`project` and `collection` hold the input of `buildProjectDocument` and `buildCollection`; the others
hold an `AssetDescription`. A reader must not return an asset for the documents in `refused/`.
`ambiguous-name.ttl` and `legacy-classes.ttl` are read: the first without its name, the second in full.

`test/examples.test.ts` keeps them current. To add one, add it there and run
`pnpm --filter @jeswr/solid-creative-assets exec vitest run test/examples.test.ts -u`.
