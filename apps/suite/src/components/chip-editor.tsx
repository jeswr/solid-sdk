// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type ChipRef, chipQuery } from "@jeswr/suite-sdk/chips";
import { createChipExtension } from "@jeswr/suite-sdk/chips/tiptap";
import { type ChipRange, ChipEditorTools as SharedChipEditorTools } from "@jeswr/suite-ui/chips";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import {
  type Editor,
  type EditorEvents,
  type NodeViewProps,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditorState,
} from "@tiptap/react";
import { useCallback, useEffect, useMemo } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { SuiteChip, useChipSearch } from "./chips";

function ChipNode({ node, editor, getPos }: NodeViewProps) {
  const { iri, kind, label } = node.attrs;
  const reference = useMemo(() => ({ iri, kind, label }) as ChipRef, [iri, kind, label]);
  // The browser can turn the selected node into a text selection around it, which is the same here.
  const selected = useEditorState({
    editor,
    selector: ({ editor }) => {
      const { from, to } = editor.state.selection;
      return to - from === 1 && getPos() === from;
    },
  });
  // Asked at the time of the click: an editor can turn read-only without drawing its nodes again.
  const select = useCallback(() => {
    const position = getPos();
    if (!editor.isEditable || position === undefined) return false;
    editor.view.focus();
    return editor.commands.setNodeSelection(position);
  }, [editor, getPos]);
  // The item's name stays in the text, as ordinary words.
  const remove = () => {
    const position = getPos();
    if (!editor.isEditable || position === undefined) return;
    const words = label ? [editor.schema.text(label)] : [];
    editor.view.dispatch(editor.state.tr.replaceWith(position, position + 1, words));
    editor.view.focus();
  };
  return (
    <NodeViewWrapper as="span" contentEditable={false}>
      <SuiteChip
        reference={reference}
        selected={selected}
        onSelect={select}
        onRemove={editor.isEditable ? remove : undefined}
      />
    </NodeViewWrapper>
  );
}
export function suiteChipExtension() {
  return createChipExtension().extend({
    addNodeView() {
      return ReactNodeViewRenderer(ChipNode);
    },
    addProseMirrorPlugins() {
      return [
        ...(this.parent?.() ?? []),
        new Plugin({
          props: {
            // A click on an item selects it. Typing then goes on after it, and doesn't replace it.
            handleTextInput: (view, from, to, text) => {
              const { doc, tr } = view.state;
              if (to - from !== 1 || doc.nodeAt(from)?.type.name !== this.name) return false;
              view.dispatch(
                tr
                  .setSelection(TextSelection.create(tr.doc, to))
                  .insertText(text, to)
                  .scrollIntoView(),
              );
              return true;
            },
          },
        }),
      ];
    },
    addKeyboardShortcuts() {
      return {
        // An item selected with the arrow keys shows its card, with the card's link focused.
        Enter: ({ editor }) => {
          const { $from, from, to } = editor.state.selection;
          if (to - from !== 1 || $from.nodeAfter?.type.name !== this.name) return false;
          const item = editor.view.nodeDOM(from);
          const link = item instanceof HTMLElement && item.querySelector("a");
          if (!link) return false;
          link.click();
          return true;
        },
      };
    },
  });
}

const PICK_ITEM = "suitePickItem";
/** Offers the items that "@" does, at the cursor. */
export function pickItem(editor: Editor) {
  // The menu this was chosen from gives the text its focus back first; the list then takes it.
  setTimeout(() => {
    if (editor.isDestroyed || !editor.isEditable) return;
    editor.view.dispatch(editor.state.tr.setMeta(PICK_ITEM, true));
  }, 60);
}

export function ChipEditorTools({
  editor,
  session,
  linkPasted,
}: {
  editor: Editor | null;
  session: PodSession;
  /** `linkPastedItems`, from the editor: apps without one show chips too, and must not load it. */
  linkPasted: (editor: Editor, session: PodSession) => () => void;
}) {
  const search = useChipSearch(session);
  useEffect(() => {
    if (!editor) return;
    return linkPasted(editor, session);
  }, [editor, session, linkPasted]);
  const adapter = useMemo(() => {
    let asked = false;
    /**
     * Where the words being completed are now. The cursor stays after them while the list is open,
     * whatever other people write meanwhile, but their position in the document doesn't.
     */
    const completed = (editor: Editor, range: ChipRange) => {
      const { doc, selection } = editor.state;
      if (range.asked) return { from: selection.from, to: selection.to };
      const { to } = selection;
      const from = to - (range.to - range.from);
      const words =
        selection.empty &&
        from >= selection.$to.start() &&
        doc.textBetween(from, to, "\n", "\ufffc") === `@${range.query}`;
      return { from: words ? from : to, to };
    };
    return editor
      ? {
          query() {
            if (asked && editor.isEditable) {
              asked = false;
              const { from, to } = editor.state.selection;
              return { query: "", from, to, asked: true };
            }
            if (
              !editor.isFocused ||
              !editor.isEditable ||
              !editor.state.selection.empty ||
              editor.isActive("codeBlock") ||
              editor.isActive("code")
            )
              return null;
            const { $from } = editor.state.selection;
            const query = chipQuery(
              $from.parent.textBetween(0, $from.parentOffset, "\n", "\ufffc"),
              $from.parentOffset,
            );
            return query ? { ...query, from: $from.start() + query.from, to: $from.pos } : null;
          },
          subscribe(update: () => void) {
            editor.on("update", update);
            editor.on("selectionUpdate", update);
            const pick = ({ transaction }: EditorEvents["transaction"]) => {
              if (!transaction.getMeta(PICK_ITEM)) return;
              asked = true;
              update();
            };
            editor.on("transaction", pick);
            return () => {
              editor.off("transaction", pick);
              editor.off("update", update);
              editor.off("selectionUpdate", update);
            };
          },
          focus() {
            editor.commands.focus();
          },
          place(range: ChipRange) {
            if (editor.isDestroyed) return undefined;
            const { left, top, bottom } = editor.view.coordsAtPos(completed(editor, range).from);
            return new DOMRect(left, top, 0, bottom - top);
          },
          insert(range: ChipRange, reference: ChipRef) {
            if (!editor.isEditable) return;
            const { from, to } = completed(editor, range);
            // Selected words stay as they are and lead to the item, as they do from the Link box.
            if (range.asked && from !== to)
              editor.chain().focus().setLink({ href: reference.iri }).run();
            else
              editor
                .chain()
                .focus()
                .insertContentAt({ from, to }, [
                  { type: "chip", attrs: reference },
                  { type: "text", text: " " },
                ])
                .run();
          },
        }
      : null;
  }, [editor]);
  return <SharedChipEditorTools editor={adapter} search={search} />;
}
