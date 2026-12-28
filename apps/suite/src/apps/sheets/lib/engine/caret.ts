// AUTHORED-BY GPT-6.3 Astra
import type { Nullable } from "@univerjs/core";
import { valueText } from "./speech";

export interface Caret {
  text: string;
  start: number;
  end: number;
}

/** The engine reuses the range and keeps a final paragraph mark after the text. */
export function readCaret(
  editor: Nullable<{
    getDocumentData(): { body?: { dataStream: string } | undefined };
    getSelectionRanges(): readonly { startOffset: number; endOffset: number }[];
  }>,
): Caret | undefined {
  if (!editor) return;
  const text = editor.getDocumentData().body?.dataStream.replace(/\r\n$/, "");
  const ranges = editor.getSelectionRanges();
  const range = ranges[0];
  if (text === undefined || !range || ranges.length !== 1) return;
  return {
    text,
    start: Math.min(range.startOffset, range.endOffset),
    end: Math.max(range.startOffset, range.endOffset),
  };
}

function spoken(text: string): string {
  if (/^[\r\n]+$/.test(text)) return "line break";
  if (/^\s+$/.test(text)) return "space";
  return valueText(text);
}

/** Arrows in a formula can change a reference instead of moving through the text. */
export function caretText(before: Caret, after: Caret, key: string): string | undefined {
  const { text, start, end } = after;
  if (text !== before.text) {
    if (key.startsWith("Arrow") && text.startsWith("=")) {
      return text
        .slice(Math.max(0, end - 64), end)
        .match(/\$?[a-z]+\$?\d+(?::\$?[a-z]+\$?\d+)?$/i)?.[0];
    }
    const length = before.text.length - text.length;
    if (
      ["Backspace", "Delete", "x", "X"].includes(key) &&
      length > 0 &&
      before.text.slice(0, start) + before.text.slice(start + length) === text
    )
      return `Deleted ${spoken(before.text.slice(start, start + length))}`;
    return;
  }
  if (start === before.start && end === before.end) return;
  if (start !== end) return `${spoken(text.slice(start, end))} selected`;
  if (before.start !== before.end) return "Selection cleared";
  if (key === "Home" || key === "End") {
    const index = key === "Home" ? start : start - 1;
    const letter = new Intl.Segmenter().segment(text).containing(index);
    return `${key === "Home" ? "Start" : "End"}, ${spoken(letter?.segment ?? "")}`;
  }
  return spoken(text.slice(Math.min(before.start, start), Math.max(before.start, start)));
}
