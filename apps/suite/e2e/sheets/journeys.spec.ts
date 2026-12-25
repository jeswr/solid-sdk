// AUTHORED-BY Claude Opus 5.6
import { CELL_FILLS } from "@jeswr/solid-sheets";
import { expect, type Locator, type Page } from "@playwright/test";
import { accessible, chooseFrom, openMenu, test, waitForEngine } from "./fixtures";

/** What people do in a spreadsheet every day, as they do it: by mouse, keyboard and finger. */
test.use({ locale: "en-GB", permissions: ["clipboard-read", "clipboard-write"] });

const grid = (page: Page) =>
  page.locator('[data-testid="univer-container"] canvas[id^="univer-sheet-main-canvas"]').first();
const csv = (page: Page) =>
  page.evaluate(() => window.__sheetsEngine?.exportCsv().trim().replaceAll("\r\n", "|"));
const sidebar = (page: Page) => page.locator('[data-u-comp="sidebar"][aria-expanded="true"]');

/** Where a cell is on the screen: its middle and its bottom right corner. */
async function at(page: Page, cell: string) {
  const box = await grid(page).boundingBox();
  if (!box) throw new Error("The cells are not on screen");
  const place = await page.evaluate((address) => {
    const layout = window.__sheetsEngine?.view?.()?.layout();
    const [, letter = "", row = ""] = /^([A-Z])(\d+)$/.exec(address) ?? [];
    if (!layout) throw new Error("The cells are not drawn");
    const { rows, columns, cells, scroll, scale, frozen } = layout;
    const c = letter.charCodeAt(0) - 65;
    const r = Number(row) - 1;
    const [left, right] = [columns[c - 1] ?? 0, columns[c] as number];
    const [top, bottom] = [rows[r - 1] ?? 0, rows[r] as number];
    const x = left < frozen.width ? 0 : scroll.left;
    const y = top < frozen.height ? 0 : scroll.top;
    return {
      x: cells.left + ((left + right) / 2 - x) * scale,
      y: cells.top + ((top + bottom) / 2 - y) * scale,
      right: cells.left + (right - x) * scale,
      bottom: cells.top + (bottom - y) * scale,
    };
  }, cell);
  return {
    x: box.x + place.x,
    y: box.y + place.y,
    right: box.x + place.right,
    bottom: box.y + place.bottom,
  };
}
const press = async (page: Page, cell: string) => {
  const { x, y } = await at(page, cell);
  await page.mouse.click(x, y);
};
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}
const selected = (page: Page) =>
  expect.poll(() => page.evaluate(() => window.__sheetsEngine?.selection?.().range));

/** A new spreadsheet with these rows, pasted from A1 as from another program. */
async function open(page: Page, rows: (string | number)[][] = []) {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await press(page, "A1");
  if (rows.length === 0) return;
  const text = rows.map((row) => row.join("\t")).join("\n");
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await page.keyboard.press("Control+v");
  await expect.poll(() => csv(page)).toBe(rows.map((row) => row.join(",")).join("|"));
}
const SALES = [
  ["Region", "Month", "Sales"],
  ["North", "Jan", 100],
  ["South", "Jan", 200],
  ["North", "Feb", 300],
  ["South", "Feb", 50],
];
const saved = (page: Page) =>
  expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();

// "=su" and Tab used to write SUBTOTAL, which needs another number first.
test("writes a total by typing a few letters and pointing at cells, then fills it across", async ({
  page,
}) => {
  await open(page, [
    [1, 10],
    [2, 20],
    [3, 30],
  ]);
  await press(page, "A4");
  await page.keyboard.type("=su");
  await expect(page.getByText("SUBTOTAL", { exact: true }).first()).toBeVisible();
  await page.keyboard.press("Tab");
  await drag(page, await at(page, "A1"), await at(page, "A3"));
  await page.keyboard.press("Enter");
  await expect.poll(() => csv(page)).toBe("1,10|2,20|3,30|6,");
  await press(page, "A4");
  const { right, bottom, y } = await at(page, "A4");
  await drag(page, { x: right, y: bottom }, { x: (await at(page, "B4")).x, y });
  await expect.poll(() => csv(page)).toBe("1,10|2,20|3,30|6,60");
  // One undo takes the fill back.
  await page.keyboard.press("Control+z");
  await expect.poll(() => csv(page)).toBe("1,10|2,20|3,30|6,");
});

// The engine suggests a function 300 ms after the last letter and moves the cursor 30 ms after the
// key: typed in one go, "=su", Tab left "=su" and #NAME? in the cell, or made it "=SU1,2)M(".
test("takes the suggested function however fast it is typed", async ({ page }) => {
  await open(page);
  // Somewhere else first: a second press on a cell opens it for typing.
  await press(page, "B4");
  let row = 1;
  for (const key of ["Tab", "Enter"])
    for (const waits of [false, true]) {
      await press(page, `A${row}`);
      await page.keyboard.type("=su");
      if (waits) await expect(page.getByText("SUBTOTAL", { exact: true }).first()).toBeVisible();
      await page.keyboard.press(key);
      await page.keyboard.type(`1,${row})`);
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await csv(page))?.split("|")[row - 1]).toBe(String(row + 1));
      row++;
    }
  // The one that the arrow keys highlight, and none at all after Escape or for TRUE.
  await press(page, "A5");
  await page.keyboard.type("=su");
  await expect(page.getByText("SUBTOTAL", { exact: true }).first()).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator('li[class*="bg-gray-200"]')).toContainText("SUMIF");
  await page.keyboard.press("Tab");
  await page.keyboard.type('A1:A2,">2")');
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await csv(page))?.split("|")[4]).toBe("3");
  await press(page, "A6");
  await page.keyboard.type("=true");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await csv(page))?.split("|")[5]).toBe("true");
});

test("shows the sum, count and average of the selected cells at a glance", async ({ page }) => {
  await open(page, SALES);
  await drag(page, await at(page, "C2"), await at(page, "C5"));
  await selected(page).toBe("C2:C5");
  const totals = page.getByTestId("univer-container");
  await expect(totals.getByText("650", { exact: false }).first()).toBeVisible();
  // One press shows the rest of them.
  await page.getByRole("button", { name: /^Sum: 650/ }).click();
  await expect(page.getByText(/162\.5/).first()).toBeVisible();
  await expect(page.getByText(/^Count/i).first()).toBeVisible();
});

test("puts today's date in a cell, and money in the reader's own currency", async ({
  page,
}, info) => {
  await open(page, [[1234.5]]);
  if (!info.project.name.startsWith("375")) {
    // Somewhere else first: a second press on a cell opens it for typing.
    await press(page, "B4");
    await press(page, "A1");
    const money = page.getByRole("button", { name: "Currency", exact: true });
    expect(
      await money.evaluate((button) => getComputedStyle(button, "::before").content),
    ).toContain("£");
    await money.click();
  } else await chooseFrom(page, "Format", "Currency (£)");
  await expect
    .poll(() => page.evaluate(() => JSON.stringify(window.__sheetsEngine?.snapshot().styles ?? {})))
    .toContain('\\"£\\"#,##0.00');
  await press(page, "A2");
  await page.keyboard.press("Control+;");
  const today = await page.evaluate(() => {
    const now = new Date();
    return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000 + 25_569;
  });
  await expect.poll(() => csv(page)).toBe(`1234.5|${today}`);
  await press(page, "A3");
  await chooseFrom(page, "Insert", "Today's date");
  await expect.poll(() => csv(page)).toBe(`1234.5|${today}|${today}`);
});

// 25/12 stayed text and 1/2 became 2 January.
test("reads a day and month without a year, and leaves marks out of 20 alone", async ({ page }) => {
  await open(page);
  await press(page, "A1");
  for (const text of ["25/12", "15/20"]) {
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  }
  const christmas = await page.evaluate(
    () => Date.UTC(new Date().getFullYear(), 11, 25) / 86_400_000 + 25_569,
  );
  await expect.poll(() => csv(page)).toBe(`${christmas}|15/20`);
});

test("colours cells and draws lines around them from the menus", async ({ page }, info) => {
  await open(page, SALES);
  await drag(page, await at(page, "A1"), await at(page, "C1"));
  await chooseFrom(page, "Format", "Colours and size…");
  const dialog = page.getByRole("dialog", { name: "Colours and size" });
  await accessible(page, info, "cell-colours");
  await dialog.getByRole("group", { name: "Fill" }).getByRole("button", { name: "Yellow" }).click();
  await expect(dialog).toBeHidden();
  const styles = () =>
    page.evaluate(() => JSON.stringify(window.__sheetsEngine?.snapshot().styles ?? {}));
  await expect.poll(styles).toContain(CELL_FILLS.Yellow);
  await chooseFrom(page, "Format", "Borders around cells");
  await expect.poll(styles).toContain('"bd"');
  await saved(page);
});

test("cuts, copies, pastes and deletes rows from the Edit menu", async ({ page }) => {
  await open(page, SALES);
  await press(page, "A2");
  await chooseFrom(page, "Edit", "Copy");
  await press(page, "A7");
  await chooseFrom(page, "Edit", "Paste");
  await expect.poll(() => csv(page)).toMatch(/\|,,\|North,,$/);
  await chooseFrom(page, "Edit", "Undo");
  await drag(page, await at(page, "A2"), await at(page, "A3"));
  await selected(page).toBe("A2:A3");
  await chooseFrom(page, "Edit", "Delete selected rows");
  await expect.poll(() => csv(page)).toBe("Region,Month,Sales|North,Feb,300|South,Feb,50");
  await chooseFrom(page, "Edit", "Undo");
  await expect.poll(() => csv(page)).toBe(SALES.map((row) => row.join(",")).join("|"));
});

test("shows only the rows that are wanted with a filter, and all of them again", async ({
  page,
}) => {
  await open(page, SALES);
  await press(page, "A1");
  await chooseFrom(page, "Data", "Create a filter");
  const { right, bottom } = await at(page, "A1");
  await page.mouse.click(right - 10, bottom - 10);
  const panel = page.locator('[data-u-comp="sheets-filter-panel"]').first();
  await expect(panel).toBeVisible();
  // By its words, which used to do nothing: only the small box could be pressed.
  const words = await panel.getByText("South", { exact: true }).boundingBox();
  if (!words) throw new Error("The values are not on screen");
  await page.mouse.click(words.x + words.width / 2, words.y + words.height / 2);
  await expect(panel.getByRole("checkbox", { name: "South", exact: true })).not.toBeChecked();
  await expect(panel.getByRole("checkbox", { name: "North", exact: true })).toBeChecked();
  await panel.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(panel).toBeHidden();
  const height = (row: number) =>
    page.evaluate((index) => {
      const rows = window.__sheetsEngine?.view?.()?.layout()?.rows ?? [];
      return (rows[index] as number) - (rows[index - 1] as number);
    }, row);
  await expect.poll(() => height(2)).toBe(0);
  expect(await height(1)).toBeGreaterThan(10);
  await chooseFrom(page, "Data", "Clear filter");
  await expect.poll(() => height(2)).toBeGreaterThan(10);
});

test("summarises a table on a sheet of its own that follows the cells", async ({ page }, info) => {
  await open(page, SALES);
  await press(page, "B3");
  await chooseFrom(page, "Data", "Summarise…");
  const dialog = page.getByRole("dialog", { name: "Summarise" });
  await expect(dialog.getByLabel("One row for each")).toHaveValue("0");
  await dialog.getByLabel("One row for each").selectOption("Region (column A)");
  await dialog.getByLabel("One column for each").selectOption("Month (column B)");
  await accessible(page, info, "summarise");
  await dialog.getByRole("button", { name: "Add the summary" }).click();
  await expect
    .poll(() => csv(page))
    .toBe("Region,Feb,Jan,Total|North,300,100,400|South,50,200,250|Total,350,300,650");
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.activeSheet().name))
    .toBe("Region summary");
  await page.getByTestId("univer-container").getByText("Sheet1", { exact: true }).click();
  await press(page, "C2");
  await page.keyboard.type("1100");
  await page.keyboard.press("Enter");
  await page.getByTestId("univer-container").getByText("Region summary", { exact: true }).click();
  await expect.poll(() => csv(page)).toContain("North,300,1100,1400");
  await saved(page);
});

test("makes a chart from one cell of a table, stacks it and reads a value off it", async ({
  page,
}) => {
  await open(page, [
    ["Month", "Rent", "Food"],
    ["Jan", 800, 200],
    ["Feb", 805, 150],
  ]);
  await press(page, "B2");
  await chooseFrom(page, "Insert", "Chart");
  const charts = page.getByRole("region", { name: "Charts", exact: true });
  await expect(charts.getByLabel("Chart title", { exact: true })).toHaveValue(
    "Rent and Food by Month",
  );
  await expect(charts.getByLabel("Data range (A1)")).toHaveValue("A1:C3");
  await charts.getByLabel("Stack the columns").check();
  await expect(charts.locator(".sht-chart-sketch rect")).toHaveCount(4);
  await charts.getByRole("button", { name: "Insert", exact: true }).click();
  const chart = page.getByRole("group", { name: "Chart: Rent and Food by Month" });
  await expect(chart).toBeFocused();
  await chart.locator('rect[data-mark="0"]').hover();
  await expect(chart.getByText("Jan, Rent: 800")).toBeVisible();
});

// "Add" could only be pressed with a mouse, and the words for the option went into the cells.
test("gives cells a drop-down list from the keyboard, and picks from it", async ({
  page,
}, info) => {
  await open(page);
  await chooseFrom(page, "Insert", "Drop-down list…");
  const panel = sidebar(page);
  const options = panel.locator('input[type="text"]');
  await expect(options.first()).toBeFocused();
  await page.keyboard.type("Paid");
  await page.keyboard.press("Enter");
  await expect(options.nth(1)).toBeFocused();
  await page.keyboard.type("Owed");
  await page.keyboard.press("Enter");
  await expect(options).toHaveCount(3);
  await expect(options.nth(2)).toBeFocused();
  await page.keyboard.type("Late");
  await accessible(page, info, "drop-down-list");
  await panel.getByRole("button", { name: "Done", exact: true }).click();
  await expect.poll(() => csv(page)).toBe("");
  await expect
    .poll(() =>
      page.evaluate(() => JSON.stringify(window.__sheetsEngine?.snapshot().resources ?? [])),
    )
    .toMatch(/Paid.*Owed.*Late/);
  await panel.getByRole("button", { name: "Close sidebar" }).click();
  const { right, y } = await at(page, "A1");
  await page.mouse.click(right - 14, y);
  await page.getByText("Owed", { exact: true }).last().click();
  await expect.poll(() => csv(page)).toBe("Owed");
});

test("ticks a box in a cell", async ({ page }) => {
  await open(page);
  await chooseFrom(page, "Insert", "Tick boxes");
  await press(page, "C5");
  await press(page, "A1");
  await expect.poll(() => csv(page)).toBe("1");
});

test("stays quick with several thousand rows", async ({ page }) => {
  test.slow();
  await page.goto("/sheets");
  const rows = Array.from({ length: 6000 }, (_, i) => `Item ${i},${(i * 7919) % 6007},note ${i}`);
  await page.getByLabel("Spreadsheet file to upload").setInputFiles({
    name: "Stock.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`Name,Count,Note\n${rows.join("\n")}\n`),
  });
  await waitForEngine(page);
  await press(page, "B2");
  // Typing answers within a moment, whatever the size of the sheet.
  const started = Date.now();
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await expect.poll(() => csv(page)).toContain("|Item 0,5,");
  expect(Date.now() - started).toBeLessThan(5000);
  await page.keyboard.press("Control+ArrowDown");
  await selected(page).toBe("B6001");
  await page.mouse.move((await at(page, "B6001")).x, (await grid(page).boundingBox())?.y ?? 0);
  await chooseFrom(page, "Data", "Sort range");
  await page.getByRole("button", { name: "Sort", exact: true }).click();
  await expect.poll(() => csv(page), { timeout: 30000 }).toMatch(/^Name,Count,Note\|[^|]*,1,/);
  await saved(page);
});

test("a file from outside the account's storage is read only when asked", async ({ page }) => {
  const asked: string[] = [];
  await page.route("https://files.example/**", (route) => {
    asked.push(route.request().url());
    return route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      contentType: "text/csv",
      body: "Name,Count\nTea,3\n",
    });
  });
  const src = "https://files.example/shared/Stock.csv";
  await page.goto(`/sheets/new?src=${encodeURIComponent(src)}`);
  await expect(page.getByText(src, { exact: true })).toBeVisible();
  const create = page.getByRole("button", { name: "Create spreadsheet" });
  await expect(create).toBeVisible();
  expect(asked).toEqual([]);
});

test("a half-written reply is still there after another comment is started", async ({ page }) => {
  await open(page, [["Rent", 800]]);
  await chooseFrom(page, "Insert", "Comment");
  await page.getByLabel("Comment on A1").fill("Is this right?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByRole("button", { name: "Reply", exact: true }).click();
  await page.getByLabel("Reply text").fill("I think");
  await chooseFrom(page, "Insert", "Comment");
  await page.getByLabel("Comment on A1").fill("Another");
  await page.getByRole("button", { name: "Continue reply", exact: true }).click();
  await expect(page.getByLabel("Reply text")).toHaveValue("I think");
});

test("a change made in one window shows in another", async ({ page, context }) => {
  await open(page, [["Rent", 800]]);
  await saved(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await waitForEngine(other);
  await expect.poll(() => csv(other)).toBe("Rent,800");
  await press(other, "B1");
  await other.keyboard.type("900");
  await other.keyboard.press("Enter");
  await saved(other);
  await expect.poll(() => csv(page), { timeout: 45_000 }).toBe("Rent,900");
  await other.close();
});

test("shows an earlier version with its chart before going back to it", async ({ page }, info) => {
  await open(page, [
    ["Month", "Rent"],
    ["Jan", 800],
  ]);
  await press(page, "A1");
  await chooseFrom(page, "Insert", "Chart");
  await page
    .getByRole("region", { name: "Charts", exact: true })
    .getByRole("button", { name: "Insert", exact: true })
    .click();
  await saved(page);
  await chooseFrom(page, "File", "Name current version");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("Before the rise");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await press(page, "B2");
  await page.keyboard.type("999");
  await page.keyboard.press("Enter");
  await saved(page);
  await chooseFrom(page, "File", "Version history");
  await page.getByText("Before the rise").first().click();
  await expect(page.locator(".sht-chart-box svg").first()).toBeVisible();
  await accessible(page, info, "version-preview");
});

const tap = async (page: Page, cell: string, times = 1) => {
  const { x, y } = await at(page, cell);
  for (let i = 0; i < times; i++) await page.touchscreen.tap(x, y);
};
const inside = async (page: Page, part: Locator) => {
  const box = await part.boundingBox();
  const view = page.viewportSize();
  if (!box || !view) throw new Error("not on screen");
  return box.x >= 0 && box.y >= 0 && box.x + box.width <= view.width + 1;
};

test.describe("with a finger on a phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 740 } });

  test("types in a cell, takes it back with a button and sees the totals", async ({ page }) => {
    await page.goto("/sheets/new");
    await waitForEngine(page);
    await tap(page, "A1", 2);
    await page.keyboard.type("12");
    await tap(page, "A2", 2);
    await page.keyboard.type("30");
    await tap(page, "B1");
    await expect.poll(() => csv(page)).toBe("12|30");
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    expect(await inside(page, undo)).toBe(true);
    await undo.tap();
    await expect.poll(() => csv(page)).toBe("12");
    await page.getByRole("button", { name: "Redo", exact: true }).tap();
    await expect.poll(() => csv(page)).toBe("12|30");
    await page.evaluate(() => {
      const engine = window.__sheetsEngine;
      const sheetId = engine?.activeSheet().id;
      if (sheetId) engine?.selectCell?.({ sheetId, cell: "A1", deleted: false });
    });
    // From the selected cell, a drag selects more.
    const [from, to] = [await at(page, "A1"), await at(page, "A2")];
    await drag(page, from, to);
    await expect(
      page.getByTestId("univer-container").getByText("42", { exact: false }).first(),
    ).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });

  test("reaches every menu, and back", async ({ page }) => {
    await page.goto("/sheets/new");
    await waitForEngine(page);
    await openMenu(page, "Data");
    await page.getByRole("menuitem", { name: "All menus", exact: true }).click();
    await page.getByRole("menuitem", { name: "Insert", exact: true }).click();
    await page.getByRole("menuitem", { name: "Today's date", exact: true }).click();
    await expect.poll(() => csv(page)).toMatch(/^\d{5}$/);
  });
});
