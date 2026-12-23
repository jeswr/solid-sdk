<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
<!-- AUTHORED-BY Claude Opus 5.5 (workspace import edits) -->

# @jeswr/solid-listening

> **Experimental, AI-agent-generated.** Lives in `packages/solid-listening` of the
> [`jeswr/solid-sdk`](https://github.com/jeswr/solid-sdk) workspace; the standalone
> `jeswr/solid-listening` repository becomes a read-only build mirror. Design of record:
> [`decisions/0003-domain-model-codegen.md`](../../decisions/0003-domain-model-codegen.md).

The RDF model for a **listening history** — one **scrobble** (a single play) per pod
resource, owner-private. The data model a
[Web Scrobbler](https://github.com/web-scrobbler/web-scrobbler)→Solid fork writes
to a pod, and the first model package of the OSS-forks batch 2.

It **mints nothing.** A scrobble is exactly what the
[`@jeswr/solid-federation-vocab`](https://github.com/jeswr/solid-federation-vocab)
**media sector** already models — a `media:PlaybackEvent` referencing a
`media:Track`, credited to a `media:Artist` and (optionally) on a `media:Album`,
aggregated into a `media:ListeningHistory` — so the model reuses those terms
verbatim. It gives you typed read/write accessors that **never hand-build a
triple** (parse via [`@jeswr/fetch-rdf`](https://github.com/jeswr/fetch-rdf),
serialise via `n3.Writer`), a focused SHACL shape, an owner-only fail-closed WAC
ACL helper, and — its real point — a set of **`fedcon:Proposal` candidates** for
the media-sector gaps that modelling real scrobble data surfaced.

The scrobble **model is generated from the media sector** via
[`@jeswr/federation-codegen`](https://github.com/jeswr/federation-codegen)'s
composite/document-projection generator, interpreted by the audited
[`@jeswr/model-runtime`](https://github.com/jeswr/model-runtime) — the guards, the
fail-closed cross-node MUSTs and the graph-walk parse live in that one audited
runtime, not hand-written here. `src/scrobble.ts` is a thin facade over the
generated core; `codegen/` holds the generation inputs (`pnpm run codegen`
regenerates, and `test/codegen.test.ts` guards drift). See [`DECISIONS.md`](./DECISIONS.md) D6.

## Install

Inside the workspace, depend on it as `"@jeswr/solid-listening": "workspace:*"`.
Outside it, install the read-only mirror once it is published
(`github:jeswr/solid-listening#<sha>`); mirrors carry the built `dist/`.

## The model — one scrobble document

```turtle
<#it>  a media:PlaybackEvent ;              # the scrobble
  media:playedWork <#track> ;              # WHAT
  core:atTime <#playedAt> ;                # WHEN (a reified instant)
  media:msPlayed 194000 ;                  # HOW-LONG (ms)
  core:hadParticipant <…/card#me> .        # WHO (the listener WebID)
<#playedAt> a time:Instant ; time:inXSDDateTime "2026-07-07T10:00:00Z"^^xsd:dateTime .
<#track>  a media:Track ; dct:title "Teardrop" ;
  media:performedByArtist <#artist> ; media:inAlbum <#album> ;
  media:durationSeconds 329.5 ; media:isrc "GBAAA9900123" .
<#artist> a media:Artist ; foaf:name "Massive Attack" .
<#album>  a media:Album  ; dct:title "Mezzanine" .
```

Everything above is a **reused** term. `dct:title` is the media profile's own
titled-work property; `foaf:name` is reused for the artist display name (the
sector declares no literal name property — see `DECISIONS.md`); `time:Instant` +
`time:inXSDDateTime` reify the played-at instant because `core:atTime`'s range is
`time:TemporalEntity`, an object, not a literal.

> **Persistent IDs.** The `media:` / `core:` IRIs are historically minted under
> `w3id.org/jeswr` — legacy identifiers that re-mint to the maintainer's live
> `jeswr.org` persistent-ID layer per the staged migration (minted IRIs in code
> are not hand-edited). `fedcon:` (`https://jeswr.org/fedcon#`) is already
> `jeswr.org`-rooted. This package mints no new persistent identifier.

## Usage

```ts
import {
  buildScrobble,
  serializeScrobble,
  parseScrobble,
  parseScrobbleTtl,
  writeOwnerOnlyAcl,
} from "@jeswr/solid-listening";

// Build + serialise one scrobble to Turtle (n3.Writer under the hood)
const ttl = await serializeScrobble("https://alice.pod/listening/2026/07/07-1", {
  trackTitle: "Teardrop",
  artistName: "Massive Attack",
  albumTitle: "Mezzanine",
  msPlayed: 194000,
  durationSeconds: 329.5,
  listener: "https://alice.pod/profile/card#me",
});

// Parse a fetched RDF document back (dispatches via @jeswr/fetch-rdf — any
// content-type it supports: Turtle, N-Triples, N-Quads, TriG, JSON-LD)
const data = await parseScrobbleTtl("https://alice.pod/listening/2026/07/07-1", ttl, "text/turtle");
//   → { trackTitle, artistName, albumTitle, playedAt, msPlayed, durationSeconds, listener }

// Scrobbles are owner-private — write an owner-only, fail-closed ACL first
await writeOwnerOnlyAcl(
  "https://alice.pod/listening/",
  "https://alice.pod/profile/card#me",
  authedFetch,
);
```

A document that holds many scrobbles (a monthly history shard, say) cannot use the
one-per-resource `#it`/`#track`/… fragments. `addScrobble(dataset, iris, data)` describes
one scrobble at caller-chosen subjects. It reads the five IRIs once and requires distinct,
safe absolute IRIs. One scratch store holds the generated composite for validation before
the first live write. The facade remaps node links and preserves the generated terms, so
`addScrobble(store, scrobbleNodeIris(url), data)` adds exactly the quads of
`buildScrobble(url, data)`.

The caller's dataset receives one subject match per used node, at most five. Match time
depends on the dataset's indexes. Plays can share identical recording descriptions.
The writer leaves matching descriptions untouched and rejects differences in graph,
predicate, datatype, language or lexical value before adding any quads. Even an extra
provenance statement counts as a difference. For annotated pod data, build into a
fresh store and merge the result afterwards.

```ts
import { addScrobble } from "@jeswr/solid-listening";
import { Store } from "n3";

const shard = new Store();
const base = "https://alice.pod/listening/2026-07.ttl#play-1";
addScrobble(
  shard,
  {
    event: base,
    track: `${base}-track`,
    artist: `${base}-artist`,
    album: `${base}-album`,
    instant: `${base}-instant`,
  },
  { trackTitle: "Teardrop", artistName: "Massive Attack", playedAt: new Date() },
);
```

`parseScrobble` reads the conventional fragments only. It returns `undefined` for
anything that is not a usable scrobble (no played work, an untitled track, or no valid
played-at instant), and its
untrusted-input hardening drops a hostile / malformed field (a non-http(s)
listener IRI, a malformed date/number literal) rather than aborting the parse.

## The point — media-sector extension needs (fedcon proposals)

This package is an **ontology test rig**: as it maps concrete scrobble data onto
the media sector, it discovers fields the sector lacks. Rather than editing the
sector `.ttl`, each gap is written up as a concrete **`fedcon:Proposal`
candidate** — machine-readable in
[`listening.proposals.ttl`](./listening.proposals.ttl), with the rationale + the
alternatives in [`DECISIONS.md`](./DECISIONS.md). Real fork usage drives the
sector's evolution through the registry contribution lifecycle.

| # | Gap the sector lacks | Proposed additive term(s) | Status |
|---|---|---|---|
| 1 | Per-event **completion fraction** + **in-progress-vs-completed** status (`media:msPlayed`/`media:durationSeconds` are lossy and can't say "now playing") | `media:completionFraction` (0..1 decimal), `media:playbackStatus` (NowPlaying/Completed/Skipped) | `completionFraction` **ADOPTED** (@3fba46e); `playbackStatus` candidate |
| 2 | **Source-service attribution** — which platform a play came from when there is no `media:MediaAccount` (a scrobbled YouTube/SoundCloud play) | `media:playedVia` (service IRI / labelled node) | **ADOPTED** (@3fba46e) |
| 3 | **Loved / skipped** per-play user feedback (Web Scrobbler "love" + skip) | `media:loved`, `media:skipped` (booleans) | `loved` **ADOPTED** (@3fba46e); `skipped` candidate |
| 4 | media:Artist has no literal **display-name** property (this package reuses `foaf:name`) | document `foaf:name` as the artist-name alignment | **ADOPTED** (@3fba46e — ArtistShape names `foaf:name`) |

**Three of the four have since landed in the media sector** (@`3fba46e`) — the rig
working as intended: real fork usage → sector terms → the generated model reuses
them. `media:playbackStatus` and `media:skipped` remain candidates. The sector is
never edited here.

## Public API

`./` (main — **browser-safe, no `node:*`**): the Suite Music library facade
`libraryTypeQuads`, `libraryFieldQuads`, `LIBRARY_CO_TYPES`, `LIBRARY_MEDIA` (and its
`LibraryView` / `LibraryField` / `LibraryValue` types); `Scrobble`, `Track`, `Artist`,
`Album`, `PlayedAtInstant`, `ScrobbleData`, `ScrobbleNodeIris`, `scrobbleSubject`,
`scrobbleNodeIris`, `buildScrobble`, `addScrobble`, `serializeScrobble`, `storeToTurtle`,
`parseScrobble`, `parseScrobbleTtl`, `isHttpIri`; the owner-only ACL helpers
`buildOwnerOnlyAcl`, `writeOwnerOnlyAcl`, `aclUrlFor`; and the reused vocab
constants/builders (`MEDIA`, `PLAYBACK_EVENT_CLASS`, `MEDIA_PLAYED_WORK`,
`CORE_AT_TIME`, `PREFIXES`, …).

`./shape` (**Node-only** — `readFileSync`s the shipped `.ttl`s):
`listeningShapeTtl`, `listeningProposalsTtl`, `LISTENING_SHAPE_PATH`,
`LISTENING_PROPOSALS_PATH`. Kept off the root so a browser bundle never pulls in
`node:fs`.

Subpath exports: `@jeswr/solid-listening/vocab`, `/shape`,
`/listening.shacl.ttl`, `/listening.proposals.ttl`.

## Develop

From the workspace root:

```bash
pnpm --filter @jeswr/federation-codegen... run build
pnpm --filter @jeswr/solid-listening run codegen   # regenerate src/generated/ from codegen/
pnpm exec turbo run lint build typecheck test --filter=@jeswr/solid-listening
```

`src/generated/` is committed; `dist/` is built fresh and never committed here. The
drift test (`test/codegen.test.ts`) regenerates into a temporary directory and fails on
any byte difference, and the workspace `check:codegen` guard requires it. Never
edit the generated files. To change the model, change it in Concord and run
`pnpm run concord pull <release>`, or edit the `fields` in `codegen/concord.json` and run
`pnpm run concord sync`; then pass `--update-lock` to the codegen command and review the
lock diff.

The model is a release of the Music library and listening ontology made in
[Concord](https://github.com/standards-concord/standards-concord), copied into `codegen/concord/` and
pinned in `codegen/concord.json` through
[`@jeswr/concord-models`](../../tools/concord-models/README.md). It is an application profile: every
class and property comes from the Solid Media & Activity
vocabulary, its core, schema.org, FOAF, Dublin Core or OWL-Time, and the ontology says only
which of them this package's files need, and in what form. Rules the sector grades SHOULD or MAY are
marked `severity` in `codegen/concord.json`.

The scrobble rules are the media sector's five scrobble shapes, with three deliberate differences. The
ISRC pattern and the unprojected `media:playedVia` shape are left out: the generator has no reviewed
guard for them, and no earlier model enforced them. `media:playedWork` is narrowed to `media:Track`,
matching `listening.shacl.ttl`. The published `listening.shacl.ttl` keeps the ISRC pattern (it never
constrained `playedVia`).

### Exact divergences from the July package

The model now runs on the workspace `@jeswr/model-runtime`, which follows the media
SHACL profile exactly. Compared with the July package (the same generated core on the
git-pinned runtime `8c7f78e`), `parseScrobble` differs as follows, pinned in
`test/compatibility.test.ts`:

- A required value that does not conform rejects the scrobble: a language-tagged,
  repeated or IRI `dct:title` on the track, or two `time:inXSDDateTime` values. July
  admitted these. A scrobble written by another client with a language-tagged title
  therefore no longer parses; whether the profile should accept `rdf:langString` titles
  is an open normative question.
- An ambiguous optional value drops that field (two `media:isrc` values, two artist
  names) instead of keeping the first.
- A track typed with a class that the same document declares `rdfs:subClassOf
  media:Track` is accepted (SHACL `sh:class` semantics). Field values are still read only
  from the scrobble's own `#track` node.

The public scrobble writer drops negative fractional milliseconds before truncating.
The low-level `Track` and `PlayedAtInstant` views use the same XSD writers as the
generated model. Small decimals now use plain decimal notation, and expanded years
use XSD spelling. Assigning `NaN`, `Infinity` or `-Infinity` to `Track.durationSeconds`
now throws `RangeError` and leaves the previous value intact. Assign `undefined` to
clear it. `buildScrobble` continues to omit non-finite durations. The view behaviour
is covered by `test/compatibility.test.ts`.

## Suite Music library

The Suite Music app (`apps/suite`, `src/apps/music/lib/model`) writes its library and
listening history through this package's generated **flat** entities `LibraryTrack`,
`LibraryArtist`, `LibraryAlbum`, `LibraryPlaylist` and `Listen` (one subject per
track/artist/album/playlist/play, many per document), plus the scrobble composite's
`playedAt` node for play instants. The same Concord release describes both,
the library under the jeswr.org addresses. Compared with the sector's shapes:

- The schema.org mirrors (below) and the app's own fields are added: `schema:url`, `schema:image`,
  `schema:contentUrl`, `schema:lyrics`, `schema:track` and `schema:endTime`. Artists, albums and
  playlists also accept the `byArtist`, `performedByArtist`, `url` and `image` fields.
- The classes of linked things are not checked, because they are often in other documents.
- The ISRC pattern is left out and the field is optional advice. `Listen` leaves out `onAccount`,
  `playedVia`, `completionFraction` and `loved`, which the app does not write on a play, and has one
  `core:hadParticipant`.
- Links are not limited to `http(s)`: the app checks that itself and keeps addresses exactly as given.
  Titles and other text are kept exactly too (`sanitizeText: false`).
- `loved` is on a library track; the sector's shapes put it on a play only.
- Playlist entries (blank `schema:ListItem` nodes) are not described: generated wrappers address named
  subjects only.

- **IRIs.** The app's on-pod IRIs are kept exactly: the jeswr.org sector namespace
  (`https://jeswr.org/ns/sectors/media#`, `https://jeswr.org/ns/core#`) it has always
  written, plus schema.org (`https://schema.org/`). The scrobble composite keeps the
  w3id.org identifiers described above.
- **Dual writes.** The app writes each sector term together with a schema.org mirror
  (`dct:title` + `schema:name`, `media:performedByArtist` + `schema:byArtist`,
  `media:playedWork` + `schema:object`, `core:atTime` + `schema:startTime`, …). Each is
  its own canonical field; read aliases would be migrated away on write.
- **Facade** (`src/library.ts`): `libraryTypeQuads(view, subject)` stamps the sector
  class and its schema.org co-type (`LIBRARY_CO_TYPES`); `libraryFieldQuads(view,
  subject, field, value)` returns the quads one generated field writes, throwing
  `RangeError` when the model rejects a defined value. Writes run on a scratch store
  and return quads, so the app validates a value before it touches the live dataset and
  clears the field's legacy predicates itself. Singleton writes go straight to the
  generated setter without reading the empty field. The runtime skips its
  alias-migration audit (and its 10,000-read budget) for a model
  without aliases, so a generated wrapper also writes directly to a large live dataset
  (pinned in `test/library.test.ts`).
- `Listen.msPlayed` uses the generator's exact `xsd:integer` mapping (`"decimal": "exact"`
  in `codegen/codegen.config.json`): its value is the integer's lexical string, so a
  value above `Number.MAX_SAFE_INTEGER` keeps every digit (sst-342a). The composite
  `Scrobble.msPlayed` keeps the number mapping and its public `number` type.

What stays in the app, because the generator cannot express it:

- **Tolerant reads** of foreign and legacy data: Music Ontology (`mo:`), Pod Music's
  `http://schema.org/` connector data, w3id.org media terms, untyped or language-tagged
  literals, literal or blank-node artist/album references, ISO `schema:duration`,
  `"1"` as a loved flag, and first-valid-value-wins over repeated values. The runtime
  reads one exact datatype per field and drops ambiguous values; aliases are capped at
  four and are migrated away on write.
- **Playlist entries**: blank `schema:ListItem` nodes with `schema:position` and
  `schema:item`. The generator's ordered collections (federation-codegen README,
  "Ordered collections") cover this `{ position, value }` encoding, but they mint and
  require named same-document items and reject blank-node items, so adopting them would
  change the playlist documents the app has always written.
- **Instant allocation**: reusing a play's private instant and detaching shared ones.
- **Alias clearing**: before a write the app clears the edited field's legacy predicates.

### Exact divergences in the app's writes

Pinned in `apps/suite/test/music/compatibility.test.ts`:

- `media:durationSeconds` uses the shortest round-trip decimal spelling (`0.1`), not 21
  significant digits (`0.100000000000000005551`). The value read back is unchanged.
- A date after year 9999 (or before year 0) is written as a valid `xsd:dateTime`
  (`20000-01-01T00:00:00.000Z`) instead of JavaScript's expanded-year form
  (`+020000-…`). The app's reader parses dates with `Date`, so it skips such a play.
- `media:msPlayed` above 64 digits (`1e64` milliseconds and more) is rejected with the
  app's `InvalidMusicError` before any change; the old writer wrote every digit. Smaller
  integers, including those above `Number.MAX_SAFE_INTEGER`, are still written exactly.
- Negative zero durations are written as `"0"` (previously `"-0"`); the value read back
  is the same.
- An IRI containing DEL or any C1 control character (U+007F to U+009F, which includes
  U+0085 NEXT LINE), as a value or a subject, is rejected where the old writer accepted
  it: `RangeError` for a value, `TypeError` for a subject.
- A blank-node subject is rejected by the generated wrapper with `TypeError`, for a
  write and also for a clearing write (`undefined`), because the wrapper is built before
  the value is examined. The old code wrote to a blank node. No app path produces one.
- A value of the wrong JavaScript type (`isrc = 5`, `loved = "yes"`) is rejected with
  `RangeError`; the old writer emitted `"5"^^xsd:integer` and `"yes"^^xsd:boolean`.

The package pins the last three, and the year rule for both `startTime` and `endTime`,
in `test/library.test.ts`.

## License

[MIT](./LICENSE) © Jesse Wright
