<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
<!-- AUTHORED-BY GPT-6.3 Astra -->

# Contacts hooks

`ContactsProvider` belongs below `PodSessionProvider`; the Contacts layout already supplies both.

- `useAddressBook()` exposes `status`, `book`, `bookUrl`, `data`, `saving`, `retry()` and `discardQueued()`.
  A ready state with `book === null` is first use: an ordinary empty list, whose first change makes
  the address book at `bookUrl` (below). Unreadable documents are errors. Once contacts
  have loaded, a refresh that fails keeps them and sets `refreshError`; `unfinished` names the
  journaled changes that are still to be completed. `ContactNotices` shows both.
- `useContacts()` adds projected `contacts`, alphabetical `sections` and `labels(contactId)`.
- `useContact(ref)` adds the person's `contact` snapshot. Invalid or missing references yield no contact.
- `useGroups()` returns group snapshots. Group IDs and contact IDs include `#this`.
- `useContactMutations()` returns the controller. `create(data)` resolves to the new contact ID;
  `update(id, patch)` preserves omitted fields and clears optional fields explicitly set to
  `undefined`. With the values an editor opened with, `update(id, patch, base)` rejects with
  `EditConflictError` (`fields`, `current`) when a field in the patch has since changed elsewhere,
  and writes nothing. A number or email and its labels count as one field, as do the two
  forms of a birthday. A choice covers only the versions shown. After a failed contact
  precondition, the editor reads the current document and checks again, up to three write
  attempts. `createMany(contacts, { onProgress })` adds several as one change with one
  reload, and resolves with the IDs `created` and what `failed` (`index`, `reason`). It writes
  batches of 1, 1, 2, 4 … 64 (`import-batch.ts`): one journaled "import" record, the documents eight
  at a time, then one write of the people index. A later load finishes a batch that was cut short;
  one whose index write is refused for good is undone. `photos` (by place) are stored first, in
  `contacts/photos/`, and `withoutPhoto` says whose wasn't. `delete(id)` moves the contact to the trash (below) and returns a serialized
  `DeleteToken` captured inside the write queue, after earlier edits settle. `undo(token)`
  restores it from the trash (or, for a token journaled before trash existed, re-creates that
  confirmed RDF and its memberships). `restore(snapshot, labelIds)` re-creates its original
  document and surviving memberships.
- Photos: `savePhoto(blob)` stores a picture in the address book's `photos/` folder and resolves
  with the address for a contact's `photo`; `discardPhoto(url)` deletes one that no contact was
  saved with. A photo that an edit replaces, or whose contact is deleted for good, is deleted once
  a full read shows that no contact and nothing in Trash uses it. A merge deletes no photo.
  `useStoredPhoto(url)` (`use-photo.tsx`, `photos.ts`) gives an `<img>` address for a photo in the
  person's own storage: read when first shown, four at a time, and kept for the visit. A photo on
  another host is never read by itself; the card asks first.
- Trash: `data.trash` lists trashed contacts newest first (`data.trashIncomplete` when some could
  not be read). `restoreTrash(url)`, `purge(urls)` (delete for ever) and `emptyTrash()`.
- Labels use `createLabel(name)`, `renameLabel(id, name)`, `deleteLabel(id)` and
  `setLabel(contactId, labelId, add)`; `createLabel` resolves with the new label's ID. `migrate()` returns `{ moved, failed }`.
- Several at once: `deleteMany(ids)` deletes one after another and resolves with a token for each
  that went, so `undoMany(tokens)` brings back exactly those; it rejects only when none went.
  `undoImport(ids)` takes an import back: it first finishes any batch that was cut short (the
  `pending` of `createMany`), skips contacts already gone, and says how many `moved` and what is `left`.
  `setLabels(ids, labelId, add)` changes a label's members in one write and resolves with the
  contacts it changed: the same call with those and `!add` undoes it.
- `useStarred()` supplies the `stars` set, `toggle(id)` and `merge(kept, others)`. Stars are the
  members of the label named "Starred", so every device has them and a merge, an undo and Trash
  carry them like any label. `data.groups` leaves that label out; `allGroups` has it, for exports.
  A star that can't be kept there yet (offline before the label exists, or an address book that
  refuses changes) stays in localStorage for the WebID, and moves over the next time Contacts
  loads or reconnects. Nothing is removed from this device before the address book has it.
- `useUsage()` (from `use-usage.tsx`, below `UsageProvider`, which the Contacts app mounts inside
  `ContactsProvider`) supplies `usage`, `record(id)` and `merge(kept, others)`. The card records an email, message, call or
  public profile visit made from it; `usage.ts` keeps at most 200 counts per WebID in localStorage and
  `frequentContacts()` ranks them (count, then most recent) for `/contacts/frequent`. A blocked
  store skips the count silently; the action still happens.
- `useRecentActivity(...)` (`use-recent.tsx`, `recent.ts`) supplies the card's Recent section: the
  latest emails with the person, and the direct chat with them. It starts after the card has
  painted and loads its code separately. Mail has no index by person, so Contacts reads a
  bounded sample (`RECENT_*` covers 50 inbox, 40 sent and 30 archived
  messages, over at most two accounts) and keeps it for five minutes across contacts in the same
  session. The four newest matching conversations in that sample can appear before Chat finishes.
  A folder's order is not by date, so a larger mailbox may have newer mail. If a limit is reached
  or a folder or account lookup fails, the card keeps any matches and offers a search in Mail
  even if none matched. Mail searches the current account's newest 5,000 messages, excluding
  Spam and Trash by default. The card explains failed reads. The next card retries only the
  failed reads and reuses the folders already checked. Chat checks at most 25 rooms
  and the last seven days, and leaves out blocked people.
- `sharedItems` (`shared-items.ts`) runs only when someone opens Show shared items. It uses the
  Permissions readers to show up to four direct shares for the contact's account. The check stops
  at 192 requests on Solid or 64 resources on LWS, or after 15 seconds. The card flags incomplete
  checks. Groups and public links are outside this list. The link to Permissions opens the same
  account for a fuller check and controls.
- `useDuplicates()` returns likely duplicate `groups` (from `merge.ts`: the dedupe library's
  email/phone/WebID clusters, split at pairs the user dismissed, then contacts that share only a
  name, which `lessCertain(group)` marks as a guess) and `dismiss(contactIds)`, which
  remembers every pair of that group per WebID in localStorage, and in the person's storage under
  `notDuplicates` in `settings/contacts-preferences.json` (`not-duplicates.ts`), so that every
  device has them. Choices are only ever added; a failure keeps them on the device until the next visit.
- `merge(primaryId, duplicateIds, selection)` keeps the primary document and UID. `selection`
  names the kept name, organisation, note and WebID; an omitted field keeps the primary's value,
  else a copy's. `mergeChoices` offers different notes joined together first, so both are kept
  unless the person picks one. Emails and phones are unioned by normalised value and labels are unioned.

Mutation promises reject on failure. The controller already reports errors and reconciles the
server's state, including partial writes and conflicts. Callers can catch a rejected promise
without displaying a duplicate error. After a change only the documents it touched are read again;
Try again, and a change whose outcome is unknown, read everything. Shared-index writes are queued in intent order; the
visible state applies every pending intention over the confirmed baseline.

Contact creation, deletion, Undo, migration and merge use the same intent journal.
Finishing or taking back a recorded change reads the pod itself (`live`), never the copy saved for
offline reading: an old copy can show links that the change has already removed.
Before writing, it stores an operation in localStorage under the WebID, normalized book document
URL and operation ID. Each record retains its destinations, confirmed steps and any attempted
step, full serialized person RDF and delete memberships, or original migration source and ETag.
Every mount and refresh tries pending operations again before publishing ready. Web Locks serialize
cooperating tabs, while conditional writes protect against other clients. Storage exceptions fall
back to memory across provider remounts and display a persistent warning about reload durability.

Recovery adopts the expected destination UID (or identical RDF for older contacts without one),
merges fresh indexes and memberships, and
treats a missing DELETE target as success. Failed deletes repair completed or uncertain link
removals if the person survives; confirmed absence offers Undo using the actual pre-delete RDF.
Undo uses `If-None-Match: *`, preserving UID, extra properties and contact-point metadata.
Pending migration records keep the destination and original source ETag across reloads, so
retries create no duplicate and cannot delete a concurrently edited source. Records are removed
after completion or rollback, or when the storage definitely refuses an operation of which no step
was done (the reason is reported). Any other unfinished operation stays pending and never fails the
load: the contacts are shown with a notice that names it and offers Try again.

A merge journals the merged primary RDF, the reviewed choices, and each duplicate's RDF, ETag and
labels, and its trash copy. Replay puts every duplicate in Trash first (see Trash), so nothing changes
until the copies are safe, then writes the primary, its index name and added labels, then removes
each duplicate's labels, index entry and document (`If-Match`). Only an identical request (same primary, duplicates
and choices) resumes a journaled merge; a different merge touching the same contacts is refused
with `PendingMergeError`, and reconciliation finishes the earlier one. A conflict releases the
intent before any later step: a concurrently edited primary leaves everything unchanged, and a
surviving duplicate gets back the links already removed and leaves Trash. Rejections are `MergeFailure`s whose
`outcome` (`unchanged`, `pending`, `conflict`, `unknown`) says what is guaranteed.

Deleting a duplicate discards whatever its document holds beyond what the merge carries: its UID,
creation date and unchosen name/organisation/job title/note/WebID by design, and also other
properties (a birthday or photo the kept contact has too, other apps' RDF) and other subjects. `mergeLosses` finds the
latter, like migration's lossless check, and the review lists them before the merge. All of it stays
with the copy in Trash until that expires. A star, and the count behind Frequently contacted, are
added to the kept contact's own (`useStarred().merge`, `useUsage().merge`).

`merge` resolves with a `MergeToken` when it can be undone: the primary document as it was and
as merged, the labels it gained, and each removed copy with its labels. `undoMerge(token)`
re-creates the copies from their own RDF, removes them from Trash, then puts the primary's fields and
labels back. It
refuses with `MergeChangedError` when the primary was edited since, rather than losing that edit.
The token lives in memory for as long as the toast offers it; a merge finished from the journal
after a reload has none, but the merged-away contacts can still be restored from Trash.

## Journey coverage

The unit tests are in `apps/suite/test` and the browser journeys in `apps/suite/e2e/contacts`.

| Journey | Unit tests | Browser specs |
| --- | --- | --- |
| Fill in from a profile, keep typed details and recover from refused access | `contacts-profile-fill.test.tsx` | `profile.spec.ts` |
| Choose between cards with the same name and account, save and reopen | `contacts-profile-fill.test.tsx` | `profile.spec.ts` |
| Share selected details as a QR code or a file, or show your own code | `contacts-share.test.tsx` | `share.spec.ts` |
| Scan a code, use a picture after camera refusal and check an existing contact | `contacts-scan.test.ts`, `contacts-scan.test.tsx`, `contacts-profile-fill.test.tsx` | `scan.spec.ts` |
| Find a job title or organisation, filter inside a label and star a row on narrow and wide screens | `contacts-ui.test.ts`, `contacts-search-fields.test.ts` | `list.spec.ts`, `details.spec.ts` |
| Edit with the phone keyboard open, validate and save | `contacts-form.test.ts` | `edit.spec.ts` |
| Find a matching phone number and keep an unfinished draft when following a link | `contacts-import-export.test.ts`, `contacts-form.test.ts` | `edit.spec.ts` |
| Edit the same contact on two devices, or review an offline edit on reconnect | `contacts-form.test.ts`, `contacts-recovery-notices.test.ts` | `concurrent.spec.ts` |
| Keep a refused draft or save a copy after someone deletes the original | `contacts-notices.test.ts`, `contacts-form.test.ts`, `contacts-recovery-notices.test.ts` | `concurrent.spec.ts` |
| Check direct shares on a card and manage them in Permissions | `contacts-sharing.test.tsx` | `details.spec.ts` |
| Open recent mail and chat, or search Mail for the contact | `contacts-recent.test.ts`, `contacts-ui.test.ts` | `everyday.spec.ts` |
| Dismiss the message or move contacts saved outside the address book | `contacts-ui.test.ts`, `contacts-state-controller.test.ts`, `contacts-crud.test.ts` | `list.spec.ts` |

## People index names

An edit writes the contact document, then the people index (`people.ttl`) with its name; the two
writes are not atomic, so a failure between them leaves the index naming the contact by its old
name (an online edit or a replayed offline one alike). Every load that reaches the pod (not the
copy, and not while the shell reports offline) compares each index name with its contact
document's and, when any differ, rewrites those names after the writes already queued
(`ContactsModel.renameIndexEntries`, conditional on the index as read). A document without a name
(written by another app) never blanks its index name. The repair is quiet: a failure is retried by
the next load that still finds the names differ, except a 403 (a read-only book), after which the
controller stops asking (a 401 may be an expired session, so it is retried). While any tab has a
journaled change of the book in progress the repair waits for a later load (the check and the write
hold the journal's lock, so no tab journals a change between them), so it never lands
between that change's contact write and its index write. An edit whose index write meets a newer
index (412) that already names the contact as the edit does has fully landed, and is not reported.

## Offline

`ContactsProvider` gives the controller a `ContactsReadCache` (`offline-cache.ts`) under the
pod-scope guard. Each load calls `begin()` and records every GET that reaches the pod while it runs
(body, content type, ETag; bodies over the index byte limit are skipped, a 404 forgets the
document); a completed load that reached the pod saves its own record with `persist(load, …)` in
localStorage (`suite.contacts.cache.v1.<WebID>\0<storage>`): a load with discovery replaces the
copy, a reload after a change merges into it. A load that ends offline or fails saves nothing
(`end`), and a load that started before one already saved is superseded and saves nothing, so an
older or offline load cannot leak documents into a later save. A copy over 2M characters, or one
storage refuses (a full quota), is removed rather than kept partial, which also frees its space
for other data; the tab keeps it in memory. While the account's settings are still loading the
setting is unknown: loads are kept in memory and written only once Settings > Offline is known
to be on. When a GET fails with fetch's network
error (a `TypeError`) while the device is known to be offline (the shell's connection state is not
"online", or `navigator.onLine` is false), the saved document stands in; a load that used any
saved document publishes `offline: true`. HTTP errors, session errors (pod-auth's "Account session
is unavailable") and any error while the device reports itself online are never replaced, so an
expired session shows an error, or a notice above contacts already loaded. If a load failed before the shell noticed the device went
offline, Contacts loads again from the copy when it does. Settings > Offline ("Keep my recent items available offline") turns the copy
off and deletes it; the shell removes an account's copies at sign-out like the Tasks cache.

While `offline` is set, or the shell reports the device offline (`setOnline(false)`; "reconnecting"
still tries), the controller writes nothing to the pod. Adding, editing, labelling and deleting
a contact go to the offline outbox (below); every other mutation and `migrate()` reject with `ContactsOfflineError`
and report `OFFLINE_MESSAGE`, and a refresh checks the connection again. Contacts shows a notice
with Try again, and refreshes when the shell's connection returns. Journaled operations that
cannot reach the pod stay pending while the copy is shown and resume on the next load that
reaches it.

### Offline outbox

`outbox.ts` keeps contacts added, edited or labelled offline in localStorage
(`suite.contacts.outbox.v1.<WebID>\0<storage>`), as plain field values, never RDF. `create`,
`update` and `setLabel` validate the change and queue it instead of writing while offline, and also while
earlier changes still wait, so the pod receives them in order. The visible state shows queued
changes over the pod's (or the copy's) data, and `queued` counts them for the "waits on this
device" line. Edits of one contact fold into one entry; an edit of a contact added offline folds
into its add; a label change replaces an earlier queued change of the same label and contact.
Sign-out and Settings > Offline "Clear saved copies" keep the queue: it is unsent
work, and replays when the same account signs in again. Because it holds contact details, the
sign-out notice counts it (alongside Notes' waiting changes) and offers Discard, which removes
every `suite.contacts.outbox.v1.<WebID>\0*` key (`discardQueuedContactChangesFor`); the Clear
confirmation counts it too.

After a load that reached the pod (and when the shell's connection returns with changes queued),
the controller replays the queue one entry at a time through the normal write queue: an add is
the journaled `create` intent with the document URL chosen offline. An add already saved by
another tab or before a reload needs no further write. An editor's add keeps its first
submission through an interrupted save so that later edits can be checked for conflicts and
applied to the recovered card without replacing unrelated changes. If the same field has also
changed elsewhere, the draft waits on this device for a choice in Contacts. Other contacts
continue to sync. An edit is a conditional update of the freshly loaded person (`If-Match`).
A label change is the label document's conditional membership write (a set add or remove,
so it needs no base). Each edit remembers the previous values of its fields (`base`).
If a saved value now differs from both versions, the draft and subsequent
changes to that card wait for review. The person can choose separately for each field.
Choosing a saved value removes that field from the patch. Choosing the draft checks against
the saved value shown in the comparison on the next attempt. Calls to `update` without an
editor's base keep their non-interactive `OfflineChangeConflict` behaviour. A missing label
or contact prevents a queued membership change.

The shell's sync status (offline pill, Sync sheet) lists the queue too: `ContactsProvider`
reports `controller.queuedItems()` ("Add “Ann”", "Delete “Eve”", with the time each was
queued) to the shell's app-queue store (`@/shell/lib/app-queues`) on every change, as `pending`
items with no Retry, and clears them when Contacts closes.

A delete (moving to the trash) is queued with `snapshot`, the contact's fields as shown when it
was deleted; the contact leaves every list and label at once. `delete` returns a
`QueuedDeleteToken` (entry id and contact URL) whose undo takes the entry out of the queue while it
is not being saved; while it is being saved, undo waits for it, and once this controller has saved
it, undo restores the contact from the trash (the replay keeps the trash token by entry id, for
`REPLAYED_DELETE_TTL`). Tabs coordinate through one Web Lock per queued entry (`withEntryLock`):
a tab saves an entry, or takes it out of the queue, only while holding it, and marks a saved entry
`saved` before letting go, so no other tab writes or unqueues it again. The saving tab reads the
entry again once it holds the lock, and marks it saved only if it is still what was written: an edit
another tab folded into it meanwhile keeps it queued, as an edit of the newer fields based on the
values just written, saved after a reload. No tab waits longer than `ENTRY_LOCK_WAIT` (30 s) for
another tab's lock: a replay pass stops and keeps the change, and an undo says the contact is still
being moved to Trash and can be restored from there. An undo that finds another
tab saving the delete waits for it; once saved anywhere, undo restores the contact from the trash
found by its original URL. A delete that was not saved (it conflicted, or the contact is still
there) leaves nothing to undo, and undo says nothing more; a contact gone from both the book and
the trash is reported as not undoable. On
replay it is the normal journaled delete intent: a contact already gone is skipped quietly, and
one whose freshly loaded fields differ from the snapshot was changed elsewhere and is not trashed
(`OfflineChangeConflict`, "changed elsewhere"). Queued edits of the contact replay first, so the
trash keeps them; a later queued change of a label the contact was in reloads that label first.

An editor draft refused on reconnect stays in the queue on this device. A name and the edited
fields can be saved as a vCard, even when the original contact has gone. A retry reads the
address book first and checks for newer changes. No other contact waits on this choice.
The editor identifies an add by its stable document address and an edit by its base. Background
operations such as imports keep their existing failure reporting.

Automatic retries (`replayFailure`) stop the pass in two cases. The
pod could not be reached (a fetch `TypeError` during the attempt, or the device is offline; not
counted, since waiting for a connection is the point of the queue), and a refusal that may pass
(401, 408, 429, 5xx; counted in the entry's `attempts`, and after `MAX_REPLAY_ATTEMPTS` the entry
is paused for an editor draft or dropped for a background operation). 401 is retried because the shell may still
refresh the session. A lasting 401 ends in the sign-out flow or the cap. Other background failures drop
the entry with an `OfflineChangeConflict` the person sees: 403 ("you can't change this address
book any more"), 412 ("changed elsewhere"), an edit that with the pod's current details fails
`validateContact` ("isn't a valid contact"; values the pod already holds are not checked again), and any other error, including plain `Error`s
("your storage refused it"). So no entry can block the queue, and later changes made online
reach the pod. Kept entries show no toast; the banner says the changes "couldn't be saved yet"
while online (or "will be saved when you're back online" while offline), with Try again and a
Discard action (`discardQueued()`, after a confirmation), which removes every queued change.

A queued add is only ever written to `people/<uuid>.ttl` directly in the address book, as
`create` names it, both at queue time and at replay: an altered queue cannot create any other
document. A pass reloads the address book once at its end, not once per change; a change to a
document the pass already wrote (an edit after an add of the same contact, or a second change to
one label) reloads first, so every write stays conditional on the version it replaces. Saved
entries stay shown from the queue until that reload. An edit made while its contact's entry is
being written, or after it was saved in the current pass, queues behind it. If storage refuses the queue it is kept in this tab only, with a warning
(`OUTBOX_MEMORY_MESSAGE`). Other tabs see the queue through the `storage` event.

Not queued offline (they still need a connection): creating, renaming and deleting labels, delete, Undo, trash, merge, import and migration.
Contacts added offline before there is an address book wait in the queue; the replay makes the book first.

## Trash

The app always uses its own trash: the suite session exposes no storage capability API yet, so
there is no `caps.trash` to defer to (07-parity-backlog, "Capability behaviour"). When one exists,
`delete` should use the storage's trash instead. Each trashed contact is one document in
`<book container>/.trash/` (`lib/model/trash.ts`): the person's RDF unchanged, still about its
original IRIs, plus a `prov:Entity` record about the trash document itself with
`prov:wasDerivedFrom` (original document), `prov:invalidatedAtTime`, `prov:wasAttributedTo` and
one `dct:isPartOf` per former label — the PROV-O / Dublin Core terms Drive's trash index uses.

A delete is a journaled `delete` intent with a `trash` copy: the copy is created first
(`If-None-Match: *`, adopting only an identical document on replay), then labels, index entry and
person are removed as before. If the person survives a failure, the rollback also discards the
copy while it is unchanged. A restore is a journaled `restore` intent whose `source` is the trash
document: it re-creates the person at its original URL (`If-None-Match: *`; an occupied URL is a
conflict and keeps the trash copy), relinks the index and the labels that still exist, then
deletes the trash document (`If-Match`). Delete for ever and Empty trash are single conditional
DELETEs, so they need no journal; Empty trash deletes the contacts the dialog counted, not ones
that arrived since. Every load lists the container and purges items older than 30
days; a failed purge keeps the item listed and retries next load. Trash read failures never block
the address book. Trashed contacts are absent from the people index, so they never appear in the
list, search, labels or duplicates.

The first contact, label, import or photo makes the address book (`firstBook`). It is looked for
again just before, so a book made meanwhile by another app or device is used, and a look that fails
makes nothing. Its lists are written first and `book.ttl` last, all only if absent, so an attempt cut
short is finished by the next one and simultaneous ones end with one book. No journal record is kept.

Listing the book for other apps (`listForOthers`, `listBook`) happens once per visit, after the
book is open and without a message: Contacts works without it, and the next visit tries again. A
409 or 412, such as when Home sets up the same documents, is read again and retried up to five
times (`retryConflicts`). A missing private Type Index is created and linked
through preferences using conditional writes; unreadable documents are never treated as missing. An index that answers 403 leaves the address book
working but unlisted. Before a change is journaled, `prepareFolder` makes or checks the address
book's folder; while others can read it nothing is saved, a queued change waits, and the list opens.

The list projection flattens control characters in display text and omits unsupported email/phone
values. Supported phone extensions contribute their base number to list search; details keep the
original values. Phone display uses the same formatter in the list and detail.

A contact document may be 1 MB and 20,000 statements; the people and label indexes and label
documents, which grow with the book, 8 MB and 100,000 (`lib/model/transport.ts`). An add that would
take an index over its limit is refused before anything is recorded or written.

Routes use `encodeContactRef(book.url, contactId)` and `decodeContactRef(book.url, ref)` from
`data.ts`. These references contain only canonical document paths inside the book container.

The default demo contains 40 contacts, including three deliberate duplicate pairs. Development
builds with `NEXT_PUBLIC_DEV_FIXTURES=1` can initialize a fresh demo pod at `/contacts?seed=contacts-200`, `contacts-empty`, or
`contacts-no-book`. Existing IndexedDB contents are preserved; fixtures apply only to a fresh pod.
