// AUTHORED-BY Claude Opus 5.6
/** The text styles that the editor's buttons and keys write as Markdown. */
export type TextStyle = "bold" | "italic" | "heading" | "list" | "quote";

/** Replace `from`–`to` with `insert`, then select `start`–`end`. */
export interface TextEdit {
  from: number;
  to: number;
  insert: string;
  start: number;
  end: number;
}
const MARKS = { bold: "**", italic: "*" } as const;
const PREFIXES = { heading: "## ", list: "- ", quote: "> " } as const;
const line = /^(\s*)([-*+] \[[ xX]\] |[-*+] |> |\d+\. )?(.*)$/;

/** Turns a style on for the selection, or off where it already is. */
export function applyStyle(text: string, start: number, end: number, style: TextStyle): TextEdit {
  if (style === "bold" || style === "italic") {
    const mark = MARKS[style];
    // A mark next to spaces is only punctuation in Markdown, so leave them outside.
    const chosen = text.slice(start, end);
    const from = start + (chosen.length - chosen.trimStart().length);
    const inner = chosen.trim();
    const to = from + inner.length;
    const before = text.slice(0, from);
    // "**" also ends in "*": a bold word is not an italic one.
    const inBold = style === "italic" && before.endsWith("**") && !before.endsWith("***");
    if (!inBold && before.endsWith(mark) && text.startsWith(mark, to)) {
      const at = from - mark.length;
      const insert = inner;
      return { from: at, to: to + mark.length, insert, start: at, end: at + inner.length };
    }
    const at = from + mark.length;
    return { from, to, insert: `${mark}${inner}${mark}`, start: at, end: at + inner.length };
  }
  const prefix = PREFIXES[style];
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const next = text.indexOf("\n", end);
  const to = next < 0 ? text.length : next;
  const lines = text.slice(from, to).split("\n");
  const on = lines.every((item) => item.startsWith(prefix));
  const changed = lines.map((item) =>
    on ? item.slice(prefix.length) : `${prefix}${item.replace(/^(?:#{1,6} |[-*+] |> )/, "")}`,
  );
  const insert = changed.join("\n");
  // One line keeps the cursor where it was in the words; several stay selected.
  const last = from + insert.length;
  if (lines.length > 1) return { from, to, insert, start: from, end: last };
  const moved = Math.max(from, Math.min(last, end + insert.length - (to - from)));
  return { from, to, insert, start: moved, end: moved };
}

/** What Enter does inside a list or quote: another item, or the end of it after an empty one. */
export function continueLine(text: string, at: number): TextEdit | undefined {
  const from = text.lastIndexOf("\n", at - 1) + 1;
  const [, indent = "", marker, words = ""] = line.exec(text.slice(from, at)) as RegExpExecArray;
  if (!marker) return undefined;
  if (!words.trim()) return { from, to: at, insert: "", start: from, end: from };
  const next = /^\d/.test(marker)
    ? `${Number.parseInt(marker, 10) + 1}. `
    : marker.replace(/\[[xX]\]/, "[ ]");
  const insert = `\n${indent}${next}`;
  return { from: at, to: at, insert, start: at + insert.length, end: at + insert.length };
}
