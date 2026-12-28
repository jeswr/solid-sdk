<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# Chat model (CHT-00)

Pure RDF model and injected-fetch I/O for CHT-01. Ported from pod-chat's typed
room/message model and Pod Manager's append discipline, using solid-chat-interop
for AS2 and LongChat messages. No hooks, React, shell or suite-sdk imports.

- `describeRoom` / `saveRoomAbout`: the room's `as:name` and `as:summary` (its description, left out
  when empty) on `index.ttl#it`, by its creator only, with everything else in the document kept.
  Written under `If-Match`, with one retry on 412. Direct conversations and SolidOS chats are
  refused.
- `buildRoom` / `readRoom`: `index.ttl#it`, canonical `pc:ChatRoom` +
  `as:Collection`, `vcard:hasMember`; reads legacy `pc:participant` and
  `as:attributedTo` membership too. `joinRoom` / `saveJoinedRoom` only update
  the caller's `chat/rooms.ttl#it` collection; they confer no remote access.
- `invitationRoom(value, storage?)`: wraps `apps/suite/src/lib/chat-invitation-room.ts`, the
  one HTTP(S) Offer target normaliser the shell tray imports directly (so the shell does not
  load this model), throwing `ChatModelError("invalid-input")`. Accept only `chat/rooms/<slug>/` or its canonical `index.ttl#it` subject;
  reject queries, fragments on containers and non-room paths. With storage supplied,
  own-pod rooms must be directly under that storage's `chat/rooms/` directory. Ordinary room
  links use `roomContainer`, not this normaliser.
- `dayUrl`, `dayPage`: UTC `yyyy/mm/dd.ttl`, inclusive backwards date cursor,
  explicit lower bound and bounded number of days. Missing days are empty;
  v1 errors other than 404 propagate. Each returned document keeps its validator.
- `appendMessage`: caller supplies a stable ID, timestamp and author. Returns
  a copy, rejects duplicate subjects. `sendMessage` creates missing year/month
  containers, creates a missing day with If-None-Match, or PATCHes only the new
  subject with INSERT DATA and a strong If-Match. No unconditional writes,
  overwrite fallback or automatic conflict retry. A 412 must be re-read by hooks.
- `editMessage`, `tombstoneMessage`, `turnIntoTask`: copy-on-write operations
  retaining other subjects and metadata. Edits update AS2 and LongChat body
  aliases; tombstones erase bodies and task overlay, preserving author/time/id.
  Task overlays use the SAME message subject and existing wf:Task vocabulary.
  The corresponding I/O functions re-read the original day and conditionally PUT.
- `appendReaction` / `appendUndo` (hand-written for now: the chat-interop codegen profile has
  no Like/Undo shape yet. These Like/Undo field mappings move into the generated
  `@jeswr/solid-chat-interop` model once its codegen flip, sst-m3nr, lands. That move is bead sst-v8od,
  which depends on sst-m3nr. After it, this file keeps only the domain policy below as a thin
  facade): return only a new `as:Like` / `as:Undo`
  subject in the target message's day, retaining the sanitised emoji in `as:content`.
  Reactions are emoji only (`isReactionEmoji`: at most 32 UTF-16 units; digits, `#` and `*`
  only inside keycap sequences, so `👍999` is refused). `appendUndo`
  returns `null` when the same author already undid the Like, so a race with
  another tab is not an error. `readReactions(dataset, document)` ignores
  malformed, non-emoji and cross-document events, and events stored in any
  document other than `document`, and subtracts only Undos from the Like's author.
  `#reaction-`/`#undo-` subjects, and Like/Undo subjects not also typed as a
  message, never appear in `readMessages`; adding `a as:Like` to a message does
  not hide it.
  In v1 rooms, authorship is what the writer claims in `as:attributedTo`: a member with Append
  can write Likes or Undos in another member's name, as with message authorship.
  The author check holds between honest clients only; the timeline caps chips at
  `MAX_REACTION_CHIPS` per message.
  In v1, `react` / `unreact` use only PATCH INSERT DATA with the day's strong If-Match,
  re-reading and retrying one 412. Missing or deleted messages cannot be reacted to.
- `createRoom`: creates parents, then a new room, its advertised WAC
  root ACL, `members/`, each member container and its advertised ACL, then the
  index last (the ready marker). Owner gets Read/Write/Control throughout; v2 members
  get Read at the root and Read/Write in their own container, with defaults. No public
  grants. It does not auto-join the owner or send
  invitations. Failed multi-resource creation may leave an empty/partial room;
  errors propagate, and a retry never overwrites that room or an existing ACL.
  WAC ACL URLs are discovered from Link; unsupported/missing ACL links fail closed.
  On a pod that uses ACP (told by the rules at its root) the same rules are written as ACP
  policies (`room-access.ts`). ACP adds up the rules of every folder above, so before a room is
  made or people are added those are read, and the call rejects with `folder-shared`, having
  changed nothing, when one lets in somebody who is not a member. `ChatModelError.openings` says
  which folder and whom. Rules above the pod's own root are the server's and are not read. Under
  WAC a room's own rules replace those above, so nothing more is read.
- `mendRoomAccess`: rooms made on an ACP pod before Chat wrote ACP hold WAC rules, which let in
  nobody but the owner. It writes them again as ACP, only when the people the old rules name are
  exactly the member list, and resolves to `false` otherwise. `ChatClient.mendRooms` does this one
  room at a time in the background and remembers it per account, room and device.
- `readMessages` delegates to the interop hub, accepting arbitrary named message
  subjects, sorting by publication and ID, and including tombstones for reconciliation.
  Named graphs cannot override fields in the default graph. LongChat's native
  `sioc:content`, `foaf:maker`, `dct:created` and task overlays are supported.
- `parseChat` / `serializeChat`: sanctioned parser/shared Writer; remote JSON-LD
  contexts refused, unsafe serialization IRIs and named graphs rejected.
- `readPreferencesSchema`, `markRoomRead`: preference payload and monotonic read
  markers under `chat.lastRead`; existing pure `countUnread` is re-exported.
  Hooks supply live snapshots (exclude tombstones/revisions), with resolved sender,
  timestamp and mention IDs. Preference transport remains SDK/hook work.

Callers explicitly select the room/storage and inject the authenticated fetch.
All requests refuse redirects and stay in that scope. The server remains the permission authority.

## Latest message of a quiet room

`loadLatestMessage(fetch, room, { reader, map })` opens the newest year, month and day folder of
each member (or of the room itself in v1 and SolidOS chats) and returns the newest message with
text. It reads the index and at most four documents per member, and nothing for a room with more
than `MAX_LATEST_FOLDERS` members. A newest day holding only deleted messages is not looked past.
`loadDayBefore(fetch, room, before, options)` finds the newest day up to `before` in the same way,
so that paging back passes over a quiet time in a few reads.
`loadDayAfter(fetch, room, after, options)` is its mirror image: the oldest day from `after` on. It is
how a conversation opens at a date, or at an old message, without reading back from today
(`state/past-messages.ts`).

## Forwarded messages

A message somebody passed on is also typed `as:Announce`. That activity's `as:object`, where it came
from, is left out on purpose: the address of a private conversation says who has it, and often what
it is called. Other apps show an ordinary message by its sender. The files it names are copied into
the target room first (`lib/text/forward.ts`), because its readers can't open the first room's.

## Polls

<!-- AUTHORED-BY GPT-6.3 Astra -->
A poll is an ordinary message whose text carries the question and the answers, so previews, search,
copies, quotes, forwarding and any other chat app show that text. Beside it the message is an
`as:Question` with its question as `as:name`, and its answers under `as:oneOf` (choose one) or
`as:anyOf` (choose several). Each answer is `<message>-answer-<n>`, with its words as `as:name` and
no type; `<n>` gives the order. A poll has 2 to 10 different answers. Chat shows the message text
if the poll breaks these rules or if another editor changed the text without updating the poll.

A vote is an `as:Like` whose `as:object` values are all the answers a person chose. It has no
`as:content`, so it is distinct from a reaction. Chat appends it to the voter's own member folder
on the day of the poll. A vote needs one author matching the folder owner, one time and a valid
choice for one poll. The newest vote per person counts. Only its author can withdraw it, with
an `as:Undo` in the same document. A shared, writable day cannot establish who voted, so rooms
without separate member folders show only the message text.

Only the person who asked can close a poll. Chat reads the members' days, then adds `as:closed`
and an `as:likes` collection for each answer to the author's day under a strong ETag. Each
`as:Collection` lists the accepted Like IDs as `as:items`, even if the list is empty. A Like still
has to be in the voter's own day and match exactly those choices. Backdating a new vote or
withdrawal cannot change the result. Older polls with only a closing date use the time cut-off.
An unreadable day stops closing. A missing day means no votes from that folder. On a conflict
Chat reads the room and days again and tries once more.

The reads across several folders are not atomic. A concurrent vote may arrive too late. Pod access
rules protect each person's folder from other members. They do not prevent the pod administrator
from changing files, a poll author from omitting votes by editing the collections outside Chat,
or a voter from deleting their own record. A missing or changed choice no longer counts.

Chat disallows editing a poll. Deleting it removes the question, answers and the poll's own result
collections. Chat leaves a collection intact if another subject in the document still refers to it.
The votes stay with the voters and count nowhere. A forwarded poll is its text alone.

## Starred messages

`settings/chat-starred/messages.ttl` in the owner's pod: a `schema:BookmarkAction` for each star,
with the message's address, room, author, time and a line of its text. The folder is shown to be the
owner's alone before a star is added; where it can't be, nothing is written. The author is kept so
that somebody blocked stays hidden without reading the room. Taking a star away also removes what
was said of the message.

## Room layout v2 (sst-l5s6, sst-tgk5)

New rooms and direct messages use `<room>/members/<key>/yyyy/mm/dd.ttl`, where
`key` is the first 32 lowercase hex characters of SHA-256 of the exact WebID,
computed with Web Crypto. UTC dates and message fragments retain the v1 rules.
`buildRoomV2` adds the layout; asynchronous `readRoomLayout` validates hash paths
and owners. The synchronous `buildRoom`/`readRoom` retain the v1 metadata API.
An index with `sioc:space_of` is v2 even if all listed containers are rejected;
it never falls back to reading or writing shared root days.

| Term | Mapping |
| --- | --- |
| `sioc:Container` | A member's write container |
| `sioc:has_owner` | That member's WebID (must be a `vcard:hasMember` or the room creator) |
| `sioc:has_space` | The room's `index.ttl#it` |
| `sioc:space_of` | Room-to-member-container discovery |

SIOC already describes LongChat content and supplies the container/space relation;
no vocabulary terms are minted. Only the exact computed URL with one owner and
the declared room space is accepted. Readers check every author claim, including
LongChat `foaf:maker`, and bind subjects to the fetched document. An authorless
message inherits its container owner; malformed or mismatched claims are dropped.
The page's `dropped` counter reports rejected messages and events for debugging;
search also includes these drops in its skipped-records count. One shared client
limiter bounds member reads across rooms to six concurrent requests; the open room's
timeline reads start before queued search and unread reads. For another member's resources,
404/410 are an absent day (empty, not counted). 403/406/415/501 (501 is CSS's answer when a
stored type has no RDF conversion), invalid N3, malformed or invalid JSON-LD, unsupported
content types and parser-budget failures are empty and each increments `dropped`. fetch-rdf does
not separate body transport failures from parser failures, so a parse-stage cause that is a
TypeError or carries a system code (ECONNRESET, UND_ERR_*) is treated as transport and
propagates; any other parser Error is the writer's content and is isolated. `reader` is required; the reader's own days retain strict errors (404 remains
empty); index, network and other HTTP failures propagate. Merge order remains
publication time then ID.
Search, unread counts and history use those same pages. Files are discovered inside
validated member containers and their date containers through the same limiter.
`loadRoomFiles` returns `{ files, dropped }`, counting isolated member-listing failures;
the client files API returns the file list. Own listing failures remain strict.

Send, own edit/delete and task overlays write only the actor's member day. Likes
and Undos live in the reactor's container on the target message's day (not the
reaction's wall-clock day). A Like may point to another member's message in that
same room/day. `readReactions` takes validated containers and known message subjects
for v2: the actor must own the event's container and an Undo must share the Like's
document and actor. Creating a missing reaction day uses If-None-Match; subsequent
events use conditional INSERT DATA with one conflict retry. Edits/tombstones use
copy-on-write PUT with a strong If-Match. `removeMessage` is the explicit owner
moderation operation and preserves the original author.

The trust root is whoever controls the storage hosting the room. The index's creator
is a claim, not proof of storage control; this client does not check `pim:storage`.
With the documented v2 ACLs enforced by that storage, members cannot forge other
members' messages or reactions. The storage controller and the ACL's owner can write
in every member container, including for moderation. LongChat/SolidOS clients do not
read v2 member containers (v1 paths were
already not SolidOS-shaped). Existing v1 rooms retain shared days, member
Read/Append, owner-only client edit/delete, and claimed authorship: client-side
author checks hold only between honest v1 clients.

A v1 member has Append on the room and can append SIOC descriptors to the index,
making clients read that room as v2. V1 authorship was already only a claim; v2
layout detection trusts the index writer and does not upgrade legacy ACL guarantees.
Resuming creation with no index refuses (`unsafe-acl`) an existing root ACL that grants any
mode other than Read (Append, Write, Control or an unknown mode) to an agent other than the
owner, an agent class or a group, before creating member containers or publishing a v2 index.
Every subject with `acl:mode` counts, typed `acl:Authorization` or not.

The SIOC member-container accessors remain in `layout.ts` until they move to the
generated model under sst-m3nr.

## Removing people, deleting attachments, SolidOS chats (lane 9 round 3)

`removeRoomMembers` (v2, creator only, never the creator, never a DM) unlists people first under
If-Match (rerun on 412), then runs the same access recheck as `addRoomMembers`, so the removed
lose Read everywhere and Write on their folder; an unconfirmed recheck rejects with
`access-unverified`. The rules that the recheck read, the owner's own on the room and on each
member folder included, and on ACP those of the folders above, are then looked at for a way in
that is left: `access-elsewhere`, with `openings`. `repairRoomAccess` does the same for anyone who
is not a member. Exclusions and denials count only when they are certain to apply. An add reads the descriptor again before each ACL sync and reruns on a
changed version, so an add started from the list before a removal (another tab) cannot grant the
removed person access again (review L3). Their folder stays described: `readRoomLayout` returns it in
`formerContainers`, which only read paths use (`readableContainers`: messages, reactions,
files, creator moderation). `deleteAttachment` deletes only a Chat-named file directly in the
actor's own v2 member folder; with `{ moderate: true }` the creator may delete one directly in a
former member's folder (review L2). A removed person's live notification channel (WebSocket or
Solid Notifications) may keep delivering change events on servers that check access only when
it is opened (review L5): that is the pod server's to enforce, not the app's. A SolidOS chat (`index.ttl#this a meeting:LongChat`, days in
`yyyy/mm/dd/chat.ttl`, untyped `wf:message` links, `dct:isReplacedBy` edits) reads as a
`solidOs` room; every write path refuses it with `read-only`. solid-ui writes an edit as a new
message R in the original's document, not linked by `wf:message`, with
`mostRecentVersion(old) dct:isReplacedBy R`; a delete is the same with `R schema:dateDeleted`
(no `dct:replaces` is written). `readMessages(dataset, { solidOs })` follows that chain (at most
`MAX_SOLIDOS_VERSIONS` steps, stopping at a loop) and shows the newest version's text and deletion
in place of the original. A step is followed only to a version in the same document with the same
`foaf:maker` that the chat does not link with `wf:message` (solid-ui never links an edit), so
pointing someone's message at your own, or merging two of their real messages, fails, and a
message that claims to be replaced by someone's message cannot hide it. SolidOS authorship cannot be verified, though:
anyone who can append to a SolidOS chat can write a `foaf:maker` naming someone else. Other rooms
ignore `dct:isReplacedBy`.

## Blocked people

`settings/chat-blocked/people.ttl`, in a folder of its own:
`<#it> a as:Collection; as:items <#block-…>`, each `a as:Block; as:actor <owner>; as:object
<person>; as:published`. Only Blocks whose actor is the owner count. `saveBlocked` calls `secure` on
the folder before each write, which seals or checks it and throws `PrivateContainerError` when
others can read it: nothing is then written, except that unblocking is done in place. It writes
under If-Match (or If-None-Match for the first), once more on a 412; unblocking removes every record
of that person. A list at the old address, `settings/chat-blocked.ttl`, is still read, and moved and
deleted by the next write (`former` says it is still there).

## Read receipts ("Seen")

`members/<key>/seen.ttl`, in the member's own folder of a v2 room: `<#it> a as:Read; as:actor
<member>; as:object <room index#it>; as:updated; as:published`. `as:updated` is the time of the
newest message by somebody else that they have read, `as:published` when they had read it. Only the
folder's owner counts as the actor. A time in the future is read as now, and `saveSeen` moves the
time forward only, under If-Match (once more on a 412). No lister of messages, files or previews
reads the file. Rooms without member folders and SolidOS chats have no receipts.

## Typing

<!-- AUTHORED-BY GPT-6.3 Astra -->

`members/<key>/typing.ttl`, in the member's own folder of a v2 room, only while they write a new
message: `<#it> a as:Create; as:actor <member>; as:target <room index#it>; as:startTime;
as:endTime`. It contains no draft text. The note lasts 14 seconds. Chat refreshes it every
8 seconds while the person types and stops after 6 seconds of silence, on send, clear, blur,
going offline, hiding the page or leaving the room. A best-effort keepalive DELETE uses the
strong ETag from the last successful PUT so a second tab's newer note survives. When a write
fails or returns no strong ETag, Chat lets the note expire. Expiry also covers a browser
that exits before it can send the deletion.

The actor must match the verified folder owner and the target must be this room. A different
end time counts for 14 seconds by the reader's clock. On the first read, or after 14 seconds
without a successful read of that member's note, Chat checks that it expires within the next
minute. Typing notifications refresh only those notes. Switching
typing off withdraws the current note and stops both sharing and reading. Rooms with no
other members or more than 32 others, rooms without member folders, SolidOS chats, threads
and demo pods have no typing indicators.
