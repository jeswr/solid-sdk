<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->

# Docs

## Writing together

Editors use the [shared live API](../../lib/live/README.md) with the document's
update log. Two tabs of one account on one browser can show each other's cursors
and selections. A browser message can prompt a read of the local copy. It never
supplies an edit. Across devices, immediate typing and cursors need a compatible
relay on the storage server. The server checks room access. A cursor or a display
name proves nothing about who may edit.

After the first save, Docs saves after a two-second pause or within three seconds
of continuous typing, subject to connectivity. Editors follow the log and readers
follow the saved document. Where notifications are unavailable, Docs checks for
changes periodically. A visible, online editor also rechecks the document every
30 seconds, even with notifications. See `test/live-room.test.ts` for a timed
in-process relay and `e2e/docs/live.spec.ts` for two browser tabs.

On WAC storage with a comments folder, the owner can give a person the Commenter
role. This grants read access and lets them add comments. It gives them no write
access to the document or its update log. See the
[sharing rules](../drive/lib/sharing/README.md) for how existing grants are checked.

## Pages and footnotes

File > Page setup sets paper size, orientation, margins, header, footer and page
numbers. A new document uses Letter or A4 according to the browser's region.
The first edit records the choice. Opening a saved document never adds paper
settings. Files without them retain their continuous view and print defaults.
On browsers that support wrapped CSS columns, the View menu switches between
separate sheets and continuous text. Phones start with continuous text. Each
width remembers its own choice on this device. Print layout and page numbering
depend on browser support for paged media.

Insert > Footnote or Ctrl+Alt+F creates a numbered reference. Add Shift to move
between a reference and its note. Escape returns from the note. Notes appear
together after the text on screen and in browser prints. Word export uses native
footnotes. References use a single linked character that older editors understand.
Each note lives in its own Yjs fragment in the `footnotes` map. Deleting a sign
leaves its text available for undo. Page settings use separate keys in the
`page` map. A tab that knows only the main text can still forward both maps.
The HTML snapshot includes the settings and linked notes for readers.

Closing the comments panel keeps unfinished text and mentions in this open
editor. A reply stays with its conversation if someone resolves it. If it
disappears, the words remain available to copy. Cancel discards the draft.
The suite warns before leaving with unfinished comments. Drafts are held in
memory and cannot survive a browser crash. On a lost response, Docs checks
the annotation's original address before asking the writer to try again.

## Leaving and coming back

A new document started in a Drive folder remembers that folder with the draft.
If the tab closes before its first save, returning to Docs can finish saving
and filing it. A folder entry points to the document and changes no permissions.

After inserting a picture, press Tab to reach its description or carry on writing.
Enter saves a description and Escape goes back. Docs keeps the picture in
IndexedDB before sending it. A return to the list can resume an owned document's
upload. Reopen a shared document to resume its uploads. The account, storage,
document instance, picture address and edit access must still match. Pending
pictures count as unsent edits on sign-out. When the browser cannot keep a
local copy, stay on the page until the upload finishes.

## Comment compatibility

The editor schema now includes a `comment` mark. A writable editor adds it when
posting a new comment if the selected Yjs range still matches the captured text.
Loading existing threads only decorates the editor. Approximate quote matches
never change shared marks or saved selectors.

During a rolling deployment, older tabs without this mark in their schema can
stop rendering updates after another editor adds a comment. The bundled
y-tiptap 3.0.10 leaves the unknown content in Yjs. Reload the tab with the
updated bundle to resume editing.
