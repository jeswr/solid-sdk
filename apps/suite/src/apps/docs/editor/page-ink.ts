// AUTHORED-BY Claude Opus 5.6
import { type DOMOutputSpec, DOMSerializer, type Mark } from "@tiptap/pm/model";
import { colour } from "../lib/editor/styles";

/** As bright as this, a highlight is the paper itself, as in text pasted from a web page. */
const PAPER = 245;

/**
 * Tells docs.css which colours a person chose, so that they stay legible on a dark page. Only
 * what the editor shows is marked: the document, copies, exports and prints keep the choice.
 */
export function styledText({ mark }: { mark: Mark }) {
  const { dom, contentDOM } = DOMSerializer.renderSpec(
    document,
    mark.type.spec.toDOM?.(mark, true) as DOMOutputSpec,
  );
  const element = dom as HTMLElement;
  const ink = colour(mark.attrs.color);
  if (ink) {
    element.style.setProperty("--docs-ink", ink);
    element.dataset.docsInk = "";
  }
  const fill = colour(mark.attrs.backgroundColor);
  if (fill)
    element.dataset.docsFill = (fill.match(/\d+/g) as string[]).every(
      (part) => Number(part) >= PAPER,
    )
      ? "paper"
      : "colour";
  return { dom: element, ...(contentDOM ? { contentDOM } : {}) };
}
