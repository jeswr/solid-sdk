<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
# @jeswr/solid-events

Solid-native invitations with an independent, reusable RSVP model. The source of
truth is a release of the Event invitations ontology made in
[Concord](https://github.com/standards-concord/standards-concord), copied into `codegen/concord/` and
pinned in `codegen/concord.json` through
[`@jeswr/concord-models`](../../tools/concord-models/README.md), and `codegen.config.json`. Generated entities, typed
wrappers, SHACL and hashes live in `src/generated/`; regenerate with `pnpm run codegen --update-lock`.
The drift test regenerates every artifact and compares its bytes. Never edit generated output.

The public browser entry exports `entities.Event`, `entities.Rsvp`, `entities.Invitee`,
`entities.HostingAction`, `entities.SharedAnswer`, their Data
interfaces, domain validation, `summariseRsvps`, invitation/reply I/O and `createEventsRepository`.
`model.ts` is a thin facade: it exports generated entities and validates cross-field invitation policy.
It contains no RDF accessors. All RDF build/parse/write operations use generated entities and fetch-rdf.
Access graphs are produced and changed exclusively through pod-access.

## Model

The schema namespace is `https://schema.org/`; Dublin Core is `http://purl.org/dc/terms/`.
Suite-only predicates use `https://jeswr.org/ns/events#`.

| Entity | Class | Fields / predicates |
| --- | --- | --- |
| Event | schema:Event | schema:name, description, startDate, endDate, location (text), address (text), url (onlineUrl), image, organizer, eventStatus, maximumAttendeeCapacity (capacity); dct:created, modified; ev:visibility (`invitees`/`link`), guestListVisible, publication (`draft`/`published`), rsvpDeadline, repeats, timeZone, skippedDate (`skippedDates`) |
| Rsvp | schema:RsvpAction | schema:agent, object (`event`), rsvpResponse, additionalNumberOfGuests, comment, startTime (`repliedAt`), name (`displayName`); ev:guestKey, onDate |
| Invitee | schema:InviteAction | schema:recipient (`webId`), name (`displayName`), object (`event`), startTime (`invitedAt`) |

Event status and RSVP responses retain the schema.org **IRI** enums. The generator supports these;
no literal enum substitution was needed. `Rsvp` is its own entity, never folded into an Event composite.
The generated accessor name `event` maps to schema:object because `object` is reserved by the runtime.

The model starts from the scheduling sector's CalendarEvent/Attendance constraints, maps them to
schema.org invitation terms, narrows `sh:or` date/dateTime to dateTime, requires an organiser IRI,
omits external-agent `sh:class` assertions, and omits calendars, tasks, reminders and availability.
Recurrence is the text of an iCalendar rule (see [Repeating events](#repeating-events)). Additional guests are narrowed to 0–20. All-day invitations are deferred. Agent-or-name
validation and date ordering are facade policy because closed admission cannot express that `sh:or`.

Version 0.2.0 of the ontology added `repeats`, `timeZone` and `skippedDates` to Event and `onDate` to Rsvp. All are
optional: documents written before it read as they did.

Version 0.3.0 keeps the single organiser and all 33 fields of 0.2.0.
`coHosts`, `teamVersion`, `hostUpdate` and `updateAuthor` on Event identify the confirmed
team and the last approved notice. On Rsvp, `sharedWithTeam` and `sharedName` record the
guest’s separate choice to share with that version of the team. Omission keeps the answer private.
`HostingAction` represents an offer, request, progress record or decision. `SharedAnswer` holds
only a voluntary name, answer and day. All 27 additions are optional in SHACL. The generated
reader can drop an invalid optional value. `checkedHostingRecord` rejects lossy writes.
The protocol checks the combinations needed for each operation separately. None of these
fields on its own authorises a read or write.

## Hosting together

Use `createHostingRepository` for new, named invitations under
`hosted/events/<event-id>/`. The ordinary repository and Calendar continue to use
`events/`. No existing event moves. Use `hostedDetails` to start a private copy.
It keeps text, dates and recurrence and drops links, pictures, previous grants,
replies, roles, notices and references to other apps.

1. Supply the account's `owner`, `storageRoot`, authenticated `fetch`, RDF `factory`
   and a `sessionGuard` that throws after sign-out or an account change. The app
   also supplies a local per-invitation `lock`. Select `acpDialect: "css"` only
   for trusted CSS ACP. Unknown rights or weak validators stop the operation.
2. Call `create(details, id)` with a fresh `hostingId()`. Keep this ID across a
   failed save. Use `change` to add named guests, publish and offer co-host duties.
   Each co-host may read only their briefing and edit only their request. Only the
   host changes the invitation, duties, guest permissions and reply summaries.
3. Check an invitation address with `verifyHostedOwner` using a public fetch.
   Compare the exact owner with the sender. Obtain permission for the two
   addresses from `hostingContact` before calling `openBriefing` or `sendProposal`.
   Recheck ownership and both files on return. `createHostingBookmarks` stores a
   private pointer in the helper's settings, without a copy of the briefing.
4. The host calls `preview` then `decide` on that exact review. The log consumes
   one request under a strong conditional write. An approval for a new guest
   requires the host to choose the same WebID and confirm both grants. The helper
   sees “Reviewed” for every guest suggestion. Sending an inbox message is a
   separate choice. `recipients` checks the selected accounts against the
   current guest records and access before returning them.
5. A named guest opens only the publicly verified address with
   `readHostedInvitation`. Consent covers one answer for one team version.
   `refresh` selects current replies before testing consent and shares at most
   the chosen name, response and day. An ambiguous reading clears the views.
   A new team, including a returning co-host, requires a new choice.
6. Reopen the host log after a failure. If it has a pending step, use `recover`.
   A grant with an unknown outcome is withdrawn. The host can review again.
   A cancelled event still allows guest reads. Withdraw it before calling
   `delete`. Deletion checks known private files, removes children first and
   unregisters the invitation before removing the recovery log. It leaves other
   people's bookmarks alone. Removal cannot recall earlier copies.

After building pod-access and solid-events, the two loopback server suites are
`test/hosting-access.live.mjs` and `test/hosting.live.mjs`. Run with
`node --test --test-concurrency=1 test/hosting-access.live.mjs test/hosting.live.mjs`.
The first checks raw WAC and ACP rights and failures on Community Solid Server.
The second runs the decision repository with two helpers and a guest.

## Repeating events

An event that repeats is still one document with one link. `startDate`, `endDate` and `rsvpDeadline` are those of its
first date. `repeats` is an iCalendar (RFC 5545) rule, `timeZone` the IANA zone whose clock the dates keep to,
and `skippedDates` the dates that the host has called off. A date is known by the day it starts on in that zone, stored
as an `xsd:date` and given in the data as midnight UTC of that day, so a reply to one survives a new starting time.

`src/repeat.ts` works out the dates:

- `repeatRule` writes a rule and `repeatOf` reads one. It understands `FREQ=DAILY`, `WEEKLY` or `MONTHLY` with
  `INTERVAL` (up to 99), `COUNT` (up to 730) or `UNTIL` (UTC, inclusive), and for a month `BYDAY` with one numbered weekday that
  the first date is on, such as `2TU` or `-1FR`. An event with any other rule, or a time zone that the device doesn't know, is shown as its first date only.
- `eventDates(event, { from, most, skipped, only })` lists dates. Pass a set of day keys in `only` to find specific dates.
  `nextDate` gives the one that is on or comes next.
  `lastDate` finds the last date, leaving out those called off unless given `{ skipped: true }`.
  `currentDate` gives the event as it is on its next date, or on its last. `onDate` gives the event as it is on a given date. Each date keeps the
  clock time, the length and the reply deadline of the first. The first start and deadline keep their exact instants.
  Later dates move a missing time forward by the clock change and use the first occurrence of a repeated time.
  If that would put a deadline after the start, the deadline keeps its original lead time instead.
- A month without the day (the 31st) has no date. `COUNT` includes dates that are skipped.
- No event is followed for more than 20,000 dates, or past the year 9998.
- `hasClockGap` checks that schedule for missing local starts. Calendar leaves these out and can add a later date
  to reach the count, so Events blocks copying or exporting such a series.
- A reply with `onDate` is about that date, and one without is about every date. Pass `repliesOn(replies, day)` to
  `summariseRsvps` to count a date. Pass `undefined` for a one-off invitation, even if it used to repeat.
  Only undated answers count then. The replies themselves stay on the pod.

`validateEvent` refuses a new rule that `repeatOf` can't read, a date that ends after the next actual start
(including dates that can be restored), and a time zone or skipped dates on an event that doesn't repeat.
Existing schedules that overlap across a clock change remain readable and can be cancelled.
On read or edit, `validateEvent(data, stored)` lets an unfamiliar rule,
its zone and its skipped dates pass through together unchanged. The repository checks these against the version on the
pod. The host can also replace an unfamiliar rule with a supported one or stop repeating.

## Storage and access

`events/<id>/index.ttl` stores one invitation. `rsvps/` stores one immutable resource per reply;
`invitees/` stores independent InviteAction resources. Event instances are registered in the private
Type Index. The base, per-event folders and invitee records inherit owner-only access. Drafts remain
private. Existing content writes use observed ETags and reject conflicts without retrying stale edits.
During setup, Events protects new containers and invitation documents through `@jeswr/pod-access`
using `setGrants` with a pinned model. It verifies existing containers with `checkOwnerOnly`
and leaves their policies intact. On WAC, invitee records inherit the private folder policy.
On ACP, each invitee record also gets its own policy. The storage client supplies the access
model and the host supplies the ACP dialect from trusted deployment settings.

Publishing grants invitees (or the public for link invitations) Read on the invitation and **Append only
on the reply container**. The public, or anyone holding a link, **never gets Read on `rsvps/` or on a
reply**: link invitations accept anonymous Append only. For invitation-only events a visible guest list is
inherited Read on the replies for the named invited WebIDs (`guestListAvailable(event)`). For link
invitations it is a separate document (`showsGuestList(event)`, see [below](#guest-list-for-link-holders)). Publishing verifies the reply container afterwards and fails closed if it is
readable beyond that audience. Editing a published link invitation withdraws any public (or signed-in) guest-list Read an
earlier version granted, and only that: the organiser's and every named agent's access is kept, a rule that
also covers another agent is refused rather than revoked whole, and nothing is written when there is nothing
to withdraw. Append is never inherited to individual replies. Replies are immutable, so
changing a response writes a fresh resource. Hidden lists are readable only by the organiser. There is no
guest Write grant.

Solid WAC works without a dialect. When an ACP dialect is configured and the client reports WAC,
Events requires positive WAC evidence at the storage root before creation or registration and on
both the invitation and reply container before edits or sharing. An anonymous HEAD response alone
cannot confirm WAC. For WAC-only hosts, omit the dialect to keep support for public link invitations
whose HEAD requests are answered anonymously.

On CSS 7.2, a bare OPTIONS probe returns no access-control Link, so discovery falls back to HEAD
and classifies the `rel="acl"` target: an ACP ACR answers with an `acp:AccessControlResource`
type link, so discovery reports state `available` and model `acp` (a WAC ACL reports `wac`).
Discovery does not report the ACP dialect, so ACP still needs
`createEventsRepository({ fetch, storageRoot, owner, acpDialect: "css" })` from trusted deployment
settings. Passing an existing `storage` client is optional: it skips discovery and must use the
same account and storage root as the authenticated fetch. For ACP, its `features.accessControl`
must have state `available` and `detail.model` set to `acp`. The dialect alone cannot override
discovery.
Events refuses changes to the access model, unknown or mixed models, LWS and unconfigured ACP.
ESS uses separate ACR management policies that the sharing editor cannot preserve, so Events
refuses that dialect on ACP before creation or sharing.

On ACP, Events reserves empty documents and verifies the assigned file and its ancestors before
writing the draft or invitee data conditionally. `invitees(event)` checks the folder and each file
for owner-only access before reading them, just as publishing does. An unconfirmed empty version
or failed cleanup can leave an empty document. The organiser retains Read, Write and Control.
Before publishing or resharing, Events checks the invitation and reply policies and verifies the private event folder
and inherited organiser Control. Existing guest Append must be confined to the reply container.
After publication, Events checks that the active grants cover the intended audience and modes.
Revocation unlinks policies and may leave detached definitions. Events checks active grants for
withdrawal and separately verifies the parent. If the scope reader cannot distinguish existing
Append from inherited Append after a prior revocation, reshare refuses before changing access.

`addInvitees(invitation, guests)` and `removeInvitee(invitation, webId)` change who is invited after
creation. Both are organiser-only and judged from the stored invitation (`cache: "no-store"`, ETag must
match); neither rewrites the invitation document. Adding saves the new InviteAction records first, so nobody
has access without being on the guest list, then grants exactly the new WebIDs what publishing grants
(Read on the invitation, Append on `rsvps/` while it is scheduled, inherited Read for a visible guest list)
and verifies it; nobody else's access is renewed. If anything fails, or the invitation changed meanwhile,
only the new guests' access is withdrawn and confirmed gone and their records are removed again. Removing
withdraws and confirms first, deletes the record, then withdraws once more in case an overlapping publication
or `reshare` read the old list. Failures throw `InviteesError` with `operation`, `accessWithdrawn` and
`listed`. When a removal's first withdrawal can't be confirmed, the person stays on the guest list
(`listed: true`). When only the second can't, they are already off it (`listed: false`): removing them again
withdraws their access without a record, and so do `reshare` and `unshare`. Adding to a draft changes records
only, unless it was published meanwhile: then the new guest's access is granted. Removing withdraws access from
a draft too, because a publication that failed part way can leave some. A link invitation keeps its public access: named guests there are a list, not an audience. Replies a
removed guest sent are kept.

`remove(invitation)` deletes a private draft or a cancelled invitation with its replies, guest list and Type
Index entry. Anything else is refused, as is a folder that holds other files. A cancelled invitation that is
still shared is first withdrawn as `unshare` does (`UnshareError` if that can't be confirmed, and nothing is
deleted). The invitation document goes last and conditionally, so a deletion that stops half way still shows
the invitation and can be repeated. Its replies, and perhaps its guest list, are gone by then. The next edit,
publication or deletion makes the reply folder again, and `create` with the same id, details and guests puts
the guest list back.

Repeat a `create` that failed with the same `id`. It finishes what the earlier attempts left, with the details
and guests it is given now, so a lost answer never makes a second invitation. The repository remembers what it
sent for an id until an answer says it is saved, and carries on only from a stored document that says one of
those things (or what is being saved now); any other is left alone (`AddressTakenError`). An empty document, or
one with broken Turtle, is deleted at the version that was read and started over. `sameEvent` compares two versions.

Policy checks, content writes and grant changes are separate requests. No check locks an ancestor.

The explicit `demo: true` adapter ignores any supplied client and requires the in-browser fixture's
non-enforcement header. It is never selected automatically for real storage and does not establish
actual access enforcement.

Visibility and the guest-list setting are fixed while an invitation is published (`showGuestList`, `hideGuestList`
and `openToLink` change them on purpose). A draft's can be changed by `update`; showing guests each other's replies is
refused (`EarlierRepliesError`) once anybody has replied without knowing that. `openToLink(event)` opens a published
invitation for named guests to anyone with the link: it is withdrawn and made a private draft first, then published to
the public, so a failure leaves it private. Its list of who is coming starts hidden. The way back is `unshare`, an edit,
and publishing again. Saved drafts can be published after confirmation. `unshare(invitation)` stops sharing a published invitation: judged from the stored
invitation (`cache: "no-store"`, organiser-only, ETag must match), it revokes every grant on the invitation
and its replies except the organiser's and confirms that none is left, then writes the invitation back as a private draft, which can be published
again. On a draft it withdraws whatever access a failed publication left; `isShared(invitation)` says whether
there is any. On WAC and ACP alike that covers people who aren't on the guest list, groups, signed-in agents and the
public, whoever granted it, because a draft is private. A rule that also covers the organiser is never deleted.
The same withdrawal follows a failed publication or `reshare`. After the draft write it withdraws access once more, so a `reshare` that read the published
state before that write cannot leave a shared draft. When the check
before the withdrawal refuses, whatever access can be withdrawn still is, and sharing counts as stopped only
if the same check then passes and both documents are proved to be the organiser's alone. It throws `UnshareError` (`sharingWithdrawn`
false: the withdrawal could not be confirmed, and nothing
was written to the invitation, unless `drafted` is true: the draft was written but the second withdrawal could not be
confirmed; true: access is withdrawn but the draft state could not be written, so `reshare` restores
sharing if wanted). A cancelling or postponing edit whose write fails after it closed replies
throws `RepliesClosedError`, only when the invitation was scheduled; its message says the edit was
not saved only for a 412, and otherwise that it may not have been.
Cancellation and postponement revoke guest Append grants before writing the new status;
separate guest Read grants and the organiser's access remain. Reopening replies is deferred.
Publishing is a multi-resource operation and commits state before it widens access: the `published`
state is written first, then the audience's grants. For a named audience, publishing and `reshare` then read
the guest list again (`cache: "no-store"`): anyone who came off it meanwhile loses the access just given, and
anyone new on it gets it. If that can't be done, the publication fails like any other. Publishing or editing a
draft first withdraws any access others have to it, and saves nothing if that can't be confirmed (`UnshareError`
with `drafted: true` and `unsaved: true`). That includes access given outside Events: `onAccessRemoved` is called
when somebody lost access that the same save doesn't give back. `reshare` first withdraws anyone who has access to an invitation for named guests without being
on its list. On failure the repository attempts to revoke
the grants and reads them back to confirm withdrawal. It builds the draft from the original
PUT body and restores it conditionally using the publish response's strong ETag.
If the response lacks one, the repository reads
the invitation again and uses the GET's strong ETag only if the complete RDF graph matches
the original publication. A later HEAD alone cannot authorize rollback. The call throws `PublicationError`
(`sharingWithdrawn` is false only if that confirmation itself failed, which the message tells the organiser
to check; `draftRestored` is false when the draft state could not be written back, and the message then says
to reload because a newer edit may have changed the publication state). `reshare(invitation)` explicitly
shares such a published invitation again; an edit never widens access by itself. `reshare` decides from
the stored invitation, read with `cache: "no-store"` before and after widening: it refuses a missing or
stale ETag with `precondition-failed` before any access change, and never rewrites the document. If it
fails after widening, the grants are revoked and it throws a `PublicationError` with
`operation: "reshare"`, `draftRestored: false` and its own message (no draft restore is attempted; the
invitation is left as stored). An `update()` that cancels or postpones a published invitation closes
replies before its write and again after it, so a reshare overlapping the edit cannot leave reply Append
open on the new status. If that edit's write then fails, replies stay closed (it fails safe) and it
throws `RepliesClosedError`, telling the organiser that `reshare` reopens them. Once the draft is restored, access is withdrawn again: another tab may have let a guest in while the invitation
was published. `sharingWithdrawn` reports that last withdrawal.

`create` writes the guest list before the invitation document, so a creation that fails part way shows no
event rather than one without some of its guests. Repeating it with the same `id` starts over on what is there, or
returns the saved draft if only the response was lost. A failed publication may leave a recoverable private
draft in the organiser's pod.

Documents are created at the location the server assigns: if a pod names a document differently from the
requested name, it is rewritten so its subject IRI matches where it lives.

Type Index registration is best-effort discovery metadata. `create` returns `registrationWarning` when the
invitation could not be registered (for example, a WebID outside the storage, or no private Type Index); the
invitation is saved and fully usable, and `registerInTypeIndex(invitation)` retries.

`publicEventFetch` wraps the caller's credential-bounded transport with guarded-fetch and refuses redirects.
Foreign URLs are read only in the browser. Node consumers must inject a DNS-pinned transport according to
guarded-fetch's contract. Remote descriptions are plain text. Validated HTTP(S) cover images load only on the organiser
detail and invite page, with lazy loading and no referrer.

An event can also keep a small picture itself. `EventData.image` is then a base64 `data:` URL of a JPEG, PNG or WebP
of at most `MAX_PICTURE_BYTES` (120 KiB), which `isEventPicture` recognises; other `data:` URLs are refused. In the
document, `schema:image` names a `schema:ImageObject` at `#picture` whose `schema:contentUrl` holds the picture. It has
the event's own audience, is withdrawn and deleted with it, and can be shown to a guest at once, because showing it
contacts nobody. Every reader of the event downloads it, hence the limit. Writing one needs the `factory` option.

## Guest list for link holders

`guestListVisible` on a link invitation means that the organiser shows who is coming to everyone with the
link. It is off unless asked for. `events/<id>/guest-list.ttl` is then a public, read-only document that only
the organiser's app writes: `dct:created`, and one `schema:RsvpAction` for each guest with the event
(`schema:object`), the answer and a name. It has no WebID, email address, note, number of extra guests, reply
address or time of an answer. When the event repeats, the list says who comes on each of its next four dates (at most 300
guests each), or the last date that went ahead when the series is over. Each entry has the day it is about
(`ev:onDate`, `day` in `ListedGuest`). An event that doesn't repeat lists at most 500. A name that looks like an address is left out (`publicName`). It uses the generated
accessors and no terms of its own. Terms are made with the `factory` option (an RDF/JS `DataFactory`, such as n3's);
without one there are no such lists, and a requested one is stored hidden.

- The invitation says that there is a list before there is one, so guests are told before they answer.
  `dct:created` is when it began to say so, by the server's clock where it gives a date. `listedGuests` leaves out
  everyone whose latest answer is not newer than that: they were told that only the organiser sees it. When the list is missing although the invitation speaks of it,
  `showGuestList` and `reshare` save the invitation again first, so the list starts then.
- `showGuestList` and `hideGuestList` change it for a published event; a draft is changed with `update`.
  Hiding deletes the document, confirms that it is gone, saves the invitation without it, and then checks again. `GuestListError`
  says what failed. `unshare`, a failed publication and `remove` delete it too, and none reports success otherwise.
- Anyone with the link chooses the name on their reply. `removeReply(event, replyUrl)` deletes one reply from the
  organiser's pod; the next `updateGuestList` then leaves it out. Don't update the list while `readReplies` reports `missed`.
- `updateGuestList(event, guests, ensureCurrent)` checks the invitation version before returning an
  unchanged list or writing with the list's own version. On a conflict, the app reads the invitation
  and replies again to build the list for the current schedule. The optional
  `ensureCurrent` callback can throw just before the write if the host has since deleted a reply
  or begun a newer update. Before publishing changed names it receives an uncached listing of the
  reply URLs. If a reply has arrived or gone, the app reads the replies again before retrying the update.
  Hiding the list retries a deletion that meets a newer version up to five times.
  If a server creates the document despite the version condition, Events checks whether the list
  is still meant to be public and removes it if it was hidden.
- `reshare` makes a missing list again. If publishing succeeds but its list can't be opened, the event stays published
  and `guestList(event)` is undefined until `showGuestList` or `reshare` is repeated.
- Guests read it with `readGuestList(fetch, eventUrl, factory)`, which bounds the size, the number of guests and each name.

The list changes only when the organiser's app is open: nothing else can write it.

## Reply trust model

An Append grant authenticates access to the container, **not the WebID in a submitted reply**.
Neither WAC nor ACP proves authorship, so WebID and anonymous claims appear under
**Unverified replies**, separately from the verified tally. Unverified revisions are grouped by claimed WebID, or by guest receipt hash when there is no WebID.
The latest claim is counted only in a separately labelled unverified tally; superseded claims appear
as earlier replies. A claimed WebID or copied guest hash cannot replace any verified reply.
Anyone can copy these public correlation keys, so this grouping does not establish identity.
When the guest list is visible (invitation-only events), any named reader can copy another guest's stored `guestKey` hash into a
newer raw POST, which then replaces that guest's displayed (unverified) reply. Treat a guest's
current unverified reply as the latest claim under that key, never as that guest's own answer.
Unverified claims for a WebID that also has a verified reply are listed only as earlier replies and
count in neither tally nor the capacity estimate.
A successful authenticated POST alone does not prove the submitted agent owns its WebID.

`readReplies` accepts an optional `authenticatedCreator(url, response)` deployment adapter. It
must obtain authenticated creator evidence from a trusted server contract, never from submitted
RDF, a generic HTTP header or a URL that merely resembles the agent's pod. Only an exact match
with the claimed agent sets `Reply.verifiedAgent`. Pure `summariseRsvps` callers may supply that
field only after equivalent verification. The Events UI supplies no such adapter and therefore
makes no verified identity claims. Own-pod link verification is not implemented.

Verified replies use server `Last-Modified` when available, otherwise the submitted `repliedAt`.
The server must keep that metadata outside the appender's control. When server time exists, the claimed time is ignored. Otherwise the claimed time is used.
The effective time must be no more than five minutes ahead of the supplied/current clock. Latest verified reply per
agent wins, with lexical URL ties; the effective server time also flags deadline lateness for both verified
replies and unverified claims.
Additional guests are whole numbers from 0 to 20 and count only for Yes replies in each tally.
Remaining capacity estimates use verified plus unverified going (including additional guests);
the UI explicitly labels this advisory estimate and the separate trust levels.

The browser retains the random receipt key locally, scoped by account and event. `appendRsvp`
serialises only its SHA-256 hash, including on publicly readable guest lists. The hash is a
correlation hint, **not** a bearer credential or identity proof. It groups only unverified revisions.
Clearing browser storage loses the local receipt. Earlier unverified replies are collapsed and
do not affect either current tally. Historical reply files may
contain plaintext keys; readers never use those keys to authenticate anyone. Capacity is advisory.

Replies are created by POST to `rsvps/` with a Slug hint and the server's scoped Location is used
as the receipt URL. The default hint puts the submission time in milliseconds before a random UUID.
This keeps quick changes from one device in order when a server honours Slug and reports the same
`Last-Modified` second for both. A server that chooses its own name still breaks ties by URL.
The subject is generated independently of the final document name. No guest
child Write or inherited Append is needed. `readReplies` returns `{ replies, invalid, missed, total, nextOffset, listingLimited, members }`: individual
malformed, unrelated or over-64-KiB resources increment `invalid`, and files that couldn't be fetched (no answer, or a
server error) increment `missed`, since each may hold somebody's latest answer; container denial
still rejects. The reader reuses fetch-rdf's streaming byte cap (storage-client's `boundedText`
is internal), refuses redirects, and reads at most 200 eligible files per call, with at most
six requests active, in listing order. Solid listings are unordered and can change between reads, so `members` is the
first call's eligible file list: pass `{ offset: nextOffset, members }` to read the next page of
that snapshot without re-listing or re-fetching earlier files (every snapshot URL is still
scope-checked). The UI keeps the snapshot until a refresh, which lists the container again. The UI shows loaded/total files and a Load more control; counts apply
only to loaded replies. Invitation and reply writes are limited to 2 MiB and 64 KiB respectively,
matching their readers. Listings are capped at 2 MiB. Parser/transport safety-limit refusals return
`listingLimited: true`, `total: null` and no replies, with a notice instead of an error state.
Access denials and ordinary listing failures still reject. The organiser view also uses `publicEventFetch` outside demo.
Invitation folders are isolated per read: `list(onUnread)` names each folder it couldn't read, so that a caller can
keep what it knew of it, and the app displays a notice when any fails. Queued
organiser saves continue after React unmount; failures use the shared module-level toast.
A module-level save-settlement signal refreshes remounted controllers for the same event base.
Cancellation preserves owner grants, revokes only non-owner Append-only rules, and refuses mixed
Append rules or rule IDs shared with the owner before making any access changes.
The first cut has no durable outbox and cannot guarantee writes after browser termination.

## Deferred

- All-day date/dateTime choice: generator closed admission rejects sh:or.
- Reopening cancelled/postponed replies.
- ESS ACP and LWS sharing, own-pod authorship verification and cross-device anonymous receipts.
- Durable offline writes and transactional capacity reservations.
- Email invitations.
- Reminders.
- Ticketing.
- Co-hosts.
- Comments thread.

Invitee notification delivery is available through pod-access/notify as an explicit organiser action. The
Offer names the invitation's address and says "You're invited to an event"; it leaves out the event's name and
date, because other people may be able to read an inbox. The recipient sees those by opening the invitation.
Before merging, the lead must arrange the code-quality process's Claude review of this new package.
