// AUTHORED-BY GPT-6.3 Astra

# Whiteboard

Open `/whiteboard` to start a board, import an Excalidraw file or return to a shared board.
On the list, press **C** to create a board. Each card has a menu for sharing, copying a
link, downloading, renaming, copying and deleting. Copies and downloads omit comments.
Both read the saved drawing and title again when you choose the action. If you have
an unsaved drawing, Whiteboard tells you it is using the copy on this device. If it
cannot check a saved board, it asks you to try again.

Whiteboard opens up to 100 drawings at a time. **Show more boards** keeps the current
list and loads the next page. Search checks the loaded boards, with **Search more boards**
to continue. Keyboard focus follows the first new match unless you have moved on.
A saved link opens its board directly, even if it is on a later page.

## Drawing and reviewing

- Tab to the toolbar. Use the arrow keys, Home or End to move between tools, then Enter
  to choose. On a phone there are two rows. **More shapes** includes sections and lines.
- On the canvas, Enter adds a shape or edits the selected shape. Use the arrows to move
  it, Shift and arrows for larger steps, or Ctrl and arrows to add a connected shape.
  **Keyboard shortcuts** lists the other commands. Use Cmd on a Mac.
- **Style** changes the appearance. **Arrange** groups the actions on the selection.
  Use the size and angle fields for precise changes. An arrow attached to overlapping
  sections follows their movement, including when the arrow is outside both groups.
- A visible board checks for changes every three seconds. After an arrival it checks every
  second for a minute. Five quiet minutes slow this to ten seconds. The next wait starts
  when the previous check finishes. Returning to the tab checks immediately.
  A missing comments folder is checked again after ten seconds, sooner for an unsent post.
- If the drawing's pod offers a [live relay](../../lib/live/README.md) and grants access,
  people who opened the board with their accounts can see each other's pointers and
  selections. The relay carries names, WebIDs, positions in board coordinates and a save
  counter. A save prompts an immediate check of the drawing on the pod. Regular checks
  continue. Anonymous visits, the demo and pods without a relay use no presence.
- Press **C**, then Enter on the canvas to start a conversation. Choose a pin to read
  and reply. Ctrl or Cmd and Enter sends the text. Escape closes the conversation and
  keeps unfinished words. **Edit comment** and **Delete comment** act on one message.
  Removing a question leaves its replies in place. **Undo** restores just that message.

## Commenting on a shared board

With **Can comment**, you can correct or remove your own new posts, including replies,
on the same account in the same browser. The drawing stays read only. If storage is
blocked, the controls work until you leave the board. Without Web Crypto you can still
post. Older comments and comments posted from another browser lack a matching key.
Clearing the site's data also clears the keys. The owner can remove individual messages.

A commenter's access to `<id>.comments/` stays at Read and Append. Every correction
or removal is a new post. Undoing a removal sends the original words as a new post.
Until someone able to save the board takes in the change, the pending files can still
contain the earlier words. Someone with an earlier copy can still see them.

Whiteboard uses the browser's Web Crypto API to sign each new commenter post and bind
changes to the board, conversation and exact previous message. A signature proves that
the same key was used. The name and WebID in a post are still the writer's own claim.
IndexedDB keeps a separate non-extractable signing key per account and board, indexed
by a digest. The key store holds no addresses or comment text. Signing out keeps the
keys on the device. A different account gets its own key.

Two different corrections to the same words appear together. If a correction arrives
while you are typing, **Comments to check** on the board list keeps your unfinished
text. If a post cannot be sent, keep the board open to retry. The owner clears pending
files only after the corresponding save, checking the file version again first.

An older tab can show a correction as a separate reply. It leaves removal requests
unread. A current editor can match a correction back to the original and check the
signature even if an earlier editor already copied it into the drawing. The drawing
keeps recent message IDs alongside its existing file receipts so a late save cannot
reintroduce the same signed text. Copies, exports and versions omit these receipts.

## Saving and recovery

A saved board normally has a description in `whiteboards/<id>.ttl` and a drawing in
`<id>.excalidraw`. Keep the two together. Versions and pending comments have separate
folders beside them. The private type index can point to another collection.

A board can be started while the pod opens. If the connection fails, keep the tab open
and reconnect or export a copy. Browser drafts belong to the signed-in account and pod.
Each tab checks the draft it read before replacing or clearing it. An unsent drawing
can be kept as a separate board when the version in the pod changes or disappears.

In the board menu, **Version history** shows earlier drawings. Give the current drawing
a name to keep it. Zoom in and scroll to check details, or use **View as list** to read
the shapes and their labels. **Restore this version** keeps a copy of the latest drawing first and
leaves the conversation in place. If others are still drawing, try again when they pause.
Closing history or choosing a different drawing cancels a pending restore. **Undo** on
the notice goes back only while the restore is still your last change.

On Solid, an invitation by name to edit a board also lets the editor add a drawing to
its `<id>.versions/` folder. The owner can close the board. On the first successful
change to a non-empty drawing, and at most once every ten minutes while editing, the
editor sends the drawing they replaced, without comments or votes. This takes one POST.
The owner sees **Saved by an editor**. No identity is inferred from the file. Earlier
versions kept as a description and a drawing still open. Automatic editor copies have
their own allowance when the owner next saves a version. They cannot displace named copies.

The grant is Append on the folder alone. It gives no access to list, open, overwrite or
delete previous drawings. Changing the person to viewer or commenter, or removing them
in Whiteboard, takes it back. The sharing dialog warns if the pod cannot confirm the
change. Public links and invitations made before this feature have no such grant.
To include an existing editor, change their role to viewer, then invite them to edit
again. If the pod cannot keep a version, the drawing itself stays saved. The automatic
copy needs a known previous drawing, so a recovered draft may have none. After a
connection drops during a save, Whiteboard checks the exact drawing and the pod's
version before treating that save as complete. A failed history upload never causes
another write to the drawing.

On the list, expand **Comments to check** to read and copy a reply whose delivery is
uncertain or whose conversation disappeared as you wrote. Whiteboard also keeps unfinished
comments here when you leave a board. Reopening the board in the same tab lets you carry
on typing. After a reload or sign-out, copy the words back from the list. Whiteboard never
posts a draft for you. Check the board before posting again. Removing a local copy leaves
any delivered comment alone. When local storage is full, copy the text before leaving the tab.

## Trash and sharing

**Delete** offers **Undo** for six seconds. Resting the pointer on the notification
pauses the countdown. While Undo is available, the board can come back at the same
address with its sharing intact. Whiteboard finishes saving before moving the
description to Drive's Trash. If the drawing had no version when it was opened,
Whiteboard checks its contents against the saved drawing. A different drawing stays
where it is. The browser records the request so a reload can finish it without
repeating a deletion after a restore.

The drawing, versions and comments stay in place. Whiteboard checks their access and
makes them private. If the pod cannot confirm this, use **Try again** in the warning.
Someone with a previous link might still be able to open those files until this succeeds.

Use **Trash** in the sidebar, or **Open Trash** from a deleted board's link. Restore
returns the description to its original address only with the drawing that went with
it. Share the board again to invite others.
If the drawing is missing or has changed, Trash explains why Restore is unavailable.
You can delete just that entry. Any drawing, versions and comments stay in your pod.
If a restore stops and the original address is still empty, reopen Trash after
reconnecting. You can try again or choose **Delete for ever**. The board stays
in Trash until you decide.

Whiteboard records the versions of the drawing, history and comments when you choose
**Delete**. It checks the contents of pending comments and leaves unrelated JSON files
alone. **Delete for ever** checks those versions before removing anything. If a file
has changed, arrived later or cannot be verified, Drive keeps the board in Trash and
names the file or folder. This also protects older boards with no record of those files.
If removal stops after it has started, Trash marks the deletion as incomplete. Use
**Delete for ever** to finish. Automatic removal needs the pod's dates to confirm
that the recovery copy has been in Trash for more than 30 days. A board kept for
review leaves room for other eligible items in the same cleanup.

Drive recognises the standard Solid collection and matching file names. For other
registered folders or storage that assigns its own names, deletion is permanent after
Undo. Cleanup in a registered Solid folder uses the same checks for the remaining files.

## Local checks

From `apps/suite`, run the Whiteboard tests and the Drive operations, access and Trash
tests. The browser journeys in `e2e/whiteboard.spec.ts` use the demo pod. They cover
keyboard and touch input, sharing, recovery, pagination and Drive's Trash. Rebuild
`@jeswr/excalidraw-scene` after changing the geometry used by the editor.
Use `e2e/live/whiteboard.spec.ts` and the board journeys in `e2e/live/journeys.spec.ts`
with the live test configuration for two accounts on a local Community Solid Server.
