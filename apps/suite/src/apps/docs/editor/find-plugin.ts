// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Extension } from "@tiptap/react";
import { findMatches } from "../lib/find";

interface Search {
  query: string;
  caseSensitive: boolean;
  active: number;
  wholeWords?: boolean;
}
export const findKey = new PluginKey<Search>("docsFind");
export function createFindPlugin() {
  // Cursor and presence transactions also ask for decorations. Reuse the
  // previous set until the text or the chosen result actually changes.
  let previous: { doc: Node; search: Search; marks: DecorationSet } | undefined;
  return new Plugin({
    key: findKey,
    state: {
      init: () => ({ query: "", caseSensitive: false, active: 0 }),
      apply: (tr, previous) => tr.getMeta(findKey) ?? previous,
    },
    props: {
      decorations(state) {
        const search = findKey.getState(state);
        if (!search?.query) {
          previous = undefined;
          return DecorationSet.empty;
        }
        if (previous?.doc === state.doc && previous.search === search) return previous.marks;
        const marks = DecorationSet.create(
          state.doc,
          findMatches(state.doc, search.query, search.caseSensitive, search.wholeWords).map(
            (match, index) =>
              Decoration.inline(match.from, match.to, {
                class: index === search.active ? "docs-find-active" : "docs-find-match",
              }),
          ),
        );
        previous = { doc: state.doc, search, marks };
        return marks;
      },
    },
  });
}
export const FindDecorations = Extension.create({
  name: "docsFind",
  addProseMirrorPlugins: () => [createFindPlugin()],
});
