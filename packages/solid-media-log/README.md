<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Codex GPT-6 -->
# @jeswr/solid-media-log

Generated personal media records for films, television, books and games. Separate from
`solid-listening` (scrobbles) and any music-library model. The Suite `/media` app is its first consumer.

The model is a release of the Media log ontology made in
[Concord](https://github.com/standards-concord/standards-concord), copied into `codegen/concord/` and
pinned in `codegen/concord.json` through
[`@jeswr/concord-models`](../../tools/concord-models/README.md). It
describes works with the canonical federation media sector's
`https://jeswr.org/ns/sectors/media#CreativeWork`, rooted in the suite core.

What it narrows or leaves out, compared with the sector's `CreativeWorkShape`:

- The single `dct:title` has to be nonblank. `dct:issued` is a year, not a full date.
- `performedByArtist`, `hasLicense` and `durationSeconds` are left out, as are all playback, music,
  account and licence shapes. This is a tracker that shows credits, not an artist or licence graph.
- A log entry is a `core:Record` about a work, not a consumption activity, so it uses `core:about`
  rather than `media:consumedWork`. Progress is an absolute page or episode count. The total, where the
  person knows it, stands beside it on the log and not on the work, because editions differ.
- "Progress is not past the total" and "a season counts episodes" are advice (`sh:Warning`). An entry that
  differs is read and can be edited; `validateEntry(entry, before)` refuses only a change that makes a
  new difference. The length of a private note is checked the same way.
- Work kinds may also be read at their `https://schema.org/` addresses. Writes use `http://`.
- The generator doesn't admit `sh:maxLength`: `src/model.ts` caps titles, credits and source labels at
  500 characters and reviews at 20,000.

The generated `MediaLog` composite spans one `log:LogEntry` (`#it`) and one
`media:CreativeWork` (`#work`) joined by `core:about`, with optional singleton `schema:Review`
(`#review`) and `schema:Rating` (`#rating`) children. `log:` is
`https://jeswr.org/ns/media-log#`. Work kind uses `schema:additionalType` and the matching
`rdf:type`: `http://schema.org/Movie`, `TVSeries`, `TVEpisode`, `Book`, or `VideoGame`.
Work properties are `dct:title`, `dc:creator` (literal display credit), `dct:issued`
(year-only release/publication literal), and `schema:image`. Log properties are `log:status` (want,
in-progress, finished, abandoned), `schema:startDate`, `schema:endDate`,
`schema:review` → `schema:Review` (`schema:reviewBody`, `schema:reviewRating` →
`schema:Rating` / `schema:ratingValue`, decimal half-star enum 0.5–5),
`log:repeatCount` (additional completions), `log:progress`, `log:progressUnit` (page/episode),
`log:season` (0 for specials), `log:progressTotal`, `log:added` (when it was put on the shelf, set
once), `log:privateNote` (a note to oneself, to be left out wherever a review is shared),
`log:sourceLabel` (import label), and `prov:wasDerivedFrom` (original imported subject or external work URL).

All RDF accessors, field guards, subject conventions, build, parse and serialization are
**generated** in `src/generated/`; never edit those files. `src/model.ts` is the thin facade:
it converts public calendar-date strings to generated Dates, maps kind names to IRIs, stamps
the work's schema type through a generated wrapper, validates before publishing and adds only
cross-field/UI policy. Parsing uses `@jeswr/fetch-rdf`; generated serialization uses `n3.Writer`.

```ts
import { createMediaRepository } from '@jeswr/solid-media-log';
const repository = await createMediaRepository({ fetch: authenticatedFetch, storage: podRoot, webId });
const saved = await repository.save({title:'The Last Lighthouse', kind:'film', status:'want'});
await repository.save({...saved.data, status:'finished', finished:'2026-11-11', rating:4.5}, saved);
const {records, incomplete} = await repository.load();
```

The repository best-effort updates an existing owner-only Type Index and falls back to
`media/`, one resource per log. Before writing media RDF it verifies effective owner-only
access on the destination. Pods whose access model cannot be verified can still be browsed.
Creates reserve a server-returned URL before writing subject-relative RDF. In-place edits
require an observed ETag and a verified media document in the selected media container.
Auxiliary and access-control documents are excluded. Solid CSV imports use conditional
exact-URL creation to claim each new occurrence across clients. LWS assigns its own URLs,
so the repository refuses new CSV occurrences when it cannot claim an exact URL.

After an ambiguous PUT, the repository checks whether the reserved URL contains the attempted
entry. If the result remains unclear, reuse the same `save` input object or supply the same
`{ attempt }` token when retrying a new entry. Definite failures clean up only empty reservations
under an observed ETag. A confirmed write whose read-back fails returns `unconfirmed: true` and
a null ETag.

Discovery follows scoped SDK locations and paginated listing. View scans cap source locations
at 32, use 32 concurrent resource reads and a 20-second deadline, and return partial records
with `incomplete` and `skipped: [{url, reason}]`. There is no 1,000-record cap. Only unscanned
sources (discovery/listing failures, retryable or oversized resource reads, source caps or timeouts) set
`incomplete` and prevent imports. Individual invalid entries and forbidden/non-RDF resources,
including missing or forbidden registered instances, are rejected and reported in `skipped`
without making the library incomplete. Empty reservations and WatchAction-only connector
documents that project no media are ignored; Book/VideoGame documents whose items are all
dropped are rejected. Discovery is retried on every load; initialisation failures are not retained
in later scans. Initialisation, including container HEAD/create, has a 20-second deadline even for
complete scans. Cancelling a caller's wait does not cancel shared initialisation for concurrent loads
or saves. Only an unreadable primary container (first page, outside a timeout) fails the load. Other source failures
never discard readable records. `load({complete: true, signal})` scans every source without the
view's deadline, still at 32 reads at a time; imports use it to check duplicates against the
entire library and refuse to write when that scan is incomplete. Callers can cancel this scan.
When the WebID is foreign to Solid storage or LWS lacks optional type search,
`connectorDiscoveryUnavailable` identifies a scan limited to the verified media container.
`mediaRepository(storage, index, verifyPrivate)` is the injected-client seam for other hosts.
`knownSolid: true` explicitly selects the SDK Solid transport for demo pods that do not expose
capability discovery; do not infer this option from arbitrary pod data.

Lists are files of their own in `media/lists/`: a `log:List` (`#it`) with its `schema:ListItem`s in the
same document. `load()` returns them as `lists`. A file that can't be read as a list goes in `skipped` beside
the lists that can; `listsIncomplete` says that another try may read more, and `lists` is left out when the folder
itself could not be read. Items
are sorted by position; equal positions are ordered by identifier. `editList(url, edits)` takes what the person did
(`add`, `remove`, `move`, `note`, `details`, `restore`) and does it to the latest version, again if another
device saves first, so that both changes stay. Statements by other apps in the document are kept.
`createList` puts the one `up-next` list at `media/lists/up-next`, and joins the one that is there.
`removeList` returns what `restoreList` puts back. `editMediaList` does the same edits to data in
memory, for showing them before they are saved. Lists need client-chosen addresses, so LWS storage refuses them;
`load()` then says `listsUnsupported`.

A write whose answer is lost is read back, and counts as done when the pod has it. Pass `createList` the same
`attempt` when trying again, so that no second list is made. A `details` or `note` edit may carry `before`, the text
that the person began with: if another device changed that text since, `MediaListChangedError` carries the list as it
is now, and nothing is written.

`remove(record)` deletes one entry of the media container at the ETag that was read, after checking
that the document is a media log. Entries projected from a connector's documents (`url: null`) are
refused. To undo, save the record's data with `{ restoreUrl: record.url }`: Solid storage gets the entry
back at its own address, other storage at a new one. `modified` on a listed record is the listing's
last-modified instant, when the server gives one.

`connectorEntries` reads **the existing typed pod-connectors wrappers**, without mutating imports:

- Netflix `schema:WatchAction`: title and `startTime`; `groupNetflixEntries` groups episode titles
  with explicit `Season N`, `Series N` or `Limited Series` markers after a show name, or `Part N`,
  `Volume N`, `Book N` or `Chapter N` followed by an episode segment (`Show: Volume 1: Episode`),
  into one in-progress series across documents. Films such as `John Wick: Chapter 2` stay films. Progress counts distinct episode titles, so
  rewatches do not inflate it. Film subtitles and `Episode IV` alone do not imply TV. Standalone titles
  are films by default and can be corrected by the user. No episode count implies series completion.
- Goodreads `schema:Book`: title, author, personal rating and reading shelf. The existing
  adapter discards Date Read, review and read count; these cannot be reconstructed from RDF.
- Steam `schema:VideoGame`: title, source link and playtime; positive playtime means in progress,
  ownership alone means want. Playtime never implies completion.

Provider names require matching source provenance or a canonical provider URL; other typed
works are labelled Imported. A generic WatchAction without Netflix provenance is omitted: it does not identify a work kind
or prove completion. HTTPS schema.org connector data is read through the connector's native typed
views. Work-kind values accept both HTTP and HTTPS IRIs; all new tracker writes use HTTP.
Legacy HTTPS predicate graphs are not rewritten or interpreted as HTTP predicates.

Editing a connector item creates a separate log whose origin hides that original from the
tracker's view; the connector document remains untouched. Imported-only items remain discoverable.

`parseLetterboxdCsv` accepts diary, watched, ratings, reviews and watchlist exports; pass `"want"`
for watchlists (their headers cannot distinguish them from watched exports). `parseGoodreadsCsv`
uses Exclusive Shelf, My Rating, Date Added, Number of Pages, Private Notes, Date Read, My Review, publication year and Read Count. A
malformed Date Read drops only the date. Custom shelves map `dnf` to abandoned, `paused` to
in progress and unknown names to want. A previous Date Read on a currently-reading/to-read shelf is not the current cycle's finish;
repeat counts are retained. Zero means
unrated. `parseStoryGraphCsv` maps Read Status like the Goodreads shelves, rounds quarter-star ratings to the
nearest half and takes the start date from the last of Dates Read. `parseMediaCsv(text, fileName)`
recognises all of these and this package's own export by their columns (a watchlist by its file
name), and `joinMediaImports` puts several files of one export together. In one file or several, dated
rows go first, then reviewed or rated ones, and a rating or review that only a duplicate has is
kept on the log of the same date, or else on the latest. An unknown file throws
`UnknownMediaExportError`. `parseNetflixCsv` reads the viewing history that Netflix's account page downloads (Title and
Date). It works out the order of day and month from the whole file, logs a film once for evenings
less than a week apart, and makes one item of a series, whose progress counts the episodes seen of its
last season. Titles without a season are episodes when four or more that begin alike were first seen
within 30 days, and films otherwise. The file doesn't say whether a series was seen to its end: one
without an episode in the file's last 30 days comes out as finished on its last day, which a host should
let people change. `isGuessedEnding` tells such an entry, and `mediaImportIndex` counts it as a duplicate
of an item that is waiting or under way, so a guess never finishes one. `serializeMediaCsv` writes every field; cells that begin like a formula get a leading
apostrophe, which reading back removes.
Entries read back from this export are listed in `own`: only one that is the same in every field is
a duplicate (`mediaImportIndex().has(entry, true)`), so rereads and undated logs survive the trip.
`mediaImportRevisions(entries, shelf)` names the ones among them that look like earlier versions of logs
on the shelf (same work and finish date, other details changed since), so that a host can offer to skip them.
The pure parsers reuse pod-connectors' CSV tokenizer, accept quoted multiline text/BOM,
cap input at 4 Mi characters and 5,000 rows, report invalid/duplicate rows and never fetch URLs.
The browser additionally caps file bytes before reading, decodes UTF-8 strictly and falls back
to Windows-1252 with a preview notice. Identity is normalised kind/title/year plus watched date
when present, not Letterboxd's differing diary/film URLs. An undated watched/ratings row matches
any dated log of the same work; distinct dated rewatches remain distinct. Duplicate detection
uses an indexed map so large imports do not repeatedly scan titles. A finished row matching
an undated want/in-progress record updates that record's status, finish date, rating and review
through the usual conditional save, retaining its URL and every other existing field (including
title, creator, source label, origin and repeat count). Missing rating/review values retain the
existing values.
For example, importing watchlist.csv then diary.csv completes the existing watchlist item.
An existing finished record wins; merging richer metadata into finished duplicates remains
a separate feature. `mediaImportIndex().completionTarget(entry)` exposes the pending item
to hosts that implement import jobs.
The app runs imports as one cancellable job, publishes optimistic additions together and settles
six items per batch, reports counts, and emits one summary toast. Cancelling stops new batches;
already-started writes are allowed to settle and stay in the library. Formula-like review/title text stays inert.

`serializeMediaListsCsv` writes a separate CSV for collections, including empty lists, list
descriptions, positions and notes. It leaves out reviews, private notes and sharing rules.
`parseMediaListsCsv` reads that CSV and Letterboxd list exports, with up to 50,000 rows per
file and 2,000 titles per list. The column names identify the format. Positions restore the
order even after a spreadsheet sorts the rows. `mediaListNameKey` ignores case and accents
when checking for duplicates. A suffix keeps otherwise identical names apart on export.
Choose the shelf and list files together to reconnect their titles. The app checks the
current shelf and lists first, finishes saving the shelf, then creates each new list in turn.
Titles without a matching work stay on the list by name. They add no entry to the shelf.

`mediaStats(entries, year)` counts only dated finished logs. It groups TV episodes with TV,
uses only rated completions in the average, and does not invent dates or distribute repeat
counts across months. Charts and tables are app presentation.

Generator gaps: closed admission rejects `sh:maxLength`; the facade enforces title/creator/source
limits of 500 and review limit of 20,000 characters. Singleton `trim` config is also rejected
(only sets support it); title trimming stays facade policy. Date order/status consistency is a
cross-field facade rule. `xsd:gYear` is unsupported, so the year remains a bounded integer.
Composite links project one child and do not support structural predicate aliases; this profile
uses singleton Review and Rating children and leaves legacy predicate migration for later.
The flat projection reserves link names (`review`), so the generated body field is `reviewText`;
the facade preserves the public `review` property. IRI enums are supported: the shelf remains a
literal enum because it describes a Record, not an Action. `core:about` stays the work link because
`media:consumedWork` has ListeningActivity domain. Absolute pages/episodes cannot become
`media:completionFraction` without a known total. The ontology declares the
borrowed terms it uses at their own addresses and limits them only on this model's classes.
No generator/runtime files or hand-written RDF accessor classes were added.

Run `pnpm run codegen --update-lock` after reviewing input changes, then the package tests.
The drift test runs the actual codegen script into a temporary directory and compares every
artifact byte-for-byte. Build copies generated JS/declarations; `dist/` is untracked. Biome,
TypeScript and Vitest are the workspace-root tools; no new third-party library was introduced.
