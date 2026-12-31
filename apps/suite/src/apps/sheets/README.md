// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6

Sheets uses `WorkbookService` for pod storage and a lazy Univer 1.2.0 adapter for the editor.
The service in `lib/workbook/index.ts` stores guarded snapshots and derived CSV/RDF
projections on the active pod.
The demo session uses the same service against the browser's persistent demo pod.

The editor header has the app icon, name, star, save state, comments, charts and Share.
The star for your own workbook uses the same preference as Drive. On a phone it is in File.
The time beside the saved message on a wide screen comes from the last acknowledged save.
Below the title are the menus
(File, Edit, View, Insert, Format, Data, Help) and the suite's own toolbar
(`components/sheet-toolbar.tsx`; Univer's is off). Below 1024 px the menus fold into one Menu
button. On a computer, tools that don't fit move into "More tools"; on a phone the bar scrolls
sideways, most used first, and a list there opens on a tap, not as the finger lands. A view-only
spreadsheet shows only zoom, filter and, on a phone, comment. The menus are one Tab stop: the left
and right arrows and the mouse move an open one to its neighbour, as in Google Sheets.
`lib/command-menus.ts` lists the menu entries and `lib/engine/commands.ts` maps each to a Univer
command. `lib/engine/bar.ts` reads how the selected cells look (`engine.look()`), for the pressed
states. `lib/shortcuts.ts` is the one list of keys: ours, which `hooks/use-shortcuts.ts` takes
before Univer does, and Univer's own, for Help → Keyboard shortcuts (Ctrl+/), where viewers see
only those that they can use. "Mod" there is Command on a Mac and "Ctrl" is Control on both, where
macOS keeps the Command keys for itself. Our keys do nothing in a text box, on a chart or behind a
window. Number formats and
the currency follow the language and region chosen in Settings (`lib/engine/number-formats.ts`).

An entry runs after its menu has
closed and focus is back in the grid, so the command sees the person's selection. The list of
charts and comments open in one side panel each, never both; on a phone the panel covers the grid.
`lib/engine/theme.ts` gives Univer the suite's colours, and `lib/engine/messages.ts` puts its own
menus in sentence case and British spelling.

Univer's protected ranges and sheets are not offered: everyone who opens a workbook is its owner
there, so nothing was held back from anyone. Protections in older workbooks are dropped when one
is opened. Only a number stored as text has a green corner (`lib/engine/text-numbers.ts`); Univer
marks times and dates typed as text too. Changing only the look of such a cell keeps it text, so
a phone number made bold keeps its first 0.

The list page starts a spreadsheet from a blank one or one of five templates
(`components/start-sheet.tsx`), which File > From template lists too. `lib/templates` builds each
as a whole workbook with its formulas' results, so it is right before the engine has run; dates
follow the reader's settings. The list keeps what it last showed (`lib/shown-list.ts`) and copies,
downloads, renames, shares and deletes without opening the workbook.

Charts lie on their sheet, over the cells (`components/chart-layer.tsx`). `engine.view()`
(`lib/engine/view.ts`) says where the cells are on screen and lends an element between the
engine's canvas and its cell editor and menus, and `engine.peek()` reads the live cells without
copying the workbook. A chart's `place` in `workbook.json` is the cell under its corner, the
offset into that cell, and its size; inserted and deleted rows and columns move it. A chart
without a place (older workbooks) gets a free one beside its cells, which is saved only when
somebody moves or sizes it: opening a workbook never writes. Charts scroll under frozen rows and
columns, move by mouse, finger or arrow keys, resize from the corner or with Shift+arrows, and
export as a PNG. The chart menu offers “Copy as picture” and “Download as picture” to viewers
and editors alike. Both draw the same title, plot and wrapped legend in the current theme.
Browsers that block clipboard access can still download the file. While the Undo notice for
a deleted chart is open, temporary cell anchors follow its source and position through
deletions and their reversal. Fresh rows at the same address do not revive a deleted source.
Ctrl+Z on a chart takes back its last move or resize here, and is separate
from the cells' undo. A drag of a finger scrolls the cells (`lib/engine/touch.ts`), except from
the selected cells, where it extends the selection.

The menus and toolbar are the suite's own (`components/menu-bar.tsx`, `components/sheet-toolbar.tsx`),
drawn from the engine's state (`lib/engine/bar.ts`). They offer no protection of cells: whoever may
edit the file may edit all of it. The currency button uses the money of the reader's region.

Typing a formula suggests the commonest functions first. Tab and Enter take the suggestion at once,
also before the engine has drawn its list (`lib/engine/complete.ts`).

On phones Undo and Redo are within reach beside the other tools. Double-tap a cell to
edit its contents, or use the formula bar. A single tap selects the cell. The totals of
selected cells appear under the sheet as on a wide screen.

Univer holds what is typed in a cell until Enter or a press on another cell.
`hooks/use-keep-typing.ts` puts it in the workbook, and starts saving it, as soon as a press or
focus lands outside the grid, and when the tab is hidden or the editor closes. A reload or
closed tab asks first while a save is outstanding. Escape still cancels. The header says "Not
saved yet" while a cell holds such text.

Text typed in a cell carries no colour of its own (`lib/engine/typed-colour.ts`); Univer would
store its default one. A chosen colour is kept. Cells typed before this keep the colour they have.

### Long sheets

A sheet of 20,000 rows should import in seconds and take an edit without a wait. The rules that
keep it so:

- An edit does work for the cells it changed. The log bridge compares a whole sheet only after
  rows, columns or sheets change, or after an update it could not apply.
- `engine.snapshot()` copies the workbook: call it to save or download, never while drawing or for
  each edit. `engine.peek()` and the bridge read the live one.
- Look up rows by ID with `axisIndex`, not `indexOf`. New rows and columns get 14-character IDs
  (`newAxisIds`); the UUIDs in older logs are IDs like any other.
- A save lets the page answer keys between its long steps (`lib/pause.ts`), and the document is
  written to this device's copy only when it has changed.
- Work that stops the page for a second or more (Upload, both imports) first puts a message on the
  screen and waits for it to be drawn (`painted()`).

`test/sheets-collaboration-headless.test.ts` and `test/sheets-big-sheet.test.ts` count log
operations and copies, and `e2e/sheets/big-sheets.spec.ts` walks through 20,000 rows.

Dates typed or pasted as numbers are read in the order of the reader's language and region
(`lib/engine/date-order.ts`): 12/01/2026 is 12 January in Britain and 1 December in the United
States. A cell that already shows a date the other way round keeps its own order when edited, and a
table pasted from Excel is read in the order its own formats show. A short date such as 25/12 gets
this year; 15/20 stays as typed. DATEVALUE follows the same order.

The Data menu sorts by one or more columns, each A–Z or Z–A, with an optional header row. Each
further column orders the rows that are equal in those before it. The dialog starts on
the whole table around the selection; "Only these cells" says that the cells beside them stay
where they are. Rows at the bottom whose formulas add up the rows above stay there. Moved
formulas follow their row and keep their other references (`lib/engine/sort-plan.ts`); the
dialog counts formulas elsewhere that read rows which move. Numbers saved without a cell type
sort as numbers. A value such as “12 boxes” stays text. A changed selection or table asks
you to check the range before sorting. Univer's own sort commands open
the same dialog. A sort is one undo step, and closing the dialog returns focus to the cells.
The menu also creates/removes a range filter and clears its criteria. A filter has no key of its
own: Ctrl+Shift+L aligns left, as in Google Sheets.
The column header filter controls offer values and conditions. Filter resources round-trip
in `workbook.json`; CSV exports and JSON-LD column inference always include every row.
Sorting changes cell contents, so comment anchors, drafts and chart source addresses stay
fixed. Filtered rows remain present and never enter the row-deletion pipeline.

Data → Filter views creates a personal filter over a range on this sheet. Up to eight
conditions must all hold. The first row can be headings. Only this grid asks Univer to
hide rows, alongside any ordinary filter. Applying or closing a view leaves every cell,
shared filter, saved file, CSV and undo history alone. Calculations such as `SUBTOTAL`
still use the workbook filter and manually hidden rows. Values are checked again as edits
arrive. The count and selection respect manually hidden rows and both filters.
Sheets keeps the conditions open for editing if every row would be hidden.
A structural change closes the view so the range can be checked again. Temporary
views work offline and without device storage. A named view is saved only on request in a
separate local storage entry for this account, workbook instance and sheet. It lasts until sign-out.
A second tab can use the saved view without changing what the first tab shows.

File → Print and Ctrl/Cmd+P open a window with the pages as they will print
(`components/print-workbook.tsx`); its `actions` ref lets a toolbar button open it too. It prints
this sheet, every visible sheet or the selected cells, on A4, Letter, A3 or Legal, and the choices
last until the page is closed. Choose Custom under Margins for individual top, bottom,
left and right distances in millimetres. Either decimal separator works. Preview and
printing use the same distances and check the space left on the chosen paper, including
when the orientation changes. Printing is the browser's own, whose "Save as PDF" keeps text as
text. `engine.shown()` (`lib/engine/shown.ts`) gives each cell as the engine shows it, with number
formats, conditional formats and validation worked out, and `lib/print/` splits the sheet into
pages and says what goes where on each, with no DOM. `components/print-page.tsx` draws a page:
lines and fills as SVG, which prints even with background graphics off, and texts as HTML. The
preview makes only the pages in view, and a print is made a few pages at a time. The browser's own
Print menu gets the first 25 pages. Printing never writes. The phone app's web view cannot print,
so there the window says to use the browser.

Edit → Find and replace opens Univer's search dialog with match case, whole cell,
values/formulas and current sheet/all sheets options. Ctrl+H (Control on a Mac too) opens it anywhere
in the editor except behind a window; Ctrl/Cmd+F opens it from the grid, leaving browser Find available elsewhere.
View-only users can find and filter locally; sort and replacement commands are blocked.
Local viewer filters are omitted from snapshots used for copying/downloading and saving,
and discarded when Write is restored. That transition also clears local undo history.
The initial comments-loading lock blocks sort and replacement; find and filter remain
available.

Insert → Link and Ctrl/Cmd+K in the grid open the cell link editor.
The toolbar and a linked cell's popup also offer link editing and removal. Links display
their label inside the cell and remain clickable in view-only workbooks. Editing and
removal are blocked while comments load or Write access is unavailable, including native
commands issued from an already-open popup.

Sheets reuses Docs' `validLink` policy: only absolute HTTP, HTTPS and mailto URLs without
credentials or embedded controls are allowed. Links open in a new tab with
`noopener,noreferrer`, including links to other suite documents. Unsafe link targets on
insert/update are refused; pasted rich text and stored snapshots with unsafe links become
plain cell text before rendering. A cell containing any unsafe rich-text link is flattened
as a unit, keeping its visible label. A co-editor's unsafe link from the collaboration log
is flattened the same way on this screen; reconcile compares the log with that flattened
cell, so it is not rewritten on every remote change. Workbook snapshots retain safe links through normal
save, reload and copy. CSV exports use link URL text instead of its label when the link
covers the whole cell; a cell that mixes linked and unlinked text exports its visible text
followed by the URLs in parentheses. CSV imports never
evaluate formula-looking fields (see "Import, export and offline copies"). XLSX import/export keeps
safe web and mail links on text cells, as documented in `lib/xlsx/README.md`.
Links come from `@univerjs/preset-sheets-hyper-link@1.2.0`; `pnpm run check:packages
@univerjs/preset-sheets-hyper-link` passed on 2026-12-02 (first published 744 days earlier).

The editor and list menu open the shell's sharing dialog for the workbook container.
WAC grants update both `acl:accessTo` and `acl:default`, covering metadata, the engine
snapshot, sheet projections and versions that inherit this policy. Existing member ACLs
remain authoritative. Sharing supports viewers, editors and public links.
Unsupported ACL shapes and ACP fail closed. A missing own ACL
is created conditionally only after verifying owner-only inherited access, or for the
isolated demo pod. Inherited policies with other collaborators must be managed at their source.
Verification includes both `acl:default` and legacy `acl:defaultForNew` grants. ACP discovery
or mixed-policy RDF blocks sharing changes even when an own WAC-looking ACL already exists.
Every policy read is checked regardless of filename, and changed ACL discovery endpoints block writes.

Shared links open a direct child of another pod's `sheets/` folder, on the signed-in
storage's origin or at any other public HTTPS address (private and local addresses are refused), where no segment of the owner pod's path is named `sheets`. On first open
Sheets asks the owner pod, with one anonymous, redirect-refusing HEAD, whether it is a storage
root (`Link: <http://www.w3.org/ns/pim/space#Storage>; rel="type"`). A storage is accepted at
any depth; a container with other types is refused. Without a typed answer (a private or
untyped pod root, or a failed request) Sheets asks each container between the origin root and
the owner pod the same way: storages never overlap, so an ancestor that is a storage means the
"owner pod" is only a folder inside a pod, and the link is refused (`/` itself is not asked,
since some servers mark it as a storage above their per-user pods). With no answer there
either, the owner pod must sit at the reader's pod depth, which on a server that mixes depths
and keeps every pod root private can still admit a non-workbook path or refuse a real workbook
(sst-57a3).
The answer is kept for the session's service and reused by the log, history and grants. The
server's access control still decides what a grant can read. Public workbooks open anonymously. Drive hands
other people's spreadsheets to this page, announced in the inbox or not, and shows its own table only
for an address that Sheets refuses (`opensInSheets`). The editor shows the owner's name as their pod
gives it, always with the pod's host. For a private workbook (401 or 403),
a Solid account can choose "Open with your account" (sst-imb.57.1). The prompt names
the workbook's address. The click grants the session that one folder and reopens the workbook.
Switching accounts, or reloading the page, requires fresh consent. If the
account is denied, Sheets revokes the grant and asks the reader to contact the owner.
Any other failed account read (missing workbook, network error) also revokes it.
If another feature already holds a grant covering the workbook, pod-auth returns that grant;
the Solid session counts its holders (sst-3f71), so this revoke lets go of Sheets' handles only
and the other feature's grant stays until it lets go too.
Addresses that aren't public HTTPS on another origin, credentials in URLs, ambiguous paths and redirects are refused with an
explanation.

With the account, a person who may write gets the full editor. Every request stays inside the
validated workbook folder, refuses redirects and is capped at 64 MiB. A `WAC-Allow` answer that
proves there is no Write opens the workbook view-only. A server that sends no such header (Community
Solid Server with ACP) is asked with a patch that changes nothing (`withWriteAccess`); without an
answer to that either, the first refused save decides. Edits go through the same `collab/<id>/` log as the owner's and through the same
guarded save, so both people's changes merge. An editor of someone else's workbook:

- never captures or prunes versions. Capture must prove that the versions are not readable more
  widely than the workbook, and that needs the access documents, which an editor cannot read.
  The owner's own saves capture versions. The history can be browsed and copied, not restored.
- never folds the collaboration log or removes any of it, and never deletes the workbook.
- cannot manage sharing, and nothing is written to either person's Type Index.

### When a shared workbook becomes view only

A reader follows the shared file even if their last save was refused. The existing log watcher
checks the validator of `workbook.json`. For a new revision, Sheets reads the file, catches up
with its cell log and shows the saved layout. The reader sees new, moved, renamed and deleted
tabs, charts, sizes, frozen panes, merged cells, formatting, validation and saved filters.
Comment text and replies still come from the comments store. Their anchors travel with the
workbook. The grid keeps the selected sheet by ID while it exists. If it goes away, another
sheet opens and its charts are drawn even if the grid reports no new selection.
A fresh grid has its own undo history. An unrelated edit keeps unfamiliar
charts, resources, calculation options and explicit null settings from the latest file.

An explicit lack of Write on either authoritative resource opens the editor view only. A
permanent refusal of a later save (400, 403, 405, 413, 415 or 422) locks the grid and stops
the writer, including when the device reconnects, the tab closes or focus returns. An expired
session, rate limit, server error or full storage can still be retried. The writer keeps the
unsaved snapshot and its original validator apart from the revisions arriving for display.
A newer read supersedes a slow reply. The editor never folds a reader's private cells into
the live grid.

- **Keep my changes as a copy** creates a separate workbook in the person's own storage.
  The copy and Excel download can start with **On this device**. This sheet lists the
  different unsent values by sheet and original address, with formulae as text. The reader
  compares the identities of cell entries with the log's confirmed clocks before comparing
  words. Someone replacing a previously saved cell does not turn its old value into a draft.
  Each tab keeps its own refused values in the workbook's device database. Two unsent
  values at one address can both appear. A copy only clears the records it includes.
  If the owner restores a version, **View earlier copy** still shows both values,
  separately from the restored workbook.
  A cell still being typed is finished locally after uploads stop. On reconnect, Sheets
  checks an offline edit before accepting another device's value at the same address.
- A tab that never reached the file can appear as **Recovered sheet 1**. A log alone has
  no tab names. Checkpoints use `layoutSheets` to distinguish unplaced imports from tabs
  the owner removed. Older checkpoints use the keys in `sheets`. Imports stay recoverable
  across unrelated saves. A copy must contain the recovered sheets and words before their
  edits can be cleared.
- A file can hold changes the cell log cannot express. Sheets keeps the refused version
  under a separate key for each tab in the account's local workbook registry. A copy of
  that version keeps its sheets and charts as they were. **View unsaved versions** gives
  access to those files when there are also unsent cells or the shared file is editable
  again. Copying the cell values alone leaves the earlier layout available. A failed upload
  leaves the version available too. If the only layout is in memory, the copy includes it
  with the refused words. Save a copy or download it before closing that tab.
- An open chart draft keeps its title and range available to copy. After a restore it
  cannot change or delete a chart in the replacement file. Replies stay attached to
  their threads across grid changes. A new comment needs a fresh cell selection when the
  grid it started on has been replaced.

When a revision, log listing or individual update cannot be read, the reader warns that
the view may be out of date. **Reload** opens the shared workbook again without clearing
the held edit. After a restore, the grid follows the new instance and keeps the old one
separate. An interrupted connection can recover through the normal checks.

**Check access** asks again with the account already authorised for this workbook. If that
read fails, the current grid stays open and **Open with your account** asks for permission
again. Once Write returns, **Keep a copy and edit here** saves the private work before
reopening the shared file for fresh edits. Opening a shared workbook never gives permission
to publish a refused edit. Each shared editor feeds its device mirror in one direction, so
compaction cannot send another tab's edits. Copy cleanup checks the instance, the edits and
the saved contents. It counts a second tab's published edit once it appears in the copy
alongside the private values. A later edit stays on the device. Web Locks coordinate cleanup
with open editors and sign-out. The owner's workbook keeps its existing queue and retry
behaviour.

Anonymous views follow public revisions without consuming any account's pending edits.
The demo session cannot grant access to another person's storage. A workbook without an
instance ID uses its file until the first save gives it an ID and the grid opens on that log.
A workbook the account can no longer read shows an error on opening. The local copies
remain available to the same account when it regains access. A refused list drops cached
titles for this account.

The two-account browser journeys in `e2e/live/documents-together.spec.ts` change sharing on
a real server, follow tabs and charts, renew consent and resume editing after a private
copy. `e2e/sheets/shared-reading.spec.ts` covers two tabs on the same device, and
`e2e/sheets/states.spec.ts` covers refused edits, imports and recovery across reloads.

At phone widths there is the Menu button, a toolbar that scrolls sideways, a single-line
formula bar and horizontally scrolling sheet tabs with a fixed add button. The header
keeps the menu and Share in reach. The save state has its own line below the title.

The list and editor chrome use native links, labelled controls and suite dialogs. The grid
is engine-rendered: canvas cell contents and cell navigation are not fully exposed to screen
readers. Its labelled region includes a hidden explanation. The browser accessibility specs
audit the rendered list, editor and dialog DOM at 375, 768 and 1280 px in light and dark
themes, failing on serious or critical axe violations. Automated DOM audits do not certify
canvas cell navigation. CSV export provides a text representation of the active sheet's values.

The list sorts by last change or name, without changing stored data. The suite's own search box
finds spreadsheets by name and by the words in their cells (`src/shell/search/README.md`). "Shared with me" opens the suite's shared page filtered to Sheets.
Below the person's own spreadsheets, "Opened from other people" lists those this account has
opened on this device (`lib/opened-shared.ts`: addresses and names in local storage, at most 50). First-run,
load-error and missing-workbook views use the suite's shared state components. Retry repeats
the failed read. Offline and view-only notices explain
when a connection or Write access is needed. The Playwright flows live in `e2e/sheets/`,
use the remembered demo session and persistent demo pod, and import `e2e/fixtures/sheets-import.csv`.

Delete, in the list and in the File menu, moves the workbook's folder to Drive's Trash at once and
offers Undo (`components/trash-actions.ts`). It waits for every edit to be saved first, because
Undo brings back what is on the pod.
Trash is Drive's private folder. Its contents go with it when emptied.

Autosave serializes all writes, debounces edits for one second, holds edits offline, retries
on reconnection, and stops on conflicts until a version is chosen. Collaborative edits also
have a durable IndexedDB mirror scoped to the signed-in WebID and workbook URL. Reopening the
owner's own file merges that mirror with the pod log and re-sends unconfirmed edits. Shared
files keep those edits separate for recovery as described above. Snapshot metadata and other
snapshot-only features retain best-effort teardown saves; the contract has no keepalive option.

When another tab opens a replacement, the old mirror keeps the confirmed state needed
to recover late cell edits. Those edits stay with the original workbook instance.
After reopening, “View earlier copy” lists the earlier cells by sheet number and
address. Select and copy words from there, even with view-only access. This reads
only this account's copies of this workbook. It leaves them on the device and never
merges them into the restored workbook. Sign-out keeps edits made before archival too.

`window.__sheetsEngine` exists only in builds with `NEXT_PUBLIC_DEV_FIXTURES=1` for browser
round-trip tests. The list route never imports the Univer preset or its facade at runtime.

Cell comments use Docs' Web Annotation vocabulary, typed RDF accessors and guarded
`rdf-io` helpers. One Turtle document per thread root or reply lives at
`<workbook>/comments/<uuid>.ttl`; the comments container has no own ACL, so newly
created resources inherit workbook sharing. Existing child ACLs remain authoritative.
Creates use `If-None-Match: *`; edits, resolution and deletes use
strong `If-Match` validators. Conflicts retain the draft and report an error.
Deleting your root hides the thread; other authors' reply resources are retained.

Each root is an `oa:Annotation`, motivated by `oa:commenting`, targeting an
`oa:SpecificResource` whose source is the workbook's `index.ttl#it`. Its
`oa:FragmentSelector` has `rdf:value` `sheet=<URI-encoded stable sheet ID>&cell=B3`.
This small fragment convention identifies a single canonical, relative A1 cell;
it uses the engine's opaque, case-sensitive sheet ID so renaming a sheet cannot
break the anchor. It needs no text-quote or fuzzy anchoring from Docs. Bodies are
`oa:TextualBody` with plain `rdf:value` text, rendered by React as text. Replies
are separate annotations motivated by `oa:replying` targeting the root annotation.
All entries carry a creator WebID and created/modified dates. Resolution reuses
Docs' `pd:resolved`. Selectors remain the address where each thread was created.
New roots also record that selector's workbook revision as the string property
`https://jeswr.org/ns/sheets#workbookRevision` on the annotation: the last saved
`workbook.json` ETag, preserved verbatim through the normal RDF read/write path.
Older annotations and other clients may omit it.
Malformed/foreign targets and empty or over-10,000-character bodies are isolated
when listing; missing dates, body nodes and selector fields are rejected.

The labelled Comments region contains a thread list with replies, own-comment
edit/delete actions and resolve/reopen. The header's Comment button (the toolbar's on a
phone), Insert → Comment and Ctrl+Alt+M (Option+Command+M on a Mac) capture the selected cell; selecting a thread navigates the grid, and
selecting its cell highlights the thread. The toolbar counts threads on the active
sheet. Somebody who can't comment, or is offline, finds these off, with the reason. There is no canvas marker or thread-comment preset dependency. Append
permission on the comments container enables adding/replying even when the grid
is view-only. Edit/delete appear only when the claimed creator matches the signed-in
WebID and that comment resource advertises user Write in `WAC-Allow`. Resolution
also requires resource Write. Container Write alone never enables these actions.
Missing permission hints disable changes; refresh comments after permissions change. Anonymous shared
views retain the existing credential-free, view-only boundary.

Current thread locations live in `workbook.json` as
`commentAnchors: { version: 1, anchors: { [annotationId]: { sheetId, cell } | "deleted" } }`.
The optional collection and each address are Zod-validated on snapshot save/open.
Invalid entries are ignored independently; valid anchors, charts and workbook cells survive. Readers use
this map when present and otherwise use the annotation's creation selector.
The adapter observes Univer row/column insert/delete mutations and transforms the
whole map and chart sources synchronously with workbook state. A shared structural
command checkpoint includes
deletion history in the same undo/redo entries as the cells. Undo and redo shift
all anchors and open drafts, including those created after the command. Only
reversing the command that deleted a cell revives its anchors; an unrelated
insertion leaves them deleted. Editing stays locked from engine mount until the
initial comment load settles. Later refreshes leave editing available. A failed load releases editing,
CSV import, chart editing and undo/redo, shows an error with Retry, and disables comment actions
until a load succeeds. Anchor discovery runs independently of permissions, so a successful
listing still registers anchors when permissions fail. The adapter keeps a per-mount log
of structural transforms, each tagged with the last saved workbook revision before it,
and their undo/redo deletion identities. Save acknowledgements retain the exact snapshot's
position in this log, including when editing continues during the write. Newly discovered
selectors replay only edits after their recorded revision, including tombstones and their
restoration. If that revision is absent from the log, only an exact match with the mount
snapshot's revision permits replay from the mount; unknown, older or missing revisions
register the selector as written.
A newer snapshot reload clears the log; CSV import retains it. Locally created drafts already
track current coordinates and bypass rebasing. Registered anchors continue following edits. This lock cannot
override view-only access. The cells can be scrolled while it holds (`components/preparing.tsx`).
These anchors
commit atomically with the guarded workbook snapshot; reloading a winning revision
discards the losing client's transformations. Moving anchors never writes comment RDF.
Deleted anchors and missing sheets display “Cell deleted”. Open drafts follow the
same transforms and cannot be sent after their cell is deleted. Drafts stay out of
the persisted map. Opening another form keeps what was typed in the first, for this visit
("Continue reply"). Once creation succeeds, the draft clears and shows “Comment sent.”;
a failed subsequent refresh retries only reading the comments.

Solid does not provide verifiable authorship for an appended resource. As in Docs,
`dct:creator` is a claimed WebID, not authenticated provenance. The resource Write
check limits offered actions; it does not prove authorship or enforce ownership.
Anyone with inherited Write can modify or delete resources directly, including
another creator's comments. Servers enforce resource permissions, not this client
policy. This implementation does not add signatures.

Comments refresh when the window gains focus, via Refresh comments, and by themselves: with
somebody at the screen, the panel asks every five seconds whether the comments folder's listing
changed, and reads the comments again only if it did. What is being written stays as it is. Cutting
rectangular cell ranges remains outside the row/column mutation bridge.

## Data tools

`lib/data/adapter.ts` puts these on the engine as `engine.data`; what each works out is in plain
functions beside it, and `components/data-tools.tsx` holds the menus, dialogs and panels. Each is
one undo step, takes the same table as sorting does, and reaches other editors through the edit log.
View-only users get Column stats and Named ranges, which write nothing for them.

- **Checkbox and drop-down** (Insert) are data validation rules. Space ticks the selected boxes.
  A drop-down starts from the values in the column.
- **Remove duplicates** ignores capitals, as pivot tables do. It takes out whole rows, or only the table's part when other cells stand
  beside it, and refuses filtered or merged rows. **Trim whitespace** and **Split text to columns**
  leave formulas alone; a split asks before it replaces filled cells. A new column of a split becomes
  numbers by the same rules as an imported one.
- **Pivot tables** are one `PIVOTBY` formula on a new sheet, with the arguments of Excel's function
  (`lib/pivot`). There is no other record of them: the panel reads its settings back from the
  formula, and leaves one that it couldn't have written to the formula bar. Months are the first
  day of the month, quarters are text and years are numbers. A filter made by unticking keeps "all
  but these", so values added later count. Filters compare text with FIND, without case; those
  written with XMATCH until December 2026 are still read, and rewritten at the next change.
- **Named ranges** are the engine's defined names. Deleting one breaks the formulas that use it; the
  message's Undo puts both back.

A formula that fills several cells saves only its own cell. `forgetSpillResults` has the engine work
such formulas out again on opening, without a save, and `withSpills` fills the cells in for
downloads and charts. The list has no engine, so it asks the person to open such a workbook to
download it (`lacksFilled`). This check includes formulas that refer to named ranges.
Add any new function that can return multiple cells to `mayFill` in `lib/data/spills.ts`.

## Collaboration

Cell values, formulas and styles, and whole-row/column insertions, removals and moves
merge through a Yjs document. Each sheet has ordered `Y.Array<string>` row and column
IDs and a cell `Y.Map` keyed by `${rowId}|${colId}`. IDs are random and remain attached
to their cells through structural edits. Concurrent inserts use Yjs order; concurrent
writes to one cell converge to Yjs' deterministic winner. Formula references, including
range endpoints, absolute/mixed references and references to other workbook sheets, store
stable sheet/row/column IDs. They resolve to A1 against the merged structure; deleted targets
resolve to `#REF!`. String literals and function names remain unchanged. Style definitions
travel with their IDs so another editor can render them.

`@jeswr/y-solid` persists binary updates in an append-only `<workbook>/collab/` container
beside `workbook.json`, within the workbook's existing scope and inherited access policy.
The log hydrates before the grid mounts. An empty log is initialized from `workbook.json`
in one transaction; a create-only canonical seed lets racing first-openers share the same
IDs. Later loads use Yjs for cells and row/column structure. A viewer with an empty log,
or one refused (401/403) when listing the log, renders the snapshot and never seeds or
appends updates.

A writer that opens a log with 100 or more readable members besides the seed compacts it in
the background: it writes the doc's full state as one new member (at most 16 MiB), then deletes
the members it read, four at a time and stopping at the first refused DELETE. Live syncs wait
only for the merged member, not for the deletes, so a long log does not delay the first sync
after open. The canonical `seed` stays, members it could not read or decode are never
folded, a log with pending structs is left alone, and viewers never compact. Closing the
writer right after open waits for the compaction rather than skipping it, and the writer
records the merged member as already read, so its next sync does not download it. A client
that listed the log before a compaction and finds a member gone when reading re-reads the log
once, picking up the merged member that was written before any delete. Skips and refusals are
classified on y-solid's typed `SolidStoreError` and `CorruptUpdateError`, never on message
text.

Saves record only a pod-confirmed `collaboration.stateVector` (base64) and each sheet's row/column IDs in
`workbook.json`. The IDs locate snapshot coordinates when the vector is behind the log,
allowing chart sources and comment anchors to follow the missing structural edits.
CSV and JSON-LD projections continue to come from the merged engine snapshot.
The snapshot and other metadata retain their existing If-Match/412 conflict flow.
"Load their version" never loads the other snapshot into a grid bound to the log: it
remounts the grid, so the old collaboration flushes and a new one reads the whole log
before mounting on their snapshot. Their sheet list, charts and other snapshot-only state
replace yours; cells show the merged log, which already holds your sent cell edits
(Yjs has no per-client revert). Only a grid without a log loads the snapshot in place.

Remote changes run as `fromCollab` Univer mutations, through the same chart/comment
structural pipeline, without adding undo entries or echoing updates. Local collaborative
history uses `Y.UndoManager` tracking only the local command origin. Univer retains its
history controls, command order and structural metadata checkpoints; its coordinate-based
cell/row patches are replaced by references to each command's Yjs undo item. This keeps
undo attached to the original rows after remote insertions and prevents undo of a remotely
replaced edit from consuming an earlier command. Sheet-list and other snapshot operations
retain their native history. Chart and comment undo checkpoints also retain stable row/column
IDs and resolve them against the current merged structure. CSV import retains its existing replacement behavior. The whole
editor (header menus, ribbon, grid and side panels) carries `data-undo-scope="native"`, so the
suite shell's undo tray never takes Ctrl/Cmd+Z from it (sst-vl7p); portalled dialogs and menus
are outside that scope.

A log retires when `workbook.json` names another instance or is gone. Appends reuse a
positive currency check for two seconds. Before confirming an upload on this device,
Sheets checks the workbook again. A failed check leaves the edits unconfirmed.
Outstanding appends are also checked at teardown. Deletion
removes `workbook.json` first, so other tabs retire from its first request. A tab whose
appends raced a deletion (the server recreates the containers around a PUT) deletes those
appends and then any empty log, `collab/` and workbook containers; a container that still
holds anything else is left. A replaced workbook's log is never cleaned up this way. After a
restore publishes, the restoring tab deletes the superseded `collab/<oldId>/` log, best effort
(`WorkbookService.discardLog`, sst-kk7a): nothing reads it again, and it would otherwise keep
every earlier cell value readable by the sharing audience. It deletes only when
`workbook.json` names another instance; other open clients check currency before touching
their log, so they retire rather than fail. A failed delete leaves the log, as before. Who may
read the current log and version history is a separate, open decision (sst-v9xh).

A grid is bound to a collaboration built for the workbook's real access, never for a
UI-only lock. If Write arrives while a viewer's grid is mounted, the grid remounts, so the
writable open path (create-only seed, offline mirror) runs instead of unlocking a viewer's
collaboration that skipped both (sst-bp7e F6).

Scoped pod notifications, window focus, reconnection and a 30-second poll while visible
call `sync()`. View-only grids receive and render updates without writing the log or snapshot.
The existing shared-link credential and origin boundaries still apply.
Many servers send no notification to a browser, so an open workbook also glances at the log:
a `HEAD` of `workbook.json` and the log's listing, and a `sync()` only when either names something
new. It glances every 4 seconds, every 1.5 seconds for two minutes after someone else's edit, and
not at all once nobody has touched the screen for two minutes (`lib/attention.ts`).

When the workbook's storage advertises a `y-protocol-v1` relay, people with the
workbook open can see each other's selections. The header shows who is here.
The grid outlines their cells and gives screen readers each name and range.
Row and column ids keep a selection on the same cells after an insertion.
Names are self-reported and checked as plain text. They grant no access.

`components/sheet-presence.tsx` uses `src/lib/live` to discover services and open
a presence-only room for the exact edit log that the grid read. Only a name,
WebID, editing status and the selection's sheet and axis ids travel through it.
Opening a public link anonymously, viewing an offline copy or a snapshot without
a readable log, and viewing history all stay out. A refused log, sign-out or a
workbook replacement ends the room. **Without a relay no selections are sent
or shown, even between tabs.** The saved log continues to carry cell edits.
The browser test supplies an in-memory relay only in the demo fixture build.

Sheet add, rename, delete and reorder are outside collaboration in this slice, as are
merges, chart creation/editing, data validation, conditional formatting and comment-anchor
metadata edits. They retain the existing snapshot behavior and 412 conflict choices.
Chart sources and comment anchors still follow collaborative row/column changes; their
coordinates are saved with the guarded snapshot. Presence and cursors are out of scope:
pods provide no ephemeral channel.

Sorts share the reordered cells at their existing row/column IDs in one collaborative
undo step; undo and redo also reach other editors. Find and replace shares ordinary
cell mutations. Filter definitions and criteria remain in `workbook.json`, outside Yjs,
so each editor can choose hidden rows independently. A remote row/column insertion,
removal or move clears the affected sheet's local filter to avoid stale ranges and
criteria; editors can reapply it against the updated structure.

Charts (SHT-05) are app-owned SVGs, without Univer's Pro chart plugin. The editor and chart renderer are lazy chunks; the list page loads neither.
Insert chart uses the active selection, or the whole table around a single cell, suggests a title
from its headings and shows a sketch while the chart is edited. The chart editor supports column, bar, line, area,
column and line (the last series is the line, on the same axis), pie
and scatter charts, an A1 range on the original sheet (optionally sheet-qualified),
a title, legend, stacked columns, bars or areas, straight trend lines (least squares) on line and scatter
charts, and series from rows or columns. Axes have round numbers
and gridlines, and pointing at a part shows its value. Date cells are labels, except in a scatter
chart. Results that a formula writes beside its own cell are plotted too. Text edges are detected as headers;
blank/non-numeric cells are gaps, and numeric text is accepted. Pie uses positive values
from the first series; scatter pairs the first numeric series with each remaining series.
The editor asks for two or more numeric series for a column and line chart. It checks the
current cells again on save. If a saved chart has only one numeric series, that series still
appears as columns. A column with no numbers in it is left out of the series and the legend,
a chart of cells with no numbers is refused with the reason, and axis names are shortened or
skipped until they fit.
Series colours use the shared `--chart-1` through `--chart-5` theme tokens. Each SVG has
an accessible title and a series summary. Charts update after cell edits and formula
results, and the editor uses native labelled keyboard controls.
View-only workbooks still show charts, but disable insert and edit controls
and hide the chart editor. The engine also blocks chart changes, including source restoration
from undo history, after write access is lost.

`workbook.json` retains the existing engine snapshot and adds `charts: { version: 1,
entries: [...] }`. Zod validates the collection and each entry on save/load; invalid entries
(including unknown versions, duplicate IDs, and missing/out-of-bounds sources) are ignored
and reported as content-free console warnings. Legacy snapshots need no migration.
Saving retains unfamiliar chart kinds and settings, including nested positioning details.
The grid and chart list show the title and explain when this version cannot draw a chart.
Printing and Excel export leave those charts out. Their original data stays in the workbook
and its version history. A newer collection version is preserved as a whole. The editor
checks for changes made elsewhere before it accepts a draft.
Row/column mutations shift chart sources during forward edits, undo and redo, including charts
created after a command. Deletions record the current source and its revision before each replay,
including redo. Undo restores that range, and the chart's place if nobody has moved it since, only while the revision is unchanged; manual sheet or
range edits increment the revision, while presentation edits preserve it. An open chart editor
uses the live source on Apply unless its range field was changed. Fully deleted
sources stay saved with `range: null` and show “Data range deleted”. Source validity is
independent of the rendering budget: ranges above 10,000 cells remain saved and show
“Range too large to chart” until reduced.
Chart controls and the adapter also block chart changes while comments load.
Charts follow the existing guarded autosave and conflict flow. Excel downloads
include charts, and an uploaded Excel file's charts are kept when this app can draw them the same
way (`lib/xlsx/README.md`). Sheets checks the cells used for each series, name and
label after detecting headers. If, for example, a line stops a row before the columns,
the import lists that chart among those left out.


Version history (SHT-13) stores immutable copies of `workbook.json` under the workbook's
`versions/` container, with JSON sidecars for creation time, claimed author WebID and an
optional name. It inherits workbook sharing without adding RDF fields or child ACLs.
The preview outlines the cells that differ now (`lib/versions/compare.ts`) and lists them. Cells are
compared by position: after rows or columns move, the cells that moved count as changed.
Before every capture of an owned workbook (`lib/versions/access.ts`, pr564 F4), the app reads
the access documents of `workbook.json`, `versions/` and, when one of those inherits, the
workbook folder, and proves with `@jeswr/pod-access` (`readWac`/`readAcp`, `assertNotWider`)
that neither `versions/` nor the copies created in it reach anyone but the owner that the
workbook itself does not. A wider folder refuses with a message saying so; anything the check
cannot establish (no or several ACL links, a document outside the workbook folder, unreadable
or unrepresentable rules, ESS ACP modes, workbook ACP denials, an inheritance source above the
workbook folder) refuses as unverified. Automatic captures then skip, as for any other capture
failure; naming the current version and restoring (which captures first) show the message.
A refusal stands for automatic captures for two minutes per open workbook, so saves on a pod
where the check cannot be established do not repeat its requests each time; explicit captures
always check again.
The first accepted save after opening preserves the previous stored snapshot; later saves
capture at most once per 30 minutes. Failed saves retain their safety snapshot for retry.
Automatic capture failures allow the save to continue and retry capture on the next save;
baseline conflicts still stop the save. After a captured version is acknowledged and the
save has finished, cleanup runs in the background and conditionally deletes older automatic
versions, keeping the newest 50 or, when fewer, the newest that fit in 512 MiB. Sidecars claim a
snapshot's size; where the claims say that not all fit, a HEAD for each decides, and a claim counts
only when the server gives no size. The version the
same save just captured is never deleted, even when a skewed device clock dates it oldest.
Naming a version protects it from cleanup and keeps it out of the budget. The account's own
history lists the newest 5,000 sidecars by name (six reads at a time), so a named version
drops out only past that, and copies up to 64 MiB, so a workbook over 32 MiB still gets
versions and can be restored. The cap is lower than the largest workbook Sheets accepts on
purpose: Editors of a shared workbook can write under `versions/` and a sidecar's author is
only a claim, so snapshots this account authored cannot be told apart from others, and one
cap bounds both a capture's transient memory and each copy (review M6, security L5). A larger
workbook gets no versions. A capture decodes the body as it streams and validates the parsed
snapshot without serialising it again. Another pod's view-only history lists the newest 500
sidecars by name and reads snapshots up to 32 MiB (sst-sdmh). Interrupted uploads or cleanup may leave unlisted JSON
files; cleanup is best effort and never fails a published workbook save. Each cleanup also
removes up to twenty such orphans: a file named as a capture names its snapshot, with no
sidecar in the listing or on a second look, whose name and `Last-Modified` are both at least
seven days old, deleted only against its strong ETag. A pod that reports no `Last-Modified`
keeps them.

File > Version history opens a side panel (a dialog on phones) with independent read-only engine
previews, charts included. Changed cells are marked against the current sheet. View →
Show edit history reads earlier versions in batches for the selected address on the same
sheet. It shows entered formulas, distinguishes filled formulas from their results and
keeps the entered number when display rounding would obscure it. This history covers
saved versions at that address. Moving rows can change which data occupies it.
Viewers can browse and copy into a new spreadsheet. Editors can name current or earlier
versions, restore after confirmation, and delete a version (named ones are never cleaned
up) after confirmation: its sidecar first against the listed ETag, so a rename elsewhere
refuses the delete, then its snapshot against a fresh strong ETag. Restore flushes pending edits, captures the current
stored workbook even inside the automatic interval, and uses the normal ETag-guarded save
queue and conflict reload path, including comment anchors and charts. A failed restore safety
snapshot aborts the workbook write. Public shared history uses the same anonymous, redirect-refusing
transport as the shared workbook. Author metadata is a claim, not verified provenance.

Drive’s **Open with Sheets** creates a new workbook from a pod CSV through
`WorkbookService.createFromCsv`, the same reader used by Sheets’ CSV import.
The source file stays untouched; its filename without `.csv` supplies the title.
`/sheets/new?src=<address or ref>` makes a workbook from a CSV too. For an address outside the
account's own storage it shows the address and requests nothing until Create spreadsheet is pressed.
Drive bounds downloads to 50 MB and refuses redirects and URLs outside the active pod.
In Drive, a workbook container appears as one Spreadsheet using its metadata title
and opens in Sheets. Drive keeps recursive trash/delete, but hides folder rename/move
because those operations cannot safely preserve the workbook’s title and editor scope.

## Screen readers and the keyboard

Univer draws the cells on a canvas, so the grid says what is selected through one live region.
`lib/engine/speech.ts` holds the wording, `speaker.ts` reads the selection from the engine and
speaks once it has been still for 120 ms, and `keyboard.ts` handles the way in and out. The
region is assertive, so each move replaces the last; a polite one would read out every cell
passed. Someone else's edits are not spoken.

Tab moves between cells. Escape, when no cell is being edited, hands the next Tab or Shift+Tab to
the page: forward to the charts and sheet tabs, back to the name box and toolbar. The sheet's
canvas is the grid's one place in the Tab order, and the engine passes focus on from it to the
hidden element that takes the typing. The engine also takes focus back from its own buttons;
`keyboard.ts` stops that when they were reached by keyboard. Ctrl+Alt+Shift+C and
Ctrl+Alt+Shift+R read the heading of the active cell's column and row. `names.ts` names the
controls that Univer leaves without a name.

## Answers from Forms

“Open in Sheets” in Forms creates a separate spreadsheet from the page of answers on
screen. Sheets checks that the destination folder is private and uses a random workbook
address. The same check runs before making a copy from the editor, the list or version history.
It leaves access rules alone. If the check fails, the original and pending changes stay in place.

In any of your own editable spreadsheets, Data → Form answers lets you choose one of
your own forms that have an answers folder. The picker reads form titles without
setting up folders, reading answers or loading quiz keys on your pod.
Data → Refresh form answers opens its preview again. The local
file name under your Forms folder is the only link stored on the sheet. A sheet cannot
supply a host or a path. Opening a spreadsheet alone never requests answers.

The preview reads all pages, checks for a changing list and reports unreadable answers
and unavailable marks. A retry counts once across pages when its submission identifier,
sender and answers match. The newest copy supplies the time. The comparison keys stay
out of the spreadsheet. Review answers in Forms opens the source in a new browser tab
before you decide whether to add them. Anyone with access to the
spreadsheet can read the resulting cells. Text, including leading zeroes and formula-like
answers, stays text. Times are UTC, senders are unverified and files are names only.
Refresh compares the actual cells. Unchanged answers open the existing sheet. Changed
answers go in a new tab so that the previous sheet, notes and collaborators’ edits stay
intact. Earlier copies remain even after an answer is removed from Forms.

## Import, export and offline copies

CSV import (the editor's File → Import CSV, the sidebar's Import file and
`WorkbookService.createFromCsv`) reads comma, semicolon and tab separated text through
`lib/csv` (`readDelimited` in `lib/csv/import.ts`). The delimiter is sniffed from the whole
file; `.tsv`/`.tab` names and the TSV media type select tab. Files the strict reader refuses
(ragged rows, an ambiguous delimiter, bare CR line endings) fall back to the tolerant reader
with the delimiter used most in the first record, and are padded to a rectangle. When that
record has semicolons and every comma sits between two digits (`1,5;2,5`, a headerless export
with decimal commas), semicolon is the delimiter. Where most
values in a column are numbers they become number cells that look as they are written
(`4.50`, for example). Words such as N/A stay text. A value like `1,200` stays text unless the
column also contains clear thousands groups such as `1,200.50` or `1,200,000`. A column stays
text if it contains ambiguous numbers or numbers that would lose information. Examples include
leading zeroes, more than 15 digits, `1,5`, `£5`, `(5.00)`, or versions such as `1.9` and `1.10`. Dates written year
first become dates; `05/01/2026` stays text, as the file doesn't say which number is the month.
Columns of `true`/`false` or `TRUE`/`FALSE` become booleans. A heading above the values and
formula-looking fields stay text. Imports accept what Excel import accepts: 2,000,000 cells, 100,000 rows, 16,384 columns and
20 million characters (`DELIMITED_IMPORT_LIMITS`, from the xlsx `LIMITS` through
`CSV_IMPORT_LIMITS`), and report "This file is too large to import…" beyond that. The csv
library's own `CSV_LIMITS` (100,000 cells) still bound its other uses.
Files that aren't UTF-8 are read as UTF-16 or Windows-1252; a few bad bytes in a UTF-8 file cost
only those characters.
The canonical per-sheet CSV projections write a day whose format is `yyyy-mm-dd` that way, and other
dates as day numbers. Downloaded CSV files (File → Download
as CSV and the all-sheets .zip) prefix text cells that start with `=`, `+`, `-`, `@`, tab or
CR with `'`, so a spreadsheet application opening the file shows them as text instead of
running them; number and boolean cells are unchanged. Drive's Open with
Sheets passes no delimiter, so it sniffs.

File → Import Excel sheets (.xlsx) appends every worksheet of a file to the open workbook
as new sheets (`SheetEngine.importSheets`), with names made unique without regard to case
and shared-formula groups re-identified. Like CSV import it replaces canvas state and has
no undo step. Formulas in the imported sheets that name a sheet which had to be renamed are
rewritten to the new, quoted name (outside string literals), so they keep reading the
imported sheet rather than the open workbook's sheet of the old name. The merged workbook must
stay within the Excel import limits (200 sheets, 2,000,000 filled cells); otherwise nothing
is imported and the editor says which limit was reached, so "Download as Excel" always
writes a file that can be imported again. The file's names, conditional formatting, data
validation, filters and charts come with its sheets (`lib/xlsx/combine.ts`); a name that already
means something else here gets a number, in the new sheets' formulas too. As after Upload, a notice
lists what was left out.

File → Download all sheets as CSV (.zip) writes one CSV per sheet (`lib/csv/archive.ts`),
named after the sheet with characters and device names that file systems refuse replaced,
and de-duplicated without regard to case.

The workbook last opened or saved in this browser is kept in IndexedDB
(`lib/collaboration/offline-copy.ts`), one database per WebID and workbook URL, removed when
the workbook is deleted. Database names start with `suite-sheets-offline:`, so Settings →
Offline → "Clear saved copies" removes them; loading or clearing a copy also deletes any
database left under the earlier `suite.sheets.offline:` name. When an own workbook can't be read while the browser is offline, the
editor opens that copy view only, labelled "Offline copy" with the time it was stored, without
opening the collaboration log or comments, and shows edits still queued from an earlier visit.
It reloads from the pod when the connection returns, including when the connection returned
while the copy was being read. Shared workbooks are not stored. Signing out deletes these
copies, and the collaborative mirror (`suite.sheets.workbook:`) unless it holds edits that may
not have reached the pod: that one stays for the account and the sign-out notice counts it. For
other people's workbooks, sign-out also removes them from the list of those opened
(`forgetOthersWorkbooks`), except for one that holds edits never sent.
A stored pointer must name an instance of the same account and workbook before Sheets
will use it to retire or delete a copy. Automatic cleanup keeps workbooks with unfamiliar
stores, keys or a pending flag. It checks again after counting and waits for open copies
on this device to close before removing saved data. Signing out also stops workbooks
still opening. An interrupted open leaves recovered edits unconfirmed until an upload
succeeds, including edits that depend on changes yet to arrive.
