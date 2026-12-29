// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import { quoteSheetName, renameSheetReferences } from "../src/apps/sheets/lib/xlsx/sheet-refs";

const renames = new Map([
  ["sheet1", "Sheet1 (2)"],
  ["my sheet", "My sheet (2)"],
  ["dana's", "Dana's (2)"],
  ["données", "Données (2)"],
]);

describe("renaming sheet references in imported formulas", () => {
  it("quotes every name and doubles apostrophes", () => {
    expect(quoteSheetName("Plan")).toBe("'Plan'");
    expect(quoteSheetName("Dana's plan")).toBe("'Dana''s plan'");
  });

  it("rewrites quoted and unquoted references without regard to case", () => {
    expect(renameSheetReferences("=Sheet1!A1*2", renames)).toBe("='Sheet1 (2)'!A1*2");
    expect(renameSheetReferences("=SUM(SHEET1!A1:B2)", renames)).toBe("=SUM('Sheet1 (2)'!A1:B2)");
    expect(renameSheetReferences("='My sheet'!$B$3", renames)).toBe("='My sheet (2)'!$B$3");
    expect(renameSheetReferences("='Dana''s'!A1", renames)).toBe("='Dana''s (2)'!A1");
    expect(renameSheetReferences("=Données!A1", renames)).toBe("='Données (2)'!A1");
    expect(renameSheetReferences("=Sheet1!A1+'sheet1'!B1", renames)).toBe(
      "='Sheet1 (2)'!A1+'Sheet1 (2)'!B1",
    );
  });

  it("leaves strings, other sheets, longer names and external references alone", () => {
    for (const formula of [
      '="Sheet1!A1"&Other!A1',
      '="it\'s ""Sheet1!A1"""',
      "=XSheet1!A1+Sheet1x!A1+my.Sheet1!A1",
      "=[1]Sheet1!A1",
      "='Other sheet'!A1",
      "=A1+1",
    ])
      expect(renameSheetReferences(formula, renames)).toBe(formula);
    expect(renameSheetReferences('=Sheet1!A1&"Sheet1!A1"', renames)).toBe(
      "='Sheet1 (2)'!A1&\"Sheet1!A1\"",
    );
  });

  it("returns the formula unchanged when nothing was renamed", () => {
    expect(renameSheetReferences("=Sheet1!A1", new Map())).toBe("=Sheet1!A1");
  });
});
