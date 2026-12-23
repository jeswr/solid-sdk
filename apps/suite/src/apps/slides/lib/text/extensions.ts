// AUTHORED-BY Claude Opus 5.6
/** The editor's schema: exactly what a slide can show, nothing more. */
import { renderSlideMarkdown } from "@jeswr/solid-slides";
import { type Extensions, mergeAttributes, Node } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { isSlideLink } from "./markdown";

/** A block Slides keeps as it was written: shown as on the slide, moved or deleted as one. */
export const Verbatim = Node.create({
  name: "verbatim",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes: () => ({ source: { default: "", rendered: false } }),
  // Never read from pasted HTML: this is only made by reading a deck.
  parseHTML: () => [],
  renderHTML: ({ HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, { "data-sld-verbatim": "" }),
  ],
  addNodeView:
    () =>
    ({ node }) => {
      const dom = document.createElement("div");
      dom.dataset.sldVerbatim = "";
      dom.contentEditable = "false";
      const source = node.attrs.source as string;
      // The model's helper sanitises with a strict allowlist: no images, styles or scripts.
      dom.innerHTML = renderSlideMarkdown(source);
      if (!dom.textContent?.trim()) dom.textContent = source;
      return { dom };
    },
});

export function slideTextExtensions() {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      // The deck's own history covers typing and structural edits in one timeline.
      undoRedo: false,
      underline: false,
      trailingNode: false,
      dropcursor: false,
      gapcursor: false,
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        defaultProtocol: "https",
        isAllowedUri: (url) => isSlideLink(url),
        HTMLAttributes: { rel: "noopener noreferrer", target: null },
      },
      // Markdown can mark code as bold or a link, so it doesn't push out other marks.
      code: {},
    }).extend({
      addExtensions() {
        const extensions = this.parent?.() as Extensions;
        return extensions.map((extension) =>
          extension.name === "code" ? extension.extend({ excludes: "" }) : extension,
        );
      },
    }),
    Verbatim,
  ];
}
