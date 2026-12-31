<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY GPT-6.3 Astra -->
# Mail client (MAI-01)

`new MailClient(fetch, storageUrl)` owns one `MailStore`. Pass an optional third
`webId` argument when the session has a profile IRI; the two-argument form uses
`profile/card#me` under the storage root. The React provider always supplies the
session's WebID and passes its mode as the fourth argument (default: `solid`).
`sendDemo(draftIri, etag)` requires mode `demo`, otherwise it throws `MailError`
with code `forbidden` before I/O. It files the draft in Sent through the model and
returns `{ iri, thread }` for the message and its actual thread; it never delivers mail.
Retrying a partially filed send while it remains listed in Drafts completes the move without
rewriting the message. `MessageView.demoSent` distinguishes these app-created messages from
imported Sent mail. All reads and writes, including attachment
bytes, retain the model's pod scope. Attachment/original bytes use `binaryFetch`, which checks pod scope
without parsing JSON-LD. `model/client-support.ts` owns profile pointers, address
display names and attachment metadata. Rendering never probes attachment availability.

Stored folder keys are reversible document identifiers, with reserved system IDs and
`label:<encoded document slug>` for custom folders. Label display titles stay in
metadata. Accounts use the model's reversible tilde escaping, decoded on listing.
The binary `mail/attachments/` namespace is excluded from the account picker.

Folder paging and search operate on loaded pod snapshots. Search evaluates only
the newest 5,000 messages, bodies included, deduplicates matching conversations and
returns at most 200 by default, each with the text around the first match. The pod
has no date-sorted server index, so the first search or folder reads the messages;
after that the store's kept copies answer.

The streaming importer uses one model splitter and one MIME parse per message.
Per-message MIME and persistence failures are reported and processing continues.
An oversized message is discarded with bounded memory until the next separator;
its neighbours and the cross-message ancestry map survive. The standalone model
splitter/importer remain fail-fast unless recovery callbacks are supplied.
Cancellation is checked between messages; an in-progress conditional message write
completes first. Importing the same file again finishes a message whose writes stopped
part of the way; `already` counts those that were there, which are left as they are.

Private Type Index discovery follows a direct profile pointer or the linked
Preferences Document. A missing pointer is an explicit `missing` outcome; unreadable
profiles and registration failures produce `failed`, without hiding a successful
mail import. No index or preferences document is bootstrapped by this client.

The reader renders only `sanitizeMessageHtml` output, in a frame whose sandbox never
allows scripts and whose CSP blocks every request (`components/message-html.tsx`). The
frame shares the page's origin so the reader can measure its height and open `mailto:`
links in Compose. Never add `allow-scripts` to it: the two together would give a message
the whole app. Links open in a new tab without an opener or referrer. Remote image URLs
are removed by the sanitizer. Plain mail stays React text, with quote
segments behind a disclosure. Quote-parser size/line limits fall back to a plain-text preview capped at
65,536 UTF-16 code units, with an original-message download. Display names are retained in
the model; unnamed addresses remain usable. Folder unread badges count conversations
with any unread message, including replies outside the folder.

The provider serializes optimistic read/star/archive writes. Ordered field patches
remain visible until a sufficiently recent request completes; failure removes only
that mutation's patch, so it cannot undo a later change. Requests are fenced by
generation, and mail change events are coalesced before refreshing subscribers.
`file(placement)` moves messages; the state layer remembers each one's earlier places, so
Undo restores exactly those. Messages already in place are filed again too, which finishes an
interrupted move and otherwise writes nothing; they get no Undo action. Going back to the Inbox and
deleting for good act only on the messages in the folder the person is in. Import
callbacks are fenced by wizard lifetime and import generation.

<!-- AUTHORED-BY Claude Opus 5.5 -->
## Takeout, replies, own addresses, suggestions, draft files (lane 9)

- `fileChunks(blob, chunkSize, onRead)` reads an `.mbox`/`.mbx` file, or streams every
  `.mbox` entry of a Takeout `.zip` (`takeout.ts`, fflate `Unzip`) into the same importer.
  `onRead` reports bytes of the chosen file, so progress stays within its size.
- `replyPrefill(client, messageIri, "reply" | "all" | "forward")` (`reply.ts`) builds the
  draft fields with `lib/compose` in the message's own account (`client.accountOf`). Replies
  go to the email addresses in `Message.replyTo`. If none are usable, Mail checks the original
  message's `Reply-To` header. The reader and composer share a check for the same version.
  A missing header permits a sender fallback. A failed check returns `replyError`, which
  the composer must show with Retry before using any suggested fields. The draft carries `inReplyTo`
  and joins the answered conversation. `draftThreading` gives
  In-Reply-To / References for a future `composeMessage` transport.
- The importer learns the owner's own addresses (Delivered-To, senders of Sent mail;
  `owner.ts`) and keeps them in `mail/<account>/account.ttl` (`schema:email`); Reply all
  leaves them out. `client.ownerAddresses(account)` reads them.
- `recentCorrespondents` (`correspondents.ts`) lists people from at most 500 message documents
  of Sent and Inbox (`client.folderSample`, plus thread metadata for mixed snoozes) for
  `rankRecipients`; Compose reads it, and Contacts (`state/people.ts`), only once an address is
  typed.
- `emailAppLink` (`handoff.ts`) hands a message to the device's email app, since a pod can't
  deliver mail; `paste` names what was too long for the link. `fileInSent` then files the draft in
  Sent once the person says it went.
- `attachToDraft` / `detachFromDraft` store files under `mail/attachments/<account>/` and list
  them on the draft. Removal unlinks the file first and deletes only the file version
  checked before unlinking. Before a retry the draft keeps just the detached file's media
  type triple so that a delayed delete can never hit another upload at the same address.
  Discarding a draft deletes its files. Nothing is sent from here.
- `renameLabel` changes a label's title and never its address, so its messages and links stay;
  `deleteLabel` takes it off its messages first and archives those in no other folder.

The virtual `snoozed` key opens the Inbox document with the Snoozed filter.
Keep it out of the stored folder list and filing targets. See the
[Mail guide](../../README.md) for clock, conflict and Undo behaviour.
