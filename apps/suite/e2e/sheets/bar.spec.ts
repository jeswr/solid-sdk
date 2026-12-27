// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** The toolbar, menus and shortcuts around the grid, on a computer and a phone. */
import { expect, type Page } from "@playwright/test";
import { decodeRef } from "../../src/lib/refs";
import {
  accessible,
  chooseFrom,
  menuEntry,
  openMenu,
  reviewSurface,
  test,
  waitForEngine,
} from "./fixtures";

const written = (digits: string) => `#${digits}`;

test.use({ locale: "en-GB" });

type Cell = { v?: unknown; s?: Record<string, unknown> | string } | undefined;
/** What the saved file says about a cell, with its look written out. */
const cell = (page: Page, row: number, column: number) =>
  page.evaluate(
    ([row, column]) => {
      const book = window.__sheetsEngine?.snapshot() as unknown as {
        styles: Record<string, object>;
        sheets: Record<string, { cellData: Record<number, Record<number, Cell>> }>;
      };
      const id = window.__sheetsEngine?.activeSheet().id as string;
      const found = book.sheets[id]?.cellData[row as number]?.[column as number];
      const style = typeof found?.s === "string" ? book.styles[found.s] : found?.s;
      return { v: found?.v, ...style } as Record<string, unknown>;
    },
    [row, column],
  );
const csv = (page: Page) => page.evaluate(() => window.__sheetsEngine?.exportCsv());
const grid = (page: Page) =>
  page.getByTestId("univer-container").locator('canvas[id^="univer-sheet-main-canvas"]').first();
const saved = (page: Page) =>
  expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 640;
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Formatting" });
/** Type a range in the name box, as a person would to select it. */
async function select(page: Page, range: string) {
  const name = page.locator('[data-u-comp="defined-name"] input');
  await name.fill(range);
  await name.press("Enter");
  await expect(name).toHaveValue(range);
}
/** A tool by name: on the bar, or in More when there was no room for it. */
async function tool(page: Page, name: string | RegExp) {
  const own = toolbar(page).getByRole("button", { name, exact: true });
  if (await own.count()) return own;
  // The panel stays open after a tool that was used in it.
  const more = page.getByRole("dialog", { name: "More tools" });
  if (!(await more.count())) {
    await toolbar(page).getByRole("button", { name: "More tools" }).click();
  }
  return more.getByRole("button", { name, exact: true });
}
async function start(page: Page, cells: string[][] = []) {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await grid(page).click({ position: { x: 80, y: 32 } });
  for (const row of cells) {
    for (const value of row) {
      await page.keyboard.type(value);
      await page.keyboard.press("Tab");
    }
    await page.keyboard.press("Enter");
  }
  await select(page, "A1");
}

test("formats a selection from the toolbar, shows how each cell looks, and keeps it", async ({
  page,
}, info) => {
  await start(page, [
    ["Item", "Cost"],
    ["Seeds", "1234.5"],
  ]);
  await select(page, "A1:B1");
  await toolbar(page).getByRole("button", { name: "Bold" }).click();
  await expect(toolbar(page).getByRole("button", { name: "Bold" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await (await tool(page, "Fill colour")).click();
  await page.getByRole("button", { name: "Very light green", exact: true }).click();
  await expect
    .poll(() => cell(page, 0, 1))
    .toMatchObject({ bl: 1, bg: { rgb: written("dbefe4") } });
  await select(page, "B2");
  await expect(toolbar(page).getByRole("button", { name: "Bold" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await (await tool(page, /^Number format/)).click();
  await page.getByRole("menuitemradio", { name: "Currency (£)" }).click();
  await expect(toolbar(page).getByRole("button", { name: /^Number format/ })).toHaveAccessibleName(
    "Number format: Currency (£)",
  );
  await (await tool(page, "Text colour")).click();
  await accessible(page, info, "colours");
  await page.getByLabel("Your own", { exact: true }).fill(written("1e3a8a"));
  await page.getByRole("button", { name: "Use", exact: true }).click();
  await (await tool(page, "Align")).click();
  await page.getByRole("menuitemradio", { name: "Left" }).click();
  await (await tool(page, "Borders")).click();
  await page.getByRole("button", { name: "All borders", exact: true }).click();
  await page.keyboard.press("Escape");
  const looks = {
    v: 1234.5,
    n: { pattern: '"£"#,##0.00' },
    cl: { rgb: written("1e3a8a") },
    ht: 1,
    bd: { l: { s: 1 }, r: { s: 1 }, t: { s: 1 }, b: { s: 1 } },
  };
  await expect.poll(() => cell(page, 1, 1)).toMatchObject(looks);
  // One step back takes the last change only.
  await toolbar(page).getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await cell(page, 1, 1)).bd ?? null).toBeNull();
  await toolbar(page).getByRole("button", { name: "Redo" }).click();
  await expect.poll(() => cell(page, 1, 1)).toMatchObject(looks);
  await saved(page);
  await accessible(page, info, "toolbar");
  await page.reload();
  await waitForEngine(page);
  expect(await cell(page, 1, 1)).toMatchObject(looks);
  expect(await cell(page, 0, 0)).toMatchObject({ bl: 1, bg: { rgb: written("dbefe4") } });
});

test("changes the font, its size, how text wraps and turns, and paints a look onto other cells", async ({
  page,
}) => {
  await start(page, [["A long heading for this", "plain"]]);
  await (await tool(page, /^Font: /)).click();
  await page.getByRole("menuitemradio", { name: "Georgia" }).click();
  const size = page.getByRole("textbox", { name: "Font size" });
  if (!(await size.count()))
    await toolbar(page).getByRole("button", { name: "More tools" }).click();
  await size.fill("20");
  await size.press("Enter");
  await expect.poll(() => cell(page, 0, 0)).toMatchObject({ ff: "Georgia", fs: 20 });
  await (await tool(page, "Text that doesn't fit")).click();
  await page.getByRole("menuitemradio", { name: "Wrap" }).click();
  await (await tool(page, "Rotate text")).click();
  await page.getByRole("menuitemradio", { name: "Tilt up" }).click();
  const look = { ff: "Georgia", fs: 20, tb: 3, tr: { a: -45 } };
  await expect.poll(() => cell(page, 0, 0)).toMatchObject(look);
  await (await tool(page, "Copy formatting to other cells")).click();
  // The first row is tall now, so press well below it, in column C.
  await grid(page).click({ position: { x: 240, y: 340 } });
  const painted = () =>
    page.evaluate(() => {
      const book = window.__sheetsEngine?.snapshot() as unknown as {
        styles: Record<string, object>;
        sheets: Record<string, { cellData: Record<number, Record<number, Cell>> }>;
      };
      const rows = book.sheets[window.__sheetsEngine?.activeSheet().id as string]?.cellData ?? {};
      return Object.values(rows)
        .map((row) => row[2]?.s)
        .map((style) => (typeof style === "string" ? book.styles[style] : style))
        .find(Boolean);
    });
  await expect.poll(painted).toMatchObject(look);
  await expect(toolbar(page).getByRole("button", { name: /^Font: / })).toHaveCount(1);
});

test("moves along the toolbar with the arrow keys, as one Tab stop", async ({ page }) => {
  test.skip(phone(page), "A phone has no arrow keys");
  await start(page);
  await expect(toolbar(page).locator('[tabindex="0"]')).toHaveCount(1);
  const bold = toolbar(page).getByRole("button", { name: "Bold" });
  await bold.focus();
  await page.keyboard.press("ArrowRight");
  await expect(toolbar(page).getByRole("button", { name: "Italic" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(toolbar(page).getByRole("button", { name: "More tools" })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(toolbar(page).locator("[data-tool]").first()).toBeFocused();
  // Out of the toolbar again, straight to typing.
  await page.keyboard.press("Escape");
  await page.keyboard.type("back");
  await page.keyboard.press("Enter");
  await expect.poll(() => csv(page)).toBe("back\r\n");
});

// Pressing Bold while typing used to end the typing first.
test("makes only the chosen letters bold while a cell is being typed in", async ({ page }) => {
  test.skip(phone(page), "Letters are selected with the keyboard here");
  await start(page);
  await page.keyboard.type("half bold");
  await page.keyboard.press("F2");
  for (let index = 0; index < 4; index++) await page.keyboard.press("Shift+ArrowLeft");
  await toolbar(page).getByRole("button", { name: "Bold" }).click();
  await page.keyboard.press("Enter");
  await expect.poll(() => csv(page)).toBe("half bold\r\n");
  const styled = await page.evaluate(() => JSON.stringify(window.__sheetsEngine?.snapshot()));
  expect(styled).toMatch(/"textRuns":\[.*"bl":1/);
});

test("inserts, deletes, hides and sizes as many rows and columns as are selected", async ({
  page,
}) => {
  await start(page, [["1"], ["2"], ["3"]]);
  await select(page, "A2:A3");
  await chooseFrom(page, "Insert", "2 rows above");
  await expect.poll(() => csv(page)).toBe("1\r\n\r\n\r\n2\r\n3\r\n");
  await select(page, "A2:A3");
  await chooseFrom(page, "Edit", "2 rows", "Delete");
  await expect.poll(() => csv(page)).toBe("1\r\n2\r\n3\r\n");
  await select(page, "A1");
  await chooseFrom(page, "Insert", "Column left");
  await expect.poll(() => csv(page)).toBe(",1\r\n,2\r\n,3\r\n");
  await chooseFrom(page, "Edit", "Undo");
  await select(page, "A2");
  await chooseFrom(page, "Edit", "Values", "Delete");
  await expect.poll(() => csv(page)).toBe("1\r\n\r\n3\r\n");
  await chooseFrom(page, "Edit", "Undo");
  const row = () =>
    page.evaluate(() => {
      const book = window.__sheetsEngine?.snapshot() as unknown as {
        sheets: Record<string, { rowData?: Record<number, { h?: number; hd?: number }> }>;
      };
      return book.sheets[window.__sheetsEngine?.activeSheet().id as string]?.rowData?.[1] ?? {};
    });
  await chooseFrom(page, "Format", "Row height…");
  await page.getByLabel("Height in pixels").fill("60");
  await page.getByRole("button", { name: "Set height" }).click();
  await expect.poll(async () => (await row()).h).toBe(60);
  await chooseFrom(page, "Format", "Hide row");
  await expect.poll(async () => (await row()).hd).toBe(1);
  await select(page, "A1:A3");
  await chooseFrom(page, "Format", "Show hidden rows");
  await expect.poll(async () => (await row()).hd ?? 0).toBe(0);
  const width = () => page.evaluate(() => window.__sheetsEngine?.look?.()?.columnWidth ?? 0);
  await select(page, "B1");
  await page.keyboard.type("longer than the column it is in");
  await page.keyboard.press("Enter");
  await select(page, "B1");
  const before = await width();
  await chooseFrom(page, "Format", "Fit to data", "Columns");
  await expect.poll(width).toBeGreaterThan(before + 50);
  await chooseFrom(page, "Edit", "Undo");
  await expect.poll(width).toBe(before);
  await chooseFrom(page, "Edit", "Undo");
  await expect.poll(() => csv(page)).toBe("1\r\n2\r\n3\r\n");
  await saved(page);
  await page.reload();
  await waitForEngine(page);
  expect((await row()).h).toBe(60);
});

test("copies, cuts and pastes from the menus", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await start(page, [["7"]]);
  await toolbar(page).getByRole("button", { name: "Bold" }).click();
  await chooseFrom(page, "Edit", "Copy");
  await select(page, "B1");
  await chooseFrom(page, "Edit", "Values only");
  await expect.poll(() => cell(page, 0, 1)).toMatchObject({ v: 7 });
  expect((await cell(page, 0, 1)).bl ?? 0).toBe(0);
  await select(page, "C1");
  await chooseFrom(page, "Edit", "Paste");
  await expect.poll(() => cell(page, 0, 2)).toMatchObject({ v: 7, bl: 1 });
  await select(page, "A1");
  await chooseFrom(page, "Edit", "Cut");
  await select(page, "A3");
  await chooseFrom(page, "Edit", "Paste");
  await expect.poll(() => csv(page)).toBe(",7,7\r\n,,\r\n7,,\r\n");
});

test("each shortcut does what the list says", async ({ page }) => {
  test.skip(phone(page), "A phone has no keyboard");
  await start(page, [
    ["1234.5", "5"],
    ["2", "6"],
  ]);
  const pattern = async () =>
    ((await cell(page, 0, 0)).n as { pattern?: string } | undefined)?.pattern;
  const mod = "Control";
  for (const [key, format] of [
    ["1", "#,##0.00"],
    ["2", "hh:mm"],
    ["3", "dd/mm/yyyy"],
    ["4", '"£"#,##0.00'],
    ["5", "0.00%"],
    ["6", "0.00E+00"],
  ] as const) {
    await page.keyboard.press(`${mod}+Shift+Digit${key}`);
    await expect.poll(pattern).toBe(format);
  }
  await page.keyboard.press(`${mod}+Shift+E`);
  await expect.poll(async () => (await cell(page, 0, 0)).ht).toBe(2);
  await page.keyboard.press(`${mod}+Shift+R`);
  await expect.poll(async () => (await cell(page, 0, 0)).ht).toBe(3);
  // This put a filter over the data.
  await page.keyboard.press(`${mod}+Shift+L`);
  await expect.poll(async () => (await cell(page, 0, 0)).ht).toBe(1);
  expect(await page.evaluate(() => window.__sheetsEngine?.hasFilter?.())).toBe(false);
  await page.keyboard.press(`${mod}+Backslash`);
  await expect.poll(async () => (await cell(page, 0, 0)).ht ?? 0).toBe(0);
  expect(await cell(page, 0, 0)).toMatchObject({ v: 1234.5 });

  const range = () => page.locator('[data-u-comp="defined-name"] input').inputValue();
  await select(page, "B2");
  await page.keyboard.press("Shift+Space");
  await expect(toolbar(page)).toBeVisible();
  await expect.poll(range).toMatch(/^(A2:[A-Z]+2|2:2)$/);
  await page.keyboard.press(`${mod}+Alt+Equal`);
  await expect.poll(() => csv(page)).toBe("1234.5,5\r\n,\r\n2,6\r\n");
  await page.keyboard.press(`${mod}+Alt+Minus`);
  await expect.poll(() => csv(page)).toBe("1234.5,5\r\n2,6\r\n");
  await select(page, "B1");
  await page.keyboard.press(`${mod}+Space`);
  await expect.poll(range).toMatch(/^(B1:B\d+|B:B)$/);
  await page.keyboard.press(`${mod}+Alt+Minus`);
  await expect.poll(() => csv(page)).toBe("1234.5\r\n2\r\n");

  // One cell is enough to hide its row.
  await select(page, "A2");
  await page.keyboard.press(`${mod}+Digit9`);
  await select(page, "A1:A3");
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.look?.()?.hiddenRows))
    .toBe(true);
  await page.keyboard.press(`${mod}+z`);
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.look?.()?.hiddenRows))
    .toBe(false);

  await select(page, "C1");
  await page.keyboard.press(`${mod}+Semicolon`);
  const now = await page.evaluate(() => {
    const today = new Date();
    return Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86_400_000 + 25_569;
  });
  await expect.poll(() => cell(page, 0, 2)).toMatchObject({ v: now, n: { pattern: "dd/mm/yyyy" } });
  await page.keyboard.press(`${mod}+Shift+Semicolon`);
  await expect.poll(() => cell(page, 0, 2)).toMatchObject({ n: { pattern: "hh:mm" } });
  expect((await cell(page, 0, 2)).v).toBeLessThan(1);
  await chooseFrom(page, "Insert", "New sheet");
  const sheet = () => page.evaluate(() => window.__sheetsEngine?.activeSheet().name);
  await expect.poll(sheet).toBe("Sheet2");
  await grid(page).click({ position: { x: 80, y: 32 } });
  await page.keyboard.press(`${mod}+Shift+PageUp`);
  await expect.poll(sheet).toBe("Sheet1");
  await page.keyboard.press(`${mod}+Shift+PageDown`);
  await expect.poll(sheet).toBe("Sheet2");
  // Its own keys stay with a cell that is being typed in.
  await page.keyboard.type("a");
  await page.keyboard.press("Shift+Space");
  await page.keyboard.type("b");
  await page.keyboard.press("Enter");
  await expect.poll(() => csv(page)).toBe("a b\r\n");
  // F4 repeats the last change.
  await grid(page).click({ position: { x: 80, y: 32 } });
  await page.keyboard.press(`${mod}+b`);
  await expect.poll(() => cell(page, 0, 0)).toMatchObject({ bl: 1 });
  await select(page, "B2");
  await page.keyboard.press("F4");
  await expect.poll(() => cell(page, 1, 1)).toMatchObject({ bl: 1 });
});

// Shift+Space in these selected the row behind them, and wrote no space.
test("leaves the keys to the name box and to a sheet's name while they are typed in", async ({
  page,
}) => {
  test.skip(phone(page), "A phone has no name box");
  await start(page, [["kept"]]);
  const range = () => page.evaluate(() => window.__sheetsEngine?.selection?.().range);
  const before = await range();
  const name = page.locator('[data-u-comp="defined-name"] input');
  await name.click();
  await name.fill("B");
  // The box leaves spaces out itself.
  await page.keyboard.press("Shift+Space");
  await page.keyboard.type("2");
  await expect(name).toHaveValue("B2");
  expect(await range()).toBe(before);
  await page.keyboard.press("Escape");

  await page.locator('[data-u-comp="slide-tab-item"]').first().dblclick();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("Spring");
  await page.keyboard.press("Shift+Space");
  await page.keyboard.type("costs");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.activeSheet().name))
    .toBe("Spring costs");
  expect(await range()).toBe(before);
  await expect.poll(() => csv(page)).toBe("kept\r\n");
});

// The button kept the state from before the filter, so a second press took the filter away.
test("the filter button says whether this sheet has a filter", async ({ page }) => {
  await start(page, [
    ["Item", "Cost"],
    ["Seeds", "4"],
  ]);
  const has = () => page.evaluate(() => window.__sheetsEngine?.hasFilter?.());
  const button = async (name: string, on: boolean) => {
    const own = await tool(page, /filter$/);
    await expect(own).toHaveAccessibleName(name);
    await expect(own).toHaveAttribute("aria-pressed", String(on));
    return own;
  };
  await (await button("Create a filter", false)).click();
  await expect.poll(has).toBe(true);
  await button("Remove filter", true);
  await page.keyboard.press("Escape");
  await chooseFrom(page, "Insert", "New sheet");
  await expect.poll(has).toBe(false);
  await button("Create a filter", false);
  await page.keyboard.press("Escape");
  await page.locator('[data-u-comp="slide-tab-item"]').first().click();
  await expect.poll(has).toBe(true);
  await (await button("Remove filter", true)).click();
  await expect.poll(has).toBe(false);
});

// Each menu had to be closed before the next one opened, and each was a Tab stop.
test("moves between the menus with the arrow keys and the mouse, as one Tab stop", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 0) < 1024, "The menus are in one button here");
  await start(page);
  const bar = page.getByRole("navigation", { name: "Spreadsheet menus" });
  const button = (name: string) => bar.locator("button", { hasText: new RegExp(`^${name}$`) });
  const only = async (name: string) => {
    await expect(bar.locator('button[aria-expanded="true"]')).toHaveText([name]);
    await expect(page.getByRole("menu")).toHaveCount(1);
  };
  await expect(bar.locator('button[tabindex="0"]')).toHaveCount(1);
  await button("File").focus();
  await page.keyboard.press("ArrowRight");
  await expect(button("Edit")).toBeFocused();
  await page.keyboard.press("End");
  await expect(button("Help")).toBeFocused();
  await expect(bar.locator('button[tabindex="0"]')).toHaveText(["Help"]);
  await page.keyboard.press("Tab");
  await expect(bar.locator("button:focus")).toHaveCount(0);

  await button("File").focus();
  await page.keyboard.press("Enter");
  await only("File");
  await page.keyboard.press("ArrowRight");
  await only("Edit");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await only("Help");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(button("Help")).toBeFocused();

  await button("File").click();
  await only("File");
  await button("Edit").hover();
  await only("Edit");
  // A press on the one that the mouse has just opened leaves it open.
  await button("Edit").click();
  await only("Edit");
  await button("Edit").click();
  await expect(page.getByRole("menu")).toHaveCount(0);
});

// The entry did nothing at all.
test("says why nobody can comment while offline", async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    sessionStorage.setItem("sheets-offline", "1");
    dispatchEvent(new Event("offline"));
  });
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeDisabled();
  await openMenu(page, "Insert");
  const entry = menuEntry(page, "Comment");
  await expect(entry).toHaveAttribute("aria-disabled", "true");
  await expect(entry).toHaveAccessibleDescription("Reconnect to comment.");
  await expect(entry).toContainText("Reconnect to comment.");
});

test("lists the keyboard shortcuts, searchable, from the Help menu and Ctrl+/", async ({
  page,
}, info) => {
  await start(page);
  await chooseFrom(page, "Help", "Keyboard shortcuts");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await dialog.getByLabel("Search shortcuts").fill("today");
  await expect(dialog.getByRole("term")).toHaveText(["Today's date"]);
  await accessible(page, info, "shortcuts");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Control+Slash");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("term")).not.toHaveCount(1);
});

test("offers only what a reader can use in a view-only spreadsheet, and nothing changes it", async ({
  page,
}) => {
  await start(page, [["kept"]]);
  await saved(page);
  const container = decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);
  await page.evaluate((url) => sessionStorage.setItem("sheets-read-only", url), container);
  await page.reload();
  await waitForEngine(page, false);
  await expect(toolbar(page).getByRole("button", { name: /^Zoom/ })).toBeVisible();
  for (const name of ["Bold", "Undo", "Fill colour", "Borders"])
    await expect(toolbar(page).getByRole("button", { name })).toHaveCount(0);
  await openMenu(page, "Edit");
  await expect(menuEntry(page, "Copy")).toBeEnabled();
  for (const name of ["Cut", "Paste", "Delete"])
    await expect(menuEntry(page, name)).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await grid(page).click({ position: { x: 80, y: 32 } });
  const before = await page.evaluate(() => JSON.stringify(window.__sheetsEngine?.snapshot()));
  for (const key of ["Control+Backslash", "Control+Semicolon", "Control+Shift+Digit4"])
    await page.keyboard.press(key);
  await page.keyboard.press("Control+Alt+Minus");
  expect(await page.evaluate(() => JSON.stringify(window.__sheetsEngine?.snapshot()))).toBe(before);
});

// The engine offered to protect cells, but it held nobody back: everyone opens as the owner.
test("the cells' own menu reads like ours and promises no protection it can't keep", async ({
  page,
}) => {
  test.skip(phone(page), "Opened with the right mouse button");
  await start(page, [["x"]]);
  await grid(page).click({ position: { x: 80, y: 32 }, button: "right" });
  const menu = page.locator('[id^="univer-popup"], [data-u-comp], [class*="univer-"]', {
    hasText: "Paste only",
  });
  await expect(menu.last()).toBeVisible();
  await expect(page.getByText(/[Pp]rotect/)).toHaveCount(0);
});

test.describe("by touch", () => {
  test.use({ hasTouch: true });

  // The name read "Open ..." and its state "Saved to y...", between seven buttons.
  test("shows the name and saved state in full on a phone, with tools in reach while typing", async ({
    page,
  }) => {
    test.skip(!phone(page), "The phone's own layout");
    await start(page);
    const title = page.getByRole("button", { name: /Untitled spreadsheet/ }).first();
    const fits = (element: Element) => element.scrollWidth <= element.clientWidth;
    expect(await title.evaluate(fits)).toBe(true);
    await saved(page);
    expect(await page.getByText("Saved to your pod", { exact: true }).evaluate(fits)).toBe(true);
    const sizes = await toolbar(page)
      .getByRole("button")
      .evaluateAll((all) =>
        all.map((each) => each.getBoundingClientRect()).map((r) => [r.width, r.height]),
      );
    for (const [width, height] of sizes) {
      expect(width).toBeGreaterThanOrEqual(44);
      expect(height).toBeGreaterThanOrEqual(44);
    }
    await grid(page).dblclick({ position: { x: 80, y: 32 } });
    await page.keyboard.type("typed");
    const bold = toolbar(page).getByRole("button", { name: "Bold" });
    await expect(bold).toBeInViewport();
    const last = toolbar(page).getByRole("button", { name: "Rotate text" });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    // The tick in the formula bar puts the value in the cell.
    await page.locator('[data-u-comp="formula-bar-actions"] > span').nth(1).tap();
    await expect.poll(() => csv(page)).toBe("typed\r\n");
    await page.locator('[data-u-comp="formula-bar"] canvas').first().tap();
    await page.keyboard.type(" more");
    await page.locator('[data-u-comp="formula-bar-actions"] > span').nth(1).tap();
    await expect.poll(() => csv(page)).toBe("typed more\r\n");
  });

  // A swipe that began on Align opened its list.
  test("a swipe along a phone's toolbar scrolls it and opens nothing, and a tap opens a list", async ({
    page,
  }) => {
    test.skip(!phone(page), "Only a phone's toolbar scrolls");
    await start(page);
    const list = toolbar(page).getByRole("button", { name: /^Number format/ });
    await list.scrollIntoViewIfNeeded();
    const box = await list.boundingBox();
    if (!box) throw new Error("No Number format button");
    const left = () => toolbar(page).evaluate((element) => element.scrollLeft);
    const before = await left();
    const touch = await page.context().newCDPSession(page);
    const y = box.y + box.height / 2;
    const send = (type: "touchStart" | "touchMove" | "touchEnd", x?: number) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: x === undefined ? [] : [{ x, y }],
      });
    const x = box.x + box.width / 2;
    await send("touchStart", x);
    for (let step = 1; step <= 6; step += 1) await send("touchMove", x - step * 20);
    await send("touchEnd");
    await expect.poll(left).toBeGreaterThan(before + 50);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await list.scrollIntoViewIfNeeded();
    await list.tap();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.getByRole("menuitemradio", { name: "Percent" }).tap();
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(list).toHaveAccessibleName("Number format: Percent");
  });
});

test("the header keeps the name box in view and offers the workbook star at every width", async ({
  page,
}, info) => {
  await start(page);
  await saved(page);
  const address = page.locator('[data-u-comp="defined-name"] input');
  await expect(address).toHaveValue("A1");
  await expect(address).toBeInViewport({ ratio: 1 });
  expect(
    await address.evaluate((element) => {
      const r = element.getBoundingClientRect();
      const middle = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return middle === element && element.scrollWidth <= element.clientWidth;
    }),
  ).toBe(true);
  const title = page.locator(".sht-title .suite-editable");
  await expect(title).toHaveText("Untitled spreadsheet");
  expect(await title.evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(true);
  const back = page.getByRole("link", { name: "Back to spreadsheets", exact: true });
  await expect(back).toBeInViewport({ ratio: 1 });
  expect(
    await back.evaluate((el) => {
      const { left, right, top, height } = el.getBoundingClientRect();
      return [left + 2, right - 2].every((x) =>
        el.contains(document.elementFromPoint(x, top + height / 2)),
      );
    }),
  ).toBe(true);
  await accessible(page, info, "header");
  for (const label of ["Star spreadsheet", "Unstar spreadsheet"]) {
    if (phone(page)) {
      await openMenu(page, "File");
      const entry = menuEntry(page, label);
      await expect(entry).toBeVisible();
      await reviewSurface(page, info, "file-star");
      await entry.press("Enter");
    } else {
      const button = page.getByRole("button", { name: label, exact: true });
      await expect(button).toHaveAttribute("aria-pressed", String(label === "Unstar spreadsheet"));
      await button.press("Enter");
    }
    if (label === "Star spreadsheet") {
      await page.reload();
      await waitForEngine(page);
    }
  }
});
