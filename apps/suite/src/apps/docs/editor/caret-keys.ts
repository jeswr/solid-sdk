// AUTHORED-BY Claude Opus 5.6
import { Plugin } from "@tiptap/pm/state";

const MOVES = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

/**
 * Browsers move the caret for End or an arrow key at once, but tell the page a moment later.
 * On a busy page the next key could arrive in between, and act on the old selection: select
 * all, End, Enter used to replace the whole text. Read the caret first.
 */
export function caretKeys(): Plugin {
  let moved = false;
  return new Plugin({
    view: ({ dom }) => {
      const settled = () => {
        moved = false;
      };
      dom.ownerDocument.addEventListener("selectionchange", settled);
      return {
        destroy: () => dom.ownerDocument.removeEventListener("selectionchange", settled),
      };
    },
    props: {
      handleDOMEvents: {
        keydown: (view, event) => {
          if (moved && !event.isComposing)
            view.dom.ownerDocument.dispatchEvent(new Event("selectionchange"));
          moved = MOVES.has(event.key);
          return false;
        },
      },
    },
  });
}
