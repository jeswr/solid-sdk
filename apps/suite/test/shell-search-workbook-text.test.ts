// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { workbookText } from "../src/shell/search/workbook-text";

const text = (workbook: unknown, max = 100) => workbookText(JSON.stringify(workbook), max);

it("takes the names of the sheets, then each different text and number in their cells", () => {
  const sheets = {
    a: {
      name: "Costs",
      cellData: {
        0: { 0: { v: "Flights" }, 1: { v: 408 }, 2: { v: "Flights" }, 3: null },
        1: { 0: { p: { body: { dataStream: "Flat,\r\nthree nights\r\n" } }, v: "old" } },
        2: { 0: { p: {}, v: " Guidebook " } },
      },
    },
    b: { name: "Rota" },
    c: null,
  };
  expect(text({ sheets })).toBe("Costs · Rota · Flights · Flat, three nights · Guidebook · 408");
  expect(text({ sheets }, 12)).toBe("Costs · Rota");
});

it("finds nothing in a file that isn't a spreadsheet", () => {
  for (const workbook of [null, 7, [], {}, { sheets: "none" }]) expect(text(workbook)).toBe("");
});
