<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
<!-- AUTHORED-BY GPT-6.3 Astra -->

# Docs

## Writing together

Editors use the [shared live API](../../lib/live/README.md) with the document's
update log. Two tabs of one account on one browser can show each other's cursors
and selections. A browser message can prompt a read of the local copy. It never
supplies an edit. Across devices, immediate typing and cursors need a compatible
relay on the storage server, including a room address template for edits.
The server must check read access on delivery and edit access on each update. A cursor or a display
name proves nothing about who may edit.

A new document takes its title from the first line as you write. It stops
following that line when you finish it, choose a title or receive another
writer's change. If two people give it different titles, Docs asks which to
keep. Connecting the cursors leaves the selection and typing style in place.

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

## Finding and replacing words

Press Ctrl+F or Ctrl+H to search the document and then its footnotes. On a
Mac use Command+F. Selected words fill in the search. Enter goes to the next
match, Shift+Enter goes back and Escape returns to the text. The controls
stay in view. Match case and Whole words work together. Whole words uses
the browser's word boundaries where available, including across formatting.

In the Replace box, Enter changes one match. Replace all makes one change
to undo, including any footnotes. Linked item names and text awaiting review
are searchable and stay as written. In Suggesting mode, replacements become
suggestions in the body. Footnotes cannot record suggestions, so they stay
as written. If the text or notes change during a search, use Check matches
or move to a match to check the new results before replacing anything.

## Moving through a report

Open the outline from View or the button beside the menus on a phone.
Ctrl+Alt+O (Command+Option+O on a Mac) focuses its search. Type part of
a heading and press Enter to go to it. Up and Down move through results.
With the list focused, Right expands a section or moves to its first child
and Left folds a section or moves to its parent. The directions follow the
reading order. Home and End reach the first and last entries. Escape clears
a search, then returns to the document.

Folding only changes the list. Searching includes folded headings. In
Pages view the outline shows the page of each heading. Enter a page number
to go to the first line on that sheet. A page without body text keeps the
keyboard away from the old caret. The outline and the page indicator follow
the visible selection or search result and update as you scroll. Page
numbers follow the layout on this screen. None of these actions edits the file.

## Pages and footnotes

File > Page setup sets paper size, orientation, margins, header, footer and page
numbers. Custom margins accept the digits and decimal mark shown in the
dialog, as well as a decimal point or comma. A new document uses Letter or A4
according to the browser's region.
The first edit records the choice. Opening a saved document never adds paper
settings. Files without them retain their continuous view and print defaults.
On browsers that support wrapped CSS columns, the View menu switches between
separate sheets and continuous text. Phones start with continuous text. Each
width remembers its own choice on this device. Print layout and page numbering
depend on browser support for paged media.

Insert > Footnote or Ctrl+Alt+F creates a numbered reference. Add Shift to move
between a reference and its note. Escape returns to the reference that
opened the note, or another reference to the same note if that one has
been removed. Notes appear together after the text on screen and in browser prints. Word export uses one
native footnote per note and a cross-reference for each further sign. On
reimport the signs share a number and editing the note updates them all.
Markdown files import paired references and definitions as editable
notes. Links and pictures in a note can use link definitions elsewhere in
the same file. The import summary counts pictures kept as links in notes. The link
uses the picture description, which stays as text even when its address
cannot be used. If two definitions use one label, both and their references
stay in the text. The Markdown reader keeps both parts as text by default for callers
that only store the body. Paste into another document to keep the notes. Inside a note,
pasting keeps the reference numbers and words as text. References use
a single linked character that older editors understand.
Each note lives in its own Yjs fragment in the `footnotes` map. Deleting a sign
leaves its text available for undo. When another tab removes a reference
as you write, you can copy the last text you typed before closing the dialog.
Page settings use separate keys in the
`page` map. A tab that knows only the main text can still forward both maps.
The HTML snapshot includes the settings and linked notes for readers.

## Unfinished comments

Closing the comments panel keeps text and mentions in this open editor.
A reply stays with its conversation if someone resolves it. If it disappears,
the words remain available to copy. Cancel discards the draft.

For a document with an instance ID, Docs keeps just the words entered for
each comment, reply or edit in IndexedDB. Each tab keeps a separate copy for
the account, storage and document instance. Open Comments to review, copy or
discard those words after closing a tab. An old tab cannot discard a changed
draft. Names, recipients and selected passages are not stored with the text.
The suite warns before leaving when mentions or words are still only in memory.
Pending drafts count as unsent work at sign-out.

After a lost response, Docs checks the annotation's original address before
offering a retry. After a crash a draft may already have reached the server.
Check the conversation before posting again. Docs never sends recovered words
automatically.

## Leaving and coming back

Drive hands the chosen folder to Docs for that account and draft only. An
address someone sends you cannot choose a folder. The first save records the
exact address and document identity before publishing the snapshot, so a
lost reply and a change of title do not create two documents.
Even if the tab closes during the first save, reopening the folder while
online can finish the save and add a single entry. This needs a browser that
can list its IndexedDB databases. The draft can also be resumed from Docs.
The original account, storage and chosen folder have to match. A draft stays
with its original pod even when the same WebID uses more than one. Older
drafts retain their device keys and any address already reserved. A folder entry
points to the document and changes no permissions. In a shared folder a
message explains that the people who see the link may still need access.

After inserting a picture, press Tab to reach its description or carry on writing.
Enter saves a description and Escape goes back. For documents with a stable
identity Docs keeps new and replacement pictures in IndexedDB before sending them.
Connection failures retry automatically. If access is refused, use Try again
after getting access back. If someone changes the picture while its details
are open, you can copy your words before closing. A return to the list can resume an owned document's
upload. Reopen a shared document to resume its uploads. The account, storage,
document instance, picture address and edit access must still match. Pending
pictures count as unsent edits on sign-out. When the browser cannot keep a
local copy, stay on the page until the upload finishes.

Delete waits for the last save, checks the selected document's identity and
pauses editing during the move. Older files without a document ID need the
exact version listed. A replacement at the same address starts unselected.
Undo can be chosen while
the server is still moving files. The browser can ask before the tab closes.
If the move is interrupted, check Trash for the parts already moved.

## Comment compatibility

The editor schema now includes a `comment` mark. A writable editor adds it when
posting a new comment if the selected Yjs range still matches the captured text.
Loading existing threads only decorates the editor. Approximate quote matches
never change shared marks or saved selectors.

During a rolling deployment, older tabs without this mark in their schema can
stop rendering updates after another editor adds a comment. The bundled
y-tiptap 3.0.10 leaves the unknown content in Yjs. Reload the tab with the
updated bundle to resume editing.
