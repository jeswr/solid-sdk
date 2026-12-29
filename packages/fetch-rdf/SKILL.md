---
name: fetch-rdf
description: Use when fetching or parsing RDF with @jeswr/fetch-rdf, handling RdfFetchError, retaining ETags for conditional writes, or choosing the sanctioned Solid RDF read path.
---

## Quick reference

<!-- AUTHORED-BY Codex GPT-5 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- // AUTHORED-BY Codex GPT-6 -->

**Read RDF with `@jeswr/fetch-rdf`**

`@jeswr/fetch-rdf` lives in `packages/fetch-rdf`. Workspace consumers use `workspace:*`; the standalone `jeswr/fetch-rdf` repository is a read-only build mirror.

<!-- AUTHORED-BY Claude Opus 5.5 -->

> **Which version this skill describes.** Everything here describes the workspace source in
> `packages/fetch-rdf`. Its `package.json` still says `0.1.0`, but the `@jeswr/fetch-rdf@0.1.0`
> on npm is an older build (checked 2026-11-18): it exports `DEFAULT_ACCEPT` and takes an
> `accept` option, accepts only string bodies, declares Node `>=20`, returns no `headers`, and
> has none of `parseRdfSync`, `createFetchDocumentLoader`, the `engine` option, or the size,
> quad, term and depth budgets below. Use the workspace package (`workspace:*`). Outside
> this workspace the current code is not yet available (check the mirror for a `Mirror-Of:` commit; npm
> publishing is deferred), so do not rely on the npm build for untrusted input.

```ts
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";

const { dataset, headers } = await fetchRdf(resourceUrl, {
  fetch: authenticatedFetch,
});
const etag = headers.get("etag");
```

### Rules

- Use `fetchRdf` for network reads and `parseRdf` when bytes are already available. Do not duplicate content-type dispatch with an inline N3 parser.
- For an existing synchronous buffered reader, use `parseRdfSync(body, options?)`.
  It shares the N3-family parser and budgets with `parseRdf`; pass `format` to
  restrict syntax (omitting it retains n3's permissive detection), and a throwing
  `check` hook to enforce a deadline during parsing and store insertion. JSON-LD
  and streams require `parseRdf`. No transport or remote context loads occur.
  Use `onQuad` for document order (including duplicates); discard observations on
  failure. Iterating the returned store can reorder values and deduplicate quads.
  Set `incremental: true` to apply the budgets while lexing, so a large body cannot
  build a full token array before the quad and term limits run.
- Inject the correct fetch explicitly at security boundaries. Do not assume a patched global when code can run before auth initialization or against a foreign origin.
- Retain the returned ETag for conditional writes. Handle `null` for servers that do not supply one.
- Branch on `RdfFetchError` and its structured status fields; do not string-match error messages.
- Pass the resource URL as `baseIRI` when parsing relative RDF identifiers.
- Blank node labels are per document: a parse never keeps the label written in the body, so
  datasets can be combined, and code must not look a node up by its original label.
- Treat the returned dataset as RDF/JS `DatasetCore`; wrap it with package or local `@rdfjs/wrapper` accessors.
- `DatasetCore`, `Quad` and `Term` are re-exported as types, so layered packages can name them in
  public declarations without their own `@rdfjs/types` dependency.
- Serialize writes with `n3.Writer`, use explicit RDF content type, and apply conditional `PUT` where an ETag exists.
- Before writing to a user-configured pod base, use `@jeswr/guarded-fetch`'s pod-scope guard instead of another path-prefix implementation.
- Before constructing RDF terms from untrusted IRIs, use `@jeswr/rdf-serialize` to escape forbidden IRIREF characters and enforce scheme policy.

Remote JSON-LD contexts are refused by default. For a trusted remote context, pass
`documentLoader: createFetchDocumentLoader(authenticatedFetch, { allow: url => allowedUrls.has(url) })`
to `fetchRdf` or `parseRdf`. The helper refuses redirects and checks nested contexts too.
For offline ActivityStreams contexts, supply an explicit `{ load }` loader returning
only bundled allowlisted contexts; this package does not bundle contexts itself.

Pass `engine` to opt into `RdfEngine.parse`; fetch-rdf buffers stream input on this
path and returns the engine dataset as `DatasetCore`. The default path still returns
an N3 Store. It streams N3-family input and buffers JSON-LD. The caller owns and disposes the engine; fetch-rdf
uses its own structural `RdfParser` interface and has no production or type
dependency on rdf-engine. `documentLoader` applies only to the default JSON-LD parser:
Sparq 0.1.5 rejects remote contexts. Use real Node WASM in parser parity tests.
Those tests live in `tools/fetch-rdf-engine-tests`, a private workspace that
depends on both packages; keep the engine dependency out of fetch-rdf's manifest
to avoid the `fetch-rdf → rdf-engine → solid-odrl → fetch-rdf` workspace cycle.

<!-- AUTHORED-BY Codex GPT-6 -->
The default parser accepts an optional RDF/JS `factory` and `storeFactory`, which must
return a fresh empty N3 Store. Supply matching factories when term spelling must
survive store reads. Construction budgets still wrap the supplied term factory;
discard any partially populated custom store after failure. Both hooks also work
with `parseRdfSync` and are ignored by the opt-in engine path.

### Agent persona

When this work is delegated to a sub-agent, spawn the `solid-data-modeler` persona from
[`.claude/agents/solid-data-modeler.md`](../../.claude/agents/solid-data-modeler.md) — it routes through this skill.
Orchestration: `.claude/agents/solid-app-orchestration.md`.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# @jeswr/fetch-rdf — fetch + parse Solid RDF

The only sanctioned way to GET and parse a Solid RDF resource (companion guide:
[`docs/guide`](../../docs/guide/README.md)). One HTTP GET + content-type-dispatched parse, returning an
in-memory dataset plus the validators you need for conditional writes. Never parse RDF inline
(`new Parser().parse(await res.text())`) and never use `rdf-parse`. The one exception is a page
with no build step, which cannot bundle this package: there the
[solid-object skill's bounded N3.js recipe](../../skills/solid-object/SKILL.md#no-build-browser-page)
applies (timeout, `res.ok` and content-type check, byte cap, then parse).

```sh
npm install @jeswr/fetch-rdf      # npm still serves the older 0.1.0 build: see the version note above
```

Pure ESM, Node ≥24. Workspace dependencies use `workspace:*`.

## API surface

```ts
import {
  fetchRdf, parseRdf, parseRdfSync, extractMediaType, SUPPORTED_RDF_MEDIA_TYPES,
  createFetchDocumentLoader, RdfFetchError,
} from "@jeswr/fetch-rdf";
import type {
  FetchRdfOptions, ParseRdfOptions, ParseRdfSyncOptions, FetchedRdf, RdfFetchErrorOptions,
  DocumentLoader, RdfBody, RdfMediaType, RdfParser, DatasetCore, Quad, Term,
} from "@jeswr/fetch-rdf";
```

`parseRdf(body: RdfBody, contentType: string | null, options?)` returns
`Promise<Store>` by default or `Promise<DatasetCore>` with `engine`.
`fetchRdf(url: string, options?)` returns `Promise<FetchedRdf>` by default or
`Promise<FetchedRdf<DatasetCore>>` with `engine`. Options typed with an optional
engine select the general DatasetCore overload. `RdfBody` is a string or web
`ReadableStream<Uint8Array>`.

`FetchedRdf` contains `dataset`, `headers: Headers`, `etag: string | null`,
`contentType: string | null` (normalized media type), `response: Response` (consumed)
and `url: string` (final URL). Retain `headers.get("etag")` for conditional writes.

`ParseRdfOptions` accepts `baseIRI`, `documentLoader`, `engine`, `signal`, and the
budgets below. `FetchRdfOptions` accepts the same options except `baseIRI` (derived
from the final URL), plus `fetch` and `headers`. The fixed Accept header is
`text/turtle, application/ld+json;q=0.9`; caller `headers.accept` is overridden.
There is no `accept` option or exported `DEFAULT_ACCEPT`.

| Option | Default | Scope |
| --- | --- | --- |
| `maxBytes` | 16,777,216 | UTF-8 bytes, checked during reads and before parsing strings; includes engine buffers and each helper-loaded context response. |
| `maxJsonDepth` | 128 | Nested JSON objects and arrays in default-parser JSON-LD documents and loaded contexts; the root container counts as depth 1. |
| `maxQuads` | 1,000,000 | Constructed quads, including duplicates, before dataset deduplication. |
| `maxTermLength` | 1,048,576 | Characters per expanded term value, including graph and datatype IRIs. |
| `maxTotalTermLength` | 67,108,864 | Aggregate constructed term characters and aggregate term values across quads (each bounded independently), including repeats, datatype IRIs and language tags. |
| `maxContextRequests` | 32 | Per-parse context load attempts after in-flight coalescing, including nested contexts. |
| `maxContextTerms` | 8,000,000 | Terms copied while applying JSON-LD contexts, inherited terms included. |
| `maxContextConcurrency` | 4 | Simultaneous context loads per parse; excess loads queue. |

Limits are finite nonnegative integers; concurrency must be positive. Character
counts use UTF-16 code units. Budget violations throw `RdfFetchError` with
`code: "PARSE_LIMIT"` and cancel the input. The data factory checks term construction and
quad budgets before expansion/output buffering. Fixed parser vocabulary constants
created during initialization are excluded from the construction count. JSON depth
is scanned on raw text while buffering, retaining string and escape state across chunks. The context helper scans while reading before
`JSON.parse`; custom-loader results are copied into plain JSON data (own enumerable properties only) with the depth checked during the copy, and the parser receives only that copy.
The engine path gets byte-capped input, applies its own parse limits, and its result
is checked against `maxQuads`. Term-length and JSON-depth budgets apply only to the
default parser. These limits do not provide a general CPU budget.

## Security and transport

The default is `globalThis.fetch`, a browser-safe, transport-neutral choice.
**Server-side callers handling untrusted URLs must inject a guarded fetch**, e.g.
`createNodeGuardedFetch` from `@jeswr/guarded-fetch/node`, for address validation
and DNS pinning. Inject authenticated fetch explicitly for protected resources;
this package does not initialize authentication. The transport remains responsible
for any credentials it adds and for URL-bound DPoP proof regeneration.

Native redirect following is unchanged when caller headers are limited to Accept,
Accept-Language, Cache-Control, Pragma, If-None-Match and If-Modified-Since.
Any other caller header enables manual redirects, at most ten HTTP(S) hops.
Same-origin hops keep caller headers; cross-origin hops drop every caller header
except Accept, permanently for the rest of the chain. All requests remain GETs,
including 301/302/303. Non-HTTP(S) locations and browser `opaqueredirect` responses
reject with `RdfFetchError` (`code: "REDIRECT"`). Injected guarded transports may
refuse redirects more strictly. The context helper refuses redirects entirely.

Both functions accept `signal` and reject promptly with the signal's reason (`AbortError` by default) on abort,
including during parsing and context loading. No dataset is returned after abort.
Custom loaders receive an optional second argument `{ signal, maxBytes, maxJsonDepth }`; honor
it in I/O. Opaque engines or custom loaders that ignore signals may keep running
internally, but late results cannot complete the operation. Error messages, `.url`
and nested causes redact URL userinfo, query and fragment; successful metadata
retains the actual final URL. Branch on structured fields, not message text.

Remote JSON-LD contexts are refused by default. `createFetchDocumentLoader` takes
`{ allow, signal?, timeoutMs?, maxBytes? }`. It checks every context URL, including
nested contexts, refuses redirects, coalesces loads sharing an operation signal,
and bounds response bytes (default 16 MiB). A per-context `timeoutMs` deadline
includes body reading and aborts parsing with `AbortError`; it has no default.
The context byte limit is the smaller of the helper limit and the parse limit.
Each parse owns its coalescing cache, request cap and concurrency queue, including
when using a custom offline loader.

## Usage

```ts
const { dataset, headers } = await fetchRdf(resourceUrl, { fetch: authenticatedFetch });
const etag = headers.get("etag");
const parsed = await parseRdf(turtle, "text/turtle", { baseIRI: resourceUrl });
```

A null content type defaults to Turtle. Supported formats are `text/turtle`,
`application/n-triples`, `application/n-quads`, `application/trig` (n3) and
`application/ld+json` (buffered JSON-LD expansion). No RDF/XML.

JSON-LD uses a local implementation of the JSON-LD 1.1 Expansion Algorithm and
emits RDF quads from the expanded document. `jsonld-context-parser` processes
contexts. `canonicalize` serializes `@json` literals. Map containers, scoped contexts,
property indexes and named graphs are covered by regression tests. `@direction`
is preserved in RDF 1.2 literals; numbers and booleans stay undirected.
Language maps use only their term's explicit direction, as the previous reader did.
JSON-LD-star is outside JSON-LD 1.1: `@annotation` is ignored like other unknown
keywords, and a node as `@id` is refused.
Conflicting `@index` values on the same node are accepted because `@index` has no RDF output.

JSON-LD bodies are buffered under `maxBytes` and `maxJsonDepth`, then read with
`JSON.parse`. The last duplicate JSON key wins. Quads arrive after the whole body
has been read. An array of graphs in a `@graph` and `@index` container with an
index property is now accepted. Empty nodes in graph containers keep their links.
Empty bodies and bodies containing only JSON whitespace give an empty dataset.
Malformed JSON is reported when the body ends. A stalled body ends on the caller's
abort, deadline or byte limit. Turtle streaming is unchanged.

## What this package does NOT do

- **No writes.** The write path is yours: mutate the dataset through `@rdfjs/wrapper` typed
  accessors, serialise with `n3.Writer`, conditional `PUT` with `If-Match: <etag>` — see
  [guide chapter 4, Edit a resource](../../docs/guide/04-reading-and-writing.md#edit-a-resource).
- **No wrapping.** Feed `dataset` to `@solid/object` / your `TermWrapper` subclasses
  (`new WebIdDataset(dataset, DataFactory)`) — see the `solid-object` skill.

<!-- AUTHORED-BY Codex GPT-6 -->

### Writing to a pod location safely — the scope guard comes from a library, not a re-derivation

_(Any library/app that writes to a **user-configured** pod location — a base URL / container the
user pointed the app at, not a URL the app itself hard-codes.)_

A write path built on the dataset above (mutate → `n3.Writer` → conditional `PUT`/`PATCH`) needs
one more guard before the request goes out: confirm the target URL is actually **inside** the
configured base, not merely that it *looks* plausible — the same-origin-**and**-path-prefix
containment check `isUnderStorage` above performs for reads, applied to a write target instead.
That guard (`http(s):`-only, same-origin + path-prefix on segment boundaries, refuse
scheme-relative `//host/…` and embedded-credential `user:pass@host` URLs, fail-closed on an
unparseable URL) was independently re-derived — and separately roborev-hardened for the **same**
bypasses — in roughly **eight** different `@jeswr` libraries (an RxDB replication driver, a Yjs
provider, an n8n node, an MCP server, and several app-side write helpers each shipping their own
`assertWithinBase`). Don't add a ninth hand-rolled copy: use
**[`@jeswr/guarded-fetch`](../../packages/guarded-fetch/README.md)'s `assertWithinPodScope(base, target)`** instead —
it centralises exactly this check (plus the URL-hygiene cases most first-pass hand-rolled copies
missed). Reserve a bespoke re-derivation for a genuine gap in guarded-fetch's coverage; check
there first, and contribute the gap back rather than forking a local copy.

Use the returned canonical URL as the request target, or wrap the authenticated fetch so
every request and redirect hop is checked:

```ts
import { assertWithinPodScope, createPodScopedFetch } from "@jeswr/guarded-fetch";

const target = assertWithinPodScope(podBase, resourceUrl);
const scopedFetch = createPodScopedFetch(podBase, { fetch: authenticatedFetch });
await scopedFetch(target, {
  method: "PUT",
  headers: { "content-type": "text/turtle", "if-match": etag },
  body: turtle,
});
```

## Gotchas

| Gotcha | Detail |
|---|---|
| `headers.accept` is ignored | The Solid Accept header is fixed; there is no `accept` option |
| `etag` may be `null` | Some servers (legacy NSS) send no ETag — handle the degraded no-`If-Match` write path (see `solid-server-matrix`) |
| `dataset` typed as `DatasetCore` | It is an `n3.Store` at runtime, but write code against the RDF/JS interface |
| AS2 `application/activity+json` is rejected | Normalize it to `application/ld+json` and pass an offline `{ load }` loader for bundled allowlisted contexts; other remote contexts remain refused. See the receiver example below. |
| A foreign pod's claim about *you* is **untrusted** | `fetchRdf` returns whatever the bytes say. A resource in someone else's pod asserting "this task is assigned to *you*" / "*you* are a member" is an unverified claim — anyone can write that triple. Before acting on cross-pod data, verify provenance: authorised source **and** the data resides in that source's own `pim:storage`. See "Receiver-side: trusting cross-pod claims" below. (Learned building the Pod Manager assigned-to-me view, jeswr/solid-pod-manager.) |
| A search-index's links (`hydra:next`, `foaf:img`) are attacker-controlled | An external Hydra/TPF index returns index-controlled URLs. Follow `hydra:next` verbatim but **same-origin-only**; fetch through a **pristine fetch + `credentials:"omit"`** (the `registerGlobally()`-patched global retries a `401` with a token — `omit` covers cookies but NOT that DPoP retry); reject non-`https:` image IRIs before an `<img src>`; for existence use a non-redirecting JSON mode and fail closed on 3xx/error. See "Consuming an external Hydra / TPF search index safely" below. (Learned building the solid-webid-index consumer client, 2026-06.) |
| A bespoke `safeFetch`/SSRF guard was hand-rolled (again) | Seven-plus independent copies were found across the suite, each re-deriving private-IP classification, origin checks, and redirect handling. Use **[`@jeswr/guarded-fetch`](../../packages/guarded-fetch/README.md)** instead of writing another one — it also refuses to silently follow a redirect (`redirect: "manual"`), which a from-scratch guard easily misses even when its origin/scheme checks are otherwise correct |
| A pod-scope write guard (`assertWithinBase`) was hand-rolled (again) | Roughly eight independent copies were found (RxDB/Yjs/n8n/MCP-server/app write-helper libraries), each separately roborev-hardened for the same bypasses (scheme-relative, embedded-credentials, unparseable-URL). Use **`@jeswr/guarded-fetch`'s `assertWithinPodScope(base, target)` or `createPodScopedFetch(base, options)`** rather than re-deriving the containment check — see "Writing to a pod location safely" above |
| `n3.Writer` does NOT escape IRIs or strip control chars when serialising untrusted RDF | When you serialise a term value that came from **untrusted input** (a parsed foreign RDF `@id`, a JSON/HTTP field, a user-supplied URL) through `n3.Writer`, the value is emitted **verbatim** between `<…>`. A value containing a Turtle-`IRIREF`-forbidden char (`>` `<` `"` `{` `}` `|` `^` backtick `\` space or a C0 control) **breaks out of the angle brackets** and can inject forged triples — one intended quad can serialise into two, the second attacker-chosen (verified repro: [rdfjs/N3.js#659](https://github.com/rdfjs/N3.js/issues/659)). A boolean `new URL()`/`isHttpIri` check is **not** sufficient: it validates the string but forwards the raw value, so the breakout chars survive. Filter every IRI through **[`@jeswr/rdf-serialize`](../../packages/rdf-serialize/README.md)** before building the `NamedNode`: use **`safeHttpIri`** for a field that must be http(s) — it percent-encodes the forbidden set **and drops non-http(s) schemes** (returns `undefined`, so the caller omits the triple); use **`escapeIri`** for a scheme-agnostic subject/object (a legitimate `urn:`/`did:` id) — it only percent-encodes the forbidden set and does **not** enforce a scheme, so don't rely on it for scheme filtering. Both are lexical (RDF identity is lexical: they preserve the value byte-for-byte apart from the escaped chars). The same `Writer` also emits raw `ESC`/`DEL`/C1 controls (`U+001A`,`U+001B`,`U+001F`,`U+007F`,`U+0080`–`U+009F`) inside literals — strip those from untrusted text bodies before writing. (~40 cumulative adversarial rounds across ~20 `@jeswr` libs re-derived this before it was consolidated; don't hand-roll copy N+1.) |

## Receiver-side: parsing AS2 LDN notifications safely

_(Server-side / LDN consumer context — not relevant to browser Solid apps.)_

When your server receives an [ActivityStreams 2.0](https://www.w3.org/TR/activitystreams-core/)
Linked Data Notification (LDN), two traps arise that must **both** be fixed together:

**1. Content-type mismatch.** AS2 senders use `Content-Type: application/activity+json`, which is
not in `SUPPORTED_RDF_MEDIA_TYPES` and causes `parseRdf` to throw. The bytes are valid JSON-LD.
Normalise the content-type using a proper case-insensitive, parameter-aware check:

```ts
// Extract base media type: lower-case, strip parameters (";charset=..."), trim whitespace.
function baseMediaType(header: string): string {
  return header.split(";")[0].trim().toLowerCase();
}

const rawContentType = req.headers["content-type"] ?? "";
const effectiveContentType =
  baseMediaType(rawContentType) === "application/activity+json"
    ? "application/ld+json"
    : rawContentType;
```

**2. Use an explicit offline context loader.** `parseRdf` refuses remote contexts
by default. For AS2, return the bundled context only for its exact allowlisted URL:

```ts
import { parseRdf } from "@jeswr/fetch-rdf";
import AS2_CONTEXT from "./contexts/activitystreams.json" with { type: "json" };

const dataset = await parseRdf(await req.text(), effectiveContentType, {
  signal: req.signal,
  documentLoader: {
    async load(url) {
      if (url === "https://www.w3.org/ns/activitystreams") return AS2_CONTEXT;
      throw new Error("Context refused");
    },
  },
});
```

This performs no network context loads. The package does not bundle AS2 contexts;
applications supply their reviewed context artifact. For bounded input reading,
pass `req.body` to `parseRdf` instead of buffering with `req.text()`.

## Receiver-side: trusting cross-pod claims (provenance)

_(Any app that consumes data **assigned or shared from other pods** — an "assigned to me" task
view, a shared-with-me list, group membership. Browser or server.)_

`fetchRdf` is content-agnostic: it returns whatever triples the bytes contain. A resource in
**someone else's** pod that says `:task-9 wf:assignee <https://me.example/profile#me>` is making a
*claim about you* — and anyone who can write to that pod can write that triple. Discovery is a
hint, not a grant (`solid-type-index` makes the same point), and here the same holds for
assignment/membership: **a foreign pod's claim is untrusted until you verify its provenance.** Do
not surface "assigned to me" / "you're a member" off raw cross-pod reads.

Two tiers of trust:

1. **Owner-controlled own-pod data is trusted.** Data within the user's *own* `pim:storage`
   (their `agent.storageUrls`) **that only the owner can write** is theirs — render it directly.
   The boundary is *who could have written the bytes*, not merely the URL: a **world-/group-
   appendable resource inside your own pod** (a public inbox, a shared writable container) holds
   bytes a *third party* posted, so a claim there is **not** trusted by location — treat it as
   foreign and run tier 2 on the sender. Trust by ownership of the write capability, not by pod
   membership.
2. **Foreign-pod data is shown only when both hold:**
   - **(a) authorised source** — the asserting WebID is one the user actually trusts: a
     `foaf:knows` contact / saved address-book entry. A *stranger's* pod claiming an assignment is
     rejected outright.
   - **(b) resides in that source's own storage, owner-write-only** — the resource URL falls
     under the *source's own* advertised `pim:storage` (read from **the source's** profile) **and**
     only that source could have written it. This closes two gaps at once: a third, untrusted pod
     that merely *names* a trusted friend as the assigner fails (the bytes live outside the
     friend's storage); and the *same* public-inbox/shared-writable-container gap as tier 1 — a
     world-/group-appendable container *inside* the friend's pod holds bytes a third party posted,
     so a claim there is not provenance-verified just because it sits under the friend's storage.
     (Same principle as the house rules "a profile hosted in a storage does not imply the user owns
     it" and "trust `solid:oidcIssuer` only from the WebID document itself" — provenance is decided
     by *who could have written the bytes*, not by what they assert.)

**Fail closed** on any ambiguity (unreadable source profile or ACL, no `pim:storage`, off-storage
URL, public-/group-writable path): drop the registration, do not show it. **Bound discovery to the
authorised set** — only walk the contacts the user trusts; never follow an arbitrary `assigner`
WebID a foreign document hands you.
And keep the **pure trust decision separate from I/O** so it is exhaustively unit-testable without
a live pod:

```ts
// Pure, synchronous, no fetch — exhaustively unit-testable.
// `authorizedStorages`: Map<sourceWebId, string[]>  (each source's own pim:storage,
//   read from THAT source's profile; only sources the user foaf:knows / has saved).

// Containment must be checked on URL structure, NOT string prefix:
// `startsWith("https://pod.example/alice")` would wrongly match
// `https://pod.example/alice-evil/...`. Compare origin + path on segment boundaries.
function isUnderStorage(resourceUrl: string, storageRoot: string): boolean {
  let res: URL, root: URL;
  try { res = new URL(resourceUrl); root = new URL(storageRoot); }
  catch { return false; }                                    // unparseable → fail closed
  const httpish = (u: URL) => u.protocol === "https:" || u.protocol === "http:";
  if (!httpish(res) || !httpish(root)) return false;         // reject file:/data:/etc — fail closed
  if (res.origin !== root.origin) return false;              // same scheme+host+port
  const rootPath = root.pathname.endsWith("/") ? root.pathname : root.pathname + "/";
  return res.pathname === rootPath.slice(0, -1) || res.pathname.startsWith(rootPath);
}

function isTrustedCrossPodClaim(
  resourceUrl: string,
  assertedBy: string,              // the source WebID the registration attributes the data to
  ownStorages: readonly string[],  // the user's own pim:storage — owner-WRITE-ONLY roots only
  authorizedStorages: ReadonlyMap<string, readonly string[]>,
  // Returns true only when the named principal is the SOLE writer of the resource — i.e. the
  // path is NOT public-/group-appendable (an inbox, a shared writable container). Implement via
  // the resource's effective ACL/ACR (a write capability for none but `principal`); fail closed
  // if the ACL is unreadable. Same check for the user (tier 1) and the source (tier 2).
  ownerWriteOnlyFor: (url: string, principal: string) => boolean,
  ownerWebId: string,              // the current user's WebID (the tier-1 sole writer)
): boolean {
  const under = (url: string, roots: readonly string[]) =>
    roots.some((root) => isUnderStorage(url, root));

  // tier 1: own pod AND only the owner could have written it → trusted.
  if (under(resourceUrl, ownStorages) && ownerWriteOnlyFor(resourceUrl, ownerWebId)) return true;
  const sourceStorages = authorizedStorages.get(assertedBy); // tier 2a: authorised source?
  if (!sourceStorages) return false;                         //   stranger → reject
  // tier 2b: under the source's OWN storage AND only the source could have written it.
  return under(resourceUrl, sourceStorages) && ownerWriteOnlyFor(resourceUrl, assertedBy);
}

// I/O layer (separately tested against a live pod): resolve each candidate source's own
// pim:storage from its profile, build `authorizedStorages` from the trusted contact set,
// then filter the fetched registrations through the pure predicate before any authenticated read.
```

The predicate governs **who** may assign data to you; it is not a network-layer control. Cross-pod
reads still carry the DNS-rebinding risk that a server-side DNS-pinning relay closes (see
`solid-auth`) — provenance and SSRF/DNS-pinning are independent guards; apply both.

(Learned building the Pod Manager assigned-to-me view, jeswr/solid-pod-manager.)

## Consuming an external Hydra / TPF search index safely

_(Any app that queries a third-party RDF search/index endpoint — a people/contacts search, a
federated discovery index — and paginates its results. Browser or server.)_

A Hydra-paged / Triple Pattern Fragments index is *external untrusted RDF*, and the bytes it returns
include **links it controls** — the next-page cursor and any embedded resource IRIs. Treat both as
attacker-influenced (learned building the solid-webid-index consumer client, 2026-06):

- **Follow `hydra:next` VERBATIM and SAME-ORIGIN-ONLY.** The cursor is an *opaque* token — pass the
  whole URL back unmodified (do not reconstruct it from a page number or splice in your own params),
  but first **refuse a `hydra:next` whose origin differs from the index you queried.** Otherwise the
  index can walk your client to an arbitrary host (an SSRF pivot, or a credential-leak target). Stop
  pagination on a cross-origin next.
- **Never attach credentials cross-origin — and beware the patched global `fetch`.** An index is not
  your pod, so a DPoP/cookie/`Authorization` header has no business going to it (it leaks the user's
  token to a third party). Two distinct leaks to close: set **`credentials: "omit"`** to keep cookies
  off the request; **but that alone is not enough** against `@solid/reactive-authentication` — once
  `registerGlobally()` has run, a bare `fetch()` **is** the patched global, which retries a `401` by
  attaching a DPoP-bound token. So if the index ever answers `401`, the patched global would still mint
  and attach a token to a third-party host. Fetch the index through a **pristine, unpatched `fetch`**
  captured **before** `registerGlobally()` (or a fetch you know the auth manager does not wrap), not the
  patched global — `credentials: "omit"` covers cookies, the unpatched fetch covers the DPoP-retry path.
- **Reject a non-`https:` `foaf:img` (or any URL) before it reaches the UI.** A result's avatar /
  image IRI is index-controlled; a `javascript:` / `data:` / `http:` value dropped straight into an
  `<img src>` is an injection / mixed-content vector. Validate the scheme is `https:` first; drop the
  field otherwise.
- **For an existence check, prefer a non-redirecting JSON mode and FAIL CLOSED.** "Is this WebID
  indexed?" should hit an endpoint that answers in-band (a JSON `{exists: …}` or a 200/404 you can
  read), **not** `fetch(url, { redirect: "manual" })` — an opaque-redirect response is unreadable in
  browsers (`type: "opaque…"`, status `0`), so you cannot tell a 3xx from anything else. Treat any
  `3xx`, network error, or parse failure as **"unknown → fail closed"** (do not assert existence),
  never as a positive.

Keep the URL/scheme checks in a **pure predicate** (same testability discipline as the cross-pod
provenance predicate above) so they're unit-testable without a live index.

**Consolidate on a shared guard — don't hand-roll another `safeFetch`.** The origin-refusal,
`credentials:"omit"` + pristine-fetch pairing, and scheme checks above are exactly the kind of
guard that quietly drifts when re-implemented per project: the suite found **seven-plus** bespoke
SSRF helpers (a community-feeds client, a notification sender, an agent-target resolver, a
SHACL-form fetch, an OSS-fork's own `ssrf.ts`, a hardened-fetcher class…) each independently
re-deriving private-IP classification, origin checks, and redirect handling — with the *same*
classes of bypass showing up in more than one. A credentialed or trust-bearing fetch must also
**refuse to silently follow a redirect** (`redirect: "manual"`, then reject/re-validate the
target) — the redirect target bypasses every scheme/origin check already run against the
*original* URL, so following it bakes the SSRF hole back in even when the pre-redirect checks
above are done correctly. **[`@jeswr/guarded-fetch`](../../packages/guarded-fetch/README.md)**
consolidates IP-classification + DNS-pinning + redirect refusal into one policy — new code should
never write its own private-IP classifier or redirect-following guard; reach for guarded-fetch
first, and extend it (rather than forking a local copy) if it's missing something.

(Learned building the solid-webid-index consumer client, 2026-06.)
