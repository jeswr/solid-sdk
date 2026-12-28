// AUTHORED-BY Claude Opus 5.6
import type { Node } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import type { Editor } from "@tiptap/react";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { noteDocument, noteSchema, readNote, writeNote } from "../lib/editor/footnotes";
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

/** The matches in the footnotes, in the order of their signs. */
export function findInNotes(editor: Editor, query: string, matchCase: boolean): NoteMatch[] {
  const signs = footnoteKey.getState(editor.state)?.signs ?? [];
  return [...new Set(signs.map(({ id }) => id))].flatMap((note) => {
    const node = query && noteNode(editor, note);
    return node ? findMatches(node, query, matchCase).map((match) => ({ ...match, note })) : [];
  });
}

/** Undone with the text, as one step. */
export function replaceInNotes(editor: Editor, matches: readonly NoteMatch[], words: string) {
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
