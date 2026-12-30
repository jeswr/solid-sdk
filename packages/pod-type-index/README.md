<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Sonnet 5.5 -->
<!-- AUTHORED-BY GPT-6.3 Astra (OpenAI Codex) -->
# @jeswr/pod-type-index

**Experimental — AI-agent-generated.** Discover RDF classes across Solid Type Index documents
and LWS TypeIndexService / TypeSearchService endpoints.

```ts
import { createTypeIndex } from '@jeswr/pod-type-index';

const index = createTypeIndex({ storage, features, profile: webId, fetch: authFetch });
const locations = await index.find('https://schema.org/TextDigitalDocument');
const byClass = await index.findAll([documentClass, taskClass]);
const hint = await index.register(documentClass, { container: documents });
// On LWS, declare types when creating each resource (container types describe the container).
await storage.create(documents, body, { contentType: 'text/turtle', ...hint });
await index.unregister(documentClass, { container: documents });
```

## Tolerant lookup

`findTolerant(index, classIri, { signal? })` is the lookup for an app collection that the app
registers in the private index. It returns `{ locations, degraded? }`. A definite "no usable
index" failure (`isIndexUnusable`: `not-found`, `scope`, `unsupported`, `forbidden`,
`invalid-response`, `not-rdf`) yields no locations; anything else (network, timeout, abort, 5xx,
unknown) is rethrown, so a caller never creates a second collection because of it. A degraded
failure (`isIndexDegraded`: `forbidden`, `invalid-response`, `not-rdf`) retries with
`sources: ['private', 'lws-search']`, so a collection registered privately is still found when
only the public index is unreadable; `degraded` then carries the first error's code and the
caller should register nothing in that session. Used by suite-templates and Suite Whiteboard.

## Registration source

`find`/`findAll` keep returning plain URL strings (locations de-duplicated across sources).
`findRegistrations(class, options?)` and `findAllRegistrations(classes, options?)` return
`{ location, source }` entries instead, one per (source, location): a location asserted by both
indexes is returned twice, never merged. `source` is `'private'` (Solid `solid:privateTypeIndex`,
from preferences or a legacy direct profile pointer), `'public'` (`solid:publicTypeIndex`), or
`'lws-search'` (LWS TypeSearchService; the server asserts types but not private/public, so this says
nothing about visibility).

```ts
// Private media must never be redirected by a planted public registration:
const dirs = await index.findRegistrations(mediaClass, { sources: ['private'] });
```

`options.sources` restricts discovery to a subset (`[]` returns nothing; unknown values, sparse arrays, non-plain options or unknown option keys
throw `TypeError`). Excluded documents are never fetched: `['private']` does not read the public index,
`['public']` reads neither preferences nor the private index, and a Solid-only or LWS-only
restriction that excludes the active protocol's source makes no request at all. Order is private
documents (legacy direct profile pointers, then preferences pointers) before public; LWS keeps server order.
The profile document is read for any Solid source. Only a search that includes `private` opens
preferences. This also finds SolidOS public links kept there when both sources are requested.
A document listed via `solid:publicTypeIndex` in either file is public, including fragment aliases.
Private searches skip these links and documents explicitly typed `solid:ListedDocument`.
Within a document the order is unspecified but stable. `find`/`findAll` count at most 10,000 distinct
locations per call, as before.

On LWS only `'lws-search'` applies: `sources: ['private']` (or `['public']`, `[]`) returns `[]`
with no request, which is "not applicable", not "nothing registered". LWS callers should not pass
a private-only restriction; they get server-asserted types with no private/public distinction.

**Security note.** The private index is *unlisted*, not access-controlled: `source` tells a
consumer which document asserted the registration, nothing more. It does not prove the document is
unreadable by others, and a registration is still only a hint. Consumers that write private data
should request `sources: ['private']` and still check where they write.

`register` and `unregister` require exactly one `container` or `instance`. Their optional third
argument is `{ index: 'private' | 'public' }` (default `private`). Solid registration returns
`undefined`; LWS returns `{ links: [{ rel: 'type', target: canonicalClass }] }` without I/O.
LWS unregister is also a no-op: the server owns its index, and deleting resources removes their
entries. `listClasses()` reads the LWS TypeIndexService; on Solid it throws `unsupported`.

Supply a valid absolute WebID IRI. Solid checks the original spelling before any request.
In each profile or preferences document, it looks first for that exact subject in the
default graph. If absent, it tries the normalized document URL with the original fragment,
then the fully URL-normalized WebID. This finds relative subjects like `<#me>` and `<#José>`
even when the caller used an uppercase host, an explicit default port or a Unicode path.
The client reads and adds links on one subject per document. New preferences documents use
the subject selected on the profile, which defaults to the supplied WebID on a bare card.

Solid discovers public indexes on the WebID subject in the profile and private indexes through
`pim:preferencesFile`; legacy private links directly in the profile are also read and maintained.
`findAll` reads each document once per call, even for shared index URLs and multiple classes.
Locations are de-duplicated, containers are returned as locations rather than traversed, and known
legacy class namespaces from `@jeswr/suite-vocab` are accepted. New registrations use canonical IRIs.
Missing linked indexes yield no locations; unreadable or invalid documents propagate errors.

The Sharing checkbox in SolidOS writes `solid:forClass` and `solid:instance` without
`rdf:type` (solid-ui 5.1.0, `src/login/login.ts` lines 247–253). The facade also reads
these pairs, avoids duplicates and removes just the pair on request. On a typed index it
recognises local `#id<timestamp>` entries for AddressBook, LongChat, Meeting and Tracker,
with one class, one instance and no type or container. `solidOsInstances(dataset, indexUrl)`
returns these raw pairs for other index readers. As for typed registrations, check that
the instance lies in the selected storage before using it. The helper makes no requests.

On a bare profile, registration creates `settings/privateTypeIndex.ttl`, types it as a TypeIndex
and UnlistedDocument, links it from `settings/prefs.ttl`, then links preferences from the profile.
New public indexes are ListedDocuments linked from the profile. A public link found only in
preferences is reused there. It is never copied from that private file to the card. Existing
preferences and unrelated RDF are retained. Every existing index, including a linked or default-path index, must
declare `solid:TypeIndex` on the document URL before registration or unregistration. Missing
type identity returns `StorageError('conflict')`. The mutation path rejects auxiliary URLs,
including ACL/ACR/metadata suffixes and targets advertised in inspected Link headers, with
`StorageError('invalid-response')`. This applies to profile, preferences, and index documents.
Discovery retains support for legacy untyped indexes. Bootstrap requires reported root Write and Control access; when the root reports no
`allow` (a publicly listed one, to a session that signs only after a 401), the root's own access document may report
them instead. A private document is then created only in a folder that does report them, which shows that anonymous
readers are refused there (not that no other agent has access: use `checkOwnerOnly` for that); otherwise registration fails with `forbidden` and may leave an empty `settings/`.
A server that reports `allow` nowhere (Community Solid Server with ACP) leaves both questions to
`ownerOnlyInside(container, signal, document?)`, which by default answers from the access documents with `@jeswr/pod-access`:
`checkOwnerOnlyAuto({ …, url: container, forNewMember: true })` and, when it is given the private `document` about to
be created, `checkPresetAccess({ …, url: document, acpDialect: "detect" })`, because rules may already wait under that
name. For a pod below its server's root, the first of these
also asks without credentials, through the global `fetch`, whether a stranger can read inside it. When the answer is
anything but `true`, registration on such a pod fails with `forbidden` unless the index exists. It is not asked where the
root or its access document came with the session's own access. Rules the server's operator set above the pod can escape
those checks.
A session that signs every request sees its own access everywhere, also in a folder everyone can read. So with
`publicFetch` (a transport that never signs in) or, without it, `fetch` (whose `WAC-Allow` header is read), a new private
document is first made without its contents. If everyone can read it there, it is deleted and registration fails with
`forbidden`. With neither, this is not checked.
Only a confirmed 404 permits creation. `storage.create` uses a decoded `name` when it reproduces
the target URL and `exactUrl` when encoding the name would change a link. Both use a Solid PUT
with `If-None-Match: *`. Edits require a strong observed ETag and `writeRdf` with `ifMatch`;
no wildcard overwrite is used. Conflicts re-read/reconcile at most twice. An interrupted bootstrap
may leave an unlinked index; repeating registration reuses it. No-op changes avoid writes.
Unregister removes only the exact class/location registration, keeps other entries and annotations,
and refuses ambiguous multi-class or multi-location entries. Both operations reject conflicting
profile and preferences links, shared public and private destinations and inconsistent visibility
types with `conflict` before writing.
It does not delete documents/links.

All document and result URLs must be HTTP(S), credential-free, and inside the selected storage.
On Solid, `createTypeIndex` throws `StorageError('scope')` synchronously when the profile is
outside the selected storage. Construct it inside your optional discovery/registration handler
and catch that code to use your conventional app container. Authenticated scope stays on the
selected storage. Discovery drops unsafe linked URLs and mutations reject them. Data discovery grants no access. Bootstrap inherits the destination
container's access controls: callers must provision owner-only settings/preferences/private-index
access through their access layer before registration. The UnlistedDocument type itself is not
an ACL. This package does not modify access controls or make the profile private.

LWS requires advertised, available server type-index features. `findAll` sends one QUERY with an
OR group containing all requested classes and known aliases, partitions returned resource types,
and follows opaque next links with GET. `fetch` must be the guarded authenticated transport used
by storage; it is needed because StorageClient has no QUERY method. All other I/O uses the public
StorageClient API. No global fetch fallback or backend imports are used. Service endpoints and
pagination stay within storage scope. Each operation has a 30-second transport deadline, at most
64 documents/pages and 10,000 matching locations/items; LWS JSON pages are capped at 1 MiB.
Overflow rejects instead of returning misleading partial results. Results are never cached across
operations/accounts, and LWS results may reflect eventually consistent server derivation.

The `./testing` entry re-exports `createMemoryStorage` for offline fixtures. The React façade
package `@jeswr/suite-sdk` currently provides notifications; it does not yet expose `useTypeIndex()`.
Type index provider/hook integration is owned by SDK-APP-01. A future hook can hold this client per
selected account/storage.

## Generated RDF model

<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->

The Solid RDF core is generated by `@jeswr/federation-codegen` and interpreted by
`@jeswr/model-runtime` (sst-ild.4.7).

The model is a release of the Type indexes ontology made in
[Concord](https://github.com/standards-concord/standards-concord), copied into `codegen/concord/`
and pinned in `codegen/concord.json` through
[`@jeswr/concord-models`](../../tools/concord-models/README.md). It is an application profile: every
class and property comes from the Solid terms vocabulary, the Workspace vocabulary or FOAF, and the
ontology says only which of them this package reads, and in what form.
To change the model, change it in Concord, pull the release, then run
`pnpm run codegen --update-lock`. Never edit `codegen/concord/`, `codegen/ontology.ttl` or `codegen/shapes.ttl`.

There is no federation sector for Type Indexes. All existing
Solid/PIM IRIs are retained exactly. `src/generated/` contains the manifest, typed shim,
normalized shapes, and input/output hashes; never edit these files by hand.

`src/rdf.ts` delegates named-subject registration build/parse, TypeIndex typing, and profile pointer
access to the generated entities. It serializes the whole document with `n3.Writer`, using the
runtime's exported quad validation and round-trip integrity checks. `Resource` remains a minimal
internal typed view for raw validation evidence and blank-node registrations. `IndexDataset`
enumerates independent subjects and applies the generated registration entity to each named
subject. `src/solid.ts` retains network discovery, URL scope and alias policy, bounded results,
conditional writes, bootstrap, reconciliation, and exact removal. The LWS backend is unchanged.
The public exports and types, including `./testing`, remain compatible.

The model is for finding things and is meant to be tolerant. It does not check whether a
registration is valid. The generator gaps and projection choices are:

- Every field is an optional set of links. A missing or malformed value never hides the valid ones
  beside it, and several classes and locations stay discoverable. Links have no HTTP rule.
- `solid:TypeIndex` has no rules of its own. Its empty entry in `codegen/concord.json` gives it the
  shape the generator needs.
- A document has any number of independent registrations, with no linking predicate from the
  TypeIndex subject. Generated composites require a connected tree, so document listing stays
  in the facade.
- Generated wrappers accept only named subjects. Blank registrations use the typed view for
  reads and removal, preserving their identity, other types, and annotations.
- Closed admission cannot express `sh:xone` for `instance` versus `instanceContainer`. The
  discovery profile uses optional IRI sets to preserve tolerant multi-value reads; the existing
  mutation API enforces exactly one location, and removal checks raw cardinalities, including
  malformed members. Class IRIs can use non-HTTP schemes. Scope and container policy stay in
  the facade rather than changing lexical RDF identities through a generated URL guard.
- Generated reads span graphs, so the facade supplies only each subject's default-graph data.
  Untyped profile/preferences subjects use the generated Profile wrapper directly; no Agent
  type is required or added. ListedDocument/UnlistedDocument remain extra type markers.

Builds copy the generated JavaScript and declarations into `dist/generated/`. The mutation fixtures declare the document type when exercising writes. `test/codegen.test.ts` regenerates every artifact into a temporary
directory and compares bytes, including the lock. `test/compatibility.test.ts` pins tolerant
named/blank subjects, raw cardinality checks, graph isolation, lexical removal, untyped profiles,
valid Turtle bytes, and the divergences below. Coverage remains 100% for statements, branches,
functions, and lines.

```sh
export PATH=/opt/node24/bin:$PATH
pnpm --filter @jeswr/federation-codegen... run build
pnpm --filter @jeswr/pod-type-index run codegen --update-lock
pnpm exec turbo run lint build typecheck test --filter=...@jeswr/pod-type-index
node scripts/check-codegen.mjs
```

## Exact divergences

The generated runtime tightens these edges outside the original oracle. Each is pinned in
`test/compatibility.test.ts`:

- A relative named registration subject supplied by a custom/injected RDF transport is ignored
  (`ignores a relative named registration subject from an injected RDF dataset`). Ordinary
  document parsing already resolves relative subjects against the document URL. Blank-node
  registrations remain supported.
- Full-dataset serialization rejects unsafe unrelated IRIs and unrepresentable RDF terms
  instead of emitting unchecked Turtle (`rejects unsafe unrelated IRIs at serialization
  without rewriting their identity`, and `rejects RDF terms that cannot retain their identity
  in Turtle`). This includes relative subjects/predicates/datatype IRIs, invalid blank labels,
  and malformed language tags. It does not escape or normalize the stored identity.
- Serialization rejects output that loses triples or otherwise changes RDF identity
  (`rejects a serializer result that silently loses triples`). Valid RDF serializes to the
  original N3 bytes without changing the dataset. Original N3 callback errors still propagate
  unchanged, as required by `src/validation.test.ts`.
- Solid registration and unregistration reject targets that fail the runtime's safe absolute
  IRI guard with `StorageError` code `scope` before I/O. This includes raw `|` in a path,
  and `{`, `}`, `|`, or `^` surviving URL normalization in a fragment. Absolute-looking class
  IRIs that the runtime cannot parse also fail with `scope`. Invalid inputs already rejected
  by the original class/visibility/container contract retain their original errors. These
  input divergences are pinned by `rejects runtime-unsafe mutation targets before I/O` and
  `rejects an absolute-looking class that the runtime cannot parse before I/O`. Defensive
  build assertions are covered separately in `test/review-regressions.test.ts`.
- Runtime-unsafe WebIDs and storage roots reject at client construction with `StorageError`
  code `scope`, preventing raw runtime `TypeError`s and any I/O (`rejects a runtime-unsafe
  WebID with StorageError/scope`, `rejects a runtime-unsafe storage root with StorageError/scope`).
- Stored profile/preferences pointers with runtime-unsafe IRIs are hidden during discovery;
  strict registration and unregistration reject them with `scope`, without writes. This
  applies to `publicTypeIndex`, `privateTypeIndex`, and `preferencesFile`, including values
  preserved by JSON-LD parsing (`hides runtime-unsafe stored pointers on discovery and rejects
  strict mutations`). Valid sibling pointers remain discoverable.
- Stored locations on named registrations with runtime-unsafe IRIs are hidden from `find`,
  while valid sibling locations remain visible. Raw values still count for removal ambiguity,
  so unregister cannot silently delete only the visible member (`hides runtime-unsafe stored
  locations while retaining valid siblings`). The JSON-LD tests cover both `instance` and
  `instanceContainer`; blank registrations retain the original typed view.

## App migration candidates

The public `createTypeIndex(...).find(classIri)` / `findAll(classes)` list class locations and
`register(classIri, { instance | container })` adds registrations. With an account-scoped public
StorageClient, these can replace discovery/registration code in the following call sites:

- `apps/suite/src/apps/drive/lib/model/type-index.ts`
- `apps/suite/src/apps/tasks/lib/model/type-index.ts`
- `apps/suite/src/apps/mail/lib/model/typeIndex.ts`
- `apps/suite/src/apps/contacts/lib/model/discovery.ts`
- `apps/suite/src/apps/sheets/lib/model/storage.ts` and `lib/workbook/registration.ts`
- `apps/suite/src/apps/docs/lib/model/type-index.ts`
- `apps/issues/src/lib/type-index.ts`
- `apps/pod-mail/src/model/typeIndex.ts`

No apps are changed by this flip. App-specific access-control provisioning and document
annotations remain the apps' responsibility; `find` returns locations rather than raw entries.
