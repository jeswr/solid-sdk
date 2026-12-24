// AUTHORED-BY Codex GPT-6.1-Sol

import { createChipExtension } from "@jeswr/suite-sdk/chips/tiptap";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import type { Attribute } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { privateImage } from "../../docs/editor/private-image";
import { itemName } from "../../docs/lib/editor/item-name";
import { validLink } from "../../docs/lib/editor/logic";
import { noteImageSource } from "../lib/images";

// Pasted rel attributes cannot weaken the link policy.
const SafeStarterKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension) =>
      extension.name === "link"
        ? extension.extend({
            addAttributes(this: { parent: (() => Record<string, Attribute>) | undefined }) {
              return {
                ...this.parent?.(),
                rel: {
                  default: "noopener noreferrer",
                  parseHTML: () => "noopener noreferrer",
                  renderHTML: () => ({ rel: "noopener noreferrer" }),
                },
              };
            },
          })
        : extension,
    );
  },
});
export function notesExtensions(fetchImpl: typeof fetch = fetch, podRoot?: string) {
  return [
    createChipExtension(),
    SafeStarterKit.configure({
      heading: { levels: [1, 2, 3] },
      codeBlock: false,
      blockquote: false,
      link: {
        openOnClick: false,
        isAllowedUri: (url) => validLink(url) !== null,
        HTMLAttributes: { rel: "noopener noreferrer", target: null },
      },
    }),
    privateImage(fetchImpl, (src) => (podRoot ? noteImageSource(src, podRoot) : null)),
    TaskList,
    TaskItem.configure({
      nested: true,
      // The item's own words: items nested in it have checkboxes of their own.
      a11y: {
        checkboxLabel: (node) => itemName(node.firstChild ?? node) || "Empty checklist item",
      },
    }),
    Placeholder.configure({ placeholder: "Note" }),
  ];
}
