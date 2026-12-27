// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { accessible, chooseFrom, reviewSurface, test, waitForEngine } from "./fixtures";

const grid = (page: Page) =>
  page.locator('[data-testid="univer-container"] canvas[id^="univer-sheet-main-canvas"]').first();

async function select(page: Page, range: string) {
  const name = page.locator('[data-u-comp="defined-name"] input');
  await name.click();
  await name.fill(range);
  await name.press("Enter");
}

async function budget(page: Page) {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await select(page, "A1");
  for (const row of [
    ["Month", "Rent"],
    ["Jan", "800"],
    ["Feb", "805"],
  ]) {
    for (const cell of row) {
      await page.keyboard.type(cell);
      await page.keyboard.press("Tab");
    }
    await page.keyboard.press("Enter");
  }
  await select(page, "A1:B3");
  await chooseFrom(page, "Insert", "Chart");
  await page.getByLabel("Chart title", { exact: true }).fill("Rent");
  await page
    .getByRole("region", { name: "Charts", exact: true })
    .getByRole("button", { name: "Insert", exact: true })
    .click();
  return page.getByRole("group", { name: "Chart: Rent" });
}

const box = async (chart: ReturnType<Page["locator"]>) => {
  const bounds = await chart.boundingBox();
  if (!bounds) throw new Error("The chart is not on the sheet");
  return bounds;
};
const cells = (page: Page) => page.evaluate(() => window.__sheetsEngine?.exportCsv());

test("puts a chart on the sheet, where it moves, resizes, follows its cells and is still there after a reload", async ({
  page,
}) => {
  const chart = await budget(page);
  await expect(chart).toBeFocused();
  // The panel has gone, so the chart and its cells are both in view.
  await expect(page.getByRole("region", { name: "Charts", exact: true })).toHaveCount(0);

  const first = await box(chart);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await box(chart)).y).toBeCloseTo(first.y + 20, 0);
  await page.keyboard.press("Shift+ArrowUp");
  await expect.poll(async () => (await box(chart)).height).toBeCloseTo(first.height - 10, 0);

  const before = await box(chart);
  const from = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 15, from.y + 40, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await box(chart)).y).toBeCloseTo(before.y + 40, 0);

  // The chart is drawn from the cells as they are now.
  await select(page, "B3");
  await page.keyboard.type("900");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("img", { name: /^Rent .*800 to 900/ })).toBeVisible();

  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
  // Choosing B3 may have scrolled a phone; a reload starts at A1.
  await select(page, "A1");
  const kept = await box(chart);
  await page.reload();
  await waitForEngine(page);
  await expect(chart).toBeVisible();
  const again = await box(chart);
  expect(again.height).toBeCloseTo(kept.height, 0);
  expect(again.y).toBeCloseTo(kept.y, 0);
});

test("chart Undo follows the rows restored by spreadsheet Undo", async ({ page }) => {
  const chart = await budget(page);
  await expect(chart).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(chart).toHaveCount(0);
  await select(page, "A1:A3");
  await chooseFrom(page, "Edit", "3 rows", "Delete");
  await expect.poll(async () => (await cells(page))?.trim()).toBe("");
  await chooseFrom(page, "Edit", "Undo");
  await expect.poll(() => cells(page)).toBe("Month,Rent\r\nJan,800\r\nFeb,805\r\n");
  await page
    .locator("[data-sonner-toast]")
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  const drawing = chart.getByRole("img", { name: /^Rent .*800 to 805/ });
  await expect(drawing).toBeVisible();
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
  await page.reload();
  await waitForEngine(page);
  await expect(drawing).toBeVisible();
});

test("keys pressed on a chart never reach the cells, and a deleted chart comes back with Undo", async ({
  page,
}) => {
  const chart = await budget(page);
  await expect(chart).toBeFocused();
  // A1:B3 is still selected: Delete used to be heard by the cells as well.
  await page.keyboard.press("Delete");
  await expect(chart).toHaveCount(0);
  expect(await cells(page)).toBe("Month,Rent\r\nJan,800\r\nFeb,805\r\n");
  await page
    .locator("[data-sonner-toast]")
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(chart).toBeVisible();
  await chart.focus();
  await page.keyboard.press("Escape");
  await select(page, "A5");
  await page.keyboard.type("Note");
  await page.keyboard.press("Enter");
  await expect.poll(() => cells(page)).toContain("Note");
});

test("a chart downloads as a picture", async ({ page }, info) => {
  await budget(page);
  await page.getByRole("button", { name: "Options for Rent" }).click();
  await accessible(page, info, "chart-options");
  const downloaded = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download as picture" }).click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe("Rent.png");
  const png = await readFile(await file.path());
  expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
  expect(png.readUInt32BE(16)).toBe(960);
  expect(png.readUInt32BE(20)).toBeGreaterThan(560);
  if (process.env.SHEETS_REVIEW)
    await file.saveAs(`e2e/screenshots/sheets/${info.project.name}/downloaded-chart.png`);
});

// A chart could leave the spreadsheet only as a file.
test("a chart is copied as a picture, for a document or a message", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await budget(page);
  await page.getByRole("button", { name: "Options for Rent" }).click();
  await page.getByRole("menuitem", { name: "Copy as picture" }).click();
  await expect(page.getByText("Chart copied.", { exact: false })).toBeVisible();
  const size = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const picture = await createImageBitmap((await item?.getType("image/png")) as Blob);
    return [picture.width, picture.height > 300];
  });
  expect(size).toEqual([960, true]);
});

test("a chart scrolls with the cells, by the wheel over either", async ({ page }) => {
  const chart = await budget(page);
  const first = await box(chart);
  await page.mouse.move(first.x + 40, first.y + 60);
  await page.mouse.wheel(0, 60);
  await expect.poll(async () => (await box(chart)).y).toBeLessThan(first.y - 20);
  const canvas = (await grid(page).boundingBox()) as { x: number; y: number; height: number };
  await page.mouse.move(canvas.x + 60, canvas.y + canvas.height - 60);
  await page.mouse.wheel(0, -600);
  await expect.poll(async () => (await box(chart)).y).toBeGreaterThanOrEqual(first.y);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  // Every drag of a finger selected cells, which left a thin scroll bar as the only way down.
  test("a finger scrolls the cells and a tap selects one", async ({ page }) => {
    await page.goto("/sheets/new");
    await waitForEngine(page);
    await expect
      .poll(() => page.evaluate(() => window.__sheetsEngine?.view?.().layout()))
      .toBeTruthy();
    const canvas = await grid(page).boundingBox();
    if (!canvas) throw new Error("No cells");
    const touch = await page.context().newCDPSession(page);
    const x = canvas.x + 120;
    const y = canvas.y + 320;
    const send = (type: "touchStart" | "touchMove" | "touchEnd", at?: number) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: at === undefined ? [] : [{ x, y: at }],
      });
    const top = () =>
      page.evaluate(() => window.__sheetsEngine?.view?.().layout()?.scroll.top ?? -1);
    const selected = () => page.evaluate(() => window.__sheetsEngine?.selection?.().range);
    const before = await selected();
    await send("touchStart", y);
    for (let step = 1; step <= 6; step += 1) await send("touchMove", y - step * 30);
    await send("touchEnd");
    await expect.poll(top).toBeGreaterThan(150);
    expect(await selected()).toBe(before);
    await page.touchscreen.tap(x, y);
    await expect.poll(selected).not.toBe(before);
  });

  // A second tap only chose the cell again, so whoever typed next lost what was in it.
  test("a tap on each of two adjacent cells selects the second one without opening it", async ({
    page,
  }) => {
    await page.goto("/sheets/new");
    await waitForEngine(page);
    const bounds = await box(grid(page));
    // Four pixels either side of the row boundary.
    await page.touchscreen.tap(bounds.x + 80, bounds.y + 40);
    await page.touchscreen.tap(bounds.x + 80, bounds.y + 48);
    await expect
      .poll(() => page.evaluate(() => window.__sheetsEngine?.selectedCell?.()?.cell))
      .toBe("A2");
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    expect(await page.evaluate(() => window.__sheetsEngine?.isEditing?.())).toBe(false);
  });

  test("two taps open a cell with its text, to add to it", async ({ page }, info) => {
    await budget(page);
    const canvas = await grid(page).boundingBox();
    if (!canvas) throw new Error("No cells");
    // In A2, under the letters and the first row.
    for (let tap = 0; tap < 2; tap++)
      await page.touchscreen.tap(canvas.x + 80, canvas.y + 20 + 1.5 * 24);
    // The cell opens once the engine has heard of the second tap, sooner than a hand can type.
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => window.__sheetsEngine?.isEditing?.())).toBe(true);
    await reviewSurface(page, info, "editing-by-touch");
    await page.keyboard.type("uary");
    await page.keyboard.press("Enter");
    await expect.poll(() => cells(page)).toContain("January,800");
    const bar = page.getByRole("toolbar", { name: "Formatting" });
    const undo = bar.getByRole("button", { name: "Undo", exact: true });
    await expect(undo).toBeInViewport();
    await undo.tap();
    await expect.poll(() => cells(page)).toContain("Jan,800");
    await bar.getByRole("button", { name: "Redo", exact: true }).tap();
    await expect.poll(() => cells(page)).toContain("January,800");
  });
});
