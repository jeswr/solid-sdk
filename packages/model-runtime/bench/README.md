<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
# Measuring generated writes

Use Node 24 from the workspace root with dependencies installed. The harness loads the
actual `solid-docs/src/document.ts` and its generated model read-only. The local loader
resolves TypeScript imports in memory. It requires no Suite app, service or network.

```sh
pnpm exec turbo run build --filter=@jeswr/model-runtime --filter=@jeswr/solid-scheduling --filter=@jeswr/solid-listening --concurrency=1
node packages/model-runtime/bench/write-cost.mjs --counts
node packages/model-runtime/bench/write-cost.mjs --check
node packages/model-runtime/bench/write-cost.mjs
```

Run the same harness against each build. `--counts` prints operation counts.
`--check` also enforces linear upper bounds on stores, full scans, query calls and
yielded quads for the document consumer. Package tests bound field edits and
listening writes. The timing run uses ordinary N3 stores and reports the median of
nine rounds after three warm-ups. Each edit gets fresh input. Setup, loading, parsing
fixture Turtle and output assertions are outside the timer.

- Documents have one or 100 prior revisions and a fixed clock so the revision
  policy adds none. `buildDocument` receives plain data. The parse + build cases also
  measure reading either current or legacy document types and predicates from RDF.
- Each event edit replaces the name and location and clears the description on a
  dual-typed event. The large fixture adds 2,000 untyped subjects. Current and legacy
  cases use the corresponding schema.org namespace on the fields and extra data.
- Scrobbles write all five nodes into a shard. The listening model has no read aliases,
  so the namespace varies only on the unrelated shard data. Library duration exercises
  the singleton setter with `1e-7`.

## Interpreting the counters

The counting process substitutes a Store subclass for the runtime and facades.
`stores` counts explicit constructions including empty stores. It excludes N3's
internal match views and their private indexes. `matches` counts `match` calls.
`queries` combines starts of `readQuads` iterators and calls to `countQuads`.
`scans` counts fully unbound `readQuads` starts. `reads` counts yielded quads and
`adds` counts attempts through `addQuad`. These counters overlap. The runtime's
10,000-read migration limit counts its own logical visits and reads separately.

## Measured example

Figures compare `4a44067196b9` with the scoped write changes on Node 24.22.3 and
N3 2.1.1. Arrows show before and after. Single numbers were unchanged. Times are
the median of three process medians on a shared machine. The counters are the
regression signal. Small differences in timing are sensitive to load and garbage
collection.

| Case | Stores | Scans | Quads read | Median ms |
| --- | ---: | ---: | ---: | ---: |
| Build · 1 | 36 → 2 | 69 → 1 | 488 → 4 | 3.4717 → 0.1538 |
| Parse + build · 1 current | 36 → 2 | 69 → 1 | 503 → 19 | 2.9735 → 0.2396 |
| Parse + build · 1 legacy | 36 → 2 | 69 → 1 | 501 → 17 | 2.7740 → 0.2359 |
| Build · 100 | 2313 → 101 | 4524 → 100 | 24743 → 499 | 124.3145 → 4.7120 |
| Parse + build · 100 current | 2313 → 101 | 4524 → 100 | 25352 → 1108 | 130.4649 → 7.3485 |
| Parse + build · 100 legacy | 2313 → 101 | 4524 → 100 | 25350 → 1106 | 123.9595 → 8.5574 |
| Event · 0 current | 6 → 0 | 12 → 0 | 147 → 63 | 0.3900 → 0.2712 |
| Event · 0 legacy | 6 → 3 | 12 → 0 | 147 → 84 | 0.3787 → 0.3664 |
| Event · 2,000 current | 6 → 0 | 12 → 0 | 36147 → 63 | 130.4891 → 0.5133 |
| Event · 2,000 legacy | 6 → 3 | 12 → 0 | 36147 → 84 | 151.0128 → 0.5778 |
| Scrobble · 0 | 2 → 1 | 2 → 1 | 32 → 16 | 0.3198 → 0.1396 |
| Scrobble · 2,000 current | 2 → 1 | 2 → 1 | 32 → 16 | 0.3546 → 0.2522 |
| Scrobble · 2,000 legacy | 2 → 1 | 2 → 1 | 32 → 16 | 0.3472 → 0.2509 |
| Library duration | 1 | 1 | 1 | 0.0103 → 0.0087 |

With R revisions the explicit store count fell from 13 + 23R to 1 + R. Docs still
builds and iterates one result per revision to merge its quads. The 100 remaining
scans on the large build each traverse a small revision store.

The event counts apply when all types belong to the same focus and there are no
subclass edges. Additional typed subjects, subclass edges or possible exhaustion of
the migration budget use the general audit. A caller with a different N3 constructor
can use the subject copy for both current and legacy edits. The cost of a bound
match also depends on the store's indexes and number of graphs.

Each full scrobble still needs one generated composite to validate existing subjects
before writing. Iterating subject matches avoids forcing N3 to index a filtered store
for each size check. That makes more query starts visible to the counter (14 to 18),
while the number of explicit stores, yielded quads and attempted additions falls.
Library writes retain the validation store and use two query starts instead of three.
