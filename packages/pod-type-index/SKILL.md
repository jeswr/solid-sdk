---
name: pod-type-index
description: Use when discovering or registering Solid classes with @jeswr/pod-type-index, using LWS type index/search services and creation hints, or maintaining this package.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Sonnet 5.5 -->

# @jeswr/pod-type-index

Read README.md and `skills/solid-type-index/SKILL.md` before changing this package.
`createTypeIndex({ storage, features, profile, fetch?, publicFetch?, ownerOnlyInside? })` exposes `find`, `findAll`, `register`,
`unregister`, and LWS `listClasses`. The factory is synchronous and performs no requests.
Use only the public storage-client surface for storage I/O. The optional guarded authenticated
fetch is for LWS QUERY (absence fails closed) and for one `HEAD` of a new private document on Solid; `publicFetch`
never signs in and settles there whether everyone can read it. Never reach into storage backends.

Solid public pointers live on the WebID subject in the profile. Private pointers live on the same
subject in preferences reached through `pim:preferencesFile`. Read/maintain direct private profile
pointers for older clients. Bootstrap only confirmed 404s with exact-name create; require observed
strong ETags for edits. Re-read and reconcile on conflict with at most two retries. New writes use
suite-vocab canonical classes and the generated entities in `src/generated/model.js`.
Do not overwrite an unreadable document or grant permissions implicitly. The caller's access layer
must provision owner-only private destinations. A pod whose server reports
nobody's access (Community Solid Server with ACP) gets its first index only when `ownerOnlyInside`
answers `true`; by default it reads the access documents (see the README). Preserve profile readability and unrelated RDF. Before mutations, reject known auxiliary URLs and
targets advertised by HTTP metadata on the inspected documents and parents. Every existing
index needs `solid:TypeIndex` on its document URL. Discovery still reads legacy untyped indexes.
A Solid profile outside storage throws `StorageError('scope')` at construction. Construct the
client inside optional registration/discovery handling and keep conventional container fallback.

Results carry provenance: `findRegistrations`/`findAllRegistrations` return `{ location, source }`
with `source` `"private" | "public" | "lws-search"`, one entry per (source, location), private before
public; `find`/`findAll` stay string-valued and de-duplicate by location. `{ sources: [...] }`
restricts discovery and excluded documents are never fetched (no request at all when nothing
applies). On Solid, code that writes private data must use `sources: ["private"]`; a document the profile also lists publicly is `public`. On LWS only `"lws-search"` applies, so a private-only restriction returns `[]` ("not applicable", not "unregistered"): do not use it there. The private index is
unlisted, not access-controlled: `source` only names the asserting document.

For an app collection located through the index with a conventional fallback, use
`findTolerant(index, classIri)` and the shared `isIndexUnusable`/`isIndexDegraded` classifiers
instead of copying them: it rethrows transient errors, and on a degraded lookup re-reads the
private index and LWS search alone and reports `degraded` (register nothing in that session).

Find all requested classes with one request per Solid document. Accept legacy namespace aliases,
return scoped instances and containers, and avoid container crawling. Unregister requires an exact
location; preserve unrelated registrations/annotations and reject ambiguous registrations.

LWS TypeSearchService uses QUERY with `application/lws-query+json` and an OR group of requested
classes plus aliases. Responses are `application/lws+json` ContainerPage; subsequent opaque page
links use GET. TypeIndexService uses GET and TypeIndex pages. Register returns an object whose
`links` can be spread into storage.create; unregister is a no-op. Never edit server-managed types.
Scope all URLs, forbid redirects, bound pages/body sizes, and reject overflow rather than truncating.

This is a security-critical package with 100% statement, branch, function, and line thresholds.
Use memory storage and injected transports for regression/adversarial tests. Build dependencies
first, then run this package's lint, build, typecheck, and test scripts plus the repository gates.

<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->

The Solid model is generated from the Concord release pinned in `codegen/concord.json` and from
`codegen/codegen.config.json`. Change the model in Concord and pull the release with `pnpm run concord pull <release>`; never edit
`codegen/concord/`, `codegen/ontology.ttl` or `codegen/shapes.ttl`.
The runtime owns named-subject
registration build/parse, TypeIndex typing, and pointer sets.
Whole-document serialization uses `n3.Writer` directly with the runtime's exported
quad validation and round-trip checks; preserve original N3 callback error identities.
Do not edit `src/generated/` by hand. Use Node 24 and `pnpm run codegen --update-lock`
after input changes; `test/codegen.test.ts` compares every generated byte. Builds copy the shim
and declarations into `dist/generated/`.

The thin RDF facade keeps independent-subject enumeration, default-graph projection, raw
cardinality evidence, and a minimal typed Resource view for blank registrations. Generated
composites cannot express unrelated sibling entities; generated wrappers reject blank subjects.
The discovery profile intentionally uses optional IRI sets: keep valid siblings beside malformed
values. Closed admission has no `sh:xone`; the public mutation contract enforces one location
and exact removal checks raw values. Use Profile's generated wrapper on an untyped WebID rather
than asserting an Agent type. Keep scope/credentials/container policy in the existing facade.
See README "Exact divergences" and `test/compatibility.test.ts` for the strict subject and
serialization changes; keep all four 100% coverage gates.

<!-- AUTHORED-BY Codex GPT-6 -->

Validate Solid roots, WebIDs, class IRIs and mutation targets with the runtime's exported
`isSafeAbsoluteIri` before writes, mapping rejected inputs to `StorageError`/`scope` at the facade.
Require the built registration's exact location quad before adding any generated quads to the
document. Check every removal `delete()` result; a miss must throw before persistence, and a
class/location miss must retain the registration type marker. Stored runtime-unsafe pointers
and named-registration locations fail closed as documented in README "Exact divergences".
