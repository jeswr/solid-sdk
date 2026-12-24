<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-counter) -->
# Pod monotonic counter

`@jeswr/pod-monotonic-counter` detects rollback of a local signed ledger by comparing its
checkpoint value and commitment with a counter stored in the user's Solid pod. Use a stable,
private URL for each ledger and resolve it independently of the restorable checkpoint. The
parent container must support creating and updating resources with the same authenticated
transport used for the counter. A browser must be able to read the `ETag` header and send the
conditional and cache-control headers across origins.

## Use

```ts
import { createPodMonotonicCounter } from "@jeswr/pod-monotonic-counter";

declare const authFetch: typeof fetch;
declare const storageRoot: string;
declare const counterUrl: string;
declare const writerIri: string;

const counter = await createPodMonotonicCounter({
  fetch: authFetch,
  storageRoot,
  url: counterUrl,
  writer: writerIri,
});

await counter.probeConditionalWrites();
const baseline = await counter.read();
```

You can pass an existing Solid `StorageClient` as `storage` in place of `fetch` and
`storageRoot`. The fetch option uses SDK storage discovery. The writer is a non-secret
absolute IRI such as a WebID or a device's `urn:uuid:…`. The timestamp uses the current
time or an injected `clock` and is advisory.

- `probeConditionalWrites()` checks exact creation, rejection of duplicate creation,
  acceptance of a matching strong ETag and rejection of a stale one. It uses a randomly
  named sibling and conditionally deletes it when possible. Await a successful probe before
  relying on write preconditions for spending. A pending or failed probe disables advances
  and makes checks return `unverifiable` until the probe succeeds.
- `read()` returns `{ value, commitment, etag, writer, updatedAt }`, or `null` on a 404.
  A failed read or a missing, weak or malformed validator throws
  `CounterUnverifiableError`.
- `advance(expected, next)` checks that both the value and validator still match a fresh
  read. On the first checkpoint, pass `{ value: 0, etag: null }` and advance to value 1.
  Every edit uses the observed ETag with `If-Match` and advances exactly one safe integer.
  The commitment is an opaque, nonblank string of at most 1,024 UTF-16 code units.
  Creation uses `If-None-Match: *`. On `CounterConflictError`, re-read and compare the
  winning snapshot. After an unverifiable write, re-read before recovery because the server
  may have committed it. The library leaves reconciliation to the caller.
- `check(local)` compares the value and commitment from the verified local checkpoint
  with a fresh read. It returns a `status` and includes the `remote` snapshot when the
  comparison succeeded.
- Pass `{ expectedWriter }` as the last argument to `check` or `advance` to
  require an existing record's writer to match exactly. A mismatch returns
  `unverifiable` from `check` and refuses the write in `advance`. Callers
  that omit the option can work with records written by different writers.

| Status | Meaning |
| --- | --- |
| `in-sync` | Value and commitment both match. |
| `local-behind` | The remote value is higher, or equal values have different commitments. Block spending and investigate the rollback or divergence. |
| `local-ahead` | The local checkpoint is newer. Verify that it extends the remote checkpoint before recovering a lost write. Each recovery write still advances one step. |
| `missing` | The pod returned 404 and the local value is zero. Initialize only for a known first run. |
| `unverifiable` | The counter could not be trusted, for example due to an auth or network failure, malformed RDF, missing ETag, or a 404 after a local checkpoint. Block spending. |

Keep the counter value bound to the locally verified checkpoint, alongside the commitment.
Check on load before enabling spending. After saving a checkpoint, advance the pod counter
with the commitment produced by Errand's `ledgerCommitment`. Keep spending disabled while
a conflict or interrupted write remains unresolved. The browser checkpoint and pod write
are separate transactions.

## Threat model

The counter detects a browser rollback when the pod still holds the newer checkpoint. It
cannot prevent local data from being restored. The check trusts the pod, its access controls,
the authenticated transport and the freshness of reads. A pod rollback, a malicious pod or
an actor who can rewrite both sides can defeat the comparison. The probe samples behavior on
one sibling at one time. It cannot establish correct behavior for every URL, replica or future
request. Concurrent writers depend on the server atomically checking the precondition and
changing the strong validator when the representation changes. The client only writes through
conditional operations. Use a pod transport that revalidates GETs and keeps credentials scoped
to the selected pod. The record stores a ledger digest and writer identifier. Keep credentials,
keys and ledger contents out of those fields.

## RDF and development

The counter is a schema.org DigitalDocument. The model reuses schema.org position for the
checkpoint ordinal as an `xsd:integer`, `agent:digest` for the commitment, Dublin Core
contributor for the writer, and Dublin Core modified as an `xsd:dateTimeStamp`.
[DigitalDocument](https://schema.org/DigitalDocument), [position](https://schema.org/position),
[digest](https://jeswr.org/ns/agent#digest),
[contributor](https://www.dublincore.org/specifications/dublin-core/dcmi-terms/terms/contributor/),
[modified](https://www.dublincore.org/specifications/dublin-core/dcmi-terms/terms/modified/).

The model is a release of the ontology "Counters that only go up", made in
[Concord](https://github.com/standards-concord/standards-concord), copied into `codegen/concord/`
and pinned in `codegen/concord.json` through
[`@jeswr/concord-models`](../../tools/concord-models/README.md). It is an application profile: every
class and property comes from the vocabularies above, and the ontology says only which of them a
counter needs, and in what form. That a change adds exactly one is checked by the package.
To change the model, change it in Concord, pull the release, then run
`pnpm run codegen --update-lock`. Never edit `codegen/concord/`, `codegen/ontology.ttl` or `codegen/shapes.ttl`.

From the release and `codegen/codegen.config.json`, `@jeswr/federation-codegen` generates
`src/generated/`. The generated model uses the suite RDF parser and serializer at runtime. The
package publishes the generated shapes as its [SHACL profile](./counter.shacl.ttl).
Its shape is `https://jeswr.org/ns/profiles/counter/shapes#DigitalDocumentShape`. The address used
before, `counter.shacl.ttl#Counter`, is gone; the rules are the same.

```sh
pnpm --filter @jeswr/federation-codegen... run build
pnpm --filter @jeswr/pod-monotonic-counter run codegen
npx turbo run lint build typecheck test --filter=@jeswr/pod-monotonic-counter...
pnpm run lint:root
```

After an intentional profile change, regenerate with `--update-lock` and copy
`src/generated/shapes.ttl` to `counter.shacl.ttl`. Tests check all
generated bytes and that copy, exercise the memory backend and run a separate integration case through
the installed sparq Solid server's WebAssembly HTTP dispatcher.
