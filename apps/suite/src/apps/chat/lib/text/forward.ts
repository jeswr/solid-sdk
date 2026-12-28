// AUTHORED-BY Claude Opus 5.6
import { isAttachmentLink } from "./attachments";
import { parseAutolink, trimLinkEnd } from "./links";

/** Everything in a text that could be read as an address, also inside a code block. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: the same characters end an address in parseAutolink
const ADDRESS = /https?:\/\/[^\s\\<>"'`\u0000-\u001f\u007f]+/gi;

function eachFile(source: string, room: string, replace: (href: string) => string): string {
  return source.replace(ADDRESS, (found, at: number) => {
    // In **bold** or _italics_, the marks after an address close those before it.
    const marked = /[*_]/.test(source.charAt(at - 1));
    const address = trimLinkEnd(marked ? found.replace(/[*_]+$/, "") : found);
    const href = parseAutolink(address)?.href;
    return href !== undefined && isAttachmentLink(href, room)
      ? replace(href) + found.slice(address.length)
      : found;
  });
}
/**
 * The files of `room` a text names, once each. Whoever a message is forwarded to cannot open them:
 * each has to be copied, or the address of a conversation they are not in would be passed on.
 */
export function filesToCopy(source: string, room: string): string[] {
  const files = new Set<string>();
  eachFile(source, room, (href) => {
    files.add(href);
    return href;
  });
  return [...files];
}
/** The text with every file of `room` at the address of its copy. */
export function withCopies(
  source: string,
  room: string,
  copies: ReadonlyMap<string, string>,
): string {
  return eachFile(source, room, (href) => {
    const copy = copies.get(href);
    if (copy === undefined) throw new TypeError("A forwarded file has not been copied");
    return copy;
  });
}
