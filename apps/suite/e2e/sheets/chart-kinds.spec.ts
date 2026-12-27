// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { accessible, chooseFrom, reviewSurface, test, waitForEngine } from "./fixtures";

async function select(page: Page, range: string) {
  const name = page.locator('[data-u-comp="defined-name"] input');
  await name.click();
  await name.fill(range);
  await name.press("Enter");
}

/** Three months of rent and food, with the chart editor open on them. */
async function draft(page: Page) {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await select(page, "A1");
  for (const row of [
    ["Month", "Rent", "Food"],
    ["Jan", "10", "20"],
    ["Feb", "20", "10"],
    ["Mar", "30", "30"],
  ]) {
    for (const cell of row) {
      await page.keyboard.type(cell);
      await page.keyboard.press("Tab");
    }
    await page.keyboard.press("Enter");
  }
  await select(page, "A1:C4");
  await chooseFrom(page, "Insert", "Chart");
  await page.getByLabel("Chart title", { exact: true }).fill("Budget");
}

const insert = (page: Page) =>
  page
    .getByRole("region", { name: "Charts", exact: true })
    .getByRole("button", { name: "Insert", exact: true })
    .click();

test("charts from a newer reader keep their settings through a cell edit, reload and restore", async ({
  page,
}, info) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const charts = await page.evaluate(() => {
    const engine = window.__sheetsEngine;
    if (!engine?.setCharts) throw new Error("Expected an editable workbook");
    const chart = {
      id: "future",
      title: "Travel costs",
      sheetId: engine.activeSheet().id,
      type: "radar",
      range: "A1:B3",
      series: "columns",
      legend: true,
      place: { row: 3, column: 0, dx: 6, dy: 4, width: 260, height: 125 },
    };
    const charts = {
      version: 1,
      entries: [
        chart,
        {
          ...chart,
          id: "options",
          title: "Forecast",
          type: "line",
          trend: { kind: "curve" },
          place: { ...chart.place, row: 11 },
        },
      ],
    };
    engine.setCharts(charts);
    return charts;
  });
  const chart = page.getByRole("group", { name: "Chart: Travel costs" });
  await expect(chart).toContainText("This version of Sheets can’t draw this chart.");
  await chooseFrom(page, "File", "Name current version");
  const history = page.getByRole("dialog", { name: "Version history" });
  await history.getByLabel("Version name", { exact: true }).fill("Before edit");
  await history.getByRole("button", { name: "Save name", exact: true }).click();
  await expect(history).toBeHidden();
  await select(page, "C1");
  await page.keyboard.type("Trip");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
  await page.reload();
  await waitForEngine(page);
  expect(await page.evaluate(() => window.__sheetsEngine?.exportCsv())).toContain("Trip");
  expect(await page.evaluate(() => window.__sheetsEngine?.snapshot().charts)).toEqual(charts);
  await expect(chart).toBeVisible();
  await reviewSurface(page, info, "chart-unavailable-sheet");
  await chooseFrom(page, "View", "Show charts");
  const panel = page.getByRole("region", { name: "Workbook charts" });
  await expect(panel.getByText("This version of Sheets can’t draw this chart.")).toHaveCount(2);
  await accessible(page, info, "chart-unavailable-list");
  await page.getByRole("button", { name: "Close charts", exact: true }).click();
  await chooseFrom(page, "File", "Version history");
  await history.getByRole("button", { name: /^Before edit/ }).click();
  await history.getByRole("button", { name: "Restore this version", exact: true }).click();
  await history.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(history).toBeHidden();
  await waitForEngine(page);
  await expect.poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv().trim())).toBe("");
  expect(await page.evaluate(() => window.__sheetsEngine?.snapshot().charts)).toEqual(charts);
  await expect(chart).toBeVisible();
});

test("stacked areas are drawn, and are still there after a reload", async ({ page }, info) => {
  await draft(page);
  await page.getByLabel("Chart type", { exact: true }).selectOption("Area");
  await page.getByRole("checkbox", { name: "Stack the areas" }).check();
  await accessible(page, info, "area-editor");
  await insert(page);
  const drawing = page.getByRole("img", { name: /^Budget .*Series are stacked\./ });
  await expect(drawing).toBeVisible();
  await expect(drawing.locator("path[fill-opacity]")).toHaveCount(2);
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
  await page.reload();
  await waitForEngine(page);
  await expect(drawing.locator("path[fill-opacity]")).toHaveCount(2);
  await reviewSurface(page, info, "area-chart");
});

test("a combined chart asks for two numeric series before insertion", async ({ page }, info) => {
  await draft(page);
  const range = page.getByLabel("Data range (A1)", { exact: true });
  await range.fill("A1:B4");
  await page.getByLabel("Chart type", { exact: true }).selectOption("Column and line");
  const panel = page.getByRole("region", { name: "Charts", exact: true });
  const save = panel.getByRole("button", { name: "Insert", exact: true });
  await expect(save).toBeDisabled();
  await expect(range).toHaveAccessibleDescription(/Choose at least two columns with numbers/);
  await expect(panel.locator(".sht-chart-sketch")).toHaveCount(0);
  await accessible(page, info, "combined-range");
  await range.fill("A1:C4");
  await expect(save).toBeEnabled();
  await insert(page);
  await expect(page.getByRole("img", { name: /Food is a line/ })).toBeVisible();
});

test("columns with a line say which series is the line, and go to Excel", async ({
  page,
}, info) => {
  await draft(page);
  await page.getByLabel("Chart type", { exact: true }).selectOption("Column and line");
  await expect(page.getByText("The last series is the line.")).toBeVisible();
  await accessible(page, info, "combined-editor");
  await insert(page);
  const drawing = page.getByRole("img", { name: /Food is a line; the rest are columns\./ });
  await expect(drawing).toBeVisible();
  await expect(drawing.locator("rect[data-mark]")).toHaveCount(3);
  await reviewSurface(page, info, "combined-chart");
  const download = page.waitForEvent("download");
  await chooseFrom(page, "File", "Download as Excel (.xlsx)");
  const parts = unzipSync(await readFile(await (await download).path()));
  const chart = strFromU8(parts["xl/charts/chart1.xml"] ?? new Uint8Array());
  expect(chart).toContain("</c:barChart><c:lineChart>");
});

test("a line chart shows its trend, and stops when asked", async ({ page }, info) => {
  await draft(page);
  await page.getByLabel("Chart type", { exact: true }).selectOption("Line");
  const trend = page.getByRole("checkbox", { name: "Show trend line" });
  await trend.check();
  await accessible(page, info, "trend-editor");
  await insert(page);
  const drawing = page.getByRole("img", { name: /^Budget .*Trend of Rent: 10 to 30\./ });
  await expect(drawing).toBeVisible();
  await expect(drawing.locator("path[stroke-dasharray]")).toHaveCount(2);
  await reviewSurface(page, info, "trend-chart");
  await page.getByRole("button", { name: "Options for Budget" }).click();
  await page.getByRole("menuitem", { name: "Edit chart" }).click();
  await trend.uncheck();
  await page
    .getByRole("region", { name: "Charts", exact: true })
    .getByRole("button", { name: "Apply", exact: true })
    .click();
  await expect(page.getByRole("img", { name: /Trend of/ })).toHaveCount(0);
});
