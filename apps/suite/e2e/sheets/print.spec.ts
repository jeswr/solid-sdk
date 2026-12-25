// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { expect, type Page } from "@playwright/test";
import type { Snapshot } from "../../src/apps/sheets/lib/contract";
import type { DemoPod } from "../../src/lib/demo-pod/pod";
import { decodeRef } from "../../src/lib/refs";
import { readPdf } from "../pdf";
import { accessible, chooseFrom, fileMenu, test, waitForEngine } from "./fixtures";
import { longBook, printBook } from "./print-book";

declare global {
  interface Window {
    /** How often the page asked to print, and the longest that it was busy, for these tests. */
    printsAsked?: number;
    longestWait?: number;
  }
}

const hex = (digits: string) => `#${digits}`;
// A reader in Britain, whose paper is A4.
test.use({ locale: "en-GB" });

const dialog = (page: Page) => page.getByRole("dialog", { name: "Print" });
const paper = (page: Page, number = 1) =>
  dialog(page).getByRole("article", { name: new RegExp(`^Page ${number} of `) });
const status = (page: Page) => dialog(page).getByRole("status");
const setting = (page: Page, name: string) => dialog(page).getByLabel(name, { exact: true });

/** Ctrl+P from the cells. The browser's own window would stop the test, so it is only counted. */
async function openPrint(page: Page) {
  await page.keyboard.press("ControlOrMeta+p");
  await expect(status(page)).toHaveText(/page|Nothing/);
}

async function start(page: Page, book?: Snapshot) {
  await page.addInitScript(() => {
    window.printsAsked = 0;
    window.print = () => {
      window.printsAsked = (window.printsAsked ?? 0) + 1;
    };
  });
  await page.goto("/sheets/new");
  await waitForEngine(page);
  if (!book) return;
  await page.evaluate(
    (snapshot) => window.__sheetsEngine?.load(JSON.parse(snapshot)),
    JSON.stringify(book),
  );
  await page.evaluate(() => window.__sheetsEngine?.focus?.());
}

async function select(page: Page, range: string) {
  const name = page.locator('[data-u-comp="defined-name"] input');
  await name.click();
  await name.fill(range);
  await name.press("Enter");
}

/** Presses Print and gives what the browser would print, as the PDF it would save. */
async function printed(page: Page) {
  const before = await page.evaluate(() => window.printsAsked ?? 0);
  await dialog(page).getByRole("button", { name: "Print", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.printsAsked ?? 0), { timeout: 60_000 })
    .toBe(before + 1);
  return readPdf(await page.pdf({ preferCSSPageSize: true }));
}

test("prints the sheet as it looks, from the File menu to a PDF with real text", async ({
  page,
}, info) => {
  await start(page, printBook());
  await fileMenu(page, "Print…");
  await expect(status(page)).toHaveText("1 page");
  const sheet = paper(page);
  await expect(sheet).toBeVisible();
  await accessible(page, info, "print");

  const pages = await printed(page);
  expect(pages).toHaveLength(1);
  // A4 standing up, in points.
  expect(pages[0]?.width).toBeCloseTo(595, 0);
  expect(pages[0]?.height).toBeCloseTo(842, 0);
  const text = pages[0]?.text ?? "";
  for (const shown of [
    "Costsfortheyear",
    "£1,234.50",
    "25.6%",
    "01/02/2026",
    "Alongtextthatrunsovertheemptycellsbesideit",
    "Alongtextthatwrapsontoasmanylinesasitneeds",
    "Merged",
    "Turned",
    "Seetheguide",
    "Ready",
  ])
    expect(text).toContain(shown);
  // A number that its column has no room for, as in the grid.
  expect(text).toMatch(/#{3,}/);
  for (const hidden of ["Hidden", "Secondsheet", "TRUE"]) expect(text).not.toContain(hidden);

  // On paper: dark ink, the formats of the cells, and nothing of the window around it.
  await page.emulateMedia({ media: "print" });
  const print = page.locator(".sht-print");
  await expect(print.getByText("Costs for the year")).toHaveCSS("font-size", "18.6667px");
  await expect(print.getByText("Costs for the year")).toHaveCSS("color", `rgb${"("}255, 255, 255)`);
  await expect(print.getByText("Bold", { exact: true })).toHaveCSS("font-weight", "700");
  await expect(print.getByText("Italic", { exact: true })).toHaveCSS("font-style", "italic");
  await expect(print.getByText("Under", { exact: true })).toHaveCSS(
    "text-decoration-line",
    "underline",
  );
  await expect(print.getByText("Struck", { exact: true })).toHaveCSS(
    "text-decoration-line",
    "line-through",
  );
  await expect(print.getByRole("link", { name: "guide" })).toHaveAttribute(
    "href",
    "https://example.org/guide",
  );
  await expect(print.getByRole("img", { name: "Ticked", exact: true })).toHaveCount(1);
  await expect(print.getByRole("img", { name: "Not ticked" })).toHaveCount(1);
  // The conditional format colours 60 and 95, and leaves 10 as it is.
  await expect(print.getByText("60", { exact: true })).toHaveCSS("color", `rgb${"("}122, 16, 32)`);
  await expect(print.getByText("10", { exact: true })).toHaveCSS("color", `rgb${"("}0, 0, 0)`);
  await expect(print.locator(`rect[fill="${hex("f8d7da")}"]`)).toHaveAttribute("height", "48");
  await expect(page.getByRole("banner")).toHaveCount(0);
  await expect(dialog(page)).toHaveCount(0);
});

test("repeats the frozen row on every page, and numbers and names the pages", async ({ page }) => {
  await start(page, longBook(150));
  await openPrint(page);
  await expect(status(page)).toHaveText("4 pages");
  await setting(page, "Spreadsheet name").check();
  await setting(page, "Sheet name").check();
  await setting(page, "Date").check();
  const pages = await printed(page);
  expect(pages).toHaveLength(4);
  for (const [index, { text }] of pages.entries()) {
    expect(text).toContain("Head1Head2");
    expect(text).toContain("UntitledspreadsheetLong");
    expect(text).toContain(`${index + 1}of4`);
    expect(text).toContain(String(new Date().getFullYear()));
  }
  // Every row is there once.
  const all = pages.map(({ text }) => text).join(" ");
  expect(all.match(/1490/g)).toHaveLength(1);

  await setting(page, "Repeat frozen rows and columns on every page").uncheck();
  const once = await printed(page);
  expect(once[0]?.text).toContain("Head1");
  expect(once[1]?.text).not.toContain("Head1");
});

test("uses four custom margins in the preview and the PDF and checks them after a turn", async ({
  page,
}, info) => {
  await start(page, longBook(6, 3));
  await openPrint(page);
  await setting(page, "Margins").selectOption("custom");
  await setting(page, "Top (mm)").fill("25.4");
  await setting(page, "Right (mm)").fill("5");
  await setting(page, "Bottom (mm)").fill("0");
  await setting(page, "Left (mm)").fill("12,7");
  const cells = paper(page).locator(".sht-paper-cells");
  await expect(cells).toHaveCSS("left", "48px");
  await expect(cells).toHaveCSS("top", "96px");
  await accessible(page, info, "custom-margins");
  const printedPages = await printed(page);
  expect(printedPages).toHaveLength(1);
  expect(printedPages[0]?.text).toContain("Head1");
  await setting(page, "Top (mm)").fill("200");
  await setting(page, "Landscape").check();
  await expect(dialog(page).getByRole("alert")).toContainText("top and bottom");
  await expect(setting(page, "Top (mm)")).toHaveAttribute("aria-invalid", "true");
  await expect(setting(page, "Bottom (mm)")).toHaveAttribute("aria-invalid", "true");
  await accessible(page, info, "custom-margins-check");
  await expect(dialog(page).getByRole("button", { name: "Print", exact: true })).toBeDisabled();
  await setting(page, "Top (mm)").fill("10");
  await expect(dialog(page).getByRole("button", { name: "Print", exact: true })).toBeEnabled();
});

test("the choices change the pages in the preview and in the print", async ({ page }) => {
  await start(page, longBook(58, 12));
  await openPrint(page);
  // Too wide and too long for one page.
  await expect(status(page)).toHaveText("4 pages");
  await setting(page, "Landscape").check();
  await setting(page, "Paper size").selectOption("letter");
  const wide = await printed(page);
  expect([wide[0]?.width, wide[0]?.height]).toEqual([792, 612]);
  await expect(status(page)).toHaveText(`${wide.length} pages`);
  await setting(page, "Scale").selectOption("page");
  await expect(status(page)).toHaveText("1 page");
  expect(await printed(page)).toHaveLength(1);
  await setting(page, "Scale").selectOption("width");
  await setting(page, "Portrait").check();
  await expect(status(page)).toHaveText("1 page");

  await setting(page, "Scale").selectOption("custom");
  const percent = setting(page, "Percentage of normal size");
  await percent.fill("5");
  await expect(dialog(page).getByRole("alert")).toHaveText("Enter a number from 10 to 400.");
  await percent.fill("300");
  await expect(dialog(page).getByRole("alert")).toHaveCount(0);
  await expect(status(page)).not.toHaveText("1 page");
  await percent.fill("50");
  await expect(status(page)).toHaveText("1 page");
  await expect(paper(page).locator(".sht-print-lines path")).toHaveCount(1);
  await setting(page, "Show gridlines").uncheck();
  await expect(paper(page).locator(".sht-print-lines path")).toHaveCount(0);

  // Kept for the next time, until the page is closed.
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await openPrint(page);
  await expect(setting(page, "Scale")).toHaveValue("custom");
  await expect(setting(page, "Percentage of normal size")).toHaveValue("50");
  await expect(setting(page, "Paper size")).toHaveValue("letter");
  await expect(setting(page, "Show gridlines")).not.toBeChecked();
});

test("prints only the selected cells, or every visible sheet", async ({ page }) => {
  await start(page, printBook());
  await select(page, "A3:B3");
  await openPrint(page);
  await setting(page, "What to print").selectOption("selection");
  await expect(paper(page).getByText("£1,234.50")).toBeVisible();
  const [some] = await printed(page);
  expect(some?.text).toContain("Money,date,share£1,234.50");
  expect(some?.text).not.toContain("Costs");
  expect(some?.text).not.toContain("25.6%");

  await setting(page, "What to print").selectOption("workbook");
  const all = await printed(page);
  expect(all).toHaveLength(2);
  expect(all[1]?.text).toContain("Secondsheet");
  // One sheet is hidden, and one is empty.
  expect(all.map(({ text }) => text).join("")).not.toContain("Hiddensheet");
});

test("prints a chart where it lies on the sheet, and leaves out filtered rows", async ({
  page,
}) => {
  const book = longBook(6, 2);
  Object.assign(book, {
    charts: {
      version: 1,
      entries: [
        {
          id: "chart",
          sheetId: "long",
          type: "column",
          range: "A1:B6",
          title: "Growth",
          legend: false,
          series: "columns",
          place: { row: 8, column: 0, dx: 0, dy: 0, width: 400, height: 260 },
        },
      ],
    },
    resources: [
      {
        name: "SHEET_FILTER_PLUGIN",
        data: JSON.stringify({
          long: {
            ref: { startRow: 0, endRow: 5, startColumn: 0, endColumn: 1 },
            filterColumns: [{ colId: 0, filters: { filters: ["10", "30"] } }],
            cachedFilteredOut: [2, 4, 5],
          },
        }),
      },
    ],
  });
  await start(page, book);
  await openPrint(page);
  const chart = paper(page).getByRole("img", { name: /^Growth/, includeHidden: true });
  await expect(chart).toHaveCount(1);
  const [first] = await printed(page);
  expect(first?.text).toContain("Growth");
  expect(first?.text).toContain("Head1Head210113031");
});

test("closes with Escape and leaves the keyboard in the cells", async ({ page }) => {
  await start(page, printBook());
  await select(page, "B20");
  // What is still being typed is printed as well.
  await page.keyboard.type("Late");
  await openPrint(page);
  await expect(paper(page).getByText("Late", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await page.keyboard.type("Typed");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv()))
    .toContain("Typed");
});

test("a sheet with nothing on it says so", async ({ page }) => {
  await start(page);
  await openPrint(page);
  await expect(status(page)).toHaveText("Nothing to print");
  await expect(
    dialog(page).getByText("There is nothing on this sheet to print yet."),
  ).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Print", exact: true })).toBeDisabled();
});

test("prints on white paper in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await start(page, printBook());
  await openPrint(page);
  await expect(paper(page).locator(".sht-paper")).toHaveCSS(
    "background-color",
    `rgb${"("}255, 255, 255)`,
  );
  await expect(paper(page).getByText("Next", { exact: true })).toHaveCSS(
    "color",
    `rgb${"("}0, 0, 0)`,
  );
  await printed(page);
  await page.emulateMedia({ media: "print", colorScheme: "dark" });
  await expect(page.locator("body")).toHaveCSS("background-color", `rgb${"("}255, 255, 255)`);
});

test("a spreadsheet to view, or offline, prints, and nothing is written", async ({ page }) => {
  await start(page);
  await select(page, "A1");
  await page.keyboard.type("Read me");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
  const container = decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);
  await page.evaluate((url) => sessionStorage.setItem("sheets-read-only", url), container);
  await page.reload();
  await waitForEngine(page, false);
  const stored = () =>
    page.evaluate(async (url) => {
      const pod = window.__suiteDemoPod as DemoPod;
      const files = ["", "index.ttl", "workbook.json"].map((name) => pod.fetch(`${url}${name}`));
      return Promise.all((await Promise.all(files)).map((file) => file.text()));
    }, container);
  const before = await stored();
  await page.evaluate(() => {
    sessionStorage.setItem("sheets-offline", "1");
    dispatchEvent(new Event("offline"));
  });
  await fileMenu(page, "Print…");
  await setting(page, "Margins").selectOption("wide");
  const [only] = await printed(page);
  expect(only?.text).toContain("Readme");
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    sessionStorage.removeItem("sheets-offline");
    dispatchEvent(new Event("online"));
  });
  await waitForEngine(page, false);
  expect(await stored()).toEqual(before);
});

test("a sheet of 20,000 rows opens at once, scrolls page by page and warns before printing", async ({
  page,
}) => {
  await start(page, longBook(20_000));
  await openPrint(page);
  await expect(status(page)).toHaveText(/^\d{3} pages$/, { timeout: 15_000 });
  await expect(dialog(page).getByText("This is a long print", { exact: false })).toBeVisible();
  // Only the pages in sight exist.
  expect(await dialog(page).getByRole("article").count()).toBeLessThan(8);
  const total = Number.parseInt((await status(page).textContent()) ?? "", 10);
  const preview = dialog(page).getByRole("region", { name: "Preview" });
  await preview.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(paper(page, total).getByText("199995", { exact: true })).toBeVisible();

  // Making the pages leaves the window alive: it can be stopped, and the longest wait is short.
  await page.evaluate(() => {
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      window.longestWait = Math.max(window.longestWait ?? 0, now - last);
      last = now;
      setTimeout(tick);
    };
    tick();
  });
  await dialog(page).getByRole("button", { name: "Print", exact: true }).click();
  await expect(status(page)).toHaveText(/^Preparing page/);
  await page.waitForTimeout(500);
  await dialog(page).getByRole("button", { name: "Stop" }).click();
  await expect(status(page)).toHaveText(`${total} pages`);
  const longest = await page.evaluate(() => window.longestWait);
  expect(longest).toBeLessThan(2000);
  expect(await page.evaluate(() => window.printsAsked)).toBe(0);
});

test("the browser's own Print gives the sheet instead of the window", async ({ page }) => {
  await start(page, printBook());
  await page.evaluate(() => dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".sht-print").getByText("Costs for the year")).toBeVisible();
  await expect(page.getByTestId("univer-container")).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => dispatchEvent(new Event("afterprint")));
  await expect(page.locator(".sht-print")).toHaveCount(0);
});

test("Ctrl+P in another window of the editor leaves that window alone", async ({ page }) => {
  await start(page, printBook());
  await chooseFrom(page, "File", "Version history");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+p");
  await expect(dialog(page)).toHaveCount(0);
});
