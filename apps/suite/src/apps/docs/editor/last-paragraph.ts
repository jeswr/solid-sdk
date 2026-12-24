// AUTHORED-BY Claude Opus 5.6
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { ySyncPluginKey } from "@tiptap/y-tiptap";

/**
 * Keeps an empty line after a list, table or picture that ends the document, so there is always
 * somewhere to go on writing. It arrives with the writer's own first edit, or when they click
 * below the end: adding it as soon as a document opened changed documents nobody had touched.
 */
export function lastParagraph() {
  return new Plugin({
    key: new PluginKey("trailingNode"),
    appendTransaction(transactions, _, state) {
      const edited = transactions.some(
        (transaction) =>
          transaction.docChanged && !transaction.getMeta(ySyncPluginKey)?.isChangeOrigin,
      );
      const { paragraph } = state.schema.nodes;
      if (!edited || !paragraph || state.doc.lastChild?.type === paragraph) return null;
      return state.tr.insert(state.doc.content.size, paragraph.create());
    },
    props: {
      handleClick(view, _, event) {
        const { doc, schema, tr } = view.state;
        const last = view.dom.lastElementChild;
        const { paragraph } = schema.nodes;
        if (!view.editable || !paragraph || !last || doc.lastChild?.type === paragraph)
          return false;
        if (event.clientY <= last.getBoundingClientRect().bottom) return false;
        tr.insert(doc.content.size, paragraph.create());
        view.dispatch(tr.setSelection(TextSelection.atEnd(tr.doc)).scrollIntoView());
        return true;
      },
    },
  });
}
