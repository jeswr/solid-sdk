// AUTHORED-BY Codex GPT-6.1-Sol
import { expect, it, vi } from "vitest";
import "./drive-ui-dom";
import type { ChartSpec } from "../src/apps/sheets/lib/charts/spec";
import type { Snapshot } from "../src/apps/sheets/lib/model/snapshot";
import { writeXlsx } from "../src/apps/sheets/lib/xlsx";
import { REL } from "../src/apps/sheets/lib/xlsx/common";
import { harness } from "./sheets-workbook-helpers";
import { bookXml, cellsXml, fixture, relationship, relsXml } from "./sheets-xlsx-fixtures";

it("creates and persists an imported Excel snapshot with every worksheet in order", async () => {
  vi.stubGlobal("DOMParser", window.DOMParser);
  const h = await harness();
  const data = fixture({
    "xl/workbook.xml": bookXml('<sheet name="First" r:id="r2"/><sheet name="Second" r:id="r1"/>'),
    "xl/_rels/workbook.xml.rels": relsXml(
      `${relationship()}<Relationship Id="r2" Type="${REL}/worksheet" Target="worksheets/first.xml"/>`,
    ),
    "xl/worksheets/first.xml": cellsXml('<c r="A1"><f>1+1</f><v>2</v></c>'),
  });
  const book = await h.service.createFromXlsx({ title: "Excel import", data });
  expect(book.metadata.title).toBe("Excel import");
  expect(book.metadata.sheets).toEqual([
    { number: 1, name: "First" },
    { number: 2, name: "Second" },
  ]);
  expect(book.snapshot.sheets).toMatchObject({
    sheet1: { rowCount: 1000, columnCount: 26, cellData: { 0: { 0: { f: "=1+1", v: 2 } } } },
  });
  expect((await h.service.open(book.container)).snapshot).toEqual(book.snapshot);
  await expect(
    h.service.createFromXlsx({ title: "Invalid", data: new Uint8Array([0]) }),
  ).rejects.toMatchObject({ name: "XlsxImportError" });
});

it("saves the names and charts of an imported workbook, and tells what was left out", async () => {
  vi.stubGlobal("DOMParser", window.DOMParser);
  const h = await harness();
  const chart: ChartSpec = {
    id: "c",
    sheetId: "s",
    type: "column",
    range: "A1:B2",
    title: "Sales",
    legend: true,
    series: "columns",
  };
  const data = writeXlsx({
    id: "b",
    name: "b",
    sheetOrder: ["s"],
    sheets: {
      s: {
        id: "s",
        name: "Data",
        rowCount: 9,
        columnCount: 9,
        cellData: { 1: { 0: { v: "Jan" }, 1: { v: 4 } } },
      },
    },
    resources: [
      {
        name: "SHEET_DEFINED_NAME_PLUGIN",
        data: JSON.stringify({ a: { name: "Rate", formulaOrRefString: "Data!$B$2" } }),
      },
    ],
    charts: { version: 1, entries: [{ ...chart, range: "A2:B2" }] },
  } as unknown as Snapshot);
  const leftOut: string[] = [];
  const { container } = await h.service.createFromXlsx({ title: "Charts", data, leftOut });
  expect(leftOut).toEqual([]);
  const { snapshot } = await h.service.open(container);
  expect(snapshot.charts).toMatchObject({ entries: [{ title: "Sales", range: "A2:B2" }] });
  expect(JSON.stringify(snapshot.resources)).toContain("Rate");
});
