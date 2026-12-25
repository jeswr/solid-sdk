// AUTHORED-BY Claude Opus 5.6
import { closeHistory } from "@tiptap/pm/history";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Editor, EditorEvents } from "@tiptap/react";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { type AddressedItem, itemAt, itemLink } from "@/lib/item-address";
import type { PodSession } from "@/lib/session/pod-session";

const pasteItem = new PluginKey("suitePasteItem");

/** Swap the address at `from` for a link to its item, unless it has been changed meanwhile. */
async function nameItem(
  editor: Editor,
  session: PodSession,
  item: AddressedItem,
  from: number,
  address: string,
) {
  let at = from;
  const follow = ({ transaction, appendedTransactions }: EditorEvents["transaction"]) => {
    for (const { mapping } of [transaction, ...appendedTransactions]) at = mapping.map(at, 1);
  };
  editor.on("transaction", follow);
  const link = await itemLink(item, session).catch(() => undefined);
  editor.off("transaction", follow);
  if (!link || editor.isDestroyed || !editor.isEditable) return;
  const { doc, schema } = editor.state;
  const end = at + address.length;
  const chip = schema.nodes.chip;
  if (!chip || end > doc.content.size || doc.textBetween(at, end, "\n", "\n") !== address) return;
  // Its own step, so that one undo gives back the address as it was pasted.
  yUndoPluginKey.getState(editor.state)?.undoManager.stopCapturing();
  editor.view.dispatch(closeHistory(editor.state.tr).replaceWith(at, end, chip.create(link)));
  yUndoPluginKey.getState(editor.state)?.undoManager.stopCapturing();
}

/**
 * A pasted address of an item in the suite becomes the link that "@" makes, with the item's title.
 * The address goes in first, so nothing waits for the title. Returns a way to stop.
 */
export function linkPastedItems(editor: Editor, session: PodSession): () => void {
  editor.registerPlugin(
    new Plugin({
      key: pasteItem,
      props: {
        handlePaste(view, event) {
          const address = event.clipboardData?.getData("text/plain").trim() ?? "";
          const { selection, schema, storedMarks } = view.state;
          const { $from, from, empty } = selection;
          const item = address && itemAt(address, session);
          const { link, code } = schema.marks;
          // Words that are selected become a link to the address, as with any other.
          if (!item || !empty || !view.editable || !link || !$from.parent.inlineContent)
            return false;
          if ($from.parent.type.spec.code || (code && code.isInSet(storedMarks ?? $from.marks())))
            return false;
          const text = schema.text(address, [link.create({ href: address })]);
          view.dispatch(
            view.state.tr
              .replaceSelectionWith(text, false)
              .removeStoredMark(link)
              .setMeta("paste", true)
              .setMeta("uiEvent", "paste")
              .scrollIntoView(),
          );
          void nameItem(editor, session, item, from, address);
          return true;
        },
      },
    }),
  );
  return () => {
    if (!editor.isDestroyed) editor.unregisterPlugin(pasteItem);
  };
}
