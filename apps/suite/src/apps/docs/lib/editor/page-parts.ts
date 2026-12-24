// AUTHORED-BY Claude Opus 5.6
import { NodeSelection } from "@tiptap/pm/state";
import { type Editor, type JSONContent, mergeAttributes, type Node } from "@tiptap/react";
import { type DocumentHeading, documentHeadings, goToHeading } from "../../editor/headings";

/**
 * Page breaks and tables of contents are lines with a kind. An app or an open tab that doesn't
 * know the kind shows a line and keeps it; a node of its own would be deleted there for everyone.
 */
export type RuleKind = "page-break" | "contents";
export const ruleKind = (value: unknown): RuleKind | null =>
  value === "page-break" || value === "contents" ? value : null;

const PAGE_BREAK_STYLE = /page-break-before:\s*always|break-(?:before|after):\s*page/;
export const NO_HEADINGS = "Headings you add to the document are listed here.";

function contentsView(editor: Editor) {
  const dom = document.createElement("nav");
  dom.className = "docs-contents";
  dom.contentEditable = "false";
  dom.setAttribute("aria-label", "Table of contents");
  const title = document.createElement("p");
  title.className = "docs-contents-title";
  title.textContent = "Contents";
  const list = document.createElement("ul");
  dom.append(title, list);
  let drawn = "";
  const draw = () => {
    const headings = documentHeadings(editor.state.doc);
    const next = JSON.stringify(headings);
    if (next === drawn) return;
    drawn = next;
    list.replaceChildren(
      ...(headings.length ? headings.map(entry) : [document.createElement("li")]),
    );
    if (!headings.length) (list.firstChild as HTMLElement).textContent = NO_HEADINGS;
  };
  const entry = ({ text, level, index }: DocumentHeading) => {
    const item = document.createElement("li");
    item.dataset.level = String(level);
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.addEventListener("click", () => goToHeading(editor, index));
    item.append(button);
    return item;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = ({ transaction }: { transaction: { docChanged: boolean } }) => {
    if (!transaction.docChanged) return;
    clearTimeout(timer);
    timer = setTimeout(draw, 250);
  };
  draw();
  editor.on("transaction", changed);
  return {
    dom,
    // Its entries are its own: neither typing nor a click on one is an edit of the document.
    ignoreMutation: () => true,
    stopEvent: (event: Event) =>
      event.target instanceof HTMLButtonElement && !/^(?:drag|drop)/.test(event.type),
    destroy: () => {
      clearTimeout(timer);
      editor.off("transaction", changed);
    },
  };
}

function pageBreakView() {
  const dom = document.createElement("div");
  dom.className = "docs-page-break";
  dom.contentEditable = "false";
  dom.setAttribute("role", "separator");
  dom.setAttribute("aria-label", "Page break");
  return { dom, ignoreMutation: () => true };
}

export function withPageParts(rule: Node) {
  return rule.extend({
    addAttributes(this: { parent: (() => object) | undefined }) {
      return {
        ...this.parent?.(),
        kind: {
          default: null,
          parseHTML: (element: HTMLElement) =>
            ruleKind(element.dataset.kind) ??
            // Google Docs copies a page break as a hidden line with this style.
            (PAGE_BREAK_STYLE.test(element.getAttribute("style") ?? "") ? "page-break" : null),
          renderHTML: ({ kind }: Record<string, unknown>) =>
            ruleKind(kind) ? { "data-kind": kind } : {},
        },
      };
    },
    addNodeView() {
      return ({ node, editor, HTMLAttributes }) => {
        const kind = ruleKind(node.attrs.kind);
        if (kind === "contents") return contentsView(editor);
        if (kind === "page-break") return pageBreakView();
        const dom = document.createElement("hr");
        for (const [name, value] of Object.entries(
          mergeAttributes(this.options.HTMLAttributes, HTMLAttributes),
        ))
          dom.setAttribute(name, String(value));
        return { dom };
      };
    },
  });
}

/** Insert one at the caret, with the caret after it. A table has no pages of its own. */
export function insertPagePart(editor: Editor, kind: RuleKind): boolean {
  if (editor.isActive("table")) return false;
  return editor
    .chain()
    .focus()
    .setHorizontalRule()
    .command(({ tr }) => {
      const { selection } = tr;
      const at =
        selection instanceof NodeSelection
          ? selection.$from
          : tr.doc.resolve(selection.$from.before());
      if (at.nodeBefore?.type.name !== "horizontalRule") return false;
      tr.setNodeAttribute(at.pos - 1, "kind", kind);
      return true;
    })
    .run();
}

/** The headings of a stored document, nested as lists, where nothing can keep them up to date. */
export function contentsAsList(json: JSONContent): JSONContent {
  const headings: { text: string; level: number }[] = [];
  let found = false;
  const text = (node: JSONContent): string => node.text ?? (node.content ?? []).map(text).join("");
  const visit = (node: JSONContent) => {
    if (node.type === "heading" && text(node).trim())
      headings.push({ text: text(node).trim(), level: Number(node.attrs?.level) });
    if (node.type === "horizontalRule" && node.attrs?.kind === "contents") found = true;
    node.content?.forEach(visit);
  };
  visit(json);
  if (!found) return json;
  const list = (from: number, to: number): JSONContent[] => {
    const items: JSONContent[] = [];
    for (let index = from; index < to; ) {
      const heading = headings[index] as (typeof headings)[number];
      let end = index + 1;
      while (end < to && (headings[end]?.level ?? 0) > heading.level) end++;
      items.push({
        type: "listItem",
        content: [
          { type: "paragraph", content: [{ type: "text", text: heading.text }] },
          ...list(index + 1, end),
        ],
      });
      index = end;
    }
    return items.length ? [{ type: "bulletList", content: items }] : [];
  };
  const replace = (node: JSONContent): JSONContent[] =>
    node.type === "horizontalRule" && node.attrs?.kind === "contents"
      ? list(0, headings.length)
      : [node.content ? { ...node, content: node.content.flatMap(replace) } : node];
  const [result] = replace(json);
  return result?.content?.length ? result : { type: "doc", content: [{ type: "paragraph" }] };
}
