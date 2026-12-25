<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

Mount `ShortcutsProvider` once around the shell and `GlobalShortcuts` once inside it.
`GlobalShortcuts` owns the palette and help dialog by default; `onOpenPalette` and
`onOpenHelp` let the shell own those dialogs instead. `useShortcut` accepts an optional
`scope`: editor beats app, app beats global, and later registration wins within a scope.
Non-Global groups default to app scope. `when` is evaluated on each key event, and disabled
registrations do not shadow enabled ones. Unmounting removes registrations.
`ShortcutsTable` is also the read-only Settings shortcuts view. The frame owns `[` and `]`.

`GlobalSearch` accepts an injectable `SearchSource`, an optional current-app `scope`, the page's
`query`, and callbacks for opening a result and the results page. With a scope, that app's
matches come first and the others follow in an "In other apps" group; the chip removes the
limit. `SuiteShell` passes no scope for Home and the other apps without items of their own.
`AppSearch` is an app's own search box, for every app whose frame has a `search`: a combobox that
lists the app's matches as someone types, with the same scope chip and "Search all of Solid Suite
for …". Enter without choosing a row still runs the app's own search (`onSubmit` or `action`). An
app sets `suggest: false` only when search doesn't know its items, and a function when it finds
them itself in what it has loaded (Money).
Apps with a results page of their own keep the search there
(`searchPageHref`); Tasks' is `/tasks/search`. Every results page takes its results from
`useSearch`. Exported source/result types live in `../lib/search-results.ts` (also
re-exported by `global-search.tsx`).

`SearchResultsView` renders inside the `/search` page, which owns the heading, the requests and
the address. `app` and `onAppChange` tie its app filter to the address's `scope`; Clear filters
resets both. `accountId` and result `owner` metadata support the "You" filter; results with an
unknown owner are excluded by it. Results keep the source's order. The list renders an
overscanned window of fixed-height rows and exposes native links and a keyboard-scrollable region.

<!-- AUTHORED-BY Claude Opus 5.6 -->
## The order

`rankResults` orders every source's results: the exact title, a title that starts with the words,
a title with all of them, then matches in the text by relevance. Among equal titles people come
first, then the latest change. `groupSearchResults` puts the group of the best match first.

## The index

`ShellSearchProvider` gives the shell one `createPodSearchSource` per account, for demo and real
pods alike. A storage that advertises search answers for itself. Otherwise the first search, and
nothing before it, builds a `PodIndex` in memory from the pod's listings and small RDF documents:

- at most 600 requests, eight at a time, with the top-level folders taking turns; apps' working
  data (`WORKING_DATA` in `pod-index.ts`) is neither read nor listed;
- a folder of more than 1,000 entries is taken in part, never dropped;
- all of an item's text is searched, up to a million characters (some 400 pages), and a result shows
  the passage that has the most of the words. Long texts are read a piece at a time, with pauses
  for the page. What a document's earlier versions said is left out;
- a document of up to 8 MB is read; those over 256 KB may take 48 MB together, and the next check
  reads the ones that did not fit;
- a spreadsheet's words are in `workbook.json`, not in RDF, so that file is read with the document
  that names the spreadsheet (`workbook-text.ts`); one over 8 MB is found by its name only;
- a search waits 400 ms, then answers with what is there and `indexing: true`; `runSearch` asks
  again until the index is ready. `partial: true` means some of the storage was not searched, and
  `emptySearchMessage` and `searchCoverageNote` word both.

Requests that the apps send through the session's `fetch` report what they write, create and
delete, and the next search looks at just those addresses. After ten minutes, or when the browser
comes back online, the next search lists the pod again and reads only documents whose modified
time changed. A change made in another tab or on another device is found then.

Mail is found by a thread's subject and chat by a room's name, not by message text.
`warmSearchIndex` fills the RDF index that Ask queries; the shell's search does not use it.

`createLocalSearchSource(items)` indexes titles and optional body text with `src/lib/search`'s
BM25 index and preserves navigation metadata. It performs no storage reads itself.
The fixtures use this same adapter for synthetic examples of all five result types, with eight
files to exercise capping. Slow mode adds an abortable deterministic 1200 ms delay.

<!-- AUTHORED-BY Claude Opus 5.5 -->
Without explicit props, `GlobalShortcuts` fills the palette from the session: the active
account's recent pages (`palette-sources.ts`, read from the `/offline` recent index each time the
palette opens), the create links in `../lib/registry.ts` (only creates with a real route), and an
"Actions" group with the theme toggle and "Switch to {name}" for each other signed-in account.
Recent searches are stored per account (`recentSearchesKeyFor`); the old device-wide list is
removed unread because it cannot be attributed to an account. With Settings › Advanced ›
"Show technical details" on, result rows also show the item's storage address.
As someone types, the palette lists up to six matching items from the account's search source
(or its `source` prop) after the matching apps and actions.

<!-- AUTHORED-BY Claude Opus 5.6 -->
Every search also finds apps and pages of Settings, by name in the person's language or English, or
by a few everyday words for what they do (`../lib/search-places.ts`): give a new app or section its
words there. The palette's groups must stay mounted while someone types, because cmdk fails when one
goes away as the words change.

<!-- AUTHORED-BY Claude Opus 5.6 -->
An app that has loaded all of its items hands them to search with `useAppSearchItems` (Forms and
Publish do). They are kept in memory for the signed-in account only, are ranked with the other
results, and are the whole answer to a search within that app. Docs, Sheets and Slides pass `extra`
instead: the storage is searched as well, and what they hand over is added where the storage has no
match. That finds items by name which the index can't read, and those of other people.
