// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import type { Editor } from "@tiptap/react";
import { useEffect, useRef } from "react";
import { findKey } from "../../docs/editor/find-plugin";
import { findMatches } from "../../docs/lib/find";
import { matchSpans } from "../lib/organise/matches";
import { parseNoteSearch } from "../lib/search-filters";

/** What was searched for in the list a note was opened from, or "". */
export function searchedFrom(href: unknown): string {
  if (typeof href !== "string" || !href.startsWith("/notes/search?")) return "";
  return parseNoteSearch(href.slice(href.indexOf("?") + 1)).q;
}

/** The words as the note has them: all that was typed if it is there, else the first word found. */
export function foundWord(doc: Editor["state"]["doc"], query: string): string {
  if (!query) return "";
  if (findMatches(doc, query).length) return query;
  const text = doc.textBetween(0, doc.content.size, "\n");
  const [span] = matchSpans(text, { query });
  const [start, end] = span ?? matchSpans(text, { query, close: true })[0] ?? [0, 0];
  return text.slice(start, end);
}

/**
 * A note opened from a search shows the place that was found, marked until something is typed.
 * The caret and the focus stay where opening a note puts them.
 */
export function useFoundWord(
  editor: Editor | null,
  from: () => unknown,
  announce: (message: string) => void,
) {
  const latest = useRef({ from, announce });
  latest.current = { from, announce };
  useEffect(() => {
    if (!editor) return;
    const query = searchedFrom(latest.current.from());
    if (!query) return;
    const word = foundWord(editor.state.doc, query);
    if (!word) {
      // Recording names and picture descriptions sit outside the editor's text.
      const timer = setTimeout(() => {
        if (editor.isDestroyed) return;
        const names = [
          ...editor.view.dom.querySelectorAll<HTMLElement>(
            ".notes-recording .notes-voice-title, img.docs-private-image[alt]",
          ),
        ];
        const label = (name: HTMLElement) => name.getAttribute("alt") ?? name.textContent;
        const matching = (close: boolean) =>
          names.find((name) => matchSpans(label(name), { query, close }).length);
        const file = matching(false) ?? matching(true);
        if (!file) return;
        file.scrollIntoView({ block: "center" });
        const kind = file.tagName === "IMG" ? "picture" : "recording";
        latest.current.announce(`Showing the ${kind} "${label(file)}"`);
      }, 50);
      return () => clearTimeout(timer);
    }
    const mark = (query: string) =>
      editor.view.dispatch(
        editor.state.tr.setMeta(findKey, { query, caseSensitive: false, active: 0 }),
      );
    mark(word);
    latest.current.announce(`Showing where the note has "${word}"`);
    // Folded items unfold for the mark, and pictures and fonts settle, before the place is known.
    const timer = setTimeout(
      () => editor.view.dom.querySelector(".docs-find-active")?.scrollIntoView({ block: "center" }),
      50,
    );
    const typed = () => {
      editor.off("update", typed);
      if (findKey.getState(editor.state)?.query === word) mark("");
    };
    editor.on("update", typed);
    return () => {
      clearTimeout(timer);
      editor.off("update", typed);
    };
  }, [editor]);
}
