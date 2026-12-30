<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

Drive offers **Open with Sheets** for CSV filenames and `text/csv` files in the item
menu and preview. It creates a separate workbook through Sheets’ CSV importer,
using the filename without `.csv` as its title, and leaves the source untouched.
Downloads stay within the active pod, refuse redirects and stop at 50 MB. Offline,
read and Sheets folder Write failures use the same menu hints and toast pattern as Docs.

A direct child of the pod’s `sheets/` root with readable Sheets metadata, at least
one sheet and an existing `workbook.json` appears as one **Spreadsheet**, with its
metadata title and table icon. It opens in Sheets. A similarly named ordinary
folder stays a folder. Trash and deletion use Drive’s recursive container operations.
Rename and move are hidden (including keyboard and drag actions): renaming a folder
would leave the metadata title unchanged, and moving it can leave the editor’s scope.
Use Sheets to rename the workbook title.
Restore retains the trash copy if its original workbook slug is occupied, avoiding
broken absolute RDF links or changes to the occupying workbook.

Drive's Trash folder is private. Anything placed inside a trashed item's folder goes with it when the item is deleted for ever.
Restore trusts older copies with no recorded copy version. If a recorded copy version differs, both parts of the document stay in Trash.
If two tabs finish the same move to Trash, or the storage reply is lost,
Drive checks the saved record again. You can see and restore the item straight
away when only the expected status has changed. A different transfer or
a removed entry stays out of that listing.

Documents, notes, spreadsheets, presentations, albums and photos in other people's pods open in
their own apps
(`components/foreign-document.tsx`). Drive's page for the item recognises the address each app
gives its documents, checks that the app may open it (`mayOpenAddress`, `opensInSheets`) and reads
the title without the account. A private one goes on unread, because its app asks before the
account is used. It is then listed under "Shared with you" in Slides, or "Opened from other
people" in Sheets, but not in Drive's Shared with me. Anything else at such an address stays in
Drive, or comes back from Slides through **Open in Drive** (`?as=file`). To hand over another
kind of document, describe it there as a `ForeignKind`.

In a folder, **New > Document** gives Docs a short-lived choice of destination
for one account, storage and draft. Only the draft ID appears in the address.
Docs keeps the destination with the draft before typing starts. Opening the
folder while online can finish filing an interrupted save. A shortcut does
not change access to its target. In a shared folder people can see the link,
including its file name. The person creating it can use Share to grant access.
