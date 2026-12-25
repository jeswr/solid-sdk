// AUTHORED-BY Codex GPT-6.1-Sol
import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { accessible, chooseFrom, fileMenu, test, waitForEngine } from "./fixtures";

test("imports a CSV into a new sheet, persists it, and opens sharing", async ({ page }, info) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await fileMenu(page, "Import CSV");
  const dialog = page.getByRole("dialog", { name: "Import CSV", exact: true });
  await expect(dialog.getByRole("radio", { name: "Insert as new sheet" })).toBeChecked();
  await accessible(page, info, "import-dialog");
  await dialog.getByLabel("CSV file to import").setInputFiles("e2e/fixtures/sheets-import.csv");
  await expect(dialog).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.activeSheet().name))
    .toBe("sheets-import");
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv()))
    .toBe('Item,Amount\r\nApples,12\r\n"Pears, ripe",18\r\n');
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
  await page.reload();
  await waitForEngine(page);
  await page.getByTestId("univer-container").getByText("sheets-import", { exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv()))
    .toContain("Apples,12");
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const share = page.getByRole("dialog", { name: "Share Untitled spreadsheet" });
  await expect(share).toBeVisible();
  await expect(share.getByRole("button", { name: "Copy link", exact: true })).toBeVisible();
  await accessible(page, info, "share-dialog");
  await share.getByRole("button", { name: "Done", exact: true }).click();
  await expect(share).toBeHidden();
});

// One N/A or 1,200.50 used to make the whole column text, and its sum 0.
test("adds up an imported column that has a gap and thousands in it", async ({ page }) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await fileMenu(page, "Import CSV");
  const dialog = page.getByRole("dialog", { name: "Import CSV", exact: true });
  await dialog.getByLabel("CSV file to import").setInputFiles({
    name: "amounts.csv",
    mimeType: "text/csv",
    buffer: Buffer.from('Day,Amount\n2026-01-05,"1,200.50"\n2026-01-06,N/A\n2026-01-07,3.00\n'),
  });
  await expect(dialog).toBeHidden();
  await page.evaluate(() => {
    const engine = window.__sheetsEngine;
    const sheetId = engine?.activeSheet().id;
    if (sheetId) engine?.selectCell?.({ sheetId, cell: "D1", deleted: false });
    engine?.focus?.();
  });
  await page.keyboard.type("=SUM(B2:B4)");
  await page.keyboard.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => window.__sheetsEngine?.exportCsv(undefined, { download: true })),
    )
    .toMatch(/^Day,Amount,,1203\.5\r\n2026-01-05,1200\.5,/);
});

test("opens data validation and conditional formatting from the menus", async ({ page }) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const sidebar = page.locator('[data-u-comp="sidebar"][aria-expanded="true"]');
  await chooseFrom(page, "Data", "Data validation…");
  await expect(sidebar.getByText("Data validation", { exact: true })).toBeVisible();
  await expect(sidebar.getByRole("button", { name: "Add rule", exact: true })).toBeVisible();
  await sidebar.getByRole("button", { name: "Close sidebar", exact: true }).click();
  await chooseFrom(page, "Format", "Conditional formatting…");
  await expect(sidebar).toBeVisible();
  await expect(sidebar.getByText("Conditional formatting", { exact: true })).toBeVisible();
  // With no rules yet this used to be an empty panel with a small plus sign.
  await expect(sidebar.getByRole("button", { name: "Save", exact: true })).toBeVisible();
});

/** A small workbook as Excel writes one, with things that used to be lost. */
function excelFile(): Buffer {
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const rels = (body: string) =>
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`;
  const text = (ref: string, value: string, style = 0) =>
    `<c r="${ref}" t="inlineStr" s="${style}"><is><t>${value}</t></is></c>`;
  const files = {
    "[Content_Types].xml":
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    "xl/workbook.xml": `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="Budget" sheetId="1" r:id="r1"/><sheet name="Workings" sheetId="2" state="hidden" r:id="r2"/></sheets><definedNames><definedName name="Rate">Budget!$B$2</definedName></definedNames></workbook>`,
    "xl/_rels/workbook.xml.rels": rels(
      `<Relationship Id="r1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="${rel}/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="s" Type="${rel}/styles" Target="styles.xml"/>`,
    ),
    "xl/styles.xml": `<styleSheet xmlns="${main}"><fonts><font><sz val="11"/><name val="Calibri"/></font><font><sz val="20"/><name val="Calibri"/></font></fonts><cellXfs><xf fontId="0"/><xf fontId="1"><alignment horizontal="center"/></xf></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${main}" xmlns:r="${rel}"><sheetData><row r="1">${text("A1", "Budget 2026", 1)}</row><row r="2">${text("A2", "Our site")}<c r="B2"><v>5</v></c><c r="C2"><f>Rate*2</f><v>10</v></c></row></sheetData><sheetProtection sheet="1"/><hyperlinks><hyperlink ref="A2" r:id="h"/></hyperlinks></worksheet>`,
    "xl/worksheets/_rels/sheet1.xml.rels": rels(
      `<Relationship Id="h" Type="${rel}/hyperlink" Target="https://example.org/" TargetMode="External"/>`,
    ),
    "xl/worksheets/sheet2.xml": `<worksheet xmlns="${main}"><sheetData/></worksheet>`,
  };
  return Buffer.from(
    zipSync(Object.fromEntries(Object.entries(files).map(([name, body]) => [name, strToU8(body)]))),
  );
}

test("uploads an Excel file with its layout, names and links, and says what was left out", async ({
  page,
}, info) => {
  await page.goto("/sheets");
  const upload = page.getByLabel("Spreadsheet file to upload");
  await upload.setInputFiles({
    name: "budget.xls",
    mimeType: "application/vnd.ms-excel",
    buffer: Buffer.from("old"),
  });
  await expect(page.getByText("Sheets opens .xlsx and .csv files.")).toBeVisible();
  await upload.setInputFiles({
    name: "budget.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: excelFile(),
  });
  await waitForEngine(page);
  // The import used to drop things without a word.
  await expect(page.getByText("Some of this Excel file was left out")).toBeVisible();
  await expect(page.getByText("Sheet protection: anyone who can edit")).toBeVisible();
  await accessible(page, info, "excel-left-out");
  // A hidden sheet used to be shown.
  await expect(page.getByTestId("univer-container").getByText("Workings")).toHaveCount(0);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    fileMenu(page, "Download as Excel (.xlsx)"),
  ]);
  const parts = unzipSync(await readFile(await download.path()));
  const part = (name: string) => strFromU8(parts[name] as Uint8Array);
  expect(part("xl/workbook.xml")).toContain('<definedName name="Rate">Budget!$B$2</definedName>');
  expect(part("xl/workbook.xml")).toContain('name="Workings" sheetId="2" state="hidden"');
  expect(part("xl/styles.xml")).toContain('<sz val="20"/>');
  expect(part("xl/styles.xml")).toContain('<alignment horizontal="center"/>');
  expect(part("xl/worksheets/_rels/sheet1.xml.rels")).toContain("https://example.org/");
});

// Names, links and formats were dropped when a file was added to an open spreadsheet.
test("adds an Excel file's sheets to an open spreadsheet with their names and links", async ({
  page,
}) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await fileMenu(page, "Import Excel sheets (.xlsx)");
  await page.getByLabel("Excel file to import as new sheets").setInputFiles({
    name: "budget.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: excelFile(),
  });
  await expect(page.getByText("Some of this Excel file was left out")).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    fileMenu(page, "Download as Excel (.xlsx)"),
  ]);
  const parts = unzipSync(await readFile(await download.path()));
  const all = Object.values(parts).map((part) => strFromU8(part as Uint8Array));
  const book = strFromU8(parts["xl/workbook.xml"] as Uint8Array);
  expect(book).toContain('name="Sheet1"');
  expect(book).toContain('<definedName name="Rate">Budget!$B$2</definedName>');
  expect(all.join("")).toContain("https://example.org/");
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
});
