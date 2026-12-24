// AUTHORED-BY Claude Opus 5.6
import type { Editor } from "@tiptap/react";

/**
 * Put pictures in the text together, in order and side by side: at a place, or where the caret is.
 * One at a time, each would replace the one before it, which stays selected.
 */
export function insertPictures(editor: Editor, sources: readonly string[], at?: number) {
  const pictures = sources.map((src, index) => ({
    type: "picture",
    attrs: { src, alt: "", title: "", beside: index > 0 },
  }));
  const { doc, selection } = editor.state;
  // A picture that is selected stays as well.
  const place = at ?? ("node" in selection ? selection.to : undefined);
  const chain = editor.chain();
  if (place === undefined) chain.focus().insertContent(pictures);
  else chain.insertContentAt(Math.min(place, doc.content.size), pictures);
  chain.run();
}
