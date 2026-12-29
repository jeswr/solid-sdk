// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it } from "vitest";
import { caretText, readCaret } from "../src/apps/sheets/lib/engine/caret";

const at = (text: string, start: number, end = start) => ({ text, start, end });

describe("editing a spreadsheet cell", () => {
  it("takes a copy of the text and offsets, leaving out the engine's final line break", () => {
    const ranges = [{ startOffset: 2, endOffset: 4 }];
    const editor = {
      getDocumentData: () => ({ body: { dataStream: "Test\r\n" } }),
      getSelectionRanges: () => ranges,
    };
    const before = readCaret(editor);
    const range = ranges[0];
    if (!range) throw new Error("Missing selection");
    range.startOffset = 4;
    expect(before).toEqual(at("Test", 2, 4));
    expect(readCaret(editor)).toEqual(at("Test", 4));
    expect(readCaret({ ...editor, getDocumentData: () => ({}) })).toBeUndefined();
    expect(readCaret(undefined)).toBeUndefined();
    ranges.push({ startOffset: 1, endOffset: 2 });
    expect(readCaret(editor)).toBeUndefined();
    ranges.length = 0;
    expect(readCaret(editor)).toBeUndefined();
  });

  it("says the letter or word crossed, including spaces, line breaks and emoji", () => {
    const pos = (start: number) => at("New plan 🪴\r", start);
    expect(caretText(pos(3), pos(2), "ArrowLeft")).toBe("w");
    expect(caretText(pos(3), pos(4), "ArrowRight")).toBe("space");
    expect(caretText(pos(8), pos(4), "ArrowLeft")).toBe("plan");
    expect(caretText(pos(0), pos(4), "ArrowRight")).toBe("New");
    expect(caretText(pos(11), pos(9), "ArrowLeft")).toBe("🪴");
    expect(caretText(pos(11), pos(12), "ArrowRight")).toBe("line break");
    expect(caretText(pos(0), pos(0), "ArrowLeft")).toBeUndefined();
    expect(caretText(pos(1), pos(0), "Home")).toBe("Start, N");
    expect(caretText(pos(0), pos(8), "End")).toBe("End, n");
    expect(caretText(pos(8), pos(11), "End")).toBe("End, 🪴");
    expect(caretText(pos(3), pos(12), "Home")).toBe("Start, blank");
  });

  it("says the current selection, when it clears, and only what was deleted", () => {
    const pos = (start: number, end = start) => at("Berries", start, end);
    expect(caretText(pos(7), pos(5, 7), "ArrowLeft")).toBe("es selected");
    expect(caretText(pos(5, 7), pos(6, 7), "ArrowRight")).toBe("s selected");
    expect(caretText(pos(5, 7), pos(7), "ArrowRight")).toBe("Selection cleared");
    expect(caretText(pos(1, 4), at("Bies", 1), "Delete")).toBe("Deleted err");
    expect(caretText(pos(4), at("Beries", 3), "Backspace")).toBe("Deleted r");
    expect(caretText(pos(2), at("Beries", 2), "Delete")).toBe("Deleted r");
    expect(caretText(pos(0), pos(0), "Backspace")).toBeUndefined();
    expect(caretText(pos(7), at("Berry", 5), "Backspace")).toBeUndefined();
    expect(caretText(pos(2), at("Bees", 2), "ArrowLeft")).toBeUndefined();
    const long = "x".repeat(700);
    expect(caretText(at(long, 0), at(long, 0, 700), "a")).toBe(
      `${"x".repeat(500)}, and more selected`,
    );
  });

  it("reads the complete new reference even if an arrow changed only a digit", () => {
    expect(caretText(at("=", 1), at("=A1", 3), "ArrowUp")).toBe("A1");
    expect(caretText(at("=A1", 3), at("=A2", 3), "ArrowDown")).toBe("A2");
    expect(caretText(at("=SUM(A9)", 7), at("=SUM(A9:B10)", 11), "ArrowRight")).toBe("A9:B10");
    expect(caretText(at("=A1+", 4), at("=A1+$C$2", 8), "ArrowRight")).toBe("$C$2");
    expect(caretText(at("=su", 3), at("=SUM(", 5), "ArrowDown")).toBeUndefined();
  });
});
