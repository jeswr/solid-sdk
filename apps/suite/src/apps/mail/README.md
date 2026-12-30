<!-- AUTHORED-BY GPT-6.3 Astra -->
# Mail

Mail keeps an account below `mail/<escaped account>/`. See the
[model](lib/model/README.md) for pod layout and conditional writes and the
[client](lib/client/README.md) for the views and commands used by the screens.

## Private signatures

`state/signature.ts` owns one editor per selected account. Wait for the actual
account before migrating anything. `settingsDocument` chooses `settings.ttl` in
that account. The document URL is the subject of its single `MailSettings` record.
Before writing, Mail checks the Mail folder, the account folder and the access
rules for the settings document. The first save is create-only.
Updates use the strong ETag of the latest read after comparing the
pod signature with the base of the edit. `MailStore.saveVersion` checks a PUT that
returned no validator. A server without a usable validator for an existing document
cannot be updated safely. Leave the edit on the device and offer Retry.

Keep an unsent edit and its base across reloads. Sign-out counts them as unsent.
An explicit discard removes them. Clearing saved copies or signing out removes
the confirmed cache. If the browser blocks storage, try saving before switching
accounts and offer to stay with the edit on failure.

The previous device-wide signature belongs to the first selected mail account.
Recheck that choice after loading the pod. A tab for another account might have
opened first. Migrate only when the pod has none. Remove it after confirmation
or an explicit choice between the two versions. A blank saved signature is a choice.

New signatures have a 500-character limit so there is room for the message in
the email app link. Preserve longer pod values up to 2,000 characters. Compose
opens immediately and can fill in a late signature only until the first edit.
Typing and then clearing the text still counts as editing. An over-limit paste
stays in Settings for correction. Opening a saved draft must never add a signature.

## Reply destinations

Use the validated address list in `Message.replyTo`. For older imports and connector
mail without usable addresses, only read the original `.eml` beside that message,
with a 256 KiB header limit. Ignore display names when showing where replies go.
The reader and reply editor show the destination explicitly when it differs from
the sender. The reader's details also retain the full list from the header, including
the reader's own addresses. Reply all adds the other To and Cc recipients once,
excluding the owner's addresses.
An answer to one's own sent message is addressed to the original recipients.
When every requested address belongs to the reader, Reply falls back to the sender.
The outgoing `mailto:` handover cannot set Reply-To. Never add the header to
the import identity or apply a different export's Reply-To to an existing message.
The two messages can share an identity even when the reply addresses differ.

## Snoozing conversations

The virtual view uses the same physical Inbox as the Inbox list. Use
[`returnTime` and `sleepingMessages`](lib/model/snooze.ts) for all readers. A
conversation sleeps only while every Inbox message has the same future return
time. A new, unstamped reply wakes it immediately. Snooze changes only
`Message.snoozedUntil`. It leaves read state, files and folder membership alone.

Use Snooze or **b** for a conversation with Inbox mail, even in a label, search
result or the reader. Right-click, long press and the selection toolbar offer the
same choices.
Swipes have fixed actions for filing and deleting. The Snoozed view lists the
nearest return first. Choosing a time again reschedules the conversation.
Unsnooze clears its time immediately. Undo restores each message's previous time.
Archiving, reporting spam or moving to Trash cancels the snooze. Undoing that move
also restores the time. Adding or removing a label and changing a star preserve it.

The presets use local calendar days. Tomorrow and next Monday mean 09:00.
This weekend offers the next Saturday or Sunday morning at 09:00.
Later today is three hours ahead when that is still today. The shared date field
preserves the wall time until conversion. A skipped hour is rejected and a
repeated hour uses its first occurrence. Store the resulting instant.
A single timer, page restoration and visibility changes refresh lists and counts
without a reload. A returned conversation sorts by its return time in the Inbox.

Ordinary search includes snoozed mail and labels it. `in:inbox` excludes it and
`in:snoozed` finds it. Ask and the assistant use the same rule for Mail items.
As for Archive, offline copies are readable and changes need a connection. A
return still happens offline. A failed save restores the row and names the
affected conversation. Successful conversations keep their own Undo.
Check the time seen by the person and the previous value on each conditional
write. If only part of a conversation saves, try to put just those messages back.
The same rule applies to Undo. A newer change on another device wins.
