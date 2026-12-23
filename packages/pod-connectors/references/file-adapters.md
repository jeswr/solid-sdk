# Adding an export-file adapter

A new file adapter also needs a shape in `src/detect/`, a guide in `src/export-guides.ts` with a
checked source, and a sample in `test/export-samples.ts`. Detection stays pure and bounded: content
decides, the name never does alone. An adapter that replaces its document must return without
writing when it read nothing (`src/wrong-file.test.ts`). Keep every check in `core/sample-data.ts`:
it is the only code that deletes imports for a person.
