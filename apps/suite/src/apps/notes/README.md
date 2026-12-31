<!-- AUTHORED-BY GPT-6.3 Astra -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Opus 5.6 -->

Notes sharing (sst-imb.60, NOT-05 first slice) uses the shell share dialog from the
card's More note actions menu (Share) and the editor's Share note button. It supports WebID
viewers, editors and public links. This slice adds access control and view-only
reading. Realtime co-editing and the Yjs update log are out of scope; Notes retains
its single-writer model with conditional ETag saves and conflict recovery.

The note document gets its own WAC policy. Missing ACLs are created conditionally
only after verifying owner-only inherited access, including both `acl:default`
and legacy `acl:defaultForNew`, or on the isolated demo pod. Existing inherited
collaborators must be managed at their source. ACP discovery, mixed-policy RDF,
unsupported policy shapes and changed ACL endpoints refuse sharing changes.
These checks live in the small shell `VerifiedWacSharingAdapter`, also used by Sheets.

Images under the owner's `notes/media/` referenced by the note are listed in the
Share dialog. Saving sharing changes grants read-only access to only those listed
images; opening the dialog never grants anything. An image the owner uploads into a note that is
already shared is given to the same people, to look at only, once a save of the note contains it
(`state/share-pictures.ts`, `shareAddedPictures`). What is still to be done about an image is kept
on the device (`suite.notes.picture-access.v1:`), so a page that closes before the save, a refusal
or a lost connection forgets nothing: the next save, start or reconnection takes it up. An image
that leaves a note, and that no kept version shows, is closed to the people who had it from the
note (`closeDroppedPicture`), whether the owner took it out here or a list finds it gone. A note
keeps a version only every ten minutes, so the pod itself has no record of such an image. If the
owner puts it back, whoever has the note gets it back; if a co-writer does, it waits for Share
pictures. An image address that merely stands in the
text (pasted, or written by a collaborator) is never shared by itself, because anyone who may edit
the note could name another of the owner's images: it waits for Share pictures, and the dialog
counts those that some people can't see yet. If somebody is taken off the note while its new
image is being shared, the image is taken from them again. A failure says so, with Try again.
Images can appear in several notes. Grants are additive, but removing a collaborator,
lowering a role or restricting general access also narrows access to the listed images, and to
those only the note's earlier versions show. A person (or everyone with the link) who has the
same image from another of the owner's shared notes keeps it; when that note's access can't be
read, the image is left as it is and the dialog names it. So a collaborator who may edit two
shared notes can keep an image they already had by writing its address into the other one; after
the removal the dialog names the notes through which they still have it. While a note has readers,
adding someone or raising a role leaves out the images that some reader can't see yet.
These revocations save the note first and continue across image failures, reporting
images that could not be updated. An unreadable image policy never blocks opening
Share or revoking note access. It disables granting controls until all listed image
policies can be verified; additions, role upgrades and opening general access fail closed.
Other images, including Docs assets, are not granted access by Notes sharing.
`NoteSharingAdapter` is the shell's `DependentSharingAdapter` (`shell/share/dependent-adapter.ts`)
configured with the note as target and its `notes/media/` images as dependents.

Labels and reminders remain in the note's RDF. On a shared note, collaborators
can see and edit its labels and reminders. Pin, colour and place are each reader's own (see
Pins, colours and order).
All note fields use the note's original ETag in a single conditional write.

Opening Share still conditionally creates an owner-only ACL, even if the dialog is
cancelled. Archive, unarchive, Trash, restore and permanent deletion remove that ACL
with its ETag only after verifying owner-only grants and private inherited access;
shared or unknown access and failed conditional deletion still block the operation.

A move creates its destination first and checks both versions before removing the source.
If another device has moved or changed the source during the copy, only this move's
unchanged new copy can be rolled back. An edit to a missing note stays in the local
draft for review. The editor offers to save it as a new note.

Undo after Delete puts the note back before restoring its reminder and repeat schedule.
If the reminder write fails, Retry uses the restored version. In a group it resumes at
that note, leaving the ones already restored alone.

A new capture uses one create-only write after folder setup. On replay Notes looks for the
capture ID before writing and, if it created a file, checks again afterwards. If a move
freed the address during the write, Notes keeps the moved version, including later edits.
It retracts only its own unchanged replay after confirming the other version. Two existing
copies, a failed check or a change to the replay need review.

The Solid client can require an empty destination (`If-None-Match: *`) and an unchanged
source (`If-Match`) when deleting it. Each condition covers one address at a time.
There is no atomic move or condition on both URLs. Another device can still change a
different address after the last read, and a lost reply can leave two copies without
proof of which one to remove.
Keep both sets of words when reviewing such a conflict.

Batch archive/Trash actions, Keep import, empty Trash and automatic Trash expiry
check each note separately. Other notes continue, and refused notes are reported
individually with Share actions. An imported note that cannot be archived stays in
Notes, keeping its pin and colour at that address.

Shared links follow Sheets' origin boundary: a canonical note URL on another pod
on the current storage's origin opens through anonymous, redirect-refusing reads.
The view never acquires a writer or consumes another account's pending drafts.
Public notes work without credentials. A private foreign note (401 or 403) says so and,
for a Solid account, offers "Open with your account" (sst-imb.57.1). That click is the
consent: it names the note's address and grants the account that one note through pod-auth's
resource grants until sign-out, then reads it through the session with redirects refused. If the
pod's `WAC-Allow` lets that account write, the note opens in `components/shared-note-editor.tsx`:
ticks and edits go through the same draft registry and conditional, merging writer as an own
note. A note that is public to write but not granted asks for the account first; the write never goes out
anonymously. Switching accounts requires fresh consent. If the account is denied, Notes
revokes the grant and asks the reader to contact the owner. The consent names the owner's
`notes/media/` too, so the note's pictures load with the account; without that second grant
they load anonymously, as they do in a public note. An image that is refused is asked for again
for about ten seconds, because an owner's new image is shared a moment after its text. Cross-origin, auxiliary and ambiguous URLs
are refused with an explanation for foreign links. Owned notes use the existing
Notes scope rules, including extensionless note URLs.

An open shared note follows the other people in it (`state/use-live-note.ts`,
`lib/live-note.ts`): the owner's dialog, the editor of somebody else's note, and a note opened to
view only. It subscribes to the pod's change notices for that one note, through a fetch that
keeps to the note's own server, never reaches the reader's own storage for another person's
note, and carries a sign-in only where the account already may. While notices arrive the note
is looked at once a minute; otherwise every five seconds, and every two for a minute after a
change. A hidden window doesn't ask. A look is a `HEAD`: the note is read only when its version
or the right to write it changed. On a Community Solid Server the notices of a private note need
credentials at `/.notifications/`, which the web shell's credential boundary doesn't send there, so
private notes are looked at and notes with a public link are listened to.
What comes in is merged beside unsaved words and leaves the caret, the focus and the line under the
reader's hands in place. `components/note-news.tsx` says once that a change came in, politely
to screen readers, and by whom where the history names a new author. While a note is shared,
somebody typing without a pause saves every three seconds.

When two people change the same words, Keep mine keeps one's own there and every other change of
both; texts that can't be compared are replaced whole and the other stays in the history. Load latest
drops what isn't saved. When a note can't be changed or opened any more, words that wait for it
can be saved as a note of one's own (without the other pod's pictures) or discarded: in the
editor, on the page that says why the note doesn't open or is only to look at, and, once the
note refused them, in the list of what is kept on this device (`components/kept-words.tsx`). A note
of one's own that was deleted or moved elsewhere offers the same two choices.

An explicit `WAC-Allow` without Write opens an own-pod note as View only. A 403 on
autosave switches the mounted editor to View only and stops debounce, reconnect,
reopen and teardown saves. Local drafts remain durable and available through Copy
local changes and Download local changes. An explicit restored Write hint unlocks
the pending draft. Missing permission hints allow editing until storage responds.

Cards show Shared only when a readable own ACL confirms non-owner or public access.
Discovery never creates ACLs, never blocks the list, caps concurrent reads at four, asks only
about cards near the window unless a sharing filter needs them all,
and leaves missing, inherited, unsupported and unreadable policies unmarked.

Search at `/notes/search` combines text with type (`images`, `recordings`, `lists`, `reminders`,
`links`), colour, exact label and collaborator filters. The URL stores these as
`q`, `type`, `colour`, `label` and `shared`; `shared=any` includes every confirmed shared
note, including public links. Specific collaborator WebIDs come from the same read-only
discovery as the Shared indicator. Unknown sharing stays out of these filters.
Only when no note has the words are notes with similar ones shown, and the page says so
(`lib/model/query.ts`).
Archived notes are searchable; Trash is excluded. Images use the approved image projection,
lists require checklist items, and links match HTTP(S) destinations or plain text URLs.
Start with the entry tiles or use Add filters while searching. Each chip removes one field;
Clear all also clears the text query. Filter links support bookmarks and browser history.

Version history (NOT-13) is in the editor's More note actions menu. It uses the
same history panel as Docs and previews an independent read-only editor with the
Notes schema, link rules and image boundary. Trashed notes cannot open history;
view-only collaborators can browse but cannot restore.

A confirmed restore flushes pending drafts, then saves the selected title and body
through the normal conditional draft writer. It preserves labels and reminders.
The same PUT records a named “Before restore” revision, including edits made inside
the ten-minute automatic snapshot interval, unless the newest revision already holds the
replaced title and body (flipping between two versions adds no copies). Histories retain at
most twenty entries and at most 4 MiB of revision titles and bodies; the oldest entries go
first, and the newest revision is always kept.
Conflicts, permission failures and retries use the normal editor recovery controls;
restore intent survives draft recovery so a retried restore also preserves the
replaced content. New revision snapshots store titles. Older revisions that have no
title keep the current note title when restored.

Restore never sends mention notifications for chips that come back with an old revision: they
were not typed by the person restoring it. The restore draft records who the restored version
mentions, so a mention typed after the restore and saved in the same draft is still notified;
a restore draft without that record sends nothing. A revision title
over 200 characters is not restored; the current title is kept.

The editor's single More note actions menu holds Version history, Copy to Docs and Move to
Docs (trashed and view-only notes keep a menu with only Version history).

Copy and Move to Docs check the destination with `@jeswr/pod-access` before writing anything:
the Docs folder and the new document's assets folder must verify as owner-only. Every check
detects the access model and ACP dialect from each access document (`acpDialect: "detect"`;
anything undecided refuses), and an access document already set up for the new document must
be owner-only too (`checkPresetAccess`). A Docs that is not owner-only is still accepted in two
cases: the note and each of its embedded Notes images is proven public-readable, or (for a note
shared with specific people) everyone the Docs folder lets in already holds the same modes on
the note and on each embedded image (`checkAudienceWithin`, which reads both audiences
conservatively; groups match by IRI only). Otherwise the copy is refused with a message,
nothing written and no ACL changed. Source images are read through a 20 MB streaming cap. In
the demo pod, which has no storage description, the check cannot be established and the copy
is refused.

After the write, unless the note and its images are proven public, the new document and each
image the copy created are confirmed owner-only again at the ETag written
(`confirmPrivateWrite`), or else, for each such file, the file and its folder are confirmed to
let in nobody the note and its images do not (a read-time comparison, not bound to the ETag).
If that fails, the document is removed with its images and folders and the copy is refused; a
Move keeps the note. The document is removed only with If-Match on the strong ETag its own
write returned: a fresh HEAD could name someone else's later write, so without that ETag
nothing is deleted and the copy is reported as not removed. If the document cannot be removed,
the message says so and links to it.

A copy that fails or is abandoned removes what it reserved in Docs. So that a reload, a closed
tab or a lost response cannot orphan it, each unfinished copy keeps a record in this browser's
`localStorage` (`suite.notes.docs-reservations.*`: addresses and ETags only, no content); a
later Notes session removes the leftovers of records over a day old with the same conditional
clean-up. A record is kept while the pod answers 401, 403 or 5xx (or not at all), and dropped
once the document turns out to be published. A folder at the address of an existing document
is never removed.

Clean up unused images covers pictures, drawings and voice recordings. Its preview says
how many recordings would be removed and warns that deletion is permanent. Only files with
an extension and media type that match a Notes upload are eligible. Notes checks both again
before deleting the file. Links in notes and their earlier versions protect files too.
It reads every file of the pod that could name an image, wherever it is:
notes and documents that Drive moved to another folder, earlier versions, update logs and the
Drive trash. It offers an image only when nothing it read names it, by address or by file name.
Anything that cannot be listed, read or bounded stops the scan with a message that names it; the
bounds are 20,000 files, 8 MiB per file and 256 MiB in all. A file served as a picture (not SVG),
video or sound cannot name an image, so it is skipped without counting (up to 100,000 of them).
A missing `notes/` folder next to existing media is a fault. A malformed `img src` protects an
image it names instead of blocking.

An image is also kept when an unsaved draft in any tab, the capture queue or the in-memory drafts
name it, when it has no usable Last-Modified, and when it changed in the last 30 days
(`IMAGE_GRACE_DAYS`): a draft on another device cannot be read from here, and the dialog asks to
open Notes there first. Drafts, age and the whole search are repeated before the delete, and each
delete is conditional; an image whose HEAD response carries no strong ETag is kept and counted.
While the shell outbox (signed-in accounts) holds a waiting write or create in the pod whose
body may be text, the scan is refused and the delete step keeps every remaining image.
Not covered: a draft that another device has kept unsaved for more than 30 days.

Notes also checks unfinished uploads on returning online or opening Notes. A successful
create-only upload leaves a receipt on this device until the note is saved. This includes
a picture or recording that finished uploading after Discard. The receipt keeps the
original size and strong ETag. If the reply lacks a strong ETag, it keeps a SHA-256
checksum of the uploaded bytes instead.

After 30 days an unclaimed upload goes through the same checks for references, age
and type. Its size and version must still match. With only a checksum, Notes needs a
strong ETag now and downloads that exact version to check the bytes before the final
search for links. The delete requires the same ETag. Notes never makes a receipt from
an address in a draft or an existing file found during retry. Signing out of the last
account for a WebID clears its receipts.
If the original upload reply was lost or this device couldn't keep a receipt, use
Clean up unused images.

## List, capture and checklists

Cards are packed by script (`lib/ui/masonry.ts`): each goes to the column that ends highest, so
document order, Tab order and what the eye reads agree. Without a measured width they fall back
to the CSS grid. The main list can be rearranged by dragging with a mouse, or by touch after
pressing and holding a card, with Shift+J and Shift+K, or with Move earlier and Move later in a
card's menu. Notes without a place, such as new ones, come first. A mouse shows the select tick on hover, and the card's actions, which hang
over its lower edge so that a card is only as tall as what it says. On touch, press and hold selects, and
moving the finger on without lifting it moves the card instead;
More list options, Select notes does the same without a gesture. On a phone the actions for selected
notes sit at the bottom, and the heading keeps its height, so the card under the finger stays put.

Without a title, the first line typed becomes the title and is not repeated in the text. A line
that starts a list, or is too long for a title, stays in the text and the note has no title.
When an explicit title exceeds the document limit of 200 UTF-16 units, a new note keeps
it in full above the body with a shorter heading. In an open note the person can choose
to do the same or shorten the title themselves.

Pasting several lines into the closed box opens the full editor for the paste. When
checkboxes and prose alternate, each group stays in its original place.

The capture box continues `- `, `1. ` and `[ ] ` lists on Enter and saves the first two as lists.
Checklists there and in the editor share one model of rows with levels (`lib/ui/task-tree.ts`):
drag the handle, or use Alt+Shift+Up and Down to move and Ctrl or Cmd with `]` and `[` to change
the level. Tab nests an item only when someone who has clicked or typed in the text presses it at
the item's start; anywhere else it goes on to the next control, so the text is never a trap
(`tabKey` in `editor/checklist.ts`). The capture box uploads pictures as they are added.
Without a connection it keeps them on the device with the draft and sends them with the
note later. Clean up unused images finds abandoned uploads after the 30-day grace period.

In the editor, ticked items fold into a count below their checklist, those just ticked after
three seconds without a tick, touch or key. Moves pass folded items, and
Backspace or Delete next to one shows it before it can join text into it. Whether they show is a
preference (`showTicked`); the note itself does not change. An item with an open item nested in
it never folds.

A save, move or new note updates the lists from its own answer (`commit` in
`state/notes-context.tsx`). Change notices from storage still cause a full read, at most once a
second.

A search marks the words it found on each card and shows the text around the first one when that is
further down than a card reaches; a matching list item moves up (`lib/organise/matches.ts`).
Search includes the descriptions of pictures and drawings and the names of recordings
that the note can show. The matching picture becomes the card's cover while searching.
If the words are only on a file, opening the result goes to that picture or recording.
Search reads no file bytes and leaves file names and addresses out of the index.

Ctrl or Cmd+F, or Find in note in the More menu, searches the open note with the find bar of
Docs. A ticked item that holds a match is shown while the match is selected.

## Drawings

Draw in the capture bar and in the note toolbar opens a sheet of paper (`components/drawing/`) with a
pen, a marker and an eraser that takes out whole strokes. A drawing is saved as a PNG through the same
path as any picture, so sharing, clean-up, waiting without a connection, Copy to Docs and export treat it
as one. Its strokes are in a text chunk of that PNG (`lib/drawing/png.ts`), which is how a press on it
opens it again. Only the strokes that are on the paper when it is saved are in the file, not those that
were undone, erased or cleared. Anyone who can open the picture can read them. They come out of a file
that somebody else may have written, so `parseDrawing` takes nothing but numbers, a colour and a tool
within fixed limits; a PNG without valid strokes stays a picture.

When a drawing changes, a new file takes the old one's place in the note. People with access to
the picture get the new file and lose access to the old one. A new note can wait on the device
with its drawing. In an open note, the drawing stays on screen if the upload fails. **Save drawing
as a file** downloads the editable PNG. Add that file as an image to open its strokes again.
The description belongs to the note. Closing the drawing or the page asks before losing changes.

The paper is white in both themes. On a smaller screen it is shown smaller, never cut off. Once a pen was
used, fingers and a resting hand don't draw until Draw with fingers is pressed. The pen strokes are
Whiteboard's (`inkPath` of `@jeswr/excalidraw-scene`).

## Voice notes

Record asks for a microphone only when pressed. It is available in browsers with a supported
recording format, outside the native app. The recorder in `src/lib/voice/recorder.ts` is shared
with Chat. Only one microphone session can be open at a time. Recording pauses when the tab is
hidden and stops after 15 minutes or at the size limit. Stop opens a private preview. In a new
note, closing the box keeps the recording with the text. In an open note, Close stops the
microphone and waits for Add to note or Discard. A failed save keeps the preview and offers
a file download. **Keep as a new note** uses the same title and identifier on each retry, even
if the original note changes. A new note can wait offline with its recording in the account's
picture store. Back saves a recording's new name. Escape cancels the rename. If another
person renamed it too, Notes asks which name to keep. Undo can restore a removed recording
even after Close, using the latest draft or saved note.

A recording is a new WebM, M4A or Ogg file in the owner's `notes/media/` folder. In the saved
HTML it uses the existing image node, with the name and length in its description. Older editors
can keep it during an edit and save. The compatibility tests in `test/notes-recordings.test.ts`
use the unchanged schema in `editor/extensions.ts` and read the file back after saving.
`editor/recordings.ts` adds the player to that schema. Play reads the file through the account,
checks its type and size and gives the browser a temporary local address.

Sharing, revocation, history and unused-file checks follow the same rules as pictures. The
Recordings search filter finds notes with audio. Searching by a recording's name shows that
name on the card and opens the note at the player, without loading the sound. Templates leave
recordings out. Copy to Docs preserves their names and lengths in the text and leaves the
files with Notes. Moving to Docs puts the original note in Trash for 30 days. Unused audio
files from saved notes stay in Notes until the owner removes them in Clean up unused images.

## Two devices, long lists and long notes

Some servers (the Community Solid Server is one) answer a write without an ETag. The note is then
read once more for its version (`versioned` in `lib/model/store.ts`); if that read fails, the next
save compares with what is stored before it writes.

A save that meets a newer version (412) merges by blocks and by checklist items against the
version the edit began from (`lib/merge.ts`): ticks, new items, removals and moves made on both
sides are kept. Only words changed on both sides, or two different reminders, ask for a review.

The last version of each note and its listing are kept in IndexedDB (`lib/offline/copies.ts`).
Reopening lists the container once and reads only the notes whose listing changed, eight at a
time; the copies are removed at sign-out. The board draws sixty cards and adds sixty as its end
comes near. Keyboard moves and Select all reach the rest. While a note is open, its list
keeps the same filters and loaded cards. Back and Close restore the scroll position and focus
the original card if it still exists. Switching folders starts in the new folder instead.

A tick on a card goes through the draft registry, so quick ticks become one save and survive a
reload or a lost connection. A failed draft is tried again after 4 seconds, then at longer
intervals up to a minute. Closing a note does not wait for its save: the card says when a change
is not in the pod yet. Drafts are written to storage at every change; a draft with more than
200,000 characters of text and history is written at most every 600 ms, and always before the page
is hidden or left (`state/draft-registry.ts`).

The box for a new note keeps the draft and its identifier on this device until storage answers.
Each account uses its own draft in a tab. A reload checks the owner before reusing the tab's
saved draft, so switching accounts leaves the other person's words and files intact.
If device storage is full or blocked, the latest draft stays in memory for that account
and storage while the tab is open. A recording that finishes uploading after navigation
goes back only to that draft. Notes warns before leaving the page. A reload or
closing the tab can still lose changes that only lived in memory.
After an interrupted save, Notes looks for that identifier in active notes, Archive and Trash.
Only older drafts without an identifier can match by words, labels and files outside Trash
(`noteOfDraft` in `lib/offline/capture-drafts.ts`). A match
clears the draft only if the person has made no further edits and no check for a
second copy failed. Otherwise the box stays open
with the draft and explains that the note may already have been saved.

## Pins, colours and order

These are how one person sees their notes, so they are not in the notes: a person a note is shared
with never sees them. They are in the person's own pod, in one document beside the suite's other
settings, `settings/suite/notes.ttl` (`lib/prefs/file.ts` describes it: `schema:ListItem` entries
with `schema:item`, `schema:color`, `schema:position` and `dct:modified`, and a `schema:ItemList`
of the pinned ones). Nothing is written unless `settings/suite/` is proven to be the owner's alone;
if it isn't, the changes stay on this device. Earlier versions of Notes ignore the document.

This device's copy (`suite.notes.prefs.*` in browser storage) is what is shown, so a pin is instant
and opening waits for nothing. `state/prefs-sync.ts` reads the document once when Notes opens,
again when the pod changes or the window gets the focus, and writes a second after a change, or at
once when the page is hidden or left. Changes not sent yet are recorded per note
(`suite.notes.prefs.<WebID>:unsent:<storage>`), survive sign-out, and go out when the pod answers.
Two devices are merged note by note, and for one note thing by thing: of two changes to the same
thing the later one stays (`lib/prefs/changes.ts`). Places are order keys, so moving one card
changes one entry. Moving a card leaves the places of notes this device doesn't show, such as older
ones while offline, as they are; a place goes when Notes deletes its note for good.

The first time a device opens this version, what it kept moves to the pod; where the pod already
says something about the same note, that stands. A document that was deleted is written again from
the device. One that can't be read, or whose version the server doesn't tell, is never replaced.
Unknown content in it is kept. Above 60 KB (some 250 notes with a place) a browser won't finish a
write for a page that has closed, so such a change may wait for the next visit.

Grid or list, and whether ticked items show, stay on each device, as they depend on its screen.

## On a phone, and quick lists

On a phone, Add image in the capture bar or the note toolbar opens the device's picture
picker. Photos or Drive opens the Suite picker. The row with Close stays above
the keyboard while writing a new note.

On a touch screen, Take a photo in the capture bar and in the note toolbar opens the camera
through a file input, so Notes asks for no permission of its own. A photo added to a new note while
offline is kept on the device and sent with the note (`lib/offline/README.md`); a photo for an
open note needs a connection.

Typing two letters or more in a list item offers up to three items from the person's own other
lists (`lib/ui/suggest-items.ts`). They are worked out on the device from the notes already read. Hide puts
them away, and so does Escape while writing a new list. They are left out of the tab order and of what a screen reader announces.

A search result opens at the first word that was found, marked until something is typed
(`state/found-word.ts`).

An account can change storage and keep its WebID: notes, drafts and changes waiting for the other
storage are never sent to this one, and are listed under "Kept for another storage".

## Links between notes, and notes shared with you

The Suite chip (`@`) links a note. An open note lists the notes that link to it, and a link to a
note that has since been archived or put in Trash opens it where it is now (`lib/links.ts`). The card
of a link whose item is gone from the pod says "Deleted, or not shared with you" and offers to take
the link out, which leaves its name as words; an archived note is not gone. A refusal says "Private or
unavailable".
Notes other people shared that were opened with an account are listed under Shared with me from
an address list on this device (`lib/opened-notes.ts`), which is removed at sign-out.
