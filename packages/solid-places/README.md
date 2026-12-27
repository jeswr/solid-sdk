<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
# @jeswr/solid-places

Private places history for Solid Suite. All RDF accessors, shapes and runtime manifests are generated from a release of the Places ontology made in [Concord](https://github.com/standards-concord/standards-concord), copied into `codegen/concord/` and pinned in `codegen/concord.json` through [`@jeswr/concord-models`](../../tools/concord-models/README.md), and `codegen.config.json`. A visit's place is a record in another file, so its class is not checked. Older `http://schema.org/` addresses are read but never written, except for the properties that places, visits and journeys share (`description`, `startTime`, `endTime`), which the generator can't read under two addresses. `src/model.ts` is a thin facade that validates a generated build before serialising and checks end time follows start time. There are no hand-written RDF model classes.

| Entity | Class | Properties |
| --- | --- | --- |
| Place | `https://schema.org/Place` | schema:name, address (text), latitude/longitude (double, bounded), category (home/work/food/shop/travel/outdoors/culture/health/other), description (notes), identifier (Google place ID); places:saved, list (the names of the person's own lists, any number), importKey (what the imported file called it); dct:created/modified |
| Visit | `https://jeswr.org/ns/places#Visit` | schema:location (absolute Place subject IRI), startTime/endTime; places:confidence (decimal 0–1); dct:source (google-timeline/manual/photo/check-in); schema:description (notes) |
| Journey | `https://jeswr.org/ns/places#Journey` | schema:startTime/endTime, distance (metres); places:startLatitude/startLongitude/endLatitude/endLongitude, activityType (walking/cycling/running/driving/train/bus/flight/ferry/other); dct:source |

`schema:` is `https://schema.org/`, `dct:` is `http://purl.org/dc/terms/`, and `places:` is `https://jeswr.org/ns/places#`. The shared Type Index library canonicalises schema.org registrations to the HTTPS spelling and accepts both spellings for discovery. Generated read-only aliases follow suite-vocab's `http://schema.org/` legacy namespace for Place's type and its unshared fields, Visit's place link, and Journey's distance. The generator rejects aliases on predicates shared across entity shapes (`description`, `startTime`, `endTime`). Legacy Place records therefore load, but legacy notes are not projected and HTTP-only Visit/Journey dates cannot be read; these records are counted as skipped. Existing triples are preserved on edits; an edited field's generated legacy alias value is removed with its old canonical value, so a legacy record never keeps both spellings. Re-import the source export to create canonical visits/journeys. Widening shared-predicate alias support requires a generator follow-up; no manual RDF migration is performed. Place aligns to the federation core Place class. The core sector's Place shape is unconstrained; this profile adds required name, coordinates, category and saved flag, selects text addresses and flat coordinates, and limits fields to single values. No visits/journeys sector profile exists.

## Connector-facing pure parser

```ts
import { parseGoogleTimeline } from '@jeswr/solid-places/timeline';
const preview = parseGoogleTimeline(jsonText);
// { places: [{ id, data }], visits: [{ id, placeId, data }],
//   journeys: [{ id, data }], skipped, traces }
```

The `./timeline` subpath loads only pure parser/distance code. No fetching, geocoding, telemetry, browser storage or pod mutation occurs in this function. It is synchronous and can run in a worker. Dates in `data` are JavaScript Dates. The future Google Timeline connector can wrap this function directly.

Supported formats:

- On-device `semanticSegments`: `visit.topCandidate.placeLocation.latLng` degree strings, top candidate place IDs/names/probabilities, activity endpoints, distance and activity types. HOME/WORK semantic candidates supply friendly names and categories; other unnamed modern places get a coordinate label. `timelinePath` point/latLng strings (including `geo:`) supply endpoints and summed distances only on an explicit activity when its endpoints/distance are absent. Path-only segments are raw traces and are ignored, preventing overlapping phantom journeys; they are counted in `traces`, not in `skipped`.
- Older `timelineObjects[].placeVisit` and `.activitySegment`: E7 latitude/longitude and start/end timestamps or millisecond timestamps. Old visit confidence percentages are normalised to 0–1.

- An iPhone export: the same segments as a bare array, with `geo:` strings and `placeID`.

`parsePlacesFile(text)` accepts all of these and, by content rather than file name, four saved-place formats: a GeoJSON FeatureCollection (including Takeout's `Saved Places.json`), KML point placemarks, and GPX waypoints and timed tracks. Saved places come back with `saved: true` and category `other`; a GPX track becomes one journey from its first to its last timed point. A `.csv` file is one list from Takeout's `Saved` folder (Title, Note, URL, Tags, Comment): the list's name and each tag become the place's `lists` (not "Saved", which is the star, and without the " (1)" a browser adds to a second download), and a place whose link holds no position, which is most of them, is returned in `unplaced` for the person to find, with its link in `url` because two places can have one name. The XML reader makes one forward pass, refuses a document type declaration and resolves no declared or external entities. The same byte, record and point limits apply.

Duplicate keys use Google place ID, otherwise coordinates rounded to five decimal places plus a case-folded name. Visits use place key and normalised start/end instants; journeys use normalised instants, endpoints and mode. Ordering does not affect identity. Duplicate records are dropped within a file. Coordinates and times are validated; invalid rows increment `skipped`. Unrecognised documents, invalid JSON and exceeded budgets reject. Nonnegative finite supplied distances take precedence; path distance or haversine is the fallback. This is export interpretation, not evidence that an inferred visit actually happened.

Hard budgets: 32 MiB UTF-8 input, 50,000 top-level records and 200,000 processed path points. Maps/Sets keep deduplication linear in input size. Names and external IDs over 256 UTF-16 code units are skipped rather than truncated, preventing identity collisions. Other text metadata is trimmed/capped; coordinate strings and date strings have small caps. No raw source file is persisted. Imports do not make any request to Google.

`haversine`, `coordinates`, `localDay`, `historyDays`, `dayBounds`, `periodBounds`, `timelineForDay`, `groupByDay`, `placeVisitIndex`, `periodStats`, `periodPlaces`, `mapLinks` and `directionLinks` are pure helpers. Day grouping keys use the browser’s local calendar dates ; daily views also include overlapping overnight records. Periods are half-open local calendar ranges, including daylight-saving days of 23 or 25 hours; storage instants and month shard names remain UTC. Journey distance is apportioned by elapsed time at period boundaries, which is an estimate rather than reconstruction of a track. No reverse geocoding is performed.

## Private repository

Use `openPlacesRepository({ fetch, storageUrl, owner, storage, acpDialect })` with the account's authenticated fetch. Both `storage` and `acpDialect` are optional. Supply an existing StorageClient or let the public storage-client factory choose the backend. The suite app injects its client in every session mode. Its demo transport supplies missing discovery headers for the fixture. Tests can also call `createPlacesRepository(storage, fetch, owner)` with an optional fourth argument `{ acpDialect }`.

Call `initialize()` before `load()`, `savePlace(record, patch)` or `importTimeline(preview, onProgress, signal)`. Solid WAC works without configuration. For Solid ACP, pass `acpDialect: "css"` or `acpDialect: "ess"` from trusted deployment settings. Never select a dialect from editable pod data. The storage client must also identify ACP. Unknown models, mixed policies, LWS and ACP without a supported dialect are refused. The role writer needs a path-addressed access document to provision a missing policy. The privacy helper can also inspect query-addressed ESS policies.

On CSS 7.2, a bare OPTIONS probe returns no access-control Link, so discovery falls back to HEAD and classifies the `rel="acl"` target: an ACP ACR answers with an `acp:AccessControlResource` type link, so discovery reports state `available` and model `acp` (a WAC ACL reports `wac`). Discovery does not report the ACP dialect, so ACP still needs `openPlacesRepository({ fetch, storageUrl, owner, acpDialect: "css" })` from trusted deployment settings; passing an account client as `storage` is optional. For ACP, the client's `features.accessControl` must have state `available` and `detail.model` set to `acp`. The dialect alone cannot override discovery.

The shared `checkOwnerOnly` rejects unreadable policies and non-owner grants. The server enforces the caller’s write and control permissions. The demo pod exercises the policy checks without enforcing permissions.

Data layout:

- `places/places/<sha256>.ttl`
- `places/visits/<yyyy>/<mm>/<sha256>.ttl`
- `places/journeys/<yyyy>/<mm>/<sha256>.ttl`

Monthly shards are required by the Places app contract, bounding historical listings per month. Loading discovers shards through bounded listings; the first cut loads the entire collection (100,000 resource limit), so very large histories need later lazy loading. RDF documents are capped at 128 KiB/2,000 quads and listings at 4 MiB. `load().skipped` counts malformed, oversized, unreadable and non-private files, plus listed visit/journey shards that cannot be confirmed owner-only (nothing in such a shard is returned); valid records still load and the app shows a notice. Container/listing failures and the total resource cap still fail the view closed.

### Privacy checks

Places uses `@jeswr/pod-access` to provision missing policies on empty folders with `setGrants`. It verifies the result with `checkOwnerOnly` before writing history. It never guesses an access document URL or replaces an existing policy, including one created concurrently. A failed setup can leave an empty folder. Existing shared folders are refused.

Container observations are cached for one operation. A load reads each folder and file alongside its check, up to twelve at once, and discards whatever fails, so shared content is never returned. Pass `opening: { onRegistrationWarning }` to have `initialize()` read the history beside its folder checks for the next `load()`, and to register in the Type Index without waiting for it; any registration warning then goes to that callback. Each initialization, load or import starts afresh, and a check in flight across a reset cannot populate the new cache. An import can reuse a sealed month folder. Every file read checks for overrides. A save reads inherited policies directly from storage and throws `PlacesPrivacyError` if privacy cannot be confirmed.

ACP checks include the file’s own ACR and all ancestor member policies through an advertised storage root. Public Read of the root itself can coexist with private members. For each new ACP record, Places reserves an empty file and provisions a missing owner policy. It verifies the assigned destination afresh before a conditional content write. If the create response lacks a validator, Places reads the empty body and its validator together. Failed writes trigger conditional cleanup. A missing usable validator or a failed cleanup can leave an empty reservation that needs inspection before retry. A later import never takes over an existing empty or unrecognised document. Policy checks and data writes are separate requests, so another writer can still change access between them.

Private Type Index registration through `@jeswr/pod-type-index` is best effort. Places rechecks privacy before index writes. A WebID outside this storage, a missing or shared index, or a failed registration leaves the repository usable. `initialize()` returns `{ registrationWarning?: string }` for the caller to display. An account whose profile and preferences name no private index gets no warning: Places does not make one. Use account settings to add a private-index pointer to a publicly readable profile. Existing private index pointers work normally.

### Import and editing

Places serialises records against server-assigned URLs. On WAC a renamed file needs a conditional rewrite, with conditional cleanup on failure. On ACP the empty reservation already has its assigned name before the content write. De-duplication by name requires a server that honours requested names. On any other, an imported place is found again by the `importKey` its file keeps, so that it can be renamed and moved; one without a key is matched by its Google place ID, or else its position and name. The storage client creates named Solid children with `PUT` and `If-None-Match: *`.

Import keys are hashed with Web Crypto SHA-256 before becoming file names. Writes use create-only exact names; existing typed records are kept, preserving manual names, notes, saved status and categories across re-imports; a place that is there already only joins the lists the file has it in, up to 20 in all. Imports are serial, yield every twenty records, report progress and accept cancellation. A cancelled/failed import can leave a partial batch; retrying the same input skips committed records. Place edits apply a generated field delta to the existing dataset, preserving unmodelled triples and unedited RDF terms. They require one observed strong or weak ETag (kept verbatim in If-Match), reject concurrent edits and reconcile follow-up validators against their matching body.

### Adding and deleting by hand

To retry a manual place after a lost reply, use `addPlace(data, { key, created })` with the same random key and creation date on every attempt. The key determines the requested file name and stays out of the RDF. A retry checks the creation date and the submitted fields, including notes and lists. On servers that rename files it looks for that combination among the server-named places. Manual additions never use an imported place’s `importKey`.

`addPlace(data)` and `addVisit(placeUrl, data)` create a record under a new random name through the same checks as an import, and return it as stored. `savePlace` and `saveVisit` apply a field delta; a field given as `undefined` is cleared. `removeVisit`, `removeJourney` and `removePlace(place, visits)` re-read the record, require it to be owner-only and unchanged, and delete with `If-Match`. `removePlace` deletes the given visits first, so an interruption never leaves a visit to a missing place. Each deletion hands back a `DeletedRecord`, and `restore(records)` puts them back under the same names with everything their documents held, including other apps' statements. Importing the same export again brings deleted records back.

No map tiles or remote location lookup is part of this package. `mapLinks` only constructs URLs. The app draws its own map and loads OpenStreetMap images only after the person allows it, explaining what OpenStreetMap receives.

## Generation and validation

Use Node 24. `pnpm run codegen --update-lock` intentionally updates inputs and `src/generated`; never edit generated files. The drift test invokes `pnpm run codegen --out <temporary-directory>` and compares every artifact byte for byte. Build copies generated JavaScript and declarations beside the compiled facade. Root workspace tooling supplies Biome, TypeScript and Vitest. This package is security critical; its gate enforces 100% statement, branch, function and line coverage of hand-written source.

Generator gap encountered: `sh:maxLength` is rejected by closed admission. The profile omits it; importer/UI text limits and bounded RDF reads provide operational size bounds without hand-writing accessors or modifying the generator. Generated files retain the generator's fixed provenance header.

## Deferred work for the lead's tracker

- Direct Takeout ZIP import; extract JSON before importing in this first cut.
- FIT/TCX via the connectors thread in `@jeswr/pod-connectors`.
- Photo-location ingestion from Photos.
- Reverse geocoding, city and country totals.
- Live location recording.
- Track maps (only a journey's endpoints are stored).
- LWS private-storage verification and private-index bootstrap through public profiles.
- Lazy history loading and a durable, account-scoped offline write queue.
