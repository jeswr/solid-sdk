// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { cardExcerpt } from "../src/apps/notes/components/note-card";
import { fromMatch, matchSpans, splitAt } from "../src/apps/notes/lib/organise/matches";

const marked = (text: string, query: string, close = false) =>
  splitAt(text, matchSpans(text, { query, close }))
    .map((part) => (part.match ? `[${part.text}]` : part.text))
    .join("");

it("marks the words a search is about, whatever their case or accents", () => {
  expect(marked("Lemon at the end. Always lemon.", "LEMON")).toBe(
    "[Lemon] at the end. Always [lemon].",
  );
  expect(marked("Lemon soup", "sou lem")).toBe("[Lemon] [soup]");
  expect(marked("Strawberry jam", "berry")).toBe("[Strawberry] jam");
  // Two letters inside a word find nothing, so they mark nothing.
  expect(marked("Strawberry jam", "aw")).toBe("Strawberry jam");
  expect(marked("Nothing here", "")).toBe("Nothing here");
});

it("marks a word one slip away only when the search looked for those", () => {
  expect(marked("Buy tomatoes", "tomatos")).toBe("Buy tomatoes");
  expect(marked("Buy tomatoes", "tomatos", true)).toBe("Buy [tomatoes]");
});

it("marks a letter that stands for several once", () => {
  expect(marked("in \u32c0 so", "1 \u6708")).toBe("in [\u32c0] so");
});

it("shows the text around what was found when a card would not reach it", () => {
  const sought = { query: "plumber" };
  const rows = Array.from({ length: 20 }, (_, n) => `Row ${n}`).join("\n");
  expect(fromMatch(`Ask the plumber\n${rows}`, sought, 50)).toBe(`Ask the plumber\n${rows}`);
  expect(fromMatch(rows, sought, 5)).toBe(rows);
  expect(fromMatch(`${rows}\nAsk the plumber\nLast`, sought, 50)).toBe("…Ask the plumber\nLast");
  const long = `${"many words ".repeat(20)}then the plumber came`;
  expect(fromMatch(long, sought, 50)).toBe("…words many words many words then the plumber came");
  expect(fromMatch(`${"x".repeat(80)}-plumber`, sought, 50)).toBe("…plumber");
  expect(fromMatch(`${"x".repeat(80)}-plumber came`, sought, 50)).toBe("…plumber came");
});

it("a search result says where in a long note the words are", () => {
  const text = `Title\n${Array.from({ length: 30 }, (_, n) => `Row ${n}`).join("\n")}\nRing the plumber`;
  expect(cardExcerpt("Title", text, 8)).toBe(
    "Row 0\nRow 1\nRow 2\nRow 3\nRow 4\nRow 5\nRow 6\nRow 7",
  );
  expect(cardExcerpt("Title", text, 8, { query: "plumber" })).toBe("…Ring the plumber");
  expect(cardExcerpt("Title", text, 8, { query: "Title" })).toBe(cardExcerpt("Title", text, 8));
});
