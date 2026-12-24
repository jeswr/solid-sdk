// AUTHORED-BY Claude Opus 5.6
/**
 * What a post may contain. Every node and mark here has a Markdown spelling, because Markdown is
 * what a page stores; anything else in a page is kept as a block of its own Markdown.
 */

import { type AnyExtension, getSchema, mergeAttributes, Node } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { isSafeContentLink } from "./links";

/** The address of a picture written out by the editor, or pasted from elsewhere. */
export const pictureSource = (image: Element) =>
  image.getAttribute("data-picture") ?? image.getAttribute("src") ?? "";
/**
 * A picture on a line of its own. `title` is its caption, and `beside` puts it next to the picture
 * before it: Markdown says so by having both in one paragraph. Written out as HTML it has no `src`:
 * the browser would ask for it without signing in, and a draft's picture answers nobody else.
 */
export const Picture = Node.create({
  name: "picture",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({
    src: {
      default: "",
      parseHTML: pictureSource,
      renderHTML: ({ src }) => ({ "data-picture": src }),
    },
    alt: { default: "" },
    title: { default: "" },
    beside: {
      default: false,
      parseHTML: (image) => image.hasAttribute("data-beside"),
      renderHTML: ({ beside }) => (beside ? { "data-beside": "" } : {}),
    },
  }),
  parseHTML: () => [
    {
      tag: "img",
      getAttrs: (image) => {
        const src = pictureSource(image);
        return src && isSafeContentLink(src) ? null : false;
      },
    },
  ],
  renderHTML: ({ HTMLAttributes }) => ["img", mergeAttributes(HTMLAttributes)],
});

/** Markdown the editor has no controls for (a table, HTML), kept word for word. */
export const SourceBlock = Node.create({
  name: "source",
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  // Before the code block's own rule, which takes any <pre>.
  parseHTML: () => [
    { tag: "pre[data-markdown]", preserveWhitespace: "full" as const, priority: 60 },
  ],
  renderHTML: () => ["pre", { "data-markdown": "" }, 0],
});

const Kit = StarterKit.configure({
  underline: false,
  heading: { levels: [1, 2, 3, 4, 5, 6] },
  link: {
    openOnClick: false,
    defaultProtocol: "https",
    isAllowedUri: (url) => isSafeContentLink(url),
  },
}).extend({
  addExtensions() {
    return (this.parent as () => AnyExtension[])().map((extension) => {
      // Only what Markdown can say about a link; `rel` and `target` are the published page's job.
      if (extension.name === "link")
        return extension.extend({
          addAttributes: () => ({ href: { default: null }, title: { default: null } }),
        });
      // `**`code`**` is bold code; by default the editor would refuse the pair.
      if (extension.name === "code") return extension.extend({ excludes: "" });
      if (extension.name === "orderedList")
        return extension.extend({
          addAttributes: () => ({
            start: {
              default: 1,
              parseHTML: (list: HTMLElement) => Number(list.getAttribute("start") ?? 1) || 1,
            },
          }),
        });
      return extension;
    });
  },
});

export const bodyExtensions = [Kit, Picture, SourceBlock];
export const bodySchema = getSchema(bodyExtensions);
