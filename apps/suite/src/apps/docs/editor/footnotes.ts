// AUTHORED-BY Claude Opus 5.6
import { DOMSerializer, type Fragment, type Mark, type Node, type Schema } from "@tiptap/pm/model";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { type Editor, Extension, type JSONContent } from "@tiptap/react";
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
  yUndoPluginKey,
} from "@tiptap/y-tiptap";
import type { Doc, RelativePosition } from "yjs";
import {
  EMPTY_NOTE,
  embedFootnotes,
  type FootnoteSign,
  footnoteHref,
  footnoteId,
  footnoteMap,
  footnoteNumbers,
  footnoteSigns,
  jsonWords,
  type Footnotes as Notes,
  newFootnoteId,
  readNote,
  SIGN,
  SIGN_RUN,
  writeNote,
} from "../lib/editor/footnotes";
import { suggestionAction } from "../lib/editor/suggestions";

interface State extends ReturnType<typeof footnoteSigns> {
  labels: Map<string, string>;
  decorations: DecorationSet;
}
export const footnoteKey = new PluginKey<State>("docsFootnotes");

export interface FootnoteStorage {
  document: Doc | null;
  /** Notes that came with the last paste, until their signs are in the document. */
  pasted: Notes;
  /** Local to this editor. A note can have more than one sign. */
  origin?: { id: string; position: RelativePosition } | undefined;
  /** Set by the part of the page that shows the notes. */
  open: ((id: string, how: { type: boolean; from?: number }) => void) | null;
}
export const footnoteStorage = (editor: Editor): FootnoteStorage =>
  (editor.storage as unknown as Record<string, FootnoteStorage>).docsFootnotes as FootnoteStorage;

/** Keeps the notes of what is about to be pasted until their signs are in the document. */
export function bringFootnotes(view: EditorView, notes: Notes) {
  const storage = footnoteKey.get(view.state)?.spec.storage as FootnoteStorage | undefined;
  if (storage) storage.pasted = notes;
}

/** The words of a note on one line. */
export const noteWords = (content: readonly JSONContent[]) =>
  content.map(jsonWords).filter(Boolean).join(" ");

function describe(doc: Node, document: Doc | null, previous?: State): State {
  const { signs, stray } = footnoteSigns(doc);
  const labels = new Map<string, string>();
  if (!signs.length) return { signs, stray, labels, decorations: DecorationSet.empty };
  const numbers = footnoteNumbers(signs.map(({ id }) => id));
  const decorations = signs.map(({ id, from }) => {
    const number = String(numbers.get(id));
    // Moving a sign does not change the note. Re-read the text only after a note changes.
    const words =
      previous?.labels.get(id) ??
      (document ? noteWords(readNote(document, id) ?? []).slice(0, 300) : "");
    labels.set(id, words);
    return Decoration.inline(from, from + 1, {
      class: "docs-footnote-mark",
      role: "doc-noteref",
      "data-number": number,
      "aria-label": `Footnote ${number}${words ? `: ${words}` : ""}`,
    });
  });
  return { signs, stray, labels, decorations: DecorationSet.create(doc, decorations) };
}

/** The notes that the signs in a part of the document name. */
function notesIn(part: Fragment, document: Doc | null): Notes {
  const notes: Notes = {};
  part.descendants((node) => {
    const id = node.isText && node.text?.includes(SIGN) && linkOf(node);
    if (id) notes[id] = (document && readNote(document, id)) || EMPTY_NOTE;
  });
  return notes;
}
/** Whether a part of a document has footnotes. */
export const signed = (part: Fragment) => Object.keys(notesIn(part, null)).length > 0;
const linkOf = (node: Node | null | undefined) =>
  footnoteId(node?.marks.find((mark) => mark.type.name === "link")?.attrs.href);

/** What leaves for the clipboard takes its notes along, numbered as in any web page. */
class FootnoteSerializer extends DOMSerializer {
  constructor(
    schema: Schema,
    private document: Doc | null,
  ) {
    super(DOMSerializer.nodesFromSchema(schema), DOMSerializer.marksFromSchema(schema));
  }
  override serializeFragment(
    ...[part, options, target]: Parameters<DOMSerializer["serializeFragment"]>
  ) {
    const result = super.serializeFragment(part, options, target);
    // Called for each nested block too, which has a target.
    const notes = target ? {} : notesIn(part, this.document);
    if (!Object.keys(notes).length) return result;
    const holder = (options?.document ?? globalThis.document).createElement("template");
    const page = holder.ownerDocument.createElement("div");
    page.append(result);
    holder.innerHTML = embedFootnotes(page.innerHTML, notes);
    return holder.content;
  }
}
export const footnoteSerializer = (editor: Editor) =>
  new FootnoteSerializer(editor.schema, footnoteStorage(editor)?.document ?? null);

/** The words of a part of the text, a line for each block, without the signs in it. */
export function textWithoutSigns(editor: Editor, from: number, to: number): string {
  const signs = (footnoteKey.getState(editor.state)?.signs ?? []).filter(
    (sign) => sign.from >= from && sign.from < to,
  );
  const starts = [from, ...signs.map((sign) => sign.from + 1)];
  const ends = [...signs.map((sign) => sign.from), to];
  return starts
    .map((start, index) => editor.state.doc.textBetween(start, ends[index] as number, "\n", "\n"))
    .join("");
}

/** The words of a copied part with `[1]` for each sign and the notes after them. */
export function copiedText(part: Fragment, separator: string, document: Doc | null): string {
  const notes = notesIn(part, document);
  const numbers = footnoteNumbers(Object.keys(notes));
  let text = "";
  let first = true;
  part.descendants((node) => {
    if (node.isTextblock) {
      if (!first) text += separator;
      first = false;
    }
    if (!node.isText) text += node.type.spec.leafText?.(node) ?? "";
    else {
      const id = linkOf(node);
      text += id
        ? node.text?.replace(SIGN_RUN, (run) => `[${numbers.get(id)}]`.repeat(run.length))
        : node.text;
    }
  });
  for (const [id, content] of Object.entries(notes))
    text += `${separator}[${numbers.get(id)}] ${noteWords(content)}`;
  return text;
}

/**
 * Keeps signs and notes in step after an edit made here: a copy gets a note of its own, words
 * beside a sign aren't linked, and formatting that clears links leaves the sign's.
 */
function repair(
  transactions: readonly Transaction[],
  before: readonly FootnoteSign[],
  { signs, stray }: ReturnType<typeof footnoteSigns>,
  storage: FootnoteStorage,
  tr: Transaction,
): Transaction | null {
  const type = tr.doc.type.schema.marks.link;
  const { document } = storage;
  if (!type) return null;
  const pasting = transactions.some((step) => step.getMeta("paste"));
  for (const { from, to } of stray) tr.removeMark(from, to, type);
  if (!before.length && !signs.length) return tr.docChanged ? tr : null;
  const at = new Map(signs.map(({ id, from }) => [from, id]));
  const kept = new Set<number>();
  const used = new Set<string>();
  const lost: number[] = [];
  for (const { id, from } of before) {
    let place = from;
    let gone = false;
    for (const step of transactions) {
      const result = step.mapping.mapResult(place, 1);
      gone ||= result.deletedAfter;
      place = result.pos;
    }
    if (gone) continue;
    if (at.get(place) === id) {
      kept.add(place);
      used.add(id);
    } else if (!at.has(place) && tr.doc.textBetween(place, place + 1) === SIGN) {
      if (tr.doc.resolve(place).parent.type.allowsMarkType(type)) {
        tr.addMark(place, place + 1, type.create({ href: footnoteHref(id) }));
        used.add(id);
      } else lost.push(place);
    }
  }
  // References brought in together share one copy, even when a note
  // with that name already belongs to this document.
  const inserted = new Map<string, string>();
  for (const { id, from } of signs) {
    if (kept.has(from)) continue;
    const brought = Object.hasOwn(storage.pasted, id) ? storage.pasted[id] : undefined;
    // A pasted link alone cannot bring back an unrelated note left behind for Undo.
    if (pasting && !brought) {
      tr.removeMark(from, from + 1, type);
      continue;
    }
    let name = inserted.get(id);
    if (!name) {
      const known = document && readNote(document, id);
      const differs = known && brought && JSON.stringify(known) !== JSON.stringify(brought);
      name = used.has(id) || differs ? newFootnoteId() : id;
      inserted.set(id, name);
      if (document && (name !== id || !known))
        writeNote(document, name, brought ?? known ?? EMPTY_NOTE);
    }
    if (name !== id) tr.addMark(from, from + 1, type.create({ href: footnoteHref(name) }));
  }
  // A code block holds no links, so it can hold no sign.
  for (const from of lost.sort((a, b) => b - a)) tr.delete(from, from + 1);
  return tr.docChanged ? tr : null;
}

export const Footnotes = Extension.create<{ document: Doc | null }, FootnoteStorage>({
  name: "docsFootnotes",
  addOptions: () => ({ document: null }),
  addStorage() {
    return { document: this.options.document, pasted: {}, open: null };
  },
  addProseMirrorPlugins() {
    const { storage } = this;
    const { document } = storage;
    return [
      new Plugin<State>({
        key: footnoteKey,
        storage,
        state: {
          init: (_, state) => describe(state.doc, document),
          apply: (tr, value) => {
            if (tr.getMeta(footnoteKey)) return describe(tr.doc, document);
            return tr.docChanged ? describe(tr.doc, document, value) : value;
          },
        },
        view(view) {
          if (!document) return {};
          const notes = footnoteMap(document);
          let timer: ReturnType<typeof setTimeout> | undefined;
          const changed = () => {
            clearTimeout(timer);
            timer = setTimeout(() => view.dispatch(view.state.tr.setMeta(footnoteKey, true)), 200);
          };
          notes.observeDeep(changed);
          // One history for the text and its notes.
          yUndoPluginKey.getState(view.state)?.undoManager.addToScope(notes);
          return {
            destroy() {
              clearTimeout(timer);
              notes.unobserveDeep(changed);
            },
          };
        },
        appendTransaction(transactions, before, state) {
          const edited =
            !this.composing &&
            transactions.some((tr) => tr.docChanged && !tr.getMeta(ySyncPluginKey));
          const signs = footnoteKey.getState(before)?.signs ?? [];
          const tr = edited
            ? repair(transactions, signs, footnoteKey.getState(state) as State, storage, state.tr)
            : null;
          if (edited) storage.pasted = {};
          tr?.setMeta(suggestionAction, true);
          const next = tr ?? state.tr;
          // A link goes on in what is typed at its end; a sign's must not.
          const { selection, storedMarks } = next;
          const marks = storedMarks ?? (selection.empty ? selection.$from.marks() : []);
          if (!marks.some((mark) => footnoteId(mark.attrs.href))) return tr;
          return next.setStoredMarks(marks.filter((mark: Mark) => !footnoteId(mark.attrs.href)));
        },
        props: {
          decorations: (state) => footnoteKey.getState(state)?.decorations,
          clipboardSerializer: new FootnoteSerializer(this.editor.schema, document),
          clipboardTextSerializer: (slice) =>
            signed(slice.content) ? copiedText(slice.content, "\n\n", document) : "",
          handleClick: (view, _position, event) => {
            if (!(event.target instanceof Element) || event.shiftKey || !storage.open) return false;
            const sign = event.target.closest<HTMLElement>("[data-footnote]");
            if (!sign) return false;
            const touch = globalThis.matchMedia?.("(pointer: coarse)").matches;
            // Adjacent signs can share a link. Each has its own number on the page.
            const mark = event.target.closest(".docs-footnote-mark") ?? sign;
            storage.open(sign.dataset.footnote as string, {
              type: view.editable && !touch,
              from: view.posAtDOM(mark, 0),
            });
            return true;
          },
        },
      }),
    ];
  },
});

/** Ctrl+Alt+F, as in Google Docs. With Shift it goes to the note beside the caret, and back. */
export function footnoteShortcut(event: KeyboardEvent): "insert" | "go" | null {
  // Windows reports AltGr as Ctrl+Alt, and AltGr+F types a character on some keyboards.
  if (event.code !== "KeyF" || !event.altKey || event.getModifierState("AltGraph")) return null;
  if (!event.ctrlKey && !event.metaKey) return null;
  return event.shiftKey ? "go" : "insert";
}

/** The sign beside the caret, or the first one in the selection. */
function signAtCaret(editor: Editor): FootnoteSign | undefined {
  const { from, to, empty } = editor.state.selection;
  return footnoteKey
    .getState(editor.state)
    ?.signs.find((sign) =>
      empty ? sign.from === from - 1 || sign.from === from : sign.from >= from && sign.from < to,
    );
}
export function footnoteAtCaret(editor: Editor): string | undefined {
  return signAtCaret(editor)?.id;
}

/** Anchor the sign itself so typing on either side in another tab moves it with the text. */
export function rememberSign(editor: Editor, id: string, from?: number) {
  const sync = ySyncPluginKey.getState(editor.state);
  const sign = from === undefined ? signAtCaret(editor) : { id, from };
  footnoteStorage(editor).origin =
    sync?.binding && sign?.id === id
      ? {
          id,
          position: absolutePositionToRelativePosition(sign.from, sync.type, sync.binding.mapping),
        }
      : undefined;
}

/** Adds a sign after the selection, with an empty note, and goes to the note. False where none fits. */
export function insertFootnote(editor: Editor): boolean {
  const { state } = editor;
  const { selection, schema } = state;
  const { document, open } = footnoteStorage(editor);
  const link = schema.marks.link;
  const { $to } = selection;
  if (
    !document ||
    !link ||
    !editor.isEditable ||
    selection instanceof NodeSelection ||
    !$to.parent.isTextblock ||
    !$to.parent.type.allowsMarkType(link)
  )
    return false;
  const id = newFootnoteId();
  const history = yUndoPluginKey.getState(state)?.undoManager;
  // Not part of the history: Undo takes the sign, and Redo finds the note where it was.
  writeNote(document, id, EMPTY_NOTE);
  history?.stopCapturing();
  const comment = $to.marks().filter((mark) => mark.type.name === "comment");
  const sign = schema.text(SIGN, [link.create({ href: footnoteHref(id) }), ...comment]);
  const tr = state.tr.insert($to.pos, sign);
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, $to.pos + 1)).scrollIntoView());
  history?.stopCapturing();
  open?.(id, { type: true });
  return true;
}

/** Return to the opening sign, or another sign of this note if it was removed. */
export function goToSign(editor: Editor, id: string): boolean {
  const storage = footnoteStorage(editor);
  const origin = storage.origin;
  storage.origin = undefined;
  const sync = ySyncPluginKey.getState(editor.state);
  const from =
    origin?.id === id && sync?.binding
      ? relativePositionToAbsolutePosition(
          sync.doc,
          sync.type,
          origin.position,
          sync.binding.mapping,
        )
      : signAtCaret(editor)?.from;
  const signs = footnoteKey.getState(editor.state)?.signs;
  const sign =
    signs?.find((sign) => sign.from === from && sign.id === id) ??
    signs?.find((sign) => sign.id === id);
  if (!sign) return false;
  editor
    .chain()
    .setTextSelection(sign.from + 1)
    .focus()
    .scrollIntoView()
    .run();
  return true;
}
