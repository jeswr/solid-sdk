// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { parseAutolink } from "./links";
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

/** Characters that break a line, hide, or reorder what follows, so `exe.pdf` may not be a PDF. */
const UNSEEN = /[\p{Cc}\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/gu;
/**
 * The file name to show, and to save as, for an attachment link: without the upload's random
 * prefix, or anything that disguises its ending.
 */
export function attachmentLabel(href: string): string {
  const segment = new URL(href).pathname.split("/").at(-1) as string;
  let name: string;
  try {
    name = decodeURIComponent(segment);
  } catch {
    name = segment;
  }
  return name.replace(UNSEEN, "").replace(/^[0-9a-f]{8}-(?=.)/, "") || "file";
}

function allLinks(text: string): string[] {
  const found: string[] = [];
  for (const block of parseMessageText(text)) {
    if (block.type === "paragraph" || block.type === "quote") links(block.children, found);
    else if (block.type === "list") for (const item of block.items) links(item, found);
  }
  return [...new Set(found)];
}
/** The distinct files a message's text links to inside its room. */
export function attachmentLinks(text: string, room: string): string[] {
  return allLinks(text).filter((href) => isAttachmentLink(href, room));
}

/** The other web addresses a message's text links to, once each; never a file of the room. */
export function messageLinks(text: string, room: string): string[] {
  return allLinks(text).filter((href) => !isAttachmentLink(href, room));
}

/** Raster image files shown inside a message. SVG is left out: it can carry script. */
export function isImageAttachment(href: string): boolean {
  return /\.(?:avif|gif|jpe?g|png|webp)$/i.test(new URL(href).pathname);
}

export type AttachmentKind = "picture" | "voice" | "audio" | "video" | "file";
/** The name Chat gives a voice message (see `voiceFileName`), with its day and time. */
const VOICE = /^Voice message \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.(?:webm|m4a|ogg)$/;
/**
 * How a file is offered in a conversation, going by its name. What the pod says it is decides, once
 * it is read, whether it is really shown or played.
 */
export function attachmentKind(href: string): AttachmentKind {
  if (VOICE.test(attachmentLabel(href))) return "voice";
  if (isImageAttachment(href)) return "picture";
  const { pathname } = new URL(href);
  if (/\.(?:aac|flac|m4a|mp3|og[ag]|opus|wav|weba)$/i.test(pathname)) return "audio";
  return /\.(?:m4v|mov|mp4|ogv|webm)$/i.test(pathname) ? "video" : "file";
}
/** What to call a file in a line of text: a voice message needs no file name. */
export function attachmentTitle(href: string): string {
  return attachmentKind(href) === "voice" ? "Voice message" : attachmentLabel(href);
}

/** The attachment a line consists of, or undefined when it holds anything else. */
function attachmentLine(line: string, room: string): string | undefined {
  const href = parseAutolink(line.trim())?.href;
  return href !== undefined && isAttachmentLink(href, room) ? href : undefined;
}

/**
 * A draft is one text: the sender's words, then one attached file's address per line. The
 * composer shows the two parts apart, so nobody reads or edits an address.
 */
export function splitAttachments(draft: string, room: string): { text: string; files: string[] } {
  const lines = draft.split("\n");
  const files: string[] = [];
  while (lines.length) {
    const file = attachmentLine(lines.at(-1) as string, room);
    if (file === undefined) break;
    files.unshift(file);
    lines.pop();
  }
  return { text: lines.join("\n"), files };
}
/** The inverse of `splitAttachments`: words exactly as typed, then the files. */
export function joinAttachments(text: string, files: readonly string[]): string {
  return text ? [text, ...files].join("\n") : files.join("\n");
}
/**
 * A message's words and the files on lines of their own, for display. Lines inside a code block
 * stay where they are.
 */
export function messageAttachments(
  source: string,
  room: string,
): { text: string; files: string[] } {
  if (/^ {0,3}(?:```|~~~)/m.test(source)) return splitAttachments(source, room);
  const files: string[] = [];
  const text = source
    .split("\n")
    .filter((line) => {
      const file = attachmentLine(line, room);
      if (file !== undefined) files.push(file);
      return file === undefined;
    })
    .join("\n");
  return { text, files };
}
