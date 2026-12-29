<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- // AUTHORED-BY Codex GPT-6 -->

> Experimental — AI-agent-generated. Maintained in `jeswr/solid-sdk`; the standalone repository is a read-only build mirror.

# @jeswr/fetch-rdf

Canonical fetch + parse helpers for Solid RDF resources. Pure ESM, Node ≥24.

`parseRdf` dispatches a body
(string or `ReadableStream<Uint8Array>`) on its `Content-Type`.
N3-family stream bodies feed chunks straight into an `N3.Store`; already-buffered
Turtle, N-Triples, N-Quads and TriG strings use n3's synchronous parser
and settle without waiting for stream lifecycle events. `fetchRdf` orchestrates
an HTTP GET + parse and returns the dataset alongside the response
headers.

This package is the single home for these helpers in Jesse Wright's
Solid workspace.

## Install

```sh
npm install @jeswr/fetch-rdf
```

Workspace consumers use `"@jeswr/fetch-rdf": "workspace:*"`. External consumers
install the npm package or use an existing build-mirror git pin.

## Usage

```ts
import { parseRdf, fetchRdf, RdfFetchError } from '@jeswr/fetch-rdf';

// Fetch + parse — the common case.
const { dataset, headers } = await fetchRdf(
  'https://alice.example/profile/card',
  { fetch: authFetch }, // optional; defaults to globalThis.fetch
);
const etag = headers.get('etag');
const contentType = headers.get('content-type');

// Pure parse — when you already have a body in hand.
const ds = await parseRdf(turtleBody, 'text/turtle', {
  baseIRI: 'https://alice.example/profile/card',
});
```

By default, `dataset` is an [`N3.Store`](https://github.com/rdfjs/N3.js#storing),
which implements `RDF.DatasetCore`/`RDF.Dataset`/`RDF.Store`.

The result also retains the legacy `etag`, `url`, `contentType`, and `response`
fields: `etag` is the unmodified validator or `null`; `url` is the final response
URL (falling back to the requested URL); `contentType` is the lowercase media
type without parameters, or `null`; `response` is the original consumed response.

### Security and cancellation

The default transport is `globalThis.fetch`: browser-safe and transport-neutral.
**Server-side callers handling untrusted URLs must inject a guarded fetch**, such
as `createNodeGuardedFetch` from `@jeswr/guarded-fetch/node`, to enforce address
policy and DNS pinning. This library does not prevent SSRF. Inject an authenticated
fetch explicitly for protected resources; selecting the global does not provide
authentication by itself. An injected transport remains responsible for credentials
it adds itself and for generating any URL-bound DPoP proofs.
The guarded transport must honour `redirect: "manual"` (`@jeswr/guarded-fetch` does since PR #238).

Native redirect following is unchanged when caller headers are limited to `Accept`,
`Accept-Language`, `Cache-Control`, `Pragma`, `If-None-Match` and `If-Modified-Since`.
Supplying any other request header enables manual redirect handling: at most ten
HTTP(S) hops, retaining headers on same-origin hops and dropping every caller
header except `Accept` on a cross-origin hop (also on subsequent hops back).
All requests are GETs, including after 301/302/303. Non-HTTP(S) locations and browser
`opaqueredirect` responses reject with `RdfFetchError` (`code: "REDIRECT"`). The
context loader always refuses redirects. A guarded transport may refuse redirects
more strictly. Response metadata and relative-IRI resolution use the final URL.

Both functions accept `signal`. Aborting rejects promptly with the signal's reason (an `AbortError` by default, as native fetch does),
cancels body reads and signals context loads; no dataset is returned. A custom
loader receives an optional second argument `{ signal, maxBytes, maxJsonDepth }` and should pass
the signal to its I/O. Opaque engine/custom-loader work that ignores cancellation
may continue internally, but its late result cannot complete the operation.

### Parse budgets

For callers that must remain synchronous, `parseRdfSync(body, options?)` accepts
buffered N3-family strings and returns a `Store` immediately. It shares the buffered
parser with `parseRdf`, with the same structured errors, `baseIRI`, `signal`, and
byte/quad/term budgets. `ParseRdfSyncOptions.format` restricts the syntax to
`text/turtle`, `application/n-triples`, `application/n-quads`, or `application/trig`.
Omitting `format` preserves n3's permissive Turtle/TriG/quad detection. JSON-LD and
stream bodies require `parseRdf`.

The synchronous option `check: () => void` lets a caller enforce an existing
deadline: throw to stop parsing. It runs before parsing, during term/quad
construction, before each store insertion, and before returning. This matters
when synchronous work prevents an abort timer from firing. Hook failures are
wrapped as parse errors; an aborted signal still throws its original reason.
`onQuad` observes validated quads in document order, including duplicates, for
readers whose preference ties depend on source order. Store iteration can reorder
them. Discard observations if a later budget check, insertion, or callback fails.
`incremental: true` lexes through N3's event input so budgets apply token by
token instead of after the whole body has been tokenised; use it for untrusted or
large local input.

The default parser also accepts `factory` (an RDF/JS term factory) and
`storeFactory` (returning a fresh empty N3 Store). Matching factories let callers
retain term spelling through parsing and store reads without a second parse.
Construction budgets still wrap the supplied factory; discard a custom store on
failure. Both hooks work with `parseRdfSync` and are ignored when using `engine`.

`ParseRdfOptions` and `FetchRdfOptions` accept these finite, nonnegative integer
limits (`maxContextConcurrency` must be positive). Increase them explicitly for
larger trusted resources. Exceeding a budget rejects with `RdfFetchError`
(`code: "PARSE_LIMIT"`) and cancels the input without waiting for cleanup.

| Option | Default | Meaning |
| --- | --- | --- |
| `maxBytes` | 16 MiB (16,777,216) | UTF-8 input bytes, checked during body reads and before parsing strings; also bounds the engine buffer and each helper-loaded context response. |
| `maxJsonDepth` | 128 | Nested JSON objects and arrays in default-parser JSON-LD documents and loaded contexts; the root container counts as depth 1. |
| `maxQuads` | 1,000,000 | Constructed quads, counting duplicates before dataset deduplication. |
| `maxTermLength` | 1 MiB (1,048,576 characters) | Each expanded term value, including IRI, literal, graph and datatype values. |
| `maxTotalTermLength` | 64 MiB (67,108,864 characters) | Aggregate constructed term characters and aggregate term values across quads (each bounded independently), including repeats, datatype IRIs and language tags. |
| `maxContextRequests` | 32 | Context load attempts per parse after coalescing in-flight duplicates, including nested contexts. |
| `maxContextTerms` | 8,000,000 | Terms copied while applying JSON-LD contexts. Each nested, listed or scoped context counts its own terms and the ones it inherits. |
| `maxContextConcurrency` | 4 | Simultaneous context loads per parse; excess requests queue. |

Character budgets count JavaScript UTF-16 code units, rather than UTF-8 bytes.
Term construction and quad budgets run inside the parser's data factory before
expanded terms are retained or quads enter the dataset. JSON depth is checked on
raw text while buffering, preserving string and escape state across chunks. The context helper checks raw text while reading, before
`JSON.parse`; custom-loader results are copied into plain JSON data (own enumerable properties only) with the depth checked during the copy, and the parser receives only that copy.
Applying many JSON-LD contexts pauses regularly, so timers and an abort signal can run
in between. Text that n3 rejects costs time in proportion to its length. These limits do
not provide a general CPU budget.

Blank node labels only have meaning within one document. Each parse gives them nodes of
their own, in JSON-LD as in the N3 family, so datasets from separate documents can be
combined. Do not rely on a parsed blank node keeping the label it had in the document.

### JSON-LD remote contexts

Inline contexts work offline. Remote contexts are refused by default with
`RdfFetchError`. This package ships no bundled remote contexts. Pass an explicit
`documentLoader` to `parseRdf` or `fetchRdf` to opt in:

```ts
import { createFetchDocumentLoader, fetchRdf } from '@jeswr/fetch-rdf';

const documentLoader = createFetchDocumentLoader(authFetch, {
  allow: url => url === 'https://example.org/contexts/profile.jsonld',
});
const result = await fetchRdf(resourceUrl, { fetch: authFetch, documentLoader });
```

The helper checks every context URL before fetching, uses only the supplied
transport, and refuses redirects. Nested remote contexts must also be allowlisted.
In-flight requests for the same URL coalesce within each parse. The helper also
coalesces calls sharing an operation signal. Its options additionally accept
`signal`, `timeoutMs` (per-context deadline, including body reading; no default
deadline) and `maxBytes` (default 16 MiB). The effective context byte limit is the
smaller of the helper limit and the parse limit. A deadline rejects parsing with
`AbortError` and aborts other context loads.

An offline loader can return only bundled allowlisted contexts:

```ts
const documentLoader = {
  async load(url: string) {
    if (url === 'https://www.w3.org/ns/activitystreams') return bundledAs2Context;
    throw new Error('Context refused');
  },
};
const dataset = await parseRdf(body, 'application/ld+json', { documentLoader });
```

### Optional RDF engine

Pass an existing `RdfEngine` to opt into `@jeswr/rdf-engine` parsing:

```ts
import { createRdfEngine } from "@jeswr/rdf-engine/node";
import { fetchRdf, parseRdf } from "@jeswr/fetch-rdf";

const engine = createRdfEngine();
try {
  const { dataset } = await fetchRdf(resourceUrl, { fetch: authenticatedFetch, engine });
  const parsed = await parseRdf(turtle, "text/turtle", { baseIRI: resourceUrl, engine });
  // dataset and parsed expose RDF/JS DatasetCore.
} finally {
  engine.dispose();
}
```

Without `engine`, parsing and `Store` return types stay unchanged. With `engine`,
stream bodies are bounded by `maxBytes` and buffered, then passed to `engine.parse`
(which applies its own parse limits) without a second parse; the result is checked
against `maxQuads` and returned directly,
typed as `DatasetCore` (`FetchedRdf<DatasetCore>` for fetch results). Engine failures
are wrapped in `RdfFetchError`, preserving their cause, media type and resource URL.
Term-length and JSON-depth budgets apply only to the default parser. The caller owns the engine lifecycle. The `engine` option accepts the exported
structural `RdfParser` interface: only `parse(string, mediaType, { baseIri? })`
returning `Promise<DatasetCore>` is required. fetch-rdf has no production or type
dependency on rdf-engine; callers provide it separately. The default path does
not initialize WASM.

The engine's JSON-LD support applies on this path: Sparq 0.1.5 refuses remote
contexts. `documentLoader` configures only the default JSON-LD parser; use that
path for allowlisted remote contexts.

### `Accept`

`fetchRdf` always sends:

```
text/turtle, application/ld+json;q=0.9
```

Solid Protocol §5.2 only requires servers to support these two RDF
media types. The fixed header advertises those two; the parser additionally
accepts N-Triples, N-Quads and TriG responses. Caller `headers.accept` is overridden;
there is no separate `accept` option or exported `DEFAULT_ACCEPT`.

### Errors

Fetch and parse failures throw `RdfFetchError`; cancellation throws the abort reason (`AbortError` by default). The error carries discriminator
fields so callers can branch without string-matching the message. Its optional
`code` identifies `PARSE_LIMIT` or `REDIRECT` failures. Error messages, `.url` and
nested causes redact URL userinfo, query and fragment; successful response
metadata retains the actual final URL. A message longer than 16 KiB, which may quote the
body, is cut at the word before that length. Safe causes retain their identity:


```ts
try {
  await fetchRdf(url);
} catch (err) {
  if (err instanceof RdfFetchError) {
    if (err.status === 404) { /* … */ }
    if (err.status === 401) { /* … */ }
    if (!err.status) { /* network or parse failure */ }
  }
}
```

## Supported media types

| Media type                | Parser                       |
| ------------------------- | ---------------------------- |
| `text/turtle`             | `n3`                         |
| `application/n-triples`   | `n3`                         |
| `application/n-quads`     | `n3`                         |
| `application/trig`        | `n3`                         |
| `application/ld+json`     | JSON-LD expansion             |

JSON-LD uses a local implementation of the JSON-LD 1.1 Expansion Algorithm and
emits RDF quads from the expanded document. `jsonld-context-parser` processes
contexts. `canonicalize` serializes `@json` literals. Map containers, scoped contexts,
property indexes and named graphs are covered by regression tests. `@direction`
is preserved in RDF 1.2 literals; numbers and booleans stay undirected.
Language maps use only their term's explicit direction, as the previous reader did.
JSON-LD-star is outside JSON-LD 1.1: `@annotation` is ignored like other unknown
keywords, and a node as `@id` is refused.
Conflicting `@index` values on the same node are accepted: `@index` has no RDF output.
Each occurrence emits its triples; the returned dataset deduplicates them.

JSON-LD bodies are buffered under `maxBytes` and `maxJsonDepth`, then read with
`JSON.parse`. The last duplicate JSON key wins. Quads arrive after the whole body
has been read. An array of graphs in a `@graph` and `@index` container with an
index property is now accepted. Empty nodes in graph containers keep their links.
Empty bodies and bodies containing only JSON whitespace give an empty dataset.
Malformed JSON is reported when the body ends, without quoting the body in errors. A stalled body ends on the caller's
abort, deadline or byte limit. Turtle streaming is unchanged.

Anything else throws. We deliberately do not pull in `rdf-parse`: it
ships every RDF serialisation we don't need for Solid and complicates
browser bundling. If your use case genuinely needs RDF/XML, parse it
yourself before handing the dataset to your code.

## Why not `rdf-parse`?

- Solid only uses Turtle and JSON-LD in practice (Solid Protocol §5.2).
- `rdf-parse` requires a `Readable` source — a friction point in the
  browser where we have a `string` body.
- Bundle-size and tree-shake behaviour are markedly better here.

## License

MIT — Jesse Wright.
