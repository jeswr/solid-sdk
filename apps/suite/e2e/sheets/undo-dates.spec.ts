// AUTHORED-BY Claude Opus 5.6
import { expect, type Page } from "@playwright/test";
import { test, waitForEngine } from "./fixtures";

async function select(page: Page, range: string) {
  const name = page.locator('[data-u-comp="defined-name"] input');
  await name.click();
  await name.fill(range);
  await name.press("Enter");
}

/** Types rows of cells, Tab between them, from A1. */
async function table(page: Page, rows: string[][]) {
  await select(page, "A1");
  for (const row of rows) {
    for (const cell of row) {
      await page.keyboard.type(cell);
      await page.keyboard.press("Tab");
    }
    await page.keyboard.press("Enter");
  }
}

const csv = (page: Page) => page.evaluate(() => window.__sheetsEngine?.exportCsv());

test.describe("undo", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  // Undo used to take back only part of a paste: cut cells never came back, and pasting over a
  // formula left its last number in place of the formula.
  test("takes back the whole of a cut and paste, formulas included", async ({ page }) => {
    await page.goto("/sheets/new");
    await waitForEngine(page);
    await table(page, [
      ["Month", "Rent", "Total"],
      ["Jan", "800", "=B2+1"],
      ["Feb", "805", "=B3+1"],
    ]);
    const before = "Month,Rent,Total\r\nJan,800,801\r\nFeb,805,806\r\n";
    await expect.poll(() => csv(page)).toBe(before);

    await select(page, "A2:B2");
    await page.keyboard.press("Control+x");
    await select(page, "A5");
    await page.keyboard.press("Control+v");
    await expect.poll(() => csv(page)).toContain("Jan,800");
    await expect.poll(() => csv(page)).not.toBe(before);
    await page.keyboard.press("Control+z");
    await expect.poll(() => csv(page)).toBe(before);

    // Over the formulas, from another cell.
    await select(page, "B2");
    await page.keyboard.press("Control+c");
    await select(page, "C2:C3");
    await page.keyboard.press("Control+v");
    await expect.poll(() => csv(page)).toBe("Month,Rent,Total\r\nJan,800,800\r\nFeb,805,800\r\n");
    await page.keyboard.press("Control+z");
    await expect.poll(() => csv(page)).toBe(before);
    // They are formulas again, not the numbers they had.
    await select(page, "B2");
    await page.keyboard.type("10");
    await page.keyboard.press("Enter");
    await expect.poll(() => csv(page)).toBe("Month,Rent,Total\r\nJan,10,11\r\nFeb,805,806\r\n");
  });
});

/** The dates as day numbers, which no format can disguise. */
const serials = (page: Page) =>
  page.evaluate(() => {
    const engine = window.__sheetsEngine;
    const sheets = engine?.snapshot().sheets as unknown as Record<
      string,
      { cellData: Record<string, Record<string, { v?: unknown } | undefined> | undefined> }
    >;
    const cells = sheets[engine?.activeSheet().id ?? ""]?.cellData;
    return [0, 1, 2].map((row) => cells?.[row]?.[0]?.v);
  });

for (const { locale, stored } of [
  { locale: "en-GB", stored: [46034, 46381, 46034] },
  { locale: "en-US", stored: [46357, 46381, 46357] },
])
  test.describe(`dates typed in ${locale}`, () => {
    test.use({ locale });

    // Everyone's dates used to be read month first: 12/01/2026 became 1 December for somebody in
    // Britain, and 25/12/2026 stayed text that no formula could use.
    test("are read in that region's order", async ({ page }) => {
      await page.goto("/sheets/new");
      await waitForEngine(page);
      const christmas = locale === "en-GB" ? "25/12/2026" : "12/25/2026";
      await table(page, [["12/01/2026"], [christmas], ["12/01/2026"]]);
      await expect.poll(() => serials(page)).toEqual(stored);
      // Opening a date to edit it and pressing Enter changes nothing.
      await select(page, "A3");
      await page.keyboard.press("F2");
      await page.keyboard.press("Enter");
      await expect.poll(() => serials(page)).toEqual(stored);
    });
  });
