// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import type { IWorkbookData } from "@univerjs/core";
import { strFromU8, unzipSync } from "fflate";
import { accessible, chooseFrom, fileMenu, openMenu, test, waitForEngine } from "./fixtures";

test("inserts a labelled cell link, edits it with Ctrl+K and persists the target", async ({
  page,
}) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await page.evaluate(() => {
    const engine = window.__sheetsEngine;
    const sheetId = engine?.activeSheet().id;
    if (sheetId) engine?.selectCell?.({ sheetId, cell: "A1", deleted: false });
  });
  await openMenu(page, "Edit");
  const insert = page.getByRole("menuitem", { name: "Insert or edit link", exact: true });
  await expect(insert).toBeEnabled();
  await insert.click();
  await page.getByPlaceholder("Enter label", { exact: true }).fill("Example website");
  await page.getByPlaceholder("Enter link", { exact: true }).fill("https://example.org/");
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv()))
    .toBe("https://example.org/\r\n");
  const canvas = page
    .getByTestId("univer-container")
    .locator('canvas[id^="univer-sheet-main-canvas"]');
  await canvas.click({ position: { x: 80, y: 32 } });
  await page.keyboard.press("Control+k");
  await expect(page.getByPlaceholder("Enter label", { exact: true })).toHaveValue(
    "Example website",
  );
  await page.getByPlaceholder("Enter link", { exact: true }).fill("mailto:reader@example.org");
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv()))
    .toBe("mailto:reader@example.org\r\n");
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
  await page.reload();
  await waitForEngine(page);
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv()))
    .toBe("mailto:reader@example.org\r\n");
});

test("creates formulas and formatting, adds a sheet and chart, exports CSV/XLSX and restores on reload", async ({
  page,
}, info) => {
  await page.goto("/sheets");
  await expect(page.getByRole("heading", { name: "No spreadsheets yet" })).toBeVisible();
  await accessible(page, info, "empty-list");
  await page.getByRole("link", { name: "New spreadsheet", exact: true }).click();
  await expect(page).toHaveURL(/\/sheets\/s\//);
  await waitForEngine(page);
  // A1 is directly beneath the column header. All edits go through real keyboard input.
  const canvas = page
    .locator(
      '[data-testid="univer-container"] canvas[data-u-comp="render-canvas"][id^="univer-sheet-main-canvas"]',
    )
    .first();
  await canvas.click({ position: { x: 80, y: 32 } });
  for (const value of ["1", "2", "3", "=SUM(A1:A3)"]) {
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  }
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv()))
    .toBe("1\r\n2\r\n3\r\n6\r\n");
  await canvas.click({ position: { x: 80, y: 32 } });
  await page.keyboard.press("Control+b");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const snapshot = window.__sheetsEngine?.snapshot() as unknown as IWorkbookData | undefined;
        const sheet = window.__sheetsEngine?.activeSheet().id;
        const cells = sheet ? snapshot?.sheets?.[sheet]?.cellData : undefined;
        const style = cells?.["0"]?.["0"]?.s;
        return typeof style === "string" ? snapshot?.styles?.[style]?.bl : style?.bl;
      }),
    )
    .toBe(1);
  await page.locator('[data-u-comp="sheet-bar-append-button"]').first().click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window.__sheetsEngine?.snapshot().sheetOrder as string[] | undefined)?.length,
      ),
    )
    .toBe(2);
  // Switch back using the sheet bar, so the download covers the formula's cached value.
  await page.getByTestId("univer-container").getByText("Sheet1", { exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.activeSheet().name))
    .toBe("Sheet1");
  const selectedRange = await page.evaluate(() => window.__sheetsEngine?.selection?.().range);
  await chooseFrom(page, "Insert", "Chart");
  await expect(page.getByLabel("Chart title", { exact: true })).toBeFocused();
  await expect(page.getByLabel("Data range (A1)")).toHaveValue(selectedRange as string);
  await page.getByLabel("Data range (A1)").fill("A1:A4");
  await page.getByLabel("Chart title", { exact: true }).fill("Totals");
  await page.getByLabel("Chart type").selectOption("line");
  await page
    .getByRole("region", { name: "Charts", exact: true })
    .getByRole("button", { name: "Insert", exact: true })
    .click();
  await expect(page.getByRole("img", { name: /^Totals/ })).toBeVisible();
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
  await accessible(page, info, "editor-with-chart");
  await openMenu(page, "File");
  const downloaded = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download current sheet as CSV", exact: true }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe("Untitled spreadsheet - Sheet1.csv");
  const path = await download.path();
  expect(path).toBeTruthy();
  expect(await readFile(path as string, "utf8")).toBe("1\r\n2\r\n3\r\n6\r\n");
  const excelDownload = page.waitForEvent("download");
  await fileMenu(page, "Download as Excel (.xlsx)");
  const excel = await excelDownload;
  expect(excel.suggestedFilename()).toBe("Untitled spreadsheet.xlsx");
  const excelPath = await excel.path();
  expect(excelPath).toBeTruthy();
  // The XLSX reader needs a browser DOMParser; inspect the package parts directly here.
  const parts = unzipSync(new Uint8Array(await readFile(excelPath as string)));
  expect(strFromU8(parts["xl/workbook.xml"] as Uint8Array).match(/<sheet /g)).toHaveLength(2);
  const firstSheet = strFromU8(parts["xl/worksheets/sheet1.xml"] as Uint8Array);
  expect(firstSheet).toMatch(/<c r="A1"[^>]*><v>1<\/v>/);
  expect(firstSheet).toMatch(/<c r="A4"[^>]*><f>SUM\(A1:A3\)<\/f>/);
  await page.reload();
  await waitForEngine(page);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window.__sheetsEngine?.snapshot().sheetOrder as string[] | undefined)?.length,
      ),
    )
    .toBe(2);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const engine = window.__sheetsEngine;
        const first = (engine?.snapshot().sheetOrder as string[] | undefined)?.[0];
        return first ? engine?.exportCsv(first) : undefined;
      }),
    )
    .toBe("1\r\n2\r\n3\r\n6\r\n");
  // On the sheet straight away, at every width; the panel lists and edits it.
  await expect(page.getByRole("img", { name: /^Totals/ })).toBeVisible();
  await chooseFrom(page, "View", "Show charts");
  await page.getByRole("button", { name: "Edit chart", exact: true }).click();
  await page.getByLabel("Chart type").selectOption("bar");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await page.getByRole("button", { name: "Edit chart", exact: true }).click();
  await page.getByRole("button", { name: "Delete chart", exact: true }).click();
  await expect(page.getByRole("img", { name: /^Totals/ })).toHaveCount(0);
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
});

test("invalid references have a useful not-found state", async ({ page }) => {
  await page.goto("/sheets/s/not!a!ref");
  await expect(page.getByRole("heading", { name: "This item isn't here any more" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to spreadsheets" })).toHaveAttribute(
    "href",
    "/sheets",
  );
});

test("edits and scrolls sheet tabs without page overflow", async ({ page }) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const grid = page.getByTestId("univer-container");
  await expect(grid.locator('[data-u-comp="formula-bar"]')).toBeVisible();
  await expect(grid.getByRole("tablist", { name: "Sheet tabs" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeVisible();
  const canvas = grid
    .locator('canvas[data-u-comp="render-canvas"][id^="univer-sheet-main-canvas"]')
    .first();
  await canvas.click({ position: { x: 80, y: 32 } });
  await page.keyboard.type("Mobile edit");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv()))
    .toBe("Mobile edit\r\n");
  const add = grid.locator('[data-u-comp="sheet-bar-append-button"]').first();
  for (let index = 0; index < 8; index++) await add.click();
  await expect(add).toBeInViewport();
  await expect(grid.getByRole("tablist", { name: "Sheet tabs" })).toBeVisible();
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("persists a cell comment and its workbook anchor across reload", async ({ page }) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await page.evaluate(() => {
    const engine = window.__sheetsEngine;
    const sheetId = engine?.activeSheet().id;
    if (sheetId) engine?.selectCell?.({ sheetId, cell: "B3", deleted: false });
  });
  await chooseFrom(page, "Insert", "Comment");
  await expect(page.getByLabel("Comment on B3")).toBeFocused();
  await page.getByLabel("Comment on B3").fill("Review this cell");
  // Asking for a comment again used to wipe what was typed.
  await chooseFrom(page, "Insert", "Comment");
  await expect(page.getByLabel("Comment on B3")).toHaveValue("Review this cell");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Comment sent.", { exact: true })).toBeVisible();
  await expect(page.getByText("Review this cell", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reply", exact: true }).click();
  await page.getByLabel("Reply text").fill("Checked the total");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Checked the total", { exact: true })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.snapshot().commentAnchors))
    .toMatchObject({ version: 1 });
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
  await page.reload();
  await waitForEngine(page);
  await page.getByRole("button", { name: /^Comments \(/ }).click();
  await expect(page.getByText("Review this cell", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sheet1!B3", exact: true })).toBeEnabled();
  await expect(page.getByText("Checked the total", { exact: true })).toBeVisible();
});

test("formats, freezes and totals the selection from the menus, and keeps them", async ({
  page,
}) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await expect(page).toHaveTitle(/^Untitled spreadsheet · Sheets/);
  const canvas = page
    .locator('[data-testid="univer-container"] canvas[id^="univer-sheet-main-canvas"]')
    .first();
  await canvas.click({ position: { x: 80, y: 32 } });
  for (const value of ["0.25", "0.5"]) {
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  }
  interface Saved {
    sheetOrder: string[];
    styles: Record<string, { n?: { pattern: string }; bl?: number }>;
    sheets: Record<
      string,
      {
        freeze?: { startRow: number };
        cellData: Record<string, Record<string, { s?: string | { n?: { pattern: string } } }>>;
      }
    >;
  }
  const first = () =>
    page.evaluate(() => {
      const book = window.__sheetsEngine?.snapshot() as unknown as Saved;
      const sheet = book.sheets[book.sheetOrder[0] as string];
      const style = sheet?.cellData["0"]?.["0"]?.s;
      const resolved = typeof style === "string" ? book.styles[style] : style;
      return [resolved?.n?.pattern, sheet?.freeze?.startRow];
    });
  await canvas.click({ position: { x: 80, y: 32 } });
  await chooseFrom(page, "Format", "Percent");
  await expect.poll(async () => (await first())[0]).toBe("0.00%");
  await chooseFrom(page, "View", "Freeze first row");
  await expect.poll(async () => (await first())[1]).toBe(1);
  // The menu gives the keyboard back to the cells: the arrow and the total need no click.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  // It proposes the numbers above, as a spreadsheet user expects.
  await chooseFrom(page, "Insert", "Sum");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv()))
    .toMatch(/0\.75\r\n$/);
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
  await page.reload();
  await waitForEngine(page);
  expect(await first()).toEqual(["0.00%", 1]);
  // The file keeps the formula; the total itself is worked out again just after opening.
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv()))
    .toMatch(/0\.75\r\n$/);
});

test("every command in the menus does something", async ({ page }) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const canvas = page.locator('canvas[id^="univer-sheet-main-canvas"]');
  const at = { position: { x: 80, y: 32 } };
  const book = () =>
    page.evaluate(() => {
      const snapshot = window.__sheetsEngine?.snapshot() as unknown as Record<string, unknown>;
      return JSON.stringify([snapshot.sheetOrder, snapshot.styles, snapshot.sheets]);
    });
  await canvas.click(at);
  await page.keyboard.type("1.5");
  await page.keyboard.press("Enter");
  // Univer drops some commands without a word when their parameters are missing.
  for (const [menu, ...labels] of [
    ["Format", "Bold", "Italic", "Underline", "Strikethrough", "Number", "Currency (£)"],
    ["Format", "More decimal places", "Fewer decimal places", "Wrap text", "Let text overflow"],
    ["Format", "Align right", "Align centre", "Align left"],
    ["Edit", "Clear formatting"],
    ["View", "Freeze first row", "Unfreeze", "Freeze first column", "Show or hide gridlines"],
    ["Insert", "Row above", "Row below", "Column left", "Column right", "New sheet"],
  ] as const) {
    for (const label of labels) {
      await canvas.click(at);
      const before = await book();
      await chooseFrom(page, menu, label);
      await expect.poll(book, { message: `${menu}, ${label}` }).not.toBe(before);
      if (menu === "Insert" && label !== "New sheet") {
        const inserted = await book();
        await chooseFrom(page, "Edit", "Undo");
        await expect.poll(book, { message: `Undo ${label}` }).not.toBe(inserted);
      }
    }
  }
  const sidebar = page.locator('[data-u-comp="sidebar"][aria-expanded="true"]');
  for (const [menu, label] of [
    ["Format", "More number formats…"],
    ["Format", "Conditional formatting…"],
    ["Insert", "More functions…"],
    ["Data", "Data validation…"],
  ] as const) {
    await chooseFrom(page, menu, label);
    await expect(sidebar, label).toBeVisible();
    await sidebar.getByRole("button", { name: "Close sidebar", exact: true }).click();
    await expect(sidebar).toHaveCount(0);
  }
  await chooseFrom(page, "Edit", "Find and replace");
  // The keyboard goes to the search box, not back to the menu's button.
  await expect(page.locator("input:focus")).toBeVisible();
});

// On a phone the name was cut off and its arrow lay over the next tool.
test("the formula bar shows the whole cell name and its arrow", async ({ page }) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await page.evaluate(() => {
    const engine = window.__sheetsEngine;
    const sheetId = engine?.activeSheet().id;
    if (sheetId) engine?.selectCell?.({ sheetId, cell: "B118", deleted: false });
  });
  const name = page.locator('[data-u-comp="formula-bar"] [data-u-comp="defined-name"]');
  const input = name.locator("input");
  await expect(input).toHaveValue("B118");
  const fits = await name.evaluate((element) => {
    const field = element.querySelector("input") as HTMLInputElement;
    const arrow = element.querySelector("svg") as SVGElement;
    const bar = (element.closest('[data-u-comp="formula-bar"]') as Element).getBoundingClientRect();
    const own = (element.parentElement as Element).getBoundingClientRect();
    const next = element.parentElement?.nextElementSibling?.getBoundingClientRect() as DOMRect;
    const icon = arrow.getBoundingClientRect();
    return {
      text: field.scrollWidth <= field.clientWidth && field.clientHeight >= 14,
      height: element.getBoundingClientRect().bottom <= bar.bottom + 1,
      arrow: icon.right <= own.right && icon.right <= next.left + 1 && icon.width > 0,
    };
  });
  expect(fits).toEqual({ text: true, height: true, arrow: true });
});
