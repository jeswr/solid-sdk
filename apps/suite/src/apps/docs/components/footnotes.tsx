// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Kbd,
  Textarea,
  toast,
} from "@jeswr/suite-ui";
import { DOMSerializer } from "@tiptap/pm/model";
import { Editor, type EditorEvents, Extension } from "@tiptap/react";
import { ySyncPlugin, ySyncPluginKey } from "@tiptap/y-tiptap";
import { CornerUpLeft } from "lucide-react";
import {
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { type Doc, XmlFragment } from "yjs";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import type { EditorAction } from "../editor/actions";
import { CLEAR_OF_BAR } from "../editor/bar-cover";
import { focusDocument } from "../editor/focus";
import {
  footnoteKey,
  footnoteShortcut,
  footnoteStorage,
  goToSign,
  rememberSign,
} from "../editor/footnotes";
import {
  EMPTY_NOTE,
  footnoteId,
  footnoteMap,
  footnoteNumbers,
  noteDocument,
  noteExtensions,
  noteSchema,
  readNote,
  SIGN,
  sharedNote,
  takeFootnotes,
} from "../lib/editor/footnotes";
import { suggestionKey } from "../lib/editor/suggestions";
import { ToolButton } from "./editor-toolbar";

interface Place {
  left: number;
  top: number;
}
/** A note can't have notes of its own. Keep the words as numbered text, as on the clipboard. */
function withoutNotes(html: string): string {
  const page = document.createElement("template");
  page.innerHTML = html;
  const notes = takeFootnotes(page.content);
  const numbers = footnoteNumbers(notes.keys());
  for (const link of page.content.querySelectorAll("a[href]")) {
    const id = footnoteId(link.getAttribute("href"));
    if (!id) continue;
    const number = numbers.get(id);
    link.replaceWith(link.textContent.replace(SIGN, number ? `[${number}]` : ""));
  }
  for (const [id, words] of notes) {
    const note = document.createElement("template");
    note.innerHTML = words;
    for (const hidden of note.content.querySelectorAll("script,style")) hidden.remove();
    for (const line of note.content.querySelectorAll("br")) line.replaceWith("\n");
    for (const block of note.content.querySelectorAll("p,div,li")) block.after("\n");
    const lines = (note.content.textContent ?? "").trim().split("\n");
    for (const [index, line] of lines.entries()) {
      const paragraph = document.createElement("p");
      paragraph.textContent = index === 0 ? `[${numbers.get(id)}] ${line}` : line;
      page.content.append(paragraph);
    }
  }
  return page.innerHTML;
}

/** The note as it is edited: an editor of its own on its own part of the shared document. */
function LiveNote({
  document: doc,
  shared,
  id,
  number,
  editable,
  main,
  keys,
  active,
  ready,
}: {
  document: Doc;
  shared: XmlFragment;
  id: string;
  number: number;
  editable: boolean;
  main: Editor;
  keys: (event: KeyboardEvent) => boolean;
  active: (note: Editor) => void;
  ready: (id: string, note: Editor | undefined) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState<Editor>();
  const latest = useRef({ keys, active });
  latest.current = { keys, active };
  useLayoutEffect(() => {
    const back = () => goToSign(main, id);
    const made: Editor = new Editor({
      element: host.current as HTMLDivElement,
      extensions: [
        ...noteExtensions,
        Extension.create({
          name: "docsNote",
          priority: 1000,
          addKeyboardShortcuts: () => ({
            // One history with the text.
            "Mod-z": () => main.commands.undo() || true,
            "Mod-y": () => main.commands.redo() || true,
            "Shift-Mod-z": () => main.commands.redo() || true,
            "Mod-\\": () => made.commands.unsetAllMarks(),
            Escape: back,
          }),
          addProseMirrorPlugins: () => [ySyncPlugin(shared)],
        }),
      ],
      content: noteDocument(readNote(doc, id) ?? EMPTY_NOTE),
      editorProps: {
        ...CLEAR_OF_BAR,
        transformPastedHTML: withoutNotes,
        handleKeyDown: (_view, event) => {
          if (!footnoteShortcut(event)) return latest.current.keys(event);
          event.preventDefault();
          return back();
        },
      },
      onFocus: () => latest.current.active(made),
    });
    setNote(made);
    ready(id, made);
    return () => {
      ready(id, undefined);
      made.destroy();
    };
  }, [doc, id, main, shared, ready]);
  useLayoutEffect(() => {
    if (!note || note.isDestroyed) return;
    note.setEditable(editable, false);
    note.setOptions({
      editorProps: {
        ...note.options.editorProps,
        attributes: {
          role: "textbox",
          tabindex: "0",
          "aria-label": `Footnote ${number}`,
          "aria-multiline": "true",
          ...(!editable && { "aria-readonly": "true" }),
        },
      },
    });
  }, [note, editable, number]);
  return <div ref={host} className="docs-footnote-text" />;
}

/** The note as it is read, until somebody points at it. */
function StillNote({ content }: { content: Node }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => host.current?.replaceChildren(content), [content]);
  return <div ref={host} />;
}

const drawn = (doc: Doc, id: string): Node =>
  DOMSerializer.fromSchema(noteSchema).serializeFragment(
    noteSchema.nodeFromJSON(noteDocument(readNote(doc, id) ?? EMPTY_NOTE)).content,
  );

/** A remote deletion should neither put the sign back nor strand the writer's
 * last line. The text stays in this editor until the writer closes the dialog. */
function RemovedNote({ text, close, editor }: { text: string; close: () => void; editor: Editor }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState("");
  useEffect(() => warnBeforeLeaving(), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Text copied");
    } catch {
      field.current?.focus();
      field.current?.select();
      setStatus("Copy the selected text.");
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="docs-removed-footnote"
        onPointerDownOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusDocument(editor);
        }}
      >
        <DialogTitle>Footnote removed</DialogTitle>
        <DialogDescription>
          The reference was removed while you were writing. Copy your text before closing.
        </DialogDescription>
        <Textarea
          aria-label="Removed footnote"
          ref={field}
          readOnly
          value={text}
          onFocus={(event) => event.currentTarget.select()}
        />
        {status && <p role="status">{status}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            Done
          </Button>
          <Button type="button" onClick={() => void copy()}>
            Copy text
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The notes of the document under a thin line, in the order of their signs. */
export function Footnotes({
  editor,
  document: doc,
  editable,
  suggesting = false,
  keys = () => false,
  active = () => {},
}: {
  editor: Editor;
  document: Doc;
  editable: boolean;
  suggesting?: boolean;
  /** Shortcuts of the document that work in a note too. */
  keys?: (event: KeyboardEvent) => boolean;
  /** A note has the focus, and the formatting that is chosen is for it. */
  active?: (note: Editor) => void;
}) {
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const [live, setLive] = useState<ReadonlySet<string>>(new Set());
  const notes = useRef(new Map<string, Editor>());
  const writing = useRef<{ id: string; text: string } | undefined>(undefined);
  const [removed, setRemoved] = useState("");
  const list = useRef<HTMLOListElement>(null);
  /** The note to go to once it is on the page. */
  const wanted = useRef<{ id: string; type: boolean } | undefined>(undefined);
  const focused = useRef<string | undefined>(undefined);
  const signs = footnoteKey.getState(editor.state)?.signs ?? [];
  const ids = [...new Set(signs.map(({ id }) => id))];
  const numbers = footnoteNumbers(ids);
  useEffect(() => {
    let known = "";
    const moved = (event?: EditorEvents["transaction"]) => {
      const signs = footnoteKey.getState(editor.state)?.signs ?? [];
      const draft = writing.current;
      if (draft && !signs.some((sign) => sign.id === draft.id)) {
        const remote = event?.transaction.getMeta(ySyncPluginKey);
        if (
          draft.id === focused.current &&
          draft.text.trim() &&
          remote?.isChangeOrigin &&
          !remote.isUndoRedoOperation
        )
          setRemoved(draft.text);
        writing.current = undefined;
      }
      const now = signs.map(({ id }) => id).join();
      if (now !== known) redraw();
      known = now;
    };
    const map = footnoteMap(doc);
    moved();
    editor.on("transaction", moved);
    map.observeDeep(redraw);
    return () => {
      editor.off("transaction", moved);
      map.unobserveDeep(redraw);
    };
  }, [editor, doc]);
  const ready = useCallback((id: string, note: Editor | undefined) => {
    if (note) {
      notes.current.set(id, note);
      note.on("update", ({ transaction }) => {
        if (!transaction.getMeta(ySyncPluginKey)?.isChangeOrigin)
          writing.current = { id, text: note.getText({ blockSeparator: "\n" }) };
      });
    } else notes.current.delete(id);
  }, []);
  /** In suggesting mode a note belongs to its sign: only one that is suggested can be written. */
  const writable = (id: string) => {
    if (!editable || !suggesting) return editable;
    const from = signs.find((sign) => sign.id === id)?.from ?? 0;
    const author = suggestionKey.getState(editor.state)?.author;
    return !!editor.state.doc
      .nodeAt(from)
      ?.marks.some(
        ({ type, attrs }) => type.name === "suggestionInsert" && attrs.author === author,
      );
  };
  const wake = (id: string, place?: Place | "end") => {
    if (!writable(id)) return;
    sharedNote(doc, id);
    if (!notes.current.has(id)) flushSync(() => setLive((ids) => new Set(ids).add(id)));
    const note = notes.current.get(id);
    if (!note || !place) return;
    const position = place === "end" ? undefined : note.view.posAtCoords(place)?.pos;
    // In the same turn as the tap, or a phone shows no keyboard.
    note.commands.setTextSelection(position ?? note.state.doc.content.size);
    note.view.focus();
  };
  const go = useRef((_id: string, _type: boolean) => {});
  go.current = (id, type) => {
    const item = list.current?.querySelector<HTMLElement>(`[data-note="${id}"]`);
    if (!item) return;
    wanted.current = undefined;
    if (type && writable(id)) wake(id, "end");
    else item.querySelector<HTMLElement>(".docs-footnote-number")?.focus({ preventScroll: true });
    item.scrollIntoView?.({ block: "center" });
    delete item.dataset.arrived;
    requestAnimationFrame(() => {
      item.dataset.arrived = "";
    });
  };
  useEffect(() => {
    const storage = footnoteStorage(editor);
    storage.open = (id, { type, from }) => {
      rememberSign(editor, id, from);
      wanted.current = { id, type };
      flushSync(redraw);
      go.current(id, type);
    };
    return () => {
      storage.open = null;
      storage.origin = undefined;
    };
  }, [editor]);
  const shown = ids.join();
  useEffect(() => {
    const present = shown.split(",");
    const next = wanted.current;
    if (next && present.includes(next.id)) {
      // The opening action may still be flushing its own redraw. Let it focus
      // the note in the same tap. Only a later arrival needs this fallback.
      queueMicrotask(() => {
        if (wanted.current === next) go.current(next.id, next.type);
      });
    }
    // Undo, or somebody else, took the note that was being written: go on in the text.
    if (focused.current && !present.includes(focused.current)) {
      focused.current = undefined;
      if (!removed && document.activeElement === document.body) focusDocument(editor);
    }
  }, [shown, editor, removed]);
  const recovery = removed ? (
    <RemovedNote text={removed} close={() => setRemoved("")} editor={editor} />
  ) : null;
  if (!ids.length) return recovery;
  return (
    <>
      {recovery}
      <section className="docs-footnotes" role="doc-endnotes" aria-label="Footnotes">
        <ol ref={list}>
          {ids.map((id) => {
            const number = numbers.get(id) as number;
            const shared = footnoteMap(doc).get(id);
            const open = writable(id);
            return (
              <li
                key={id}
                data-note={id}
                onFocus={() => {
                  focused.current = id;
                }}
                onBlur={(event) => {
                  // Taking the note away has no next place; leaving it has.
                  if (event.relatedTarget) {
                    focused.current = undefined;
                    writing.current = undefined;
                  }
                }}
              >
                <button
                  type="button"
                  className="docs-footnote-number"
                  aria-label={`Footnote ${number}: back to the text`}
                  title="Back to the text"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    goToSign(editor, id);
                    if (!editable) focusDocument(editor, { scrollIntoView: false });
                  }}
                >
                  {number}
                </button>
                {live.has(id) && shared instanceof XmlFragment ? (
                  <LiveNote
                    document={doc}
                    shared={shared}
                    id={id}
                    number={number}
                    editable={open}
                    main={editor}
                    keys={keys}
                    active={active}
                    ready={ready}
                  />
                ) : (
                  <div
                    className="docs-footnote-text"
                    {...(open
                      ? {
                          role: "textbox",
                          "aria-multiline": "true",
                          "aria-label": `Footnote ${number}`,
                          tabIndex: 0,
                          onPointerEnter: (event: PointerEvent) => {
                            if (event.pointerType === "mouse" && shared) wake(id);
                          },
                          onClick: (event: MouseEvent) => {
                            event.preventDefault();
                            wake(id, { left: event.clientX, top: event.clientY });
                          },
                          onFocus: () => {
                            // A finger's tap focuses first; its click says where.
                            if (!list.current?.matches(":active")) wake(id, "end");
                          },
                        }
                      : {
                          onClick: () => {
                            if (suggesting && editable)
                              toast.info("Switch to Editing to change a footnote.");
                          },
                        })}
                  >
                    <StillNote content={drawn(doc, id)} />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </>
  );
}

/** What can be done with the words of a note, in place of the document's own bar. */
export function FootnoteToolbar({
  actions,
  mac,
  back,
}: {
  actions: EditorAction[];
  mac: boolean;
  back: () => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const shown = [
    "Undo",
    "Redo",
    "Bold",
    "Italic",
    "Underline",
    "Strikethrough",
    "Link",
    "Clear formatting",
  ].flatMap((label) => actions.find((action) => action.label === label) ?? []);
  useLayoutEffect(() => {
    bar.current?.querySelectorAll("button").forEach((button, index) => {
      button.tabIndex = index === current ? 0 : -1;
    });
  });
  return (
    <div
      ref={bar}
      className="docs-toolbar"
      role="toolbar"
      aria-label="Footnote formatting"
      onFocusCapture={(event) => {
        const buttons = [...event.currentTarget.querySelectorAll("button")];
        if (event.target instanceof HTMLButtonElement)
          setCurrent(Math.max(0, buttons.indexOf(event.target)));
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          back();
          return;
        }
        const buttons = [...event.currentTarget.querySelectorAll("button")];
        const next = {
          ArrowLeft: (current - 1 + buttons.length) % buttons.length,
          ArrowRight: (current + 1) % buttons.length,
          Home: 0,
          End: buttons.length - 1,
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        buttons[next]?.focus();
      }}
    >
      {shown.map((action) => (
        <div
          key={action.label}
          className="docs-toolbar-control"
          data-section-start={["Bold", "Link"].includes(action.label) || undefined}
        >
          <ToolButton action={action} mac={mac} />
        </div>
      ))}
      <div className="docs-toolbar-control" data-section-start>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="docs-footnote-back"
          aria-label="Back to the text"
          aria-keyshortcuts="Escape"
          onMouseDown={(event) => event.preventDefault()}
          onClick={back}
        >
          <CornerUpLeft aria-hidden="true" size={18} />
          <span>Back to the text</span>
          <Kbd>Esc</Kbd>
        </Button>
      </div>
    </div>
  );
}
