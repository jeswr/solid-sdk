<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->

# Chat client

`new ChatClient(fetch, storageUrl, webId, publicFetch = globalThis.fetch, displayName?)` is the framework-free application facade.
All RDF operations delegate to `../model`. Room and day transport stays inside
the storage origin and path and refuses redirects. LDN discovery/delivery uses the session fetch
through pod-access’s public-HTTPS, redirect-refusing guard;
preference transport is isolated in `preferences-store.ts` until the SDK preference API lands.

- Joined room failures remain navigable error rows. Day pages retain tombstone placeholders
  and expose the backwards UTC cursor. Authorship checks use the client's previously loaded
  messages; unknown subjects fail closed before any edit/delete request.
- Appends use stable IDs and retry exactly one 412 after reading the winning document.
  The Chat outbox uses `@jeswr/solid-offline`'s IndexedDB queue in Chat's own namespace, one
  per WebID and storage root (`chatOutboxNamespace`: its own database, BroadcastChannel and
  Web Locks replay; each intent also records its storage URL, which decoding checks). The root
  is compared and hashed in its `new URL().href` form, so a profile that spells it differently
  between sessions finds the same queue; rows queued under the exact-string hash used before
  are moved over once on mount (`formerChatOutboxNamespace`). So a
  session on another storage of the same WebID never sees or fails these rows. Chat never
  replays the shell's queued writes and the shell's sync sheet never lists chat intents. Its
  guard policy covers only day documents under the pod's `chat/` container. Composer drafts
  remain in guarded localStorage envelopes keyed by WebID and room. Restored entries retain
  their stable IDs and timestamps; any active Chat tab flushes waiting sends after hydration on
  mount, on `online`, and whenever the queue changes with entries waiting or left mid-send by a
  closed tab. Offline failures stay "Sending…" until reconnection; any failure while online
  (including 5xx, 429, fetch errors and pod discovery) fails the row, which shows Retry and
  Discard. Transient ones (fetch errors, 429, 5xx, a failed discovery) are also retried
  automatically after 2, 4, 8 and 16 seconds (`AUTO_RETRY_DELAYS_MS`); a delivery or the
  person's Retry starts that sequence over. Other failures (a 4xx) wait for the person. The pod client is created once per connection. Without a working IndexedDB (no
  factory, a failed open, or a failed enqueue) rows are kept in memory and sent directly, with
  the same Retry and Discard; each also keeps a copy in the legacy localStorage envelope until
  it is sent or discarded, so it survives Chat unmounting or a reload. A row for a room outside
  the user's storage keeps no copy (it says it wasn't saved for offline sending), and the import
  skips a copy whose row this tab is already sending directly. With Web Locks each copy also names
  the tab that wrote it, which holds a lock named after itself while open: neither the import nor
  another tab without IndexedDB takes a copy whose tab is still open, so it is not sent twice; a
  copy whose tab closed is taken by the next mount (sst-5c53). Legacy localStorage queues are imported once (including failed
  status); a rejected entry is skipped, and every processed per-room key, including empty,
  invalid or non-array ones, is removed. Successful and timeline-acknowledged entries are pruned
  from IndexedDB. Signing out keeps an account's unsent text on this device (queued messages,
  legacy queue copies and drafts) and the sign-out notice says how much waits
  (`countUnsentChat`), with a Discard action (`discardUnsentChat`). The queue is per WebID and
  storage and is left out while another account on both still signs in; drafts and legacy copies
  are per WebID, so they are counted once, and only when no account of that WebID remains.
  Resetting the demo pod deletes the demo account's unsent text outright. A discard also
  reaches queues under older spellings of the storage root (only their rows for this root),
  deletes each queue's database once it is empty (under the queue's Web Lock, so never with a
  row another tab just queued; without Web Locks the empty database stays), and runs under the
  one-time move's lock, so a move in another tab cannot write back a row it read before the
  discard. A former-namespace row whose body reads as missing is dropped by the move.
  A resend reporting `ChatModelError("duplicate")` confirms delivery. Web Locks serialize
  replay across tabs; without them the SDK serializes within a realm, and the model's duplicate
  check and conditional day writes protect stable message identities during competing replays.
  Discard removes the queued intent across tabs. A request already in flight in another tab
  may still post the message (the Discard notice says so); discard does not retract a message
  from the room. A message written more than a day ago (`STALE_INTENT_MS`) is never delivered
  by itself: the room's members or access may have changed since, so its row fails with Retry,
  and Retry in that tab is the confirmation that sends it to the room as it is now.
- Messages expose `reactions` aggregated by distinct actor and emoji, with `reactedByMe`
  for the current WebID. `react(room, messageId, emoji)` reads the current day and toggles
  one Like on, or appends Undos for all matching active Likes by that WebID (re-reading the
  document when a PATCH response carries no strong ETag). Other
  participants' Likes remain intact; deleted messages are refused. Timeline chips and
  the emoji pickers invalidate messages after successful writes. `people` lists who reacted, the
  reader first; nobody blocked is in it or in the count.
- `send` takes `forwarded` for a message passed on; `starredMessages()` and `saveStar()` read and
  change the account's stars; `dayAfter()` finds the first day with messages from a date on (see the
  model README for all three).
- DMs have an empty name, exactly two members and a deterministic SHA-256 slug. Existing
  joined DMs reopen. Colliding DM creators load and verify the winner's exact membership,
  with bounded retries while its index is being written; they never suffix a DM.
  Named rooms fold to ASCII slugs with collision suffixes.
- Newly created rooms and DMs send a pod-access AS2 `Offer` to each distinct member except
  the creator, after ACL, index and owner join succeed. The object is the room **container URL**,
  matching `Room.url`, `inviteLink` and `join`; incoming `index.ttl#it` subjects normalize to that
  container. `createRoom({ name, members, signal? })` and `createDirect(webId, { signal? })`
  return `Room & { invitations: { webId, delivered, reason? }[] }`. Recipient discovery (the
  GET of each member's profile document) goes through `publicFetch` with `credentials: "omit"`;
  only the inbox POST uses the session fetch. Delivery runs at most four active recipients, with
  no retries. Failures (including cancellation after
  creation) are values. Once writes start, cancellation cannot interrupt ACL/index/join;
  leaving the form lets delivery finish and failures still reach the global toast, while
  late navigation is fenced. Copy-link fallback is offered only for recipients within this
  pod's credential boundary. Reopened and competing DMs never re-invite; a resumed,
  interrupted DM invites its peer after its index and owner join complete.
- `send(room, text, { inReplyTo })` sends a thread reply (`as:inReplyTo`); the parent must be
  a message of the same room. The outbox stores `inReplyTo` in the queued intent. `attach(room,
  file)` uploads a file (at most 25 MB, a safe prefixed name, never stored as RDF) into the
  sender's member container (v2) or the room (v1) with `If-None-Match: *` and returns its URL;
  messages link it in their text, which `has:attachment` matches. `addMembers(room, people)` (the
  creator, v2 named rooms only) grants Read on the room and every member container and Write on
  each new member's own container before listing them in the descriptor, then invites only the
  added people. (Claude Opus 5.5)
  Each ACL keeps the rules Chat does not own (only `#owner`, `#members` and `#writer` are
  rewritten). After any ACL was touched, access is rechecked against the member list on the pod;
  when that cannot be confirmed the call rejects with `access-unverified`, and
  `repairAccess(room)` runs the recheck again (the Add people dialog offers it as "Check
  access"). It rejects with `access-elsewhere` while the owner's own rules, or on ACP a folder
  above, let in somebody who is not a member; that leaves a mark of its own (`elsewhere`), which
  does not stand in the way of adding people. A failed add removes the empty folder it made. The recheck manages only the folders
  under `members/` that carry a member-container name (32 hex digits), and writes an ACL only
  at an address inside the room or member folder it governs. The room is marked "access needs
  checking" in local state (per account and room, in localStorage) before an add or a recheck
  starts and until one confirms, so its creator sees a "Check access" prompt in the room after a
  cancelled dialog, a reload, or a tab that closed part-way. (Claude Fable 5.2)
- `invitations({ signal? })` reads the current WebID's LDN inbox through pod-access and the
  session fetch and returns `{ invitations, truncated, ownUnchecked }`. It reads at most 300
  new inbox children per scan (in listing order): the client's reader remembers every child it
  has read (pod-access `remember`), so each later scan reads only the next 300 unread children and
  an inbox flooded with junk is read a page per scan instead of hiding later invitations for good.
  It keeps Offers with HTTP(S) room containers or canonical index
  subjects, omits joined rooms and de-duplicates by room URL. A room URL longer than 2,000 characters is
  dropped by the normaliser. The client applies no row cap: it
  returns every candidate, each with an explicit `verified` flag, verified rows first. Verified
  means "the room exists in the user's pod and a claimed sender, other than the user, is a listed
  member". It does not mean that sender sent the Offer: `as:actor` is not authenticated, and the
  user's own WebID is never accepted as a verifying claim. Offers are kept per room and claimed
  sender, so a newer Offer never replaces another sender's: an unverified row carries `actor`
  only when every Offer for the room claims the same sender, and otherwise `senders`, the number
  of different claims, which the UI shows as “Invitations claim N different senders”. Unverified rows
  (foreign rooms, own rooms whose index could not be read, and own rooms the check budget did not
  reach) follow, own-pod ones first, ordered by room URL, never by the poster-supplied
  `as:published` date. The poster does choose room URLs, so they can influence which unverified
  rows come first; nothing is hidden by that, because “Show all” reveals every row. Verified rows keep
  inbox order, which is newest first by that poster-supplied date; that order is cosmetic. No
  limit is keyed on a claimed sender or any other poster-chosen value. `truncated` means only
  that the scan itself was cut off: the inbox held more children than were read, or more than 100
  existing own rooms still needed a check, so the check budget ran out. The UI shows a static notice then,
  with a “Read more” button that runs the next scan.
  `ownUnchecked` is true when the own rooms listing failed.
  Dismissals are keyed by the inbox items behind a row (`notifications`, server-assigned inbox child URLs), so a later Offer for a dismissed room shows the row again; a scan that names no items falls back to the room URL. They keep at most twice the scan limit (600) keys and never evict a key the current scan still returns; only keys the scan no longer returns are trimmed, oldest first. Each dismissal offers Undo in a toast. The invitations list applies local dismissals first, then shows every verified row and the
  first 20 unverified rows; when more remain it shows a static notice with a “Show all” button
  that reveals the rest in a bounded, scrollable list. With the pod-access
  reader, a missing inbox and any profile discovery failure are empty; inbox listing 5xx/network
  errors propagate. Concurrent callers (the sidebar and drawer copies) share one in-flight scan;
  each keeps its own cancellation, and the scan is aborted only when every caller has left. Scans
  run one at a time. A join or leave starts a fresh scan for later callers, because a scan started
  before it read the old joined rooms.
  Own-pod claims are verified only for rooms that exist: the scan lists the user's own
  `chat/rooms/` container once and checks, through `room()` (pod scope retained, at most four at
  once, at most 100 index reads), only claimed rooms that appear in it, so forged claims for missing or
  repeated rooms cost nothing. A room whose check is still cached costs no read, and the rooms that
  need one are taken in room-URL order, never in the poster-chosen `as:published` order, so newer
  claims for other existing rooms cannot keep a genuine room from being checked: a room past the
  budget is listed unverified and the next scan checks it. The listing is read through the pod-scoped fetch, capped at 1 MiB,
  and its URL is built from the normalised storage root (trailing slash guaranteed). A listing
  failure of any kind (403, 5xx, non-RDF, oversized) does not reject the scan: foreign rows stay,
  own-pod claims come back unverified without any room check, `ownUnchecked` is true, and the UI
  says “Invitations to rooms in your pod could not be checked.” Results are cached per room for five minutes while the inbox still offers it, so
  neither copy nor a focus refresh re-reads an index meanwhile, and a room fixed later is found
  without a reload. Own-pod claims are kept per room and
  sender before de-duplication: a room is listed with the newest claimed sender who is a loaded
  member, and dropped when no claimed sender is. An own-pod room whose index fails with a 4xx
  (other than 401, 408 and 429) or holds no room is dropped too, because the owner creates their
  own rooms and is never invited to them. Unreachable and 5xx rooms stay listed, unverified. A scan makes at most 1
  (joined rooms) + 1 (inbox listing) + 300 (inbox children) + 1 (own rooms listing) + 100 (room
  indexes) requests, plus inbox discovery. The sidebar routes to the existing Join flow; Join
  requires loaded room membership, and a non-member is told why.
  Actors remain sender claims: labels say “Invitation claims to be from <host>”, with no
  profile requests.
  One normaliser (`apps/suite/src/lib/chat-invitation-room.ts`, wrapped by the model's
  `invitationRoom`) accepts only HTTP(S) `chat/rooms/<slug>/` containers or their canonical
  `index.ttl#it` subjects, with no query. Own-pod paths must be directly under the storage's
  `chat/rooms/`. The shell tray uses the same module without loading Chat's model. The room
  route keeps its earlier pod-scoped container check, so existing rooms elsewhere still open.
  A verified row links to its room. A row for a room in another pod reads “Room invitation
  (<host>/<slug>)” and links to the page that asks before anything is requested (see “Rooms in
  other pods”). An own-pod claim whose room could not be checked is plain text, “not checked”.
  Host and slug only, never the poster's whole URL, with no metadata fetch. Unverified
  rows are listed after every verified one, and Dismiss names them by host and room slug. A room
  in the user's storage spelled with different percent-encoding is treated as a room in another
  pod. The verified and unverified lists each
  collapse behind a count above three; above three shown invitations, “Dismiss all N
  invitations” dismisses every shown row. The heading leaves with the last row once focus moves
  off it, and stays whenever a notice is shown.
  Dismissals use the shared account ID set with Chat's key prefix and an identity-checked
  envelope, retaining at most 600 keys (twice the scan limit, never evicting keys the current scan returns) in guarded localStorage keyed by WebID; inbox
  resources are never deleted. Sidebar and drawer copies synchronize local dismissals. Leaving a
  room dismisses the invitations to it and reads the inbox at once, so what is stored is those
  items and not the room: an invitation sent after leaving always shows.
  A single reader per client retains profile/inbox discovery. Mount, explicit retry/join and
  focus refreshes (30-second throttle), and one every two minutes while Chat is on screen,
  expose failures as a small inline retry. A creation's delivery-failure toast is dropped when
  the shell account or session changed while it ran. The demo inbox e2e seeds an Offer at
  fixture level; two-user delivery belongs to sst-rn91.
- `chat.settings`, in the same file, holds what follows a person between devices: whether they
  want desktop alerts, and which rooms are pinned, muted, archived or marked as unread.
  `changeSettings(update)` and `markRead` each keep the other's part, except that `markRead` also
  clears the room's unread mark, in the same write. `unmarkRead` undoes it, unless the room was
  read further since. Entries that can't be read are left out.
- `describeRoom(url, { name, description })` changes what a room says of itself, for its creator
  in their own pod only; `isAccount(webId)` says whether anything usable answers at an address,
  and is undefined where Chat may not ask.
- `chat.lastRead` lives in `settings/chat-preferences.json`, with schema validation,
  conditional writes and one conflict merge using monotonic markers. Unread counts cover
  the newest seven-day page, excluding own messages, deletions and edit revisions. Rooms
  are counted concurrently under the shared read limiter, behind the open room's timeline.
  Read markers advance only to confirmed messages rendered in the timeline.
  `roomSummaries(rooms)` returns that count with the newest message of the same page, so the
  conversation list's previews cost no extra reads. For a room with nothing in those days,
  `latestMessage(room)` finds the newest message through the room's folders (`loadLatestMessage`
  in the model), once per client; the list asks for at most `MAX_QUIET_ROOMS`, two at a time.
- Own messages become tasks using the existing same-subject overlay and `wf:dateDue`.
  Somebody else's message becomes a linked personal task under `tasks/`, since room members
  with Read/Append cannot rewrite the original day. Edit/Delete and the composer edit shortcut
  are available for own messages to members with a validated v2 container, and only
  to the room creator in v1. V2 owners have an explicit “Remove message” action
  (`moderate`) for other members’ messages. Joining records a room locally and
  never grants remote posting rights.
- Profiles are parsed by the model and cached per client. Profiles outside the storage path
  use the separately injected public transport with credentials omitted and redirects refused,
  and 5 s to answer. Asking somebody's server tells it who is reading, and when, so a person only a
  room in another pod or an unverifiable author names (see “Rooms in other pods”) is asked about
  only on the room's host, one's own host, or when they are in Contacts (`inContacts`). Anyone else
  shows as `personLabel`. People in one's own rooms, or whom the reader chose to write to, are asked.
  Message URLs are linkified;
  preview metadata, images and arbitrary link destinations are never fetched.
- `search(source, { days = 30, maxRooms = 50, timeZone, signal? })` searches only joined rooms,
  in their listed order, with four room reads at a time, including metadata discovery. Search
  refreshes joined membership and reuses resolved room metadata when available. Positive integer budgets default to
  30 UTC day shards and 50 rooms; callers can choose smaller or larger budgets, with days
  capped at the model's 366-shard maximum. At most 200 ranked results are returned. `truncated`
  reports omitted rooms, older day pages or results; `truncationReasons` identifies `rooms`,
  `days` and/or `results`, and `searchedDays` gives the actual day budget. Valid creation dates
  stop history reads at the room's first day. `records` identifies the engine's 100,000-record
  snapshot bound separately from the 200-result limit.
  Cancellation reaches discovery and day fetches.
  `searchedRooms` counts successful room
  loads; unavailable indexes/day pages appear in `skipped` without discarding other rooms.
  `in:` accepts an exact room URL or an exact, case-insensitive joined room name (quote
  names with spaces, e.g. `in:"Book club"`). A direct message also matches the other member's
  already-resolved display name. Results and skipped rooms carry `isDirect` and `members`, so the UI
  names a direct message after the other person. Duplicate names resolve to the first listed room;
  negated room filters follow the same rule. Positive `in:` filters load only those rooms,
  including rooms beyond `maxRooms`. Rewritten queries are validated before message reads.
  Filters never discover or join other rooms. Author names use resolved cached profiles,
  falling back to WebIDs; search never waits for pending profiles or fetches new ones. The
  session's display name seeds the current user's name.
  Malformed text/names are repaired to well-formed Unicode and names are bounded to the
  engine's field limit. Records with oversized text/identifiers, invalid timestamps, or IDs
  outside the loading room's HTTP(S) container are counted in `droppedRecords` and excluded.
  Duplicate IDs prefer the most specific owning container, then listed order; failures retain
  listed order regardless of request completion.
  Foreign notes without authors/timestamps use “Unknown author”/the Unix epoch. Deleted
  notes and tombstones are excluded. The searched and quoted text is what a reader sees
  (`messagePlainText`): a chip is its title and an attached file its name, so the address behind
  either never matches; a plain link keeps its address. Attachments and reply relations are not yet represented
  by this client, so `has:attachment` and `is:thread` do not match; text link/mention filters
  use the pure engine. Query and zone failures propagate as its typed `SearchError`.

`solidOsChats()` lists chats SolidOS registered in the owner's type index (`meeting:LongChat`,
private and public, through `@jeswr/pod-type-index` and `createPodClient`). It is read-only:
only an in-pod `<folder>/index.ttl#this` registration counts (`solidOsRoom`), at most
`MAX_SOLIDOS_CHATS`, and only folders that read as a SolidOS chat are returned. A profile
outside the storage gives none. The sidebar lists them under "Made in SolidOS" when they are
not already in the room list (`test/chat-solidos-discovery.test.ts`).
Member, author and DM names fall back to `personLabel` (host, or user and host on a shared
host), never the WebID.

`test/chat-client*.test.ts` exercises the facade against the demo pod, including LongChat,
UTC midnight, competing writers and preference conflicts. The client and model retain
100% per-file coverage. Hook, outbox and DOM behavior are covered by `chat-state`,
`chat-outbox` and `chat-components` tests; `e2e/chat/chat.spec.ts` supplies all six browser projects.

## Sending queue and the session fence

Pending messages live in a per-account (WebID and storage) offline queue, `ChatOutbox`. Its
`active()` fence is the shell session's liveness check: while the account is switched away,
signed out or expired, no replay trigger (flush, kick, cross-tab change, `online`) does anything,
rows stay waiting, and a cheap timer (no requests) retries them when the session is usable again.
A send cut short by a same-account session rebuild stays pending, and a flush requested during a
pass runs once that pass ends.

## Rooms in other pods

Chat sends nothing to another pod until the person agrees to open that exact room.

- **Consent.** `remoteRoom` accepts only an `…/chat/rooms/<slug>/` folder outside the own storage,
  in one spelling. `RoomGate` shows the page that names the host, the address and who an invitation
  claims to be from, and uses the shared `OpenSharedLink` and `session.grantResource`. The answer is
  kept in `RoomGrants`: one entry per room, never a wider path. It is not stored. A reload, a
  sign-out or a change of account closes every room (`roomGrantsFor` is keyed by the session
  version, account, WebID and storage), and Chat asks again in the list or the room.
- **Transport.** `ChatClient.at(room)` is the only way to a room. For one elsewhere it throws
  `RemoteRoomError("closed")` before any request, or returns `remoteRoomFetch`: scope-checked on
  every request, no redirects, the consent checked when each request is sent, 15 s to answer
  (120 s for a file), a request budget per operation, four at a time per host. Closing a room aborts
  what is on its way. The outbox sends through the same call, so a retry after leaving goes nowhere.
- **What is read is hostile.** 1 MiB a document (a larger one is dropped like unreadable data), 200
  members and files, 5,000 messages a page, 20,000 characters a message, one-line names without
  direction overrides, times held to the day a message is stored under and never later than now, and
  only messages inside the room. Creator controls (add, remove, moderate, repair access) need the room to be in one's
  own pod. A profile is never asked of a private or local address (`publicHost`), nor of a host
  that only the room's member list, creator or message authors name (see Profiles above). The same
  goes for authors in old-format rooms in one's own pod, and for members of SolidOS chats.
  At most 500 people are asked in a session (`MAX_PROFILES`).
- **Whose conversation it is.** Whoever keeps a room writes its member list, so a room elsewhere is
  the direct conversation with somebody only when it is inside a storage (`pim:storage`) that their
  own profile declares. `directOf` alone decides, and sets `isDirect` for the list, avatars,
  `createDirect` and the new-conversation page. Until it is known, or when the profile says nothing,
  the room is an ordinary one named by its host (`roomTitle`), and `claimedPartner` keeps what it
  says of itself. A profile that failed is asked for again after a minute. Choosing to write to
  somebody lets their profile be asked for, so `createDirect` decides again. List rows show the host.
- **Unsent messages** to a room elsewhere are never queued. Their text is kept on the device from the
  moment of sending until delivery or Discard. After a reload the row shows as not sent, and only
  Retry, with the room open, sends it.
- **Isolation.** `joinedRooms` never waits for another pod. `RemoteRooms` (state) reads each open
  room on its own and asks a failing one after 30 s, doubling to 10 minutes. The name shown while a
  room is closed is this device's copy (`ChatLocalState.knownRoom`), removed on leaving.
- **Files** are saved from Chat as downloads under the room's consent; images show inline by the
  same rules as in one's own pod.

## Updates

A demo pod reports its own changes. A pod on a server tells a page about changes only when the page
is returned to, so the open conversation is looked at every 2 s while people are talking, every 5 s
a little later and every 10 s once quiet, backing off to 2 minutes on failure, and never while the
page is hidden or offline. Other conversations' messages of today are looked at every 15 s, and the
list is read again every minute. The full table is in `../../state/live.ts`.

## Looking for new messages, and read receipts

`news(room, { days, people })` says whether anything on those days differs from what `messages`
last read, with one conditional request for each person and day (`DocumentMarks`). `newsElsewhere`
does the same for the list, within a number of documents. How often they are asked, and when the
pod's own notifications are used instead, is in `../../state/live.ts`.

`client.receipts` (`Receipts`) writes and reads "Seen" (see the model's README). `mark(room, at)`
writes how far the reader got, only when that takes in a message by somebody else since the last
time. `want` names the newest own message on screen, and `refresh` asks only the members who have
not been known to read it. It never rejects. Nothing is written or read while the setting
(`ChatSettings.receipts`) is unknown or off; `withdraw` takes the reader's own receipts back. Nothing
is written in a direct conversation with somebody blocked, and nobody blocked counts as a reader.
Rooms with more than `MAX_SEEN_MEMBERS` others have no receipts.

## Blocking and reporting

- Blocks are `as:Block` activities in `settings/chat-blocked/people.ttl` in the owner's pod (model
  README), with a copy in localStorage so nothing shows while they load. The folder is shown to be
  the owner's alone before each write (`src/lib/private-container.ts`). When it can't be, nothing is
  written: the block is kept on this device only, the interface says so, and the next block the pod
  can keep takes it along. `setBlocked` leaves blocked people
  out of unread counts, previews, reactions and search. Their messages stay in `messages()`; the
  timeline collapses them. A direct conversation with them, a room elsewhere that claims to be one,
  and invitations that name them alone, are not listed. The person is not told and keeps whatever
  access they have. Addresses are compared however they are spelled (`AddressSet`).
  The name they had when blocked is kept on this device, so the list does not ask their server.
- Anything outside Chat that shows what people send calls `loadBlockedWebIds(session)`
  (`state/blocked-list.ts`) and leaves out senders in the set. It adds this device's blocks to the
  pod's, and answers from this device's copy when the pod can't be read. It never rejects.
- `report` sends one `as:Announce` of the message to the room's creator through the shared
  notifier, with the reason, note, address and quoted text as its content. There is no flag verb
  in the notifier's vocabulary. Nothing goes to anyone else. A room elsewhere names its own creator,
  so it is offered only when the room is in that person's declared storage (`keeps`).

## Pictures of people

`photo(webId, signal)` reads the picture somebody's own profile gives (`vcard:hasPhoto`, else
`foaf:img`), typed by its first bytes, at most 5 MB. It never asks for a profile: it uses one that
`profile` has read, or one's own. A picture in one's own pod is read with the session; any other
without the account, cookies or a referrer, and without following redirects. On the profile's own
host that tells nobody anything new. On another host it is read only for a contact (or oneself),
because whoever wrote the profile could otherwise see who looks and when, as with a tracking
picture in an email; a private address is never asked.

`roomFiles(room)` is `files` with the `dct:modified` the pod gives each file, for the details panel.
