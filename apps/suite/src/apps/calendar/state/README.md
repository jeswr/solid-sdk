<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY GPT-6.3 Astra -->

# Calendar compound recovery

`applySeriesPlan` sends replacement creation and the conditional master update or deletion
through `createEventOutbox().compound`. Before the first pod write, `SeriesJournal` stores
the full plan, operation scope, account, pod, master ETag and replacement URL. Checkpoints
retain the replacement ETag, an attempted master write, rollback and completion. Ordinary
occurrence/following deletions only change the master and remain single outbox writes.

The personal outbox is one queue per WebID. A write for another of that WebID's storages stays queued,
untouched, until Calendar opens on that storage.

Calendar and Contacts use `DurableJournal` from `@jeswr/solid-offline/journal`: one localStorage key per operation,
account and normalized collection/pod URL, Web Locks across tabs, and shared memory fallback
across provider remounts. Records contain event data and ETags, never authentication material.
Storage failures warn that recovery cannot survive a reload. Corrupt records remain stored
and show a warning without causing pod writes.

On mount, reconnection, pod notification and journal storage events, pending recovery runs
before the ordinary outbox drains. Replay adopts an existing identical replacement after an
unacknowledged create, then updates/deletes the master with its original `If-Match`. A changed
master instead rolls back the replacement using its recorded ETag. When the create response
was lost, only identical full RDF with a strong current ETag can be adopted for rollback.
A changed or unguarded replacement is kept with a duplicate-occurrence warning. A lost master
response is recognized by identical intended RDF or a missing deletion target. Offline or
unreadable operations stay journaled; repeated replay is serialized and idempotent.

Compound steps never enter the ordinary outbox. Pending recovery prevents overlapping edits,
and unfinished recovery retains queued writes for a later retry. After flushing recovery,
a foreground save checks the master ETag again before creating a replacement, so retrying
a stale editor cannot repeat the recovered edit. Successful recovery and
compensation show a non-blocking toast; conflicts and unfinished recovery show warning toasts.

Legacy WebID-only envelopes (`suite:calendar:intents:<webId>`) are migrated before replay.
The account-wide handoff is locked across pod namespaces. Valid records retain their full
writes and checkpoints under stable imported IDs; retries preserve newer checkpoints. The
old envelope is retired only after durable copies succeed. Invalid records are discarded,
mixed-pod writes are rejected, and valid records wholly belonging to other pods remain in
the legacy envelope for those pods. Legacy UI scope was not recorded, so migration infers
this/following from replacement recurrence without changing the saved write plan.

Fallback snapshots learn persistent deletions, including those observed after a quota failure,
without replacing dirty checkpoints with old storage values. An ordinary save queued during
a compound edit waits for a new recovery-ordered drain after the compound settles.

# Shared calendars

A calendar is a document and a folder with one file per event. `CalendarSharingAdapter`
(`sharing.ts`) gives both the same access. The folder's rule covers events added later. Access
that is taken away leaves the folder first, and access that is given reaches it last, so a change
that stops halfway leaves no events open. An event with rules of its own keeps them; after a
removal the dialog looks for such events and offers to remove the person there too. Anyone with a
link can only view: a link that lets anyone write would let anyone fill the pod.

What other apps add by themselves still goes only into a calendar that is the owner's alone
(`isPrivateCalendar`). By hand, a person may add to any calendar they can write to, and the
editor says who else sees it.

## Calendars that other people keep

`/calendar/shared?calendar=<ref>` opens one. Nothing there tells the other pod who is reading
until the person agrees, for that calendar's document and folder. Whether they may change it is what
the folder's `WAC-Allow` says. Where that says nothing about them (as on servers with ACP), the calendar
document is asked with `withWriteAccess`, once they agreed; still not known, it is shown as view only.

"Add to my calendars" writes a registration into the person's private Type Index (`added.ts`).
Calendar reads that index anyway when it opens, only its owner can read it, and it follows them to
another device. Whether it is hidden is one of the account's settings (below); its reminders are turned on for each device.

Each added calendar is opened and read on its own (`shared-calendars.ts`), beside the person's own
and never before it is shown, with limits on time, events and dates. After a new sign-in one
button agrees for all of them. The copy kept for offline use is under its own key, so it never
pushes out the person's own, and it goes at sign-out with theirs.

An editable calendar keeps its last known access with its offline copy. Ordinary changes can
wait on the device in a separate outbox for that account and storage. The saved access lets
the person edit offline. Sending needs a fresh access check and permission to use the account
there for this sign-in. A move between calendars or a change that creates a replacement before
editing a shared series still needs a connection to confirm both steps.

On either kind of calendar a refused change stays available for review. A newer version on
the pod is shown in the calendar and the waiting edit can be copied to the person's own
calendar or discarded with confirmation. The original version check still applies on retry.

## Events the person hosts

`hosted-events.ts` shows the published events in the person's own `events/` folder as one more
layer, "Events", that is never written to: like an imported calendar it is not among `calendars`,
`known` or `writable`. It is read through the Events package's own listing, which `hosted-source.ts`
brings in, after the first view has its events. Nobody who hosts nothing sees a trace of it, and a
failure is one line above the calendar. An event with the same `uid` in one of the person's own
calendars, which is what "Add to calendar" and publishing write, is shown there and not twice.

When the host changes an invitation, Events can follow the change in Calendar if the previous
offer is known. For the next visit, the device keeps just the version of the invitation that
reached the calendar, scoped to the account, storage and event. A sign-out clears it. When it
is missing, the host can check both times in Events, as a guest can.

Answers to other people's events are not in the person's pod: Events sends them to the host and
keeps a receipt on the device. A yes or maybe also puts the event in the person's usual calendar, as
the entry that "Add to calendar" makes (`invitedCalendar` in `events/state/own-calendar.ts`). The
receipt keeps what the calendar last got. The whole receipt is limited to 16 KiB of UTF-8, keeping
the reply first and leaving out large snapshots in full. A change or cancellation reaches Calendar
when the person opens the invitation again. `invitation.ts` links to it only from a matching entry.

After sign-out or on another device there may be no record of what the calendar last got.
Opening a verified invitation entry in Calendar compares the times without guessing the person's
reply. The grid never contacts hosts. A private invitation can be opened with the account for
that address alone. If the dates differ, the person can keep their time or take the new one,
including the rule and exceptions for a series. Notes and reminders stay. Events checks the
invitation, the reply and the calendar entry's version again before changing it. Tabs use the
same Web Lock for replying and updating the calendar. Conditional writes also protect edits
made on other devices.

## Calendars at a web address

`subscription.ts` checks the address of an `.ics` file and reads it with the calendar importer. It
has no user interface yet. The browser asks the host directly, without cookies or a referrer, so
only hosts that let other sites read their files work; the others come back as `blocked`. An address
is often a secret, so it is never logged or put in a message.

## Undo

Deleting an event reads its document and its access rules first (`deletion.ts`). Undo puts back
the same document with the same rules, the rules before the contents. When the rules can't be read,
or the calendar is someone else's, there is no Undo and the message says so. A deletion that is
still waiting in the outbox is taken out of it instead.

Moving or resizing an event, and deleting one date of a series, also offer Undo (`undo-change.ts`).
It writes the event as it was over exactly the version that change wrote. A later change, by anybody
or from this same tab, makes it refuse. A pod that names no version when it saves is asked for it
right after the change, and what is there must be what the change wrote. A change still waiting in
the outbox is taken out of it. A repeat that became an event of its own is deleted once the series
is whole again, unless it was changed meanwhile: then both stay as they are.

## Trash

An event that is deleted altogether from one of the person's own calendars is kept in
`calendar/.trash/` for 30 days, one document each: its own statements and a record of where it was
and when it went, in the form Contacts uses (`trash-store.ts`). The folder is made for the owner
alone and checked before each copy. When the pod refuses it, is full or shows that others can see it,
the event is deleted without a copy and the message says so. When the pod can't be asked just now
(no connection, or an answer such as 503), the event stays. Calendars don't look in the folder.

The copy is made as the deletion is sent (`trash.ts`), so the deletion in the outbox carries its
address and one made offline is kept too. The copy comes first and the deletion second. If the
deletion is refused, the copy goes again only once the event has been seen to be still there; after
an answer that leaves it open, such as 504, the copy stays. Undo puts
the event back, then takes the copy away.

Restoring writes the event into its calendar as it was, or moves it into one the person picks when that is gone, and then
takes the copy away. It has the access the calendar gives now; what the event had of its own is not
kept. It never overwrites: when something else has the address, the event gets a new one, and when
the same event is there already only the copy goes. Trying again after a lost
answer makes no second event, because the new address is named after the copy. Copies that are too
old go when Trash is opened and once a day as something is deleted, each only after it was read, and
only when the pod's clock agrees with this device's: a document written then (`clock.ttl`) says what
time it is there.

A repeat taken out of a series, an event in someone else's calendar, one that never reached the pod
and the events of a calendar that is deleted whole are not kept.

## Inviting people

For a single timed appointment, the Invite shortcut opens Guests in the same Calendar editor.
The person checks who can see the details before sharing. An email address needs a link anyone
can open and a separate email draft. Account invitations can be limited to the invited accounts.
The host can keep later edits in their calendar only. Manage replies and cancellations in Events.
For a whole day or a series, `invite.ts` still offers a separate timed event.

`guest-event.ts` asks Events for a private draft to get its actual address. It confirms the calendar
entry under the invitation's identity before publishing that draft. An existing appointment is
copied before the original is removed. Retrying in the same form reuses the draft and any confirmed
entry. If a save is abandoned, a draft may remain in Events.

Mail hands the editor a title, a short excerpt, a link back and, when suitable, the sender as a
suggested guest. Only a random reference goes in the address. The editor reads the details from
this tab for the same account, then invalidates the reference. Opening the form sends no invitations.

`new-event.ts` also accepts editable `title`, `people` and `text` suggestions from plain links,
including the existing `name` and `description` spellings. People can be repeated, separated by
commas or supplied as a JSON list of account IDs and email addresses.

## Settings

`pod-settings.ts` keeps the account's settings (default view, first day of the week, default
reminder, second time zone, tasks, hidden calendars) in `settings/suite/calendar.json` through
`@/lib/app-settings`, which merges what two devices changed and writes only where nobody else is
shown to be able to read. Each device keeps its own copy in localStorage and paints from it. The
view last looked at, the calendar last used and reminders stay on the device.

## The first calendar

An account with no calendar is offered "My calendar" (`first-calendar.ts`) as the one to save in.
`createFirst` makes it when the first event is saved or a file is imported, not before. It makes none
while one of the person's calendars is there but can't be read: the form says so, with Retry.
