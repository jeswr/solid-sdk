// AUTHORED-BY Claude Fable 5.2
import { sanitiseImport } from "./sanitise";

export const THUMBNAIL_CHARACTERS = 400;
/** A few lines have no room for notes, and their numbers would run into the words. */
function withoutFootnotes(body: string): string {
  if (!body.includes('role="doc-noteref"')) return body;
  const page = new DOMParser().parseFromString(body, "text/html").body;
  for (const part of page.querySelectorAll('[role="doc-noteref"],section[data-footnotes]'))
    part.remove();
  return page.innerHTML;
}
const BLOCKS = "p,h1,h2,h3,li,tr,pre,blockquote,br,hr";

/**
 * The first ~400 characters of a stored body as plain text lines for a list
 * card (DOC-02 §2.1). HTML is sanitised, parsed into an inert document and
 * reduced to text, so no markup, image or link from the body is ever rendered.
 */
export function thumbnailLines(
  body: string,
  format = "text/html",
  limit = THUMBNAIL_CHARACTERS,
): string[] {
  let text = body;
  // Source line breaks inside HTML are ordinary white space; only blocks end a line.
  let separator = "\n";
  if (format === "text/html") {
    separator = "\u2028";
    const parsed = new DOMParser().parseFromString(
      sanitiseImport(withoutFootnotes(body)),
      "text/html",
    );
    for (const image of parsed.body.querySelectorAll("img")) image.remove();
    for (const block of parsed.body.querySelectorAll(BLOCKS)) block.after(separator);
    text = parsed.body.textContent;
  }
  const lines: string[] = [];
  let remaining = limit;
  for (const raw of text.split(separator)) {
    const line = Array.from(raw.replace(/\s+/gu, " ").trim());
    if (!line.length) continue;
    if (line.length > remaining) {
      lines.push(`${line.slice(0, remaining).join("").trimEnd()}…`);
      break;
    }
    lines.push(line.join(""));
    remaining -= line.length;
    if (remaining === 0) break;
  }
  return lines;
}
