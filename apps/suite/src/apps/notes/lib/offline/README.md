<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY GPT-6.3 Astra -->

# Notes offline

Notes is offline-first (spec 07 "Capability behaviour"). Both parts keep data in
`localStorage`, namespaced by the full WebID; `state/offline.ts` wires them into the
Notes provider.

## Device copy (`snapshot.ts`)

Settings > Offline ("Keep my recent items available offline") decides whether there is a
device copy at all. When it is off, no copy is written or read and the account's copy is
removed; until the account's settings have loaded nothing new is written.

After every load in which all three folders (notes, archive, Trash) were read, the
500 most recent notes (by modified, then created date) are written to
`suite.notes.offline.v1\0<webId>\0<pod>`, without revision history and bounded to
2,000,000 characters of JSON: older notes are dropped first. A full or unavailable
storage removes the old copy instead of leaving it stale. The copy also records how many notes
there were. When it holds fewer, the older ones come from the database of notes read before
(`copies.ts`), and the status line says how many notes this device has no copy of.

A folder that fails to load shows the device copy only when the pod gave no answer.
The store wraps its fetch so that the `TypeError` fetch rejects with becomes a
`PodUnreachableError`; `isNetworkFailure` accepts only that error, bare or as the cause
of an `RdfFetchError` with no status or code. The connection state is not consulted, so
HTTP, permission, session, abort and parse failures keep the error state even while
reconnecting, and a `TypeError` from a bug is never taken for a lost answer. Notes in a
stored copy outside the account's pod are ignored. A status line says when the copy was
saved, and Notes reloads the folders on reconnect. While the device is online and Notes still
shows the copy, it reads the folders again at once, then after 1, 2, 4 seconds and so on up to a
minute, until the pod answers. Version history needs a connection.

The shell removes an account's copies when the last account with that WebID signs out
(`src/lib/session/device-storage.ts`). Notes also drops copies of accounts that are no longer
signed in when it opens, once the account list has loaded.

## Notes created offline (`capture-queue.ts`)

`create` (quick capture, Make a copy) first tries the pod. When the pod can't be
reached, the note is kept under one key per note
(`suite.notes.capture-queue.v1\0<webId>\0<id>`), so tabs never overwrite each
other, and appears as a disabled "Saved on this device" card. When storage is full the
account's device copy is removed and the capture tried once more (the copy can be read
again from the pod; the capture can't). Storage failure after that throws, so the
capture bar keeps its text.

Queued notes are created oldest first on reconnect, after every load in which the pod
answered, when the person presses Try again (offered for waiting and failed notes), and,
when a create got no answer although the device is online, again after 2 s, backing off
to one minute. One tab sends at a time (`navigator.locks`, where available).
`NotesStore.createOnce` names the note `<slug>-<first 12 hex of the id>.ttl`, records the
capture id as the note's `dct:identifier` (the document's instance id, kept across edits
and moves) and writes it with `If-None-Match: *`. When that name, or a suffixed name
after it, holds the note with this identity (an earlier attempt whose answer was lost,
or another tab), that note is adopted even if it was edited since; any other resource
moves on to the next suffix. After 20 names (`MAX_CAPTURE_NAMES`) it gives up with an
error that is not a network failure, so the note is marked failed instead of retried for ever. A note already in the pod is shown once, even before its
queue entry is removed. A newly generated ID needs no folder reads before this conditional
write. A known name, a refused create because the name is taken, or a replay goes through
the identity check in active notes, Archive and Trash. The first-attempt flag is never kept
in a draft or queued note. After writing a replay Notes searches once more, including
names with repeated number or UUID suffixes. A new link at an old name cannot be
overwritten. A duplicate made by that replay can be removed only after the other note
is confirmed and with `If-Match` on the replay's exact version. A move of the replay
itself can have the same creation time, so when both addresses still exist the two
copies are left for review. If storage accepted the write but the check or rollback
failed, the draft waits for review too. A partial list cannot clear it and leaving the
page does not send it again. An older draft that has no room to record its identity
stays on this device until the capture box can offer it.

An unreachable pod (only fetch's own rejection counts) stops the drain and leaves every
note waiting, however long the outage lasts; the drain is tried again with a backoff, on
reconnect and after every load that reached the pod. Any other failure
marks the note, which then waits for Try again or Discard (with Undo) in the status line.
Discard is disabled while notes are being sent, and the drain re-checks each entry
before sending it, so a discarded note is never created. Discard also takes the per-WebID
drain lock (`ifAvailable`): while another tab is sending, it is refused with a message
instead of racing that tab's create. Image clean-up treats queued
notes as drafts.

### Which storage a note is for

An account keeps its WebID when the person picks another storage at sign-in. Each queued note
and unsent capture therefore records the storage it was written for (`podRoot`); a queued change
and a draft of a note carry it in the note's address. Only what belongs to the storage in use is
sent. The rest stays on the device and is listed under "Kept for another storage" (`components/waiting-elsewhere.tsx`), and is
sent when that storage is open again. **Save here** makes a note or draft a new note in the storage in use;
**Discard** asks first. A move or label change of a note that is elsewhere can only be discarded.
Notes queued by a release that did not record the storage are never sent on their own: they are
listed the same way, and the person says once where they go. A picture that had already been
uploaded to the other storage stays there.

### Pictures (`pictures.ts`)

A picture added while the pod can't be reached is kept in IndexedDB, in a database per WebID, and
the draft or queued note holds its id. When the note is sent, each picture is uploaded first and
its address recorded before the next one, so a send that stops half-way uploads none of them
twice. A picture that can no longer be read from the device is left out and the person is told.
Adding a picture to an open note still needs a connection.

Pictures and recordings keep their file IDs through retries, including from the device queue.
If a previous attempt left a file there, Notes checks its bytes before using it. Discarding a
draft removes its local files unless another draft or queued note needs them. For uploads
that storage accepted before or after Discard, `suite.notes.uploads.v1:` holds the account,
storage, file name, version (or a checksum), size and time. It holds no content. See the 30-day checks in
the Notes README. Even a local id without an address protects its file during clean-up.

A server that cuts off a picture it finds too large looks like one that can't be reached. When a
note's picture gets no answer, a small request says which it is: if the pod answers that, the
other waiting notes are sent, and after five such tries the note is marked and waits for Try again
or Discard.

### At sign-out

Queued notes are kept for their account only: they are stored under the WebID and no
other account lists or sends them, and they are added when that account signs in again.
They are never kept silently: when the last account with that WebID signs out (or is
forgotten because its session could not be restored), the shell says how many notes made
or changed offline are still waiting on this device, in a notice that stays until closed
and offers Discard, which deletes them and their pictures. The count covers every storage of the
WebID. The pictures stay while a note that needs them waits. When an account with one of those WebIDs signs in
again, the notice is taken back (its notes will now be sent, so Discard must not delete
them), and any other account's waiting notes get a notice of their own. This matches the shell's rule that signing out never
discards unsent changes on its own, while leaving the choice to the person on a shared
device.

## Changes made offline (`change-queue.ts`)

Offline, the selection toolbar keeps archive, unarchive, Move to trash, Restore and label
changes on this device instead of disabling them (`state/offline-changes.ts`); pin and colour
have their own record of what the pod is still to be given (`state/prefs-sync.ts`), and Delete forever still needs a connection. A card's Archive,
Unarchive, Move to trash, Restore and label picker do the same, and so do the note editor's
Archive, Unarchive, Move to trash and Restore: the open draft is already kept on the device,
the move is queued on the version the draft was written over and the editor closes. On
reconnect the draft is saved first and the move follows it (below). Each note gets
one entry (`suite.notes.change-queue.v1\0<webId>\0<id>`) holding the version (ETag) the person
saw and the changes in the order they were made. Notes shows such notes at once as they will
be (moved, relabelled) with a "Change waiting" chip; a note whose version differs from the
entry's is shown as the pod has it.

A save this device makes of a note (an edit sent on reconnect, say) moves its waiting
changes onto the version it wrote (`NotesStore` `saved` callback, `rebaseNoteChanges`), so the
person's own edit never counts as a change made elsewhere; the drain re-reads an entry whose
version differs before giving up on it. A save over a version this device did not see (after
"keep mine" in conflict review) is not followed.

When the device is online and the latest load reached the pod, the entries are made oldest
first (one tab at a time). Each note is read first: if it was changed, moved or deleted since,
or a move is refused because the note is shared, its changes are dropped and a notice that
stays until closed names the notes. Changes go through the normal write paths (moves flush
an open draft and carry pins and colours along; label changes merge with the labels in the
pod). An unreachable pod stops the drain; within a note, the entry is rewritten after each
change, so a later try continues from there. Before each change and after it, the drain
re-reads the entry and keeps what is stored, so a change queued meanwhile (in this tab or
another) is made after it, and a change it cancels (an archive undone while a label change
is made) is not made. A change in flight is marked as sent and stays first whatever is
queued behind it. A sent label change whose answer was lost counts as made only when the
note reads exactly as that change leaves it: title, body, format, labels, place, trash date,
reminder and history (apart from a snapshot of the current content, which the save itself
may add, and the oldest entries, only when that snapshot takes the history past its count or
byte budget). A change made on a card that still shows the version the drain started from
joins the entry being made (the entry remembers that version as `base`), instead of starting
an entry that would read as changed elsewhere. When the pod gives no new version after a
change, the rest is rewritten on the last version recorded, so the change made never waits
again; if a change queued meanwhile replaced or cancelled one already made before that could
be recorded, the entry is marked failed instead of guessing what is left. Other failures mark the entry, which the status
line lists with Discard (Undo) and Try again. At sign-out the shell's notice counts notes
made offline and notes with waiting changes apart ("1 note you made offline and changes to 2
notes"), alongside queued Contacts changes, and its Discard removes them all.
