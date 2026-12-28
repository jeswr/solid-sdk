// AUTHORED-BY GPT-6.3 Astra
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { DecorationSet } from "@tiptap/pm/view";
import { type Editor, Extension } from "@tiptap/react";

type Cursors = Plugin<DecorationSet>;
type Layer = { source: Cursors; decorations: DecorationSet } | null;
const key = new PluginKey<Layer>("docsCursors");

/** Reconfiguring the editor when a room connects remounts the Yjs binding.
 * Its first render rewrites the selection as a text range, even for Select all,
 * tables and pictures. Keep the view mounted and change only its cursors. */
export const CursorLayer = Extension.create({
  name: "docsCursors",
  addProseMirrorPlugins() {
    return [
      new Plugin<Layer>({
        key,
        state: {
          init: () => null,
          apply(tr, previous, before, after) {
            const change = tr.getMeta(key) as Cursors | null | undefined;
            const source = change === undefined ? previous?.source : change;
            const field = source?.spec.state;
            if (!source || !field) return null;
            const decorations =
              previous?.source === source
                ? field.apply.call(source, tr, previous.decorations, before, after)
                : field.init.call(source, { doc: after.doc }, after);
            return previous?.decorations === decorations && previous.source === source
              ? previous
              : { source, decorations };
          },
        },
        props: { decorations: (state) => key.getState(state)?.decorations },
        view(view) {
          let source = key.getState(view.state)?.source;
          let active = source?.spec.view?.(view);
          return {
            update(next, previous) {
              const selected = key.getState(next.state)?.source;
              if (selected !== source) {
                active?.destroy?.();
                source = selected;
                active = source?.spec.view?.(next);
              }
              active?.update?.(next, previous);
            },
            destroy: () => active?.destroy?.(),
          };
        },
      }),
    ];
  },
});

export function setCursors(editor: Editor, source: Cursors | null) {
  editor.view.dispatch(editor.state.tr.setMeta(key, source).setMeta("addToHistory", false));
}
