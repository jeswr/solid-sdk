// AUTHORED-BY Claude Opus 5.6
import { attachmentTitle, isAttachmentLink } from "./attachments";
import { parseMessageText } from "./markdown";
import type { BlockNode, InlineNode } from "./types";

function flatten(nodes: readonly InlineNode[], room: string | undefined): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "bold":
        case "italic":
          return flatten(node.children, room);
        case "chip":
          return node.ref.label;
        case "mention":
          return `@${node.label}`;
        case "link":
          return room !== undefined && isAttachmentLink(node.href, room)
            ? attachmentTitle(node.href)
            : node.label;
        default:
          return node.value;
      }
    })
    .join("");
}

/**
 * A message as a reader sees it: a chip is its title, a mention its label, a file attached to
 * `room` its name, and formatting marks are gone. A plain link keeps its address.
 */
export function messagePlainText(source: string, room?: string): string {
  return plainText(parseMessageText(source), room);
}
function plainText(blocks: readonly BlockNode[], room: string | undefined): string {
  return blocks
    .map((block) =>
      block.type === "codeBlock"
        ? block.value
        : block.type === "list"
          ? block.items.map((item) => flatten(item, room)).join("\n")
          : flatten(block.children, room),
    )
    .join("\n");
}

/** Longest one-line preview, in characters: rows cut it further to fit. */
export const MAX_PREVIEW_LENGTH = 140;
/**
 * The first characters of `messagePlainText` on one line. A reply that starts by quoting what it
 * answers is told by its own words.
 */
export function messagePreview(source: string, room?: string): string {
  // The start of a long message is enough, and keeps parsing it cheap in a list of rooms.
  const blocks = parseMessageText(source.slice(0, 4000));
  const own = blocks.findIndex(({ type }) => type !== "quote");
  const line = plainText(blocks.slice(Math.max(own, 0)), room)
    .replace(/\s+/g, " ")
    .trim();
  const characters = [...line];
  return characters.length > MAX_PREVIEW_LENGTH
    ? `${characters.slice(0, MAX_PREVIEW_LENGTH - 1).join("")}…`
    : line;
}
