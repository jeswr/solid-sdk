// AUTHORED-BY Claude Opus 5.6
import { attachmentKind, attachmentTitle, messageAttachments } from "./attachments";
import { messagePreview } from "./plain";

/** One line about a message for a list: what kind of thing it is, and the words to show. */
export interface MessageLine {
  kind: "text" | "photo" | "voice" | "file";
  /** The message's own words, or what stands in for them: "Photo", "Voice message", a file's name. */
  text: string;
  /** Whether `text` is the sender's own words. */
  words: boolean;
}

/** A direct reply starts by quoting: what the person said themselves is what a list shows. */
function withoutQuote(source: string): string {
  const own = source.replace(/^(?:[ \t]*>[^\n]*(?:\n|$)|[ \t]*\n)+/, "");
  return own.trim() ? own : source;
}

export function messageLine(source: string, room: string): MessageLine {
  const { text, files } = messageAttachments(withoutQuote(source), room);
  const words = messagePreview(text, room);
  const [first] = files;
  if (first === undefined) return { kind: "text", text: words, words: true };
  const photos = files.every((file) => attachmentKind(file) === "picture");
  const kind = photos ? "photo" : attachmentKind(first) === "voice" ? "voice" : "file";
  if (words) return { kind, text: words, words: true };
  const title =
    photos && files.length > 1
      ? `${files.length} photos`
      : photos
        ? "Photo"
        : attachmentTitle(first);
  const more = photos ? 0 : files.length - 1;
  return { kind, text: more ? `${title} and ${more} more` : title, words: false };
}
