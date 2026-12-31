<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
# Mail model (MAI-00)

The RDF model comes from `@jeswr/solid-mail`. Local compatibility modules re-export its
`Message`, `Thread`, `Folder`, `Attachment`, `MailboxDataset`, well-known folders,
vocabulary constants and complete-document serializer; `io.ts` re-exports its `parseMailbox`.
Existing app import paths keep working. The entity wrappers use the package's generated core.
Reads are stricter on malformed or third-party RDF than the old hand-written model (for
example a language-tagged subject or an `xsd:date` timestamp drops, and a blank-node message is
skipped); see the package's [exact divergences](../../../../../../../packages/solid-mail/README.md#exact-divergences).
Data this app writes is unaffected.

`@jeswr/pod-connectors/mail` owns the shared framework-free MAI-01 path slugs, reserved
system-folder titles, linear HTML-to-text scanner and MIME address conversion. `paths.ts`
resolves those relative slugs with `new URL` while preserving its existing URL/identifier
validation. MailStore I/O, operations, importer orchestration, drafts, helpers, paths,
Type Index handling and HTML text helpers remain local. The standalone app still uses its
older layout without an account segment. `TypeIndexDataset` remains a local live typed wrapper.
Use `parseMailbox` and `serialiseToTurtle` for complete-document round trips.

Construct `new MailStore(authenticatedFetch, storageRoot)`. All I/O takes this injected
transport, checks pod scope (including redirects), and preserves validators. Existing writes
require a strong ETag; creates use `If-None-Match: *`. `MailError` exposes `code` and `status`.
Network/parser errors retain their original cause. After any conflict or partial write, reload.
Inline JSON-LD contexts are supported; remote contexts and `@import` are rejected before parsing
because the RDF parser cannot apply the scoped transport to its context loader.

`loadFolders`, `loadThreads` and `loadThread` return hook-free data. A missing folders
container is treated as empty; referenced documents that return 404 are skipped. Thread
metadata returning 401, 403 or 410 also degrades to orphan rows; other errors surface.
Each folder message not covered by a loaded thread gets its own
single-message row: `{ id: message.value, thread: undefined, messages: [message] }`.
Real thread rows use the thread IRI as `id`. Paging sorts both kinds together by newest
message, then `id`, and totals include both. `loadThread` accepts either kind of IRI;
a message IRI returns exactly that message, even when its `partOfThread` is dangling.
The client uses `id` for row links and selection, so the existing thread route, read,
star, label and archive actions operate on the same message without synthetic RDF.
Folder counts retain message totals/unread counts and add `unreadThreads`, counting
conversations with any unread member, including replies outside that folder. Pure `folderCounts`,
`pageThreads` and `threadMessages` also work on cached snapshots. Folder paging loads every
referenced message in the candidate threads, including replies in other folders, before sorting.
Paging is stable over the loaded snapshot; it does not imply server paging.
`setRead`, `setLabel`, `setStarred` and
`setPlaces` persist conditional mutations. Stars are collection membership; read state is
`schema:dateRead`. Membership is maintained as folder `schema:hasPart` and message
`sioc:has_container`, preserving other labels. They all go through `changeMessages` (`changes.ts`),
which takes many messages and saves each document once: every message, and the list of every folder
they join or leave. A save that finds a newer version makes the same change again on that version.
The result names what failed and why; the rest is done.

`MailStore.keep()` turns on a cache of the documents read (`kept.ts`). `changed(url)` drops one;
`doubt()` has each compared with its folder's listing (time and size) before it is used again. A
kept copy is only for showing and for starting a conditional save: the pod refuses an outdated one.

A message is kept in at most one *place*: Inbox, Archive, Spam or Trash (`filing.ts`). `setPlaces`
lists it in the new place before it leaves the old one, so an interrupted move shows it twice and
never nowhere; repeating the move finishes it. Sent, Starred and labels are not places: they stay
on a message in Trash or Spam, but paging, counts, search and suggestions show such mail only in
Trash or Spam itself. `deleteMessages` deletes only messages kept in the place it is given, Trash
or Spam; any other message only leaves that place's list. The message document goes first, under
its validator, so a message put back meanwhile keeps its files. Its own `.eml` and the files stored
under its own name follow, never another address the document lists, then its conversation and
folder entries; one failure does not stop the rest.

`createDraft` takes the form's `DraftCreation`, so repeating a failed first save finishes that draft
instead of adding a copy. `updateDraft` returns the new version even when refiling or retitling
fails; the next save repeats both.

`importMbox(chunks, storageRoot, account, mintId)` is an async generator over mboxrd bytes,
including extracted Gmail Takeout mbox files, or over several files (`MailSource`), each a mailbox
or one saved message (`.eml`). `import-hints.ts` holds what mail apps say outside the message: a
date from `Received` or the separator line when `Date` can't be read (none at all leaves the
message undated), and, without Gmail labels, the folder and read state from the person's own
addresses, `X-Mozilla-Status`, `Status` and the name of the mailbox file. `persistImportedMail`
never overwrites: a message stored before fails with `AlreadyImportedError`, once anything an
interrupted import left out of its conversation and folders is added. It decodes MIME with postal-mime, honors
References/In-Reply-To, handles Gmail labels/status, and yields one message plus raw `.eml`
bytes and attachment binaries. RFC 822 source is preserved after mboxrd unquoting. Each message
retains decoded HTML as inert `bodyHtml` (`schema:articleBody`); `body` prefers plain text and
otherwise contains a readable HTML-to-text fallback. HTML must be sanitised before rendering.
HTML-derived bodies that exceed the shared scanner's visible-text or input-scan limit append
`HTML_TEXT_TRUNCATION_NOTICE` on its own paragraph; `parseEmail` and `importMbox` expose
`bodyTruncated: true` on those per-message results. Full HTML and raw source remain available.
Decoded From/Reply-To/To/Cc display names are retained as typed address metadata, and attachment
metadata includes the decoded byte size.
Generated identifiers use reversible tilde escaping, avoiding encoded path delimiters while
retaining original Message-IDs and folder titles as metadata. System folders use reserved
`folders/system%3A<id>.ttl` documents (the colon is percent-encoded because Community Solid
Server refuses a literal one; mail stored under the older `system:` spelling still opens); custom label keys retain their
case and escape colons, so even a custom `system:inbox` label stays distinct. Filing and star
mutations use the same reserved system documents.
`sendDemoDraft` conditionally turns an app draft into a Sent message, stamps its send date,
and updates its thread and both folder memberships (creating Sent when absent), returning the
message and thread IRIs. It keeps the draft's sender, including a WebID sender (shown as "me").
No delivery status is written: the demo UI notes "not delivered" only on messages the app sent
this way (`demoSent`), never on imported Sent mail. Folder conflicts use the draft code's bounded
retries; message/thread conflicts surface for reload. The writes are sequential and resumable:
a message already marked Sent but still listed in Drafts is finished by retrying Send, without
rewriting the message.
The splitter accumulates fixed blocks of at most 64 KiB and classifies separator/quote prefixes
across chunk boundaries without buffering whole lines. Each message is bounded to 25 MiB;
MIME is buffered per message, never per mailbox. `splitMbox` accepts an optional
oversize callback to discard one oversized message and resume at the next separator.
`importMbox` accepts `{ onError }` as its fifth argument for per-message MIME/size
recovery while retaining ancestry; both keep fail-fast behaviour by default. `mintId` supplies IDs
for mail lacking Message-ID. Subject similarity alone never merges threads. References is
preferred for out-of-order mail; In-Reply-To-only chains resolve through previously seen mail.
ZIP extraction belongs to the file connector.

`persistImportedMail` writes attachments under `mail/attachments/<account>/`, `.eml` beside each message,
then metadata, thread and folder membership. It rejects collisions rather than overwriting
existing content. A failed multi-document import can leave partial resources; it does not
roll back or automatically retry. The caller reports the failure and can reload/clean up.
`register` updates a caller-supplied existing Type Index; SDK-APP-10 owns bootstrap/discovery.

Gmail export label headers follow [Google's Takeout documentation](https://support.google.com/accounts/answer/3024190?hl=en).

Compatibility boundaries: this app still permits dot message/thread IDs, arbitrary explicit
system keys and unvalidated attachment account/ID/index values; connector entry points keep
their existing stricter account/document checks. Generic folder documents retain their exact
case; only system folders use reserved lowercase keys. All mail uses `http://schema.org/`.
MIME address groups share the existing whole-address `mailto:` encoding; Message-ID,
References and invalid-date policies remain local because they differ from the connector.
`htmlText.ts` re-exports the shared `htmlToText` compatibility API, `htmlToTextResult` and
`HTML_TEXT_TRUNCATION_NOTICE`. The scanner folds only ASCII keywords, preserving Unicode
offsets. It scans at most `MAX_HTML_INPUT_CHARS = 8,388,608` UTF-16 code units and caps
normalized visible text at `MAX_HTML_CHARS = 1,048,576` UTF-16 code units, preserving surrogate
pairs. Leading comments and skipped blocks do not consume the visible-text allowance;
exceeding either bound sets `truncated`. Compared with the old regex fallback, it drops unfinished markup and
unclosed script/style/head bodies and decodes uppercase named entities. Valid mail fixtures
retain their output; the cap and malformed-input behavior prevent hostile rescans.

Search includes orphan rows, tolerating the same unavailable thread metadata as folder lists.
Counts and paging index message/thread membership once per loaded snapshot.

## Account settings and message headers

`settingsDocument(mailRoot(storageUrl, account))` chooses
`mail/<escaped account>/settings.ttl`. The document IRI itself is the subject.
Use the typed `settings` reader and `createSettings` writer from Mailbox 1.1.0.
Keep the other data in that document. Check the Unicode code point length before
assigning a signature. The model clears a value over 2,000 points. An unreadable
stored signature must be left alone.

`parseEmail` uses the same MIME parser, group expansion and address conversion for
Reply-To as for To and Cc. Keep Reply-To outside both `identity` and `contentName`.
A second export may change that header. It must find the existing message, including
one that lacked a Message-ID, and must never redirect future replies to it. An old
import can still supply the header from its own original file. Check the record before
creating an original. If an earlier attempt left only the file, recover the reply
addresses and names from that file after checking the content identity.

## Inbox membership

Use `snooze.ts` for the physical Inbox check, the conversation's return time and
the clock comparison. `snoozeGroups` identifies mixed times in snapshots for search,
address suggestions and Ask. `sleepingMessages` checks those groups against available
thread documents. Missing threads leave each message on its own, as in the Inbox.
With a thread index use `returnTime` on the row.
Only a common future time on every Inbox member hides the conversation. This lets a
new reply wake it even when its Date header is old. It also keeps an incompletely
snoozed conversation visible. Ignore Spam and Trash and leave drafts untouched.

Snoozing writes only `Message.snoozedUntil`. Preserve both directions of folder
membership and all read flags. A conditional retry must still find the message in
the Inbox with the expected previous value. Returning needs no write. Keep an
elapsed time for ordering and the quiet return label. An absent or malformed value
has no effect. The virtual Snoozed key reads the Inbox document and must never be
persisted as a folder.
