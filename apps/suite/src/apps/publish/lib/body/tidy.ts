// AUTHORED-BY Claude Opus 5.6
import type { JSONContent } from "@tiptap/react";

/** The unformatted text of one block. */
export const plain = (node: JSONContent) =>
  (node.content ?? []).map((child) => child.text).join("");
export const isList = (node: JSONContent | undefined) =>
  node?.type === "bulletList" || node?.type === "orderedList";

/** Whether a block is a picture that stands next to the one before it. */
export const isBeside = (node: JSONContent | undefined) =>
  node?.type === "picture" && node.attrs?.beside === true;

/** Blocks without anything in them have no Markdown, and spaces at a block's edge are not kept. */
export function tidy(nodes: readonly JSONContent[]): JSONContent[] {
  const kept = nodes.flatMap((node): JSONContent[] => {
    if (node.type === "paragraph" || node.type === "heading") {
      const content = (node.content ?? []).slice();
      while (content.length && blank(content.at(-1) as JSONContent)) content.pop();
      while (content.length && blank(content[0] as JSONContent)) content.shift();
      const [first, last] = [content[0], content.at(-1)];
      if (!first || !last) return [];
      content[0] = trimmed(first, /^[ \t\n]+/);
      content[content.length - 1] = trimmed(content.at(-1) as JSONContent, /[ \t\n]+$/);
      return [{ ...node, content }];
    }
    if (node.type === "source") return plain(node).trim() ? [node] : [];
    if (node.type === "blockquote") {
      const content = tidy(node.content ?? []);
      return content.length ? [{ ...node, content }] : [];
    }
    if (node.type === "columns") {
      const columns = (node.content as JSONContent[]).map((column) =>
        tidy(column.content as JSONContent[]),
      );
      if (!columns.some((content) => content.length)) return [];
      return [
        {
          ...node,
          content: columns.map((content) => ({
            type: "column",
            content: content.length ? content : [{ type: "paragraph" }],
          })),
        },
      ];
    }
    if (node.type === "table")
      return [
        {
          ...node,
          content: (node.content as JSONContent[]).map((row) => ({
            ...row,
            content: (row.content as JSONContent[]).map((cell) => {
              const [words = { type: "paragraph" }] = tidy(cell.content as JSONContent[]);
              return { ...cell, content: [words] };
            }),
          })),
        },
      ];
    if (isList(node))
      return [
        {
          ...node,
          content: (node.content ?? []).map((item) => {
            const content = tidy(item.content ?? []);
            return {
              ...item,
              content:
                content[0]?.type === "paragraph" ? content : [{ type: "paragraph" }, ...content],
            };
          }),
        },
      ];
    return [node];
  });
  // A picture whose neighbour has gone starts a line of its own.
  return kept.map((node, index) =>
    isBeside(node) && kept[index - 1]?.type !== "picture"
      ? { ...node, attrs: { ...node.attrs, beside: false } }
      : node,
  );
}
const isCode = (node: JSONContent) => node.marks?.some((mark) => mark.type === "code");
const blank = (node: JSONContent) =>
  node.type === "hardBreak" ||
  (node.type === "text" && !isCode(node) && !/[^ \t\n]/.test(node.text as string));
const trimmed = (node: JSONContent, edge: RegExp): JSONContent =>
  node.type === "text" && !isCode(node)
    ? { ...node, text: (node.text as string).replace(edge, "") }
    : node;
