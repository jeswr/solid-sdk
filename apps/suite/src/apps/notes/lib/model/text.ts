// AUTHORED-BY Codex GPT-6.1-Sol
import sanitizeHtml from "sanitize-html";

/**
 * Remember results by text. A list projects every note on each redraw, and the same few hundred
 * bodies come back each time; the oldest results go once `limit` are kept.
 */
export function rememberText<T>(work: (text: string) => T, limit = 2000): (text: string) => T {
  const known = new Map<string, T>();
  return (text) => {
    if (known.has(text)) return known.get(text) as T;
    const result = work(text);
    if (known.size >= limit) known.delete(known.keys().next().value as string);
    known.set(text, result);
    return result;
  };
}

/** Plain text only: the HTML parser decodes entities before sanitization escapes them. */
export const noteText = rememberText(projectText);

function projectText(html: string): string {
  const chunks: string[] = [];
  const boundary = (tag: string) => {
    if (/^(?:li|p|div|br|h[1-6]|tr|blockquote|pre)$/.test(tag)) chunks.push("\n");
  };
  sanitizeHtml(html, {
    allowedTags: [],
    allowedAttributes: {},
    onOpenTag: boundary,
    onCloseTag: boundary,
    textFilter: (text) => {
      // Decode exactly one layer of the sanitizer's three text escapes. This keeps
      // literal entity spellings intact and never interprets decoded text as HTML.
      chunks.push(
        text
          .replace(/\s+/g, " ")
          .replace(
            /&(?:amp|lt|gt);/g,
            (entity) => ({ "&amp;": "&", "&lt;": "<", "&gt;": ">" })[entity] as string,
          ),
      );
      return "";
    },
  });
  return chunks
    .join("")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}
