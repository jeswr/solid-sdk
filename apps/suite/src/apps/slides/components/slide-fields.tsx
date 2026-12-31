// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
/** Typing straight onto a slide: the title as plain text, the rest as formatted text. */
import { type Editor, EditorContent, useEditor } from "@tiptap/react";
import { type KeyboardEvent, useContext, useEffect, useRef } from "react";
import { keepSelection } from "../lib/text/caret";
import { changedBlocks, SlideText } from "../lib/text/document";
import { slideTextExtensions } from "../lib/text/extensions";
import { typeOverAll } from "../lib/text/formatting";
import { DECK_FIELD, historyShortcut } from "../state/history";
import { useKeptCaret } from "./kept-caret";
import { RefitContext } from "./slide-text";
import { useCoarsePointer } from "./use-coarse-pointer";

export function SlideTitleField({
  value,
  onChange,
  onEnter,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Enter moves on to the slide's text; Shift and Enter starts a new line. */
  onEnter: () => void;
}) {
  const placeholder = `${useCoarsePointer() ? "Tap" : "Click"} to add a title`;
  const field = useRef<HTMLTextAreaElement>(null);
  useKeptCaret(field, value);
  return (
    // The hidden copy of the text gives the field its height, line by line.
    <div className="sld-title-edit" data-value={`${value || placeholder} `}>
      <textarea
        ref={field}
        rows={1}
        aria-label="Slide title"
        placeholder={placeholder}
        value={value}
        {...{ [DECK_FIELD]: "" }}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onEnter();
        }}
      />
    </div>
  );
}

export function SlideTextField({
  value,
  label,
  placeholder,
  onChange,
  onEditor,
  onLink,
}: {
  /** The slide's Markdown. */
  value: string;
  label: string;
  placeholder: string;
  onChange: (markdown: string, separate?: boolean) => void;
  /** Called with this field's editor when it takes the focus, and with null when it goes. */
  onEditor: (editor: Editor | null, focused: boolean) => void;
  onLink: () => void;
}) {
  const refit = useContext(RefitContext);
  const text = useRef<SlideText>(null);
  /** The Markdown this editor last read or wrote; anything else came from outside. */
  const known = useRef<string>(null);
  const handlers = useRef({ onChange, onEditor, onLink });
  handlers.current = { onChange, onEditor, onLink };
  const editor = useEditor({
    extensions: slideTextExtensions(),
    immediatelyRender: false,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": label,
        "aria-placeholder": placeholder,
        [DECK_FIELD]: "",
        class: "sld-markdown",
      },
      handleDOMEvents: {
        // The editor would swallow undo and redo; the deck's own history answers them.
        keydown: (_, event) => historyShortcut(event) !== null,
      },
      handleTextInput: (view, _from, _to, typed) => {
        const change = typeOverAll(view.state, typed);
        if (change) view.dispatch(change);
        return change !== undefined;
      },
      handleKeyDown: (_, event) => {
        if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
          event.preventDefault();
          handlers.current.onLink();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor, transaction }) => {
      const markdown = text.current?.write(editor.state.doc);
      if (markdown === undefined || markdown === known.current) return;
      known.current = markdown;
      if (transaction.getMeta("sld-step")) handlers.current.onChange(markdown, true);
      else handlers.current.onChange(markdown);
    },
    onFocus: ({ editor }) => handlers.current.onEditor(editor as Editor, true),
  });
  useEffect(() => {
    if (!editor) return;
    handlers.current.onEditor(editor, false);
    return () => handlers.current.onEditor(null, false);
  }, [editor]);
  // Opening the slide, undo, and a newer version from the pod all arrive here. Only the blocks
  // that differ are replaced, and the cursor stays beside the words it was beside.
  useEffect(() => {
    if (!editor || editor.isDestroyed || value === known.current) return;
    text.current ??= new SlideText(editor.schema);
    const nodes = text.current.read(value);
    const change = changedBlocks(editor.state.doc, nodes);
    known.current = value;
    if (change)
      editor.view.dispatch(
        keepSelection(
          editor.state,
          editor.state.tr.replaceWith(change.from, change.to, change.blocks),
        ).setMeta("preventUpdate", true),
      );
    text.current.settle(editor.state.doc);
    // The box measured the text before it was here.
    refit();
  }, [editor, value, refit]);
  return (
    <EditorContent
      editor={editor}
      className="sld-text-edit"
      data-placeholder={value.trim() ? undefined : placeholder}
    />
  );
}
