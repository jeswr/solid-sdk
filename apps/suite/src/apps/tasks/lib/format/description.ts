// AUTHORED-BY Claude Opus 5.6
/**
 * Descriptions are plain text that people write as Markdown. These rules keep what they typed
 * visible: single line breaks stay, typed addresses become links, and `<this>` is not swallowed
 * as an HTML tag.
 */
import { plainTextLinks } from "@/lib/plain-text-links";

/** Inline code, `[text](address)` and `<address>`, none of which may be rewritten. */
const KEEP = /(`[^`]*`|\[[^\]]*\]\([^)]*\)|<https?:\/\/[^\s>]+>)/gi;
const FENCE = /^\s*(```|~~~)/;

function line(text: string): string {
  return text
    .split(KEEP)
    .map((part, index) =>
      index % 2
        ? part
        : plainTextLinks(part)
            .map((piece) =>
              typeof piece === "string"
                ? piece.replace(/</g, "\\<")
                : `<${piece.props.children as string}>`,
            )
            .join(""),
    )
    .join("");
}

export function descriptionMarkdown(text: string): string {
  let fenced = false;
  return text
    .split("\n")
    .map((raw) => {
      const fence = FENCE.test(raw);
      if (fence) fenced = !fenced;
      return fence || fenced ? raw : `${line(raw)}  `;
    })
    .join("\n");
}

/** Paragraph-sized pieces, so one with a mention can be drawn differently from the rest. */
export function descriptionBlocks(text: string): { start: number; text: string }[] {
  const blocks: { start: number; text: string }[] = [];
  let start = 0;
  let at = 0;
  let fenced = false;
  let current: string[] = [];
  const flush = () => {
    if (current.length) blocks.push({ start, text: current.join("\n") });
    current = [];
  };
  for (const raw of text.split("\n")) {
    if (FENCE.test(raw)) fenced = !fenced;
    if (!fenced && !raw.trim()) flush();
    else {
      if (!current.length) start = at;
      current.push(raw);
    }
    at += raw.length + 1;
  }
  flush();
  return blocks;
}
