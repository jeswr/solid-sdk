<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# @jeswr/storage-capabilities

> **Experimental — AI-agent-generated.** Storage discovery, description parsing, caches, and network probing are implemented.

Storage description discovery and feature flags. Design of record: SDK core `ADR-002-capabilities.md` and ADR-001 D4 in
`solid-suite-planning/specs/sdk-core/`.

Private at version 0.1.0 pending the first gate-green conformance run (ADR-001 D5).

This package is security-critical (`"securityCritical": true`): solid-mcp, solid-seed and
agent-session-capture rely on its Link parser and auxiliary/ambiguous-target guards to refuse
access-control and description mutations, so changes keep 100% coverage, adversarial tests and
review, and are never auto-merged.

Requires Node.js >=24 and the root pnpm workspace tooling.

The package root exports the ADR-002 type contracts, including `StorageDescription`, `Features`,
`ResolveOptions`, `DescriptionCache`, `ProbeResult`, `ProbeEvidence`, and `WacMode`.
It also exports the header parsers `parseLinkHeaders(values, responseUrl, options?)` (RFC 8288) and
`parseWacAllow(value)` so that `@jeswr/storage-client` reuses them instead of copying them.
`@jeswr/storage-capabilities/vocab` exports `LWS`, `DID`, `SEC`, `DCT`, `NOTIFY`, `SOLID`,
`PIM`, `ACQ`, `ACL`, `ACP`, and `SSD` objects with full IRI values (for example, `LWS.Storage`).
The package's TypeScript configuration includes DOM types for the ADR's Web Crypto `JsonWebKey` contract.

`StorageDescription.owner: string | null` is advisory owner metadata: the Solid root's
`solid:owner` IRI or the LWS CID's top-level `controller`. Only absolute HTTP(S) IRIs are
accepted; missing, malformed, non-IRI or non-HTTP(S) values yield null. Verification method
controllers do not supply the storage owner. Probe-only descriptions and assumed Solid roots
have owner null. Owner data never authorizes a fetch. Parsed caches are versioned so older
records without this field are rediscovered before reuse.

`parseLwsDescription(json, storageUrl, requestUrl)` accepts an already decoded compact CID object,
including bodies served as `application/lws+cid`, `application/cid`, or `application/ld+json`.
It validates the normalised storage id, the Storage type, and exactly one StorageRoot. Both the
description URL and root must share the request URL's scheme and authority (ADR-002 §Security).
It maps services, capabilities, and JWK-backed verification methods, expands bare LWS
type/subscriptionType terms, and preserves unknown types and raw extra keys. Verification method
types and key material retain their cryptographic vocabulary. Scalar subscriptionType values stay
scalar; list values stay lists. Malformed descriptions throw `CapabilitiesError` with
`code: 'description-invalid'`; foreign description/root authorities throw `code: 'root-mismatch'`.
Verification methods retain optional CID `revoked` and `expires` timestamps after validating the
calendar date, time, and timezone offset (up to ±14:00). Consumers must enforce these limits when
using a key, including from cached descriptions. JWK parsing checks known member
types and requires the public key parameters for EC, RSA, and OKP keys. Symmetric keys and all
registered JOSE private or secret key members are rejected, as are unsupported key types.
Cryptographic key import and signature verification remain the consumer's responsibility.
Errors carry the supplied storage URL. URL normalisation keeps path case and trailing slashes.

The parser sets `fetchedAt` to `Date.now()`, `etag` to `null`, and `maxAgeMs` to 3,600,000. The
resolver supplies HTTP cache metadata, injected clocks, body-size limits, and fetching. Parsing
uses the compact CID shape directly and does not fetch or expand JSON-LD contexts.
`@jeswr/storage-capabilities/testing` exports `sparqLwsCid`, a representative public example of
the sparq service set documented in ADR-002 and SDK-core STATUS.md, covered by a snapshot test.
It is not a recorded server response.

`resolveStorageDescription(url, { fetch, cache?, seedHeaders?, maxAncestorProbes?, signal?, now? })`
resolves from any resource through HEAD and its advertised Link target. LWS takes priority;
Solid root discovery walks at most eight ancestors by default. `seedHeaders` skips the initial
HEAD. NSS `Updates-Via` headers and legacy update links produce a probe-only Solid description.
When ancestor discovery is exhausted, `evidence` records `assumed-origin-root`. This placeholder
does not authorize `did:service`, `lws:capability`, or root ACQ statements; only
`notify:subscription` entries are mapped until a root is verified (SSD-CLI-16).

`discoverStorage(url, options)` returns `{ description, features }`: the description and what
`capabilities()` derives from it. It probes a Solid root while the description is still being
read, so it takes two round trips after the root is found instead of five; the probe is wasted
when the description already says everything. `probe(root, fetch, { head })` accepts the root's
own HEAD headers for the same reason.

```ts
import { resolveStorageDescription, probe } from '@jeswr/storage-capabilities';
import { createMemoryCache, createIndexedDbCache } from '@jeswr/storage-capabilities/cache';

const cache = createMemoryCache(); // Or createIndexedDbCache({ dbName: 'my-public-metadata' }).
const description = await resolveStorageDescription(resourceUrl, { fetch: authFetch, cache });
if (description.protocol === 'solid') {
  const observations = await probe(description.root, authFetch);
  await cache.attachProbe?.(description.id, description, observations);
}
```

The resolver uses a shared memory cache unless one is supplied. Calls made together for one URL and
cache take turns, so a server is asked once; each keeps its own transport and signal. Both cache factories implement
`DescriptionCache`, including longest-prefix lookup with URL origin and path boundaries.
Records include the description and optional probe. Memory cache reads/writes copy records;
IndexedDB persists the same data using raw browser APIs, with no runtime adapter dependency.
The default database name is `jeswr-storage-capabilities`. IndexedDB is opened lazily and
errors reject the operation. `cache.delete(id)` invalidates the record; retained prefix mappings
cannot serve a deleted record. Callers should invalidate session metadata on logout.

Fresh descriptions resolve without fetching, including sibling URLs beneath a known root.
Assumed roots never establish cached prefixes; later lookups repeat discovery.
TTL comes from `Cache-Control: max-age`, otherwise one hour. On expiry, the resolver GETs the
known description directly with `If-None-Match` when an ETag exists. A 304 retains the description
and cached probe, bumps `fetchedAt`, and updates cache headers when supplied. A replacement body
discards an old probe. Description 404/410 and root mismatch invalidate the cached record.
Expired legacy descriptions repeat discovery because there is no description resource to GET.

Every network request uses the injected fetch, `redirect: 'manual'`, and the supplied signal.
Pass a guarded authenticated fetch for SSRF protection. Descriptions for both protocols and their
roots must share the requested resource's origin (SSD-CLI-18). A foreign LWS description, and a
cached foreign record of either kind, is rejected with `root-mismatch` before GET. A foreign Solid
description is never read either, but the storage still resolves, as one without a description and
with `foreign-description-ignored` in its evidence: Community Solid Server serves a single
description from its own hostname when each pod has one of its own.
All description bodies are capped at 1 MiB of streamed bytes, even with a
missing or dishonest Content-Length. Parsing uses `parseRdf` and the description URL as base.
The standard W3C notifications context (and its legacy notification/v1 alias) and trusted
snapshots of the draft's CID, LWS, and SSD contexts are bundled for JSON-LD. The draft copies
include source headers in `src/contexts/`. Contexts are never fetched at run time;
unrecognised context URLs are refused (SSD-CLI-15).

`probe(root, fetch, { signal?, now? })` uses OPTIONS, then HEAD if OPTIONS fails or is unsupported.
It returns parsed Accept-Patch, Accept-Post, WAC-Allow, ACL/ACP links and Allow with raw header
evidence. When a successful OPTIONS carries no access-control link (as on CSS 7.2), a HEAD of the
root may add its `rel="acl"` / `acp:accessControl` links; nothing else from HEAD replaces the
OPTIONS observation. A single `rel="acl"` link without an ACP link is classified by a HEAD of its
same-origin target (`aclLinkType`). The classification only adds certainty: an
`acp:AccessControlResource` type link on the target makes the model ACP (CSS 7.2 with ACP); a
2xx/401/403 without one (`acl`), or a target that could not be checked (`unverified`: another
origin, a redirect, a transport failure or another status such as 404/405/5xx), keeps the WAC
reading a `rel="acl"` link always had, except for a link that only the supplementary HEAD supplied
after an OPTIONS with neither an access link nor WAC-Allow: an `unverified` target drops that link
again, so the OPTIONS observation decides (`unknown`), as before HEAD was consulted. A CSS 7.2 ACP
pod whose ACR check fails is therefore `unknown`, never WAC; `capabilities()` caches that probe with
the description until the description expires (its `Cache-Control` max-age, else one hour; a 304
revalidation keeps it). Several distinct `rel="acl"` targets (`ambiguous`) also
leave the model `unknown`. ACP is never reported without the type link or an `acp:accessControl`
link. Denied HEAD responses can still supply observations. Run it only for Solid; LWS
descriptions are authoritative. See "Feature flags" below for `deriveFeatures` and `capabilities()`.

Resource target guards:

- `encodesPlainCharacter(target)` detects percent-encoded RFC 3986 unreserved characters,
  `/`, `\` and `%`, including repeated-encoding aliases.
- `isAmbiguousResourceTarget(target)` also rejects raw `;`, `?`, `#`, `\`, encoded
  delimiters, and dots/spaces at segment ends (including `%20`).
- `isAuxiliaryResourceTarget(target)` additionally detects `.acl`, `.acr` and `.meta`
  suffixes, ignoring case and trailing slashes. Both solid-seed and solid-mcp use this guard.

Pass the original path or URL before URL normalisation. Interior escaped spaces and UTF-8
characters remain valid. These lexical checks do not discover arbitrary auxiliary locations:
servers without suffix ACL naming require the resource or its parent to advertise the ACL.

Header and description helpers:

- `parseLinkHeaders(values, responseUrl, options?)` in `src/link.ts` accepts one combined Link field,
  an array of separate field values, or `null`. It resolves targets and anchor contexts independently,
  retains relation lists and unquoted parameters, and ignores later singleton parameters.
  Extended attributes such as `title*` retain their wire encoding. A deterministic tokenizer skips
  malformed members at unquoted commas outside targets; an unterminated quote or target consumes the
  rest of that field. By default, fields over 8 KiB (UTF-8) are ignored, and parsing stops after 64 nonempty members
  across all fields, including malformed members. Invalid target/anchor URLs and members without
  relations are ignored. Options `maxBytes` (per field) and `maxMembers` (across fields) accept
  non-negative safe integers. Set `onOverflow: 'throw'` to reject incomplete inspection with the
  exported `LinkHeaderOverflowError`, whose `limit` is `maxBytes` or `maxMembers`; exact limits
  are accepted. `maxResolvedBytes` additionally bounds cumulative resolved target and context
  lengths (UTF-16 code units), counting both URLs per member, including duplicates; its default
  is unlimited and its error uses `limit: 'maxResolvedBytes'`.
  The default `onOverflow: 'truncate'` preserves the original behaviour.
  Set `onMalformed: 'throw'` for authoritative discovery: malformed members, missing relations,
  invalid relation tokens or URLs, duplicate parameters, empty targets and target whitespace/backslashes throw
  `SyntaxError`. The default `onMalformed: 'skip'` retains the original tolerant parsing.
  Combine both throwing options to require complete, unambiguous metadata. Callers must also
  reject links whose resolved `context` differs from the response URL; an anchor naming the
  response resource itself preserves that context.
- `parseProbeHeaders(url, headers, observedAt)` in `src/probe-headers.ts` parses ordered raw header
  pairs (or a `Headers` instance) into the architect's `ProbeResult`. Raw pairs preserve response order;
  `Headers` iteration may sort and combine fields. Recognised fields remain as evidence, including
  malformed WAC-Allow values. WAC-Allow keeps known user/public permissions alongside unknown
  groups and modes, lower-cases modes before recognition and deduplication, skips empty list
  members, merges repeated groups, and rejects malformed syntax. Accept-Patch and Accept-Post use
  a single-pass tokenizer for quoted parameters; an unterminated quote discards that member and
  the remainder of the combined field. Combined Accept-Patch, Accept-Post, and Allow fields over
  8 KiB (UTF-8, including joining commas) are treated as absent while retaining raw evidence.
  Links with a different anchor context are ignored for access control.
- `parseSolidDescription(dataset, rootUrl)` in `src/solid-description.ts` maps parsed RDF/JS
  datasets to `{ services, capabilities, owner }` (ADR-002 step 5c). Notifications on any subject become
  `SSD.SolidNotificationService` entries, with channel IRIs included in `type` and expanded
  `notify:channelType`/`notify:feature` extras. `did:service`, `lws:capability`, and ACQ
  `solid-sparql:endpoint` are read only on the supplied root. Generic entries retain unknown
  types, named-node identifiers, profiles, and expanded extra predicates. Missing or non-IRI
  service endpoints are skipped; blank-node services with an IRI endpoint are supported.
  Extras retain IRI/literal lexical strings, use scalar singleton values and arrays for repeated
  values, and expand nested blank nodes into property objects with an `@id` so shared-node
  references can be resolved to their mapped properties. Repeated/cyclic blank nodes and
  nesting beyond 32 nodes are retained as `{ "@id": "_:<label>" }` references.
  Parse bytes first with `@jeswr/fetch-rdf`'s `parseRdf` and the description URL as `baseIRI`.
  The mapper does no fetching, origin validation, HTTP metadata handling, or dataset mutation.

The parsers and existing `deriveFeatures` follow the merged
[Solid Storage Service Description draft](https://jeswr.github.io/solid-specs/specs/service-description/)
where it supersedes ADR-002. `ssd:` means `https://jeswr.org/ns/solid-sd#`.
Listed `ssd:SolidNotificationService` entries read `notify:channelType` and merge with
`notify:subscription` services having the same endpoint and channel (SSD-CLI-6), retaining
profiles and combining notification features. Root `solid-sparql:endpoint` statements imply
the ACQ profile and merge with listed `ssd:SparqlQueryService` entries at that endpoint
(SSD-CLI-7). Flat `ssd:PatchSupport` capabilities have exactly one `ssd:source` and one or more
`ssd:patchType` values, one capability per resource media type; their formats are unioned.
`ssd:RecursiveDeleteService` advertises an endpoint for `POST {container}`. The deprecated
`ssd:RecursiveDelete` capability is preserved as data and leaves that feature `unknown`.

Read-only sparq compatibility remains for `ssd:channelType` (sparq-org/sparq#7234), nested
`ssd:format` nodes, and CID `format` maps / `mediaType` members. Normative channel and flat
patch fields take precedence. A malformed flat patch entry cannot fall back to legacy fields.
The legacy channel predicate is used only when `notify:channelType` is absent; a present
literal or blank-node channel value cannot activate the fallback.
The CID parser expands the draft's fixed compact type/subscription terms and scoped
`channelType`/`model` values without fetching contexts; unknown terms and extras survive.
The copied draft examples live in `src/fixtures/{css.ttl,sparq-solid.ttl,sparq-lws.jsonld}`
with source headers, alongside the existing synthetic server exchanges.

From the workspace root:

```sh
pnpm --filter @jeswr/storage-capabilities run lint
pnpm --filter @jeswr/storage-capabilities run build
pnpm --filter @jeswr/storage-capabilities run typecheck
pnpm --filter @jeswr/storage-capabilities run test
```

Tests cover the RFC 8288 §3.5 examples, quoted parameters, anchors, relation lists, repeated fields,
malformed input, parsing every probe observation, CID mapping/validation, a CSS-style two-subscription JSON-LD description
with an offline notifications context, the ADR-008 Turtle example (four services and three
capabilities), ACQ mapping, root scoping, and malformed or cyclic extension data.
Coverage thresholds are 100% for branches,
functions, lines, and statements.
Resolver tests use injected fetch and clocks for request counts, TTL/ETag/304 refresh,
ancestor limits, NSS discovery, HTTP/parse errors, redirect/origin refusal, and streaming
body limits. Both caches share a contract suite; IndexedDB is tested with fake-indexeddb.

## Feature flags

`deriveFeatures(description, probe?)` is pure and deterministic and implements the ADR-002 mapping
table with the draft's absence and profile rules. `capabilities(url, options)` resolves the storage, probes a Solid root (OPTIONS, then HEAD)
only when the description leaves `accessControl` or `patch` unknown, caches the probe with the
description, and returns `Features`. LWS storages are never probed. A failed probe leaves those
features `unknown` and is retried on the next call, as is one that a passing fault (no answer,
408, 429 or a 5xx) left without the access-control model.

The public signatures and `FeatureState` union stay unchanged. A missing entry means `unknown`,
even in a fetched description (SSD-CLI-10); applications must check `state === 'available'`
before using a feature. An unsupported required profile also leaves the feature `unknown`.
Query services require the ACQ profile, CRDT sync requires `ssd:y-protocol-v1`, and access
request/grant services require `lws:AccessProfile`. Any one implemented profile in the list
suffices (SSD-CLI-5/20). LWS service types work on both protocols; old SSD access aliases
remain read-only compatibility forms. Resumable uploads require the tus profile
`https://tus.io/protocols/resumable-upload`. Unknown type IRIs do not acquire semantics by
sharing a recognised local name. Additional draft constants are exported through `./vocab`;
`SSD.RecursiveDelete` is deprecated in favour of `SSD.RecursiveDeleteService`.

Protocol guarantees and client fallbacks remain: Solid client type indexes, copy/delete move,
and RDF negotiation; LWS JSON Patch baseline and pagination. Solid pagination is `unknown`
without a `ssd:Pagination` entry. Missing LWS move, access grants/control, or RDF negotiation
entries are `unknown`. A listed notification service with only channels this client cannot
consume remains `unavailable`; this describes client usability, not a complete server inventory.
On LWS, an RDF `ContentNegotiation` declaration is usable only with exactly one source and at
least one target, all parameter-free `type/subtype` media types. Malformed declarations
contribute no formats; valid declarations are unioned.

```ts
import { capabilities } from '@jeswr/storage-capabilities';

const features = await capabilities(resourceUrl, { fetch: authFetch });
if (features.liveUpdates.state === 'available') subscribe(features.liveUpdates.detail);
```

`@jeswr/storage-capabilities/testing` also exports four synthetic server fixtures (`cssStorage`,
`sparqLwsStorage`, `essStorage`, `nssStorage`, plus `storageFixtures`) and `fixtureFetch(fixture)`,
a replaying fake `fetch` that records each request as `"<METHOD> <URL>"`. The fixtures follow each
server's public behaviour. They are not captured responses.


The public declaration report is in `etc/storage-capabilities.api.md`. After building, regenerate
it with the workspace's existing API Extractor installation:
`pnpm --filter @jeswr/solid-mcp exec api-extractor run --local --config ../storage-capabilities/api-extractor.json`.
