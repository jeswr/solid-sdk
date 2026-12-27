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
- A commenter can start a conversation or reply. The folder grants read and append access.
  A name in a posted file cannot prove authorship. Whiteboard keeps those permissions
  and offers no way for a commenter to overwrite or remove a posted comment.

## Saving and recovery

A saved board normally has a description in `whiteboards/<id>.ttl` and a drawing in
`<id>.excalidraw`. Keep the two together. Versions and pending comments have separate
folders beside them. The private type index can point to another collection.

A board can be started while the pod opens. If the connection fails, keep the tab open
and reconnect or export a copy. Browser drafts belong to the signed-in account and pod.
Each tab checks the draft it read before replacing or clearing it. An unsent drawing
can be kept as a separate board when the version in the pod changes or disappears.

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
