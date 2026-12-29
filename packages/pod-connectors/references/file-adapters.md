# Adding an export-file adapter

A new file adapter also needs a shape in `src/detect/`, a guide in `src/export-guides.ts` with a
checked source, and a sample in `test/export-samples.ts`. Detection stays pure and bounded: content
decides, the name never does alone. An adapter that replaces its document must return without
writing when it read nothing (`src/wrong-file.test.ts`). Keep every check in `core/sample-data.ts`:
it is the only code that deletes imports for a person.

## Never lose what is stored

- Prefer `writeMode: "merge"` with identities that come from the record itself, never from its row
  number. Compare a file with what is stored, never its rows with each other: two identical rows
  are two records.
- A document that must be replaced needs nothing more: the session finds what would go and asks
  through `onReplace`. Declare what is not a loss: `superseded` for a record restated under another
  IRI, `recomputed` for a list the source works out afresh every time (top artists).
- `ctx.remove(slug, { superseded: true })` is only for a document whose contents moved elsewhere in
  the same run. Without it a host with `onReplace` keeps the document.
- `src/second-file.test.ts` adds a second file with every adapter; add yours. Add a sample's real
  counterpart to `core/sample-data.test.ts`, which proves that sample data never replaces it.

## Guess honestly

- A shape whose columns another list could have carries a `guess` in `src/detect/shapes.ts`, with
  the service's own file name in `OWN_NAME` to settle it. Plain does not mean wrong: ask.
- One reading per column. Never decide a date order or a decimal mark row by row; see
  `bank-statements/plain-csv.ts`, and `core/date-order.ts` for a file import that cannot ask: whole
  file, then stored records, then a documented default with a `warnings` entry. Refuse a date that does not exist, never roll it over.
- Say what was left out: `skip()` for rows, `members`, `unsure`, `unread` and `unchecked` for files.
