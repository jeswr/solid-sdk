// AUTHORED-BY Claude Opus 5.5
import { parseMessageText } from "./markdown";
import type { InlineNode } from "./types";

function links(nodes: readonly InlineNode[], into: string[]): void {
  for (const node of nodes) {
    if (node.type === "link") into.push(node.href);
    else if (node.type === "bold" || node.type === "italic") links(node.children, into);
  }
}

/**
 * Whether a link names a file uploaded to the room: inside the room container (or a member's
 * container in it), and not a container, chat or RDF data, or an access document.
 */
export function isAttachmentLink(href: string, room: string): boolean {
  if (!room.endsWith("/") || !href.startsWith(room) || href.length === room.length) return false;
  const { pathname, search, hash } = new URL(href);
  return (
    !search &&
    !hash &&
    !pathname.endsWith("/") &&
    !/\.(?:ttl|acl|acr|meta|jsonld|nt|nq|n3|rdf|owl|trig)$/i.test(pathname)
  );
}

/** The file name to show for an attachment link, without the upload's random prefix. */
export function attachmentLabel(href: string): string {
  const segment = new URL(href).pathname.split("/").at(-1) as string;
  let name: string;
  try {
    name = decodeURIComponent(segment);
  } catch {
    name = segment;
  }
  return name.replace(/^[0-9a-f]{8}-(?=.)/, "");
}

/** The distinct files a message's text links to inside its room. */
export function attachmentLinks(text: string, room: string): string[] {
  const found: string[] = [];
  for (const block of parseMessageText(text)) {
    if (block.type === "paragraph" || block.type === "quote") links(block.children, found);
    else if (block.type === "list") for (const item of block.items) links(item, found);
  }
  return [...new Set(found.filter((href) => isAttachmentLink(href, room)))];
}
