// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { Node } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import type { Editor } from "@tiptap/react";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { noteDocument, noteSchema, readNote, writeNote } from "../lib/editor/footnotes";
import { suggestionKey } from "../lib/editor/suggestions";
import { type FindMatch, findMatches } from "../lib/find";
import { footnoteKey, footnoteStorage } from "./footnotes";

/** A match in a footnote; its positions are those of the note's own document. */
export interface NoteMatch extends FindMatch {
  readonly note: string;
}
const noteNode = (editor: Editor, id: string): Node | undefined => {
  const { document } = footnoteStorage(editor);
  const content = document && readNote(document, id);
  return content ? noteSchema.nodeFromJSON(noteDocument(content)) : undefined;
};

/** A short passage to identify a result while the focus stays in the search controls. */
export function matchContext(editor: Editor, match: FindMatch & { note?: string }) {
  const { from, to, note } = match;
  const doc = note ? noteNode(editor, note) : editor.state.doc;
  if (!doc || to > doc.content.size) return "";
  if (match.linked) return `Linked item. ${doc.nodeAt(from)?.attrs.label ?? ""}`;
  const { parent, parentOffset } = doc.resolve(from);
  const start = Math.max(0, parentOffset - 45);
  const end = Math.min(parent.content.size, parentOffset + to - from + 45);
  const words = parent.textBetween(start, end, " ", " ").trim();
  if (note) {
    const labels = footnoteKey.getState(editor.state)?.labels;
    const number = [...(labels?.keys() ?? [])].indexOf(note) + 1;
    return `Footnote ${number}. ${words}`;
  }
  return match.suggested ? `Suggestion. ${words}` : words;
}

/** The matches in the footnotes, in the order of their signs. */
export function findInNotes(
  editor: Editor,
  query: string,
  matchCase: boolean,
  wholeWords = false,
): NoteMatch[] {
  const signs = footnoteKey.getState(editor.state)?.signs ?? [];
  return [...new Set(signs.map(({ id }) => id))].flatMap((note) => {
    const node = query && noteNode(editor, note);
    return node
      ? findMatches(node, query, matchCase, wholeWords).map((match) => ({ ...match, note }))
      : [];
  });
}

/** Undone with the text, as one step. */
export function replaceInNotes(editor: Editor, matches: readonly NoteMatch[], words: string) {
  // Note fragments cannot represent proposed changes.
  if (!editor.isEditable || suggestionKey.getState(editor.state)?.enabled) return;
  const { document } = footnoteStorage(editor);
  document?.transact(() => {
    for (const id of new Set(matches.map(({ note }) => note))) {
      const node = noteNode(editor, id);
      if (!node) continue;
      const change = new Transform(node);
      for (const { from, to } of matches.filter(({ note }) => note === id).reverse())
        if (words)
          change.replaceWith(from, to, noteSchema.text(words, node.resolve(from + 1).marks()));
        else change.delete(from, to);
      writeNote(document, id, change.doc.toJSON().content);
    }
  }, ySyncPluginKey);
}

const ALL = "docs-find-note";
const ACTIVE = "docs-find-note-active";
export function activeNoteRange(): Range | undefined {
  const range = globalThis.CSS?.highlights?.get(ACTIVE)?.values().next().value;
  return range instanceof Range ? range : undefined;
}
/** Marks the matches where the notes are shown, in browsers that can mark text from outside. */
export function showInNotes(
  editor: Editor,
  matches: readonly NoteMatch[],
  active: NoteMatch | undefined,
) {
  const highlights = globalThis.CSS?.highlights;
  const page = editor.view.dom.closest(".docs-page");
  const place = ({ note, from, to }: NoteMatch): Range | undefined => {
    const node = noteNode(editor, note);
    const host = page?.querySelector(`[data-note="${note}"] .docs-footnote-text`);
    if (!node || !host) return;
    const range = document.createRange();
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    const start = node.textBetween(0, from).length;
    const end = start + (to - from);
    let passed = 0;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const next = passed + (text.textContent as string).length;
      if (start >= passed && start < next) range.setStart(text, start - passed);
      if (end > passed && end <= next) {
        range.setEnd(text, end - passed);
        return range;
      }
      passed = next;
    }
    return;
  };
  const ranges = (list: readonly NoteMatch[]) => list.flatMap((match) => place(match) ?? []);
  if (highlights) {
    highlights.set(ALL, new Highlight(...ranges(matches.filter((match) => match !== active))));
    highlights.set(ACTIVE, new Highlight(...ranges(active ? [active] : [])));
  }
  return () => {
    highlights?.delete(ALL);
    highlights?.delete(ACTIVE);
  };
}
