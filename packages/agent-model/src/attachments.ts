// AUTHORED-BY Claude Opus 5.6
/**
 * Pictures and files that the owner adds to a message. They stand in a folder of the conversation
 * itself, so they share its access rules and are deleted with it. The app that writes them and the
 * agent that reads them agree on the names, sizes and kinds here.
 */

/** Files in one message. */
export const MAX_ATTACHMENTS = 5;
/** The largest file, in bytes. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** The largest picture, in bytes: model providers take no more. */
export const MAX_PICTURE_BYTES = 3_500_000;
const NAME_LENGTH = 80;

export const attachmentFolder = (conversation: string) => `${conversation}files/`;

/** A name that is safe in a URL and in a sentence: no paths, no hidden characters. */
function safeName(name: string): string {
  const clean = name
    .normalize("NFC")
    .replace(/[\p{C}\\/:*?"<>|%#]+/gu, "-")
    .replace(/\s+/g, " ")
    .trim();
  const dot = clean.lastIndexOf(".");
  const ending = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : "";
  const stem = [...clean.slice(0, clean.length - ending.length)];
  const short = stem.slice(0, NAME_LENGTH - ending.length).join("");
  // Cutting can leave a space at the end, which the next reading of the name would drop.
  return `${short}${ending}`.trim() || "file";
}
/** Where a new file goes. `id` keeps two files with one name apart. */
export function attachmentUrl(conversation: string, name: string, id: string): string {
  if (!/^[a-z0-9]{8,32}$/.test(id)) throw new Error("Invalid attachment identifier");
  return `${attachmentFolder(conversation)}${id}-${encodeURIComponent(safeName(name))}`;
}
/** The name its owner gave the file at `url`, or undefined when it is no file of `conversation`. */
export function attachmentName(conversation: string, url: string): string | undefined {
  const folder = attachmentFolder(conversation);
  const match =
    url.startsWith(folder) && /^[a-z0-9]{8,32}-([^/?#]+)$/.exec(url.slice(folder.length));
  if (!match) return undefined;
  try {
    const name = decodeURIComponent(match[1] as string);
    // Only names that this module writes: nothing that hides characters or a path.
    return safeName(name) === name ? name : undefined;
  } catch {
    return undefined;
  }
}

export type AttachmentType =
  | "image/jpeg"
  | "image/png"
  | "image/gif"
  | "image/webp"
  | "application/pdf"
  | "text/plain";
const starts = (bytes: Uint8Array, text: string, at = 0) =>
  [...text].every((letter, index) => bytes[at + index] === letter.charCodeAt(0));
/**
 * What a file is, from its own bytes. Its name and what a server says of it prove nothing.
 * Undefined for anything the agent can't read, an empty file included.
 */
export function attachmentType(bytes: Uint8Array): AttachmentType | undefined {
  if (starts(bytes, "\u00ff\u00d8\u00ff")) return "image/jpeg";
  if (starts(bytes, "\u0089PNG\r\n\u001a\n")) return "image/png";
  if (starts(bytes, "GIF87a") || starts(bytes, "GIF89a")) return "image/gif";
  if (starts(bytes, "RIFF") && starts(bytes, "WEBP", 8)) return "image/webp";
  if (starts(bytes, "%PDF-")) return "application/pdf";
  return attachmentText(bytes)?.trim() ? "text/plain" : undefined;
}
/** The words in a text file. Undefined when it isn't one. */
export function attachmentText(bytes: Uint8Array): string | undefined {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: these mark a file that isn't text
    return /[\u0000-\u0008\u000e-\u001a\u001c-\u001f]/.test(text) ? undefined : text;
  } catch {
    return undefined;
  }
}
