<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-counter) -->
# Erl-counter lane report

Implemented `@jeswr/pod-monotonic-counter` for Errand slice 1 (sst-erl.5, part 1).
The security-critical library is registered in `suite.json`. It stores one RDF document
per ledger with the checkpoint ordinal, opaque ledger commitment, writer IRI and UTC
update time. Its model and SHACL are generated from the package's profile and vocabulary
inventory. A byte-for-byte drift test regenerates all six artifacts.

## Public API

- `createPodMonotonicCounter({ storage, url, writer })` takes a Solid `StorageClient`.
  `{ fetch, storageRoot, url, writer }` runs SDK discovery with the supplied transport.
- `read()` returns the pod snapshot with its strong ETag, or `null` for HTTP 404.
- `check({ value, commitment })` returns `in-sync`, `local-behind`, `local-ahead`, `missing`
  or `unverifiable`. The three comparison results include the observed pod snapshot.
- `probeConditionalWrites()` uses a disposable sibling to check first creation, duplicate
  creation, current If-Match and stale If-Match. It gates advances on success. A pending
  or failed probe makes checkpoint checks unverifiable.
- `advance(expected, next)` requires an exact one-step increase and verifies the expected
  value and strong ETag against a fresh read. Initialization uses `If-None-Match: *`;
  updates use `If-Match`. A losing writer gets `CounterConflictError`. Missing validators,
  invalid responses and uncertain writes surface as `CounterUnverifiableError` without
  the original transport payload.

The memory-backend tests force both concurrent callers to read the same state before
racing for creation and update. The sparq integration sends the HTTP operations to the
installed WASM Solid dispatcher and checks that competing updates with the same ETag
yield one success and one typed conflict. Pinned sparq has no discovery link, so the test
injects its scoped SDK Solid backend. A separate injected-fetch test covers SDK discovery.
Loopback binding is denied in this environment, and the WASM test required no sockets.

## Run

```sh
export PATH=/opt/node24/bin:$PATH
pnpm --filter @jeswr/federation-codegen... run build
pnpm --filter @jeswr/pod-monotonic-counter run codegen
npx turbo run lint build typecheck test --filter=@jeswr/pod-monotonic-counter...
pnpm run lint:root
```

## Verification

- The counter's focused Turbo run passed all four tasks (lint, build, typecheck and
  test). All 20 tests passed across the memory backend, sparq integration and
  codegen drift. A smoke run also imported the built entry point and advanced and
  read a checkpoint through it.
- `pnpm run lint:root` passed in the temporary workspace copy after the skill index
  and lockfile importer were added. The SDK layers, codegen, RDF discipline and app
  duplication guards passed. The lane's direct root lint stops at the stale shared
  skill index because that file is outside the lane's scope.
- The dependency-inclusive gate was blocked by existing dependency tests in the
  sandbox. The initial parallel run encountered dependency test timeouts. The
  `rdf-engine` WASM bundle test hit `spawnSync ... EPERM`, which also reproduced
  when spawning Node just to print its version. The WASM-copy script and the test's
  artifact assertions passed when run directly. The serial gate retry passed root lint
  and the fetch-rdf tests, then stalled in the guarded-fetch socket suite. An isolated
  retry also stalled and a direct loopback bind returned `EPERM`.

## Integration

The lane owns the new package and its suite entry. The repository skill index and
workspace lockfile importer were generated or resolved in temporary copies. The package
was linked from an offline install using the existing resolution of
`@sparq-org/solid-server@0.1.6` and the workspace packages. Integration needs the two
root updates below.

- Regenerate `skills/INDEX.md` with `pnpm run check:skills --write`.
- Add the following importer to the workspace lockfile. It reuses package snapshots
  already present in the lockfile.

```yaml
  packages/pod-monotonic-counter:
    dependencies:
      '@jeswr/model-runtime':
        specifier: workspace:*
        version: link:../model-runtime
      '@jeswr/storage-client':
        specifier: workspace:*
        version: link:../storage-client
    devDependencies:
      '@jeswr/federation-codegen':
        specifier: workspace:*
        version: link:../federation-codegen
      '@sparq-org/solid-server':
        specifier: 0.1.6
        version: 0.1.6
```

## Open integration decisions

The host wiring owns binding the fixed counter URL to the signed-in ledger, storing
the local ordinal with the signed checkpoint, and deciding how to prove a local-ahead
checkpoint extends the stored pod commitment. The counter does not automatically retry
or repair divergent histories. A rollback or rewrite of the pod itself can defeat detection.
