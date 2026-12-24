<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

Mount `ShortcutsProvider` once around the shell and `GlobalShortcuts` once inside it.
`GlobalShortcuts` owns the palette and help dialog by default; `onOpenPalette` and
`onOpenHelp` let the shell own those dialogs instead. `useShortcut` accepts an optional
`scope`: editor beats app, app beats global, and later registration wins within a scope.
Non-Global groups default to app scope. `when` is evaluated on each key event, and disabled
registrations do not shadow enabled ones. Unmounting removes registrations.
`ShortcutsTable` is also the read-only Settings shortcuts view. The frame owns `[` and `]`.

`GlobalSearch` accepts an injectable `SearchSource`, optional current-app scope, and callbacks
for opening a result and the results page. Exported source/result types live in
`../lib/search-results.ts` (also re-exported by `global-search.tsx`). The parent owns routing;
this lane does not mount `/search`. Render `SearchResultsView` inside that route's page, which
owns its heading and request lifecycle. Pass `accountId` and result `owner` metadata to support
the Me filter; unknown owners are excluded. Results preserve relevance order. The list renders
an overscanned window of fixed-height rows and exposes native links and a keyboard-scrollable region.

`createLocalSearchSource(items)` indexes titles and optional body text with `src/lib/search`'s
BM25 index and preserves navigation metadata. Create and populate it per account from opened or
synced items; discard it when the account changes. It performs no storage reads itself.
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

<!-- AUTHORED-BY Claude Opus 5.6 -->
An app that has loaded all of its items hands them to search with `useAppSearchItems` (Forms and
Publish do). They are kept in memory for the signed-in account only, come before other results, and
are the whole answer to a search within that app.
