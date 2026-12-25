// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Editor } from "@tiptap/react";
import { useEffect, useState } from "react";
import { ItemSuggestions, useItemSuggestions } from "./item-suggestions";

/** The list item being typed at its end, and the items the note has. */
function writing(editor: Editor): { typed: string; taken: string[] } | undefined {
  const { empty, $from } = editor.state.selection;
  if (!empty || !editor.isActive("taskItem", { checked: false })) return undefined;
  if ($from.parentOffset !== $from.parent.content.size) return undefined;
  const taken: string[] = [];
  editor.state.doc.descendants((node, _position, parent) => {
    if (node.isTextblock && parent?.type.name === "taskItem" && node !== $from.parent)
      taken.push(node.textContent);
  });
  return { typed: $from.parent.textContent, taken };
}

/** Earlier items for the checklist item being typed in an open note. */
export function NoteItemSuggestions({ editor }: { editor: Editor }) {
  const [item, setItem] = useState<ReturnType<typeof writing>>();
  useEffect(() => {
    // Only typing asks for suggestions: putting the caret in an item does not.
    const follow = ({
      transaction,
    }: {
      transaction: { docChanged: boolean; selectionSet: boolean };
    }) => {
      if (transaction.docChanged) setItem(editor.isFocused ? writing(editor) : undefined);
      else if (transaction.selectionSet) setItem(undefined);
    };
    const leave = () => setItem(undefined);
    editor.on("transaction", follow);
    editor.on("blur", leave);
    return () => {
      editor.off("transaction", follow);
      editor.off("blur", leave);
    };
  }, [editor]);
  const { items, hide } = useItemSuggestions(item?.typed, item?.taken ?? []);
  return (
    <ItemSuggestions
      items={items}
      hide={hide}
      pick={(text) => {
        const { $from } = editor.state.selection;
        const line = { from: $from.start(), to: $from.end() };
        editor.chain().insertContentAt(line, { type: "text", text }).focus().run();
        setItem(undefined);
      }}
    />
  );
}
