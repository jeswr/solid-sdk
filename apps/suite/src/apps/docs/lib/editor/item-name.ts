// AUTHORED-BY Claude Opus 5.6
import type { Node } from "@tiptap/pm/model";

/** The words a person sees in a checklist item, including the names of its linked items. */
export const itemName = (node: Node): string =>
  node
    .textBetween(0, node.content.size, " ", (leaf) =>
      leaf.type.name === "chip" ? String(leaf.attrs.label) : " ",
    )
    .replace(/\s+/g, " ")
    .trim();
