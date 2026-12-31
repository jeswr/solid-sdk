// AUTHORED-BY GPT-6.3 Astra
import { expect, type Page } from "@playwright/test";
import { decodeRef } from "../../src/lib/refs";
import { accessible, chooseFrom, test, waitForEngine } from "./fixtures";
import { reviewReader } from "./review-reader";

const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
const csv = (page: Page) => page.evaluate(() => window.__sheetsEngine?.exportCsv().trim());
const saved = (page: Page) =>
  expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
const latest = { timeout: 35_000 };
const canvas = (page: Page) =>
  page.getByTestId("univer-container").locator('canvas[id^="univer-sheet-main-canvas"]').first();
async function type(page: Page, row: number, value: string) {
  await canvas(page).click({ position: { x: 80, y: 32 + 24 * (row - 1) } });
  await page.keyboard.type(value);
  await page.keyboard.press("Enter");
}
async function open(page: Page) {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await type(page, 1, "12");
  await type(page, 2, "18");
  await expect.poll(() => csv(page)).toBe("12\r\n18");
  await saved(page);
  return decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);
}

test("a reader can copy a chart draft while following the latest chart and active tab", async ({
  page,
  context,
}, info) => {
  test.slow();
  const container = await open(page);
  await canvas(page).click({ position: { x: 80, y: 32 } });
  await chooseFrom(page, "Insert", "Chart");
  const charts = (page: Page) => page.getByRole("region", { name: "Charts", exact: true });
  const title = (page: Page) => charts(page).getByLabel("Chart title", { exact: true });
  await title(page).fill("First totals");
  await charts(page).getByRole("button", { name: "Insert", exact: true }).click();
  await expect(page.getByRole("img", { name: /^First totals/ })).toBeVisible();
  await saved(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await waitForEngine(other);
  for (const editor of [page, other]) {
    await chooseFrom(editor, "View", "Show charts");
    await charts(editor).getByRole("button", { name: "Edit chart", exact: true }).click();
  }
  await title(page).fill("A title in progress");
  await page.evaluate((url) => sessionStorage.setItem("sheets-read-only", url), container);
  await title(other).fill("Published totals");
  await charts(other).getByRole("button", { name: "Apply", exact: true }).click();
  await charts(other).getByRole("button", { name: "Close charts" }).click();
  await saved(other);
  await page.bringToFront();
  await waitForEngine(page, false);
  const draft = page.getByLabel("Draft title", { exact: true });
  await expect(draft).toHaveValue("A title in progress");
  await expect(draft).toHaveAttribute("readonly");
  await expect(charts(page).getByText("Published totals", { exact: true })).toBeVisible(latest);
  await accessible(page, info, "recovery-chart-draft");
  await reviewReader(page, "draft");
  await charts(page).getByRole("button", { name: "Close charts" }).click();
  await expect(page.getByRole("img", { name: /^Published totals/ })).toBeVisible();
  await other.locator('[data-u-comp="sheet-bar-append-button"]').first().click();
  await expect(tab(page, "Sheet2")).toBeVisible(latest);
  await tab(page, "Sheet2").focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => csv(page)).toBe("");
  await tab(other, "Sheet2").dblclick();
  await other.keyboard.press("Control+a");
  await other.keyboard.type("Stock");
  await other.keyboard.press("Enter");
  await expect(tab(page, "Stock")).toBeVisible(latest);
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.activeSheet().name))
    .toBe("Stock");
  await tab(other, "Stock").click({ button: "right" });
  await other.getByText("Delete", { exact: true }).click();
  await other.getByRole("button", { name: "OK", exact: true }).click();
  await expect(tab(page, "Stock")).toHaveCount(0, latest);
  await expect.poll(() => csv(page)).toBe("12\r\n18");
  expect(await page.evaluate(() => window.__sheetsEngine?.snapshot().charts)).toMatchObject({
    entries: [expect.objectContaining({ title: "Published totals" })],
  });
  await expect(page.getByRole("img", { name: /^Published totals/ })).toBeVisible();
  await chooseFrom(page, "View", "Show charts");
  await expect(draft).toHaveValue("A title in progress");
  await other.close();
});

test("two tabs keep only the refused words when a reader reloads", async ({
  page,
  context,
}, info) => {
  test.slow();
  const container = await open(page);
  const original = page.url();
  const other = await context.newPage();
  await other.goto(original);
  await waitForEngine(other);
  await page.bringToFront();
  await waitForEngine(page);
  await page.evaluate(
    (url) => sessionStorage.setItem("sheets-refused-log", `${url}collab/`),
    container,
  );
  await type(page, 3, "Private words");
  await waitForEngine(page, false);
  const keep = page.getByRole("button", { name: "Keep my changes as a copy" });
  await expect(keep).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("sheets-refusals"))).toBe("1");
  await expect.poll(() => csv(page)).toContain("Private words");
  await page.evaluate((url) => sessionStorage.setItem("sheets-read-only", url), container);
  await page.reload();
  await waitForEngine(page, false);
  await expect(keep).toBeVisible();
  await expect.poll(() => csv(page)).toBe("12\r\n18");
  await type(other, 1, "Changed");
  await type(other, 3, "Shared words");
  await saved(other);
  await page.bringToFront();
  await expect.poll(() => csv(page), latest).toBe("Changed\r\n18\r\nShared words");
  await other.locator('[data-u-comp="sheet-bar-append-button"]').first().click();
  await expect(tab(page, "Sheet2")).toBeVisible(latest);
  await other.close();
  await accessible(page, info, "recovery-reading");
  await reviewReader(page, "second-tab");
  await expect(keep).toBeVisible();
  await keep.click();
  await expect(page).not.toHaveURL(original);
  await waitForEngine(page);
  await expect(tab(page, "On this device")).toBeVisible();
  await expect.poll(() => csv(page)).toBe("Sheet,Cell,On this device\r\nSheet1,A3,Private words");
  await tab(page, "Sheet1").click();
  await expect.poll(() => csv(page)).toBe("Changed\r\n18\r\nShared words");
  await expect(tab(page, "Sheet2")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("sheets-refusals"))).toBe("1");
});

test("a reader can reload the shared view after an interrupted read", async ({ page }, info) => {
  const container = await open(page);
  await page.evaluate((url) => {
    const id = window.__sheetsEngine?.snapshot().id;
    if (typeof id !== "string") throw new Error("Expected a workbook");
    sessionStorage.setItem("sheets-refused-list", `${url}collab/${encodeURIComponent(id)}/`);
    sessionStorage.setItem("sheets-read-only", url);
  }, container);
  await page.reload();
  await waitForEngine(page, false);
  const message = page.getByText("This view may be out of date", { exact: false });
  await expect(message).toBeVisible();
  await expect.poll(() => csv(page)).toBe("12\r\n18");
  await accessible(page, info, "recovery-interrupted");
  await reviewReader(page, "interrupted");
  await page.evaluate(() => sessionStorage.removeItem("sheets-refused-list"));
  await page.getByRole("button", { name: "Reload", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(message).toHaveCount(0);
  await waitForEngine(page, false);
  await expect.poll(() => csv(page)).toBe("12\r\n18");
});
