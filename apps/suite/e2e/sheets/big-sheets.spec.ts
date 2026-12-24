// AUTHORED-BY Claude Opus 5.6
import { expect, type Page } from "@playwright/test";
import { accessible, chooseFrom, fileMenu, test, waitForEngine } from "./fixtures";

/**
 * A sheet of 20,000 rows took 88 seconds to import, with nothing on the screen, and stopped for
 * over half a second at every edit. The limits here are wide, for a busy machine: they catch work
 * that grows with the square of the rows, not a slow day.
 */
const ROWS = 20_000;
const csv = `id,name,region,amount,when\n${Array.from(
  { length: ROWS },
  (_, i) =>
    `${i},Person ${i},${["North", "South", "East"][i % 3]},${(i * 7) % 1000},2026-01-${String((i % 28) + 1).padStart(2, "0")}`,
).join("\n")}`;
const file = { name: "people.csv", mimeType: "text/csv", buffer: Buffer.from(csv) };

const cell = (page: Page, row: number, column: number) =>
  page.evaluate(
    ([r, c]) => {
      const engine = window.__sheetsEngine;
      const sheets = engine?.peek?.().sheets as Record<
        string,
        { cellData?: Record<number, Record<number, { v?: unknown }>> }
      >;
      return sheets[engine?.activeSheet().id ?? ""]?.cellData?.[r as number]?.[c as number]?.v;
    },
    [row, column],
  );
/** A press on the cells, as somebody makes before typing: only then do keys go to them. */
const press = (page: Page) =>
  page
    .getByTestId("univer-container")
    .locator('canvas[data-u-comp="render-canvas"][id^="univer-sheet-main-canvas"]')
    .first()
    .click({ position: { x: 80, y: 32 } });
const select = (page: Page, range: string) =>
  page.evaluate((cells) => {
    const engine = window.__sheetsEngine;
    if (!engine) throw new Error("Missing engine");
    engine.selectCell?.({ sheetId: engine.activeSheet().id, cell: cells, deleted: false });
    engine.focus?.();
  }, range);
const saved = (page: Page) =>
  expect(page.locator(".sht-save")).toHaveText("Saved to your pod", { timeout: 30_000 });

/** Milliseconds from now until `done`, which must come within `limit`. */
async function within(limit: number, act: () => Promise<unknown>, done: () => Promise<unknown>) {
  const from = Date.now();
  await act();
  await done();
  expect(Date.now() - from).toBeLessThan(limit);
}

type Heard = { heardHere: string[] };
/** Keeps every text that a status or a message has shown, however briefly. */
async function listen(page: Page) {
  await page.evaluate(() => {
    const heard: string[] = [];
    (window as unknown as Heard).heardHere = heard;
    new MutationObserver(() => {
      for (const part of document.querySelectorAll('[role="status"], [data-sonner-toast]')) {
        const text = part.textContent?.trim();
        const { width, height } = part.getBoundingClientRect();
        if (text && width > 40 && height > 10 && !heard.includes(text)) heard.push(text);
      }
    }).observe(document.body, { childList: true, characterData: true, subtree: true });
  });
}
const heard = (page: Page) => page.evaluate(() => (window as unknown as Heard).heardHere);

test("uploads 20,000 rows, edits them, takes the edits back and keeps the rest after a reload", async ({
  page,
}, info) => {
  test.setTimeout(180_000);
  await page.goto("/sheets");
  await listen(page);
  await within(
    40_000,
    () => page.getByLabel("Spreadsheet file to upload").setInputFiles(file),
    async () => {
      await expect(page).toHaveURL(/\/sheets\/s\//, { timeout: 40_000 });
      await waitForEngine(page);
    },
  );
  expect(await heard(page)).toContain("Opening people.csv…");
  // The grid's own loading bars had no width: the page was blank for seconds while it opened.
  expect(await heard(page)).toContain("Opening this spreadsheet…");
  await expect(page.getByText("Opening people.csv…")).toHaveCount(0);
  expect(await cell(page, ROWS, 1)).toBe(`Person ${ROWS - 1}`);

  await press(page);
  await select(page, "H1");
  await page.keyboard.type("first");
  await within(
    3000,
    () => page.keyboard.press("Enter"),
    () => expect.poll(() => cell(page, 0, 7)).toBe("first"),
  );
  await saved(page);
  await accessible(page, info, "long-sheet");

  // A row at the top moves every other row, and one Undo brings them all back.
  await select(page, "A1");
  await within(
    10_000,
    () => page.evaluate(() => window.__sheetsEngine?.run?.("rowAbove")),
    () => expect.poll(() => cell(page, 1, 0)).toBe("id"),
  );
  await within(
    10_000,
    () => page.keyboard.press("Control+z"),
    () => expect.poll(() => cell(page, 0, 0)).toBe("id"),
  );

  // Fill down 5,000 rows, take it back, and fill down again.
  await select(page, "G1");
  await page.keyboard.type("same");
  await page.keyboard.press("Enter");
  await select(page, "G1:G5000");
  await within(
    10_000,
    () => page.keyboard.press("Control+d"),
    () => expect.poll(() => cell(page, 4999, 6)).toBe("same"),
  );
  await within(
    10_000,
    () => page.keyboard.press("Control+z"),
    () => expect.poll(() => cell(page, 4999, 6)).toBeUndefined(),
  );
  expect(await cell(page, 0, 6)).toBe("same");
  await page.keyboard.press("Control+y");
  await expect.poll(() => cell(page, 4999, 6)).toBe("same");
  await saved(page);

  await within(
    40_000,
    () => page.reload(),
    () => waitForEngine(page),
  );
  expect(await cell(page, 0, 0)).toBe("id");
  expect(await cell(page, 0, 7)).toBe("first");
  expect(await cell(page, 4999, 6)).toBe("same");
  expect(await cell(page, 5000, 6)).toBeUndefined();
  expect(await cell(page, ROWS, 1)).toBe(`Person ${ROWS - 1}`);
});

test("imports 20,000 rows into an open spreadsheet and says that it is working", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await fileMenu(page, "Import CSV");
  const dialog = page.getByRole("dialog", { name: "Import CSV", exact: true });
  await listen(page);
  await within(
    30_000,
    () => dialog.getByLabel("CSV file to import").setInputFiles(file),
    () => expect(dialog).toBeHidden({ timeout: 30_000 }),
  );
  expect(await heard(page)).toContain("Importing people.csv…");
  expect(await cell(page, ROWS, 1)).toBe(`Person ${ROWS - 1}`);
  await saved(page);
  await page.reload();
  await waitForEngine(page);
  await page.getByTestId("univer-container").getByText("people", { exact: true }).click();
  await expect.poll(() => cell(page, ROWS, 1)).toBe(`Person ${ROWS - 1}`);
});

test("stores a text colour only for text that somebody coloured", async ({ page }) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const stored = (row: number) =>
    page.evaluate((r) => {
      const book = window.__sheetsEngine?.snapshot() as unknown as {
        styles: Record<string, { cl?: unknown; bl?: number }>;
        sheets: Record<
          string,
          { cellData: Record<number, Record<number, { v?: unknown; s?: unknown; p?: unknown }>> }
        >;
      };
      const typed = Object.values(book.sheets)[0]?.cellData[r]?.[0];
      const style = typeof typed?.s === "string" ? book.styles[typed.s] : typed?.s;
      return JSON.stringify({ value: typed?.v, style: style ?? null, rich: typed?.p ?? null });
    }, row);
  await press(page);
  await select(page, "A1");
  await page.keyboard.type("plain");
  await page.keyboard.press("Enter");
  // Every typed cell used to be stored with the colour #10171c.
  await expect.poll(() => stored(0)).toContain('"value":"plain"');
  expect(await stored(0)).not.toContain('"cl"');

  // A second line makes the cell rich text, which has styles for each run of words.
  await select(page, "A2");
  await page.keyboard.type("one");
  await page.keyboard.press("Alt+Enter");
  await page.keyboard.type("two");
  await page.keyboard.press("Enter");
  await expect.poll(() => stored(1)).toContain("two");
  expect(await stored(1)).not.toContain('"cl"');

  // Bold is kept, and brings no colour with it.
  await select(page, "A3");
  await chooseFrom(page, "Format", "Bold");
  await page.keyboard.type("heavy");
  await page.keyboard.press("Enter");
  await expect.poll(() => stored(2)).toContain('"bl":1');
  expect(await stored(2)).toContain("heavy");
  expect(await stored(2)).not.toContain('"cl"');

  // The toolbar is not shown on a phone.
  const colour = page.locator('[data-u-command="sheet.command.set-range-text-color"]').first();
  if (!(await colour.isVisible())) return;
  const box = (await colour.boundingBox()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  await select(page, "A4");
  await page.mouse.click(box.x + box.width - 6, box.y + box.height / 2);
  await page.locator('[data-u-comp="color-picker"] button').nth(12).click();
  await expect.poll(() => stored(3)).toContain('"cl"');
  const { style } = JSON.parse(await stored(3));
  await press(page);
  await select(page, "A4");
  await page.keyboard.type("bright");
  await page.keyboard.press("Enter");
  // The chosen colour stays the cell's own, and its text stays plain.
  await expect
    .poll(async () => JSON.parse(await stored(3)))
    .toEqual({ value: "bright", style, rich: null });
});
