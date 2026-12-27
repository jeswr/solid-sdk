// AUTHORED-BY Claude Opus 5.6
// Two people with one spreadsheet open, each on their own computer, on a real server. Neither
// reloads: whatever one does has to reach the other's screen by itself, and soon.
import { readFile } from "node:fs/promises";
import { type Locator, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { markKnownGap } from "./known-gaps";
import {
  expect,
  PHONE,
  pageErrors,
  type SignedIn,
  settled,
  sheetCsv,
  sheetMenu,
  signedIn,
} from "./people";

/** How long the other person may wait for something to appear, with a slow machine's margin. */
const SOON = 45_000;

test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeEach(() => markKnownGap(test.info()));
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

let alice: SignedIn;
let bob: SignedIn;
/** The same spreadsheet, open on both computers from the first test to the last. */
let hers: Page;
let his: Page;

const grid = (on: Page) => on.getByRole("region", { name: "Spreadsheet grid", exact: true });
const editable = (on: Page) =>
  expect(grid(on)).toHaveAttribute("data-editable", "true", { timeout: 45_000 });

async function select(on: Page, range: string) {
  const name = on.locator('[data-u-comp="defined-name"] input');
  // A menu that is still closing gives the keyboard back to the grid, and the name is dropped.
  await expect(async () => {
    await name.click();
    await name.fill(range);
    await name.press("Enter");
    await on.waitForTimeout(150);
    expect((await name.inputValue()).split(":")[0]).toBe(range.split(":")[0]);
    await expect(name).not.toBeFocused({ timeout: 500 });
  }).toPass({ timeout: 30_000 });
}
async function type(on: Page, cell: string, text: string) {
  await select(on, cell);
  await on.keyboard.type(text);
  await on.keyboard.press("Enter");
}
/** With the key of the computer the browser says it is on: WebKit names a Mac wherever it runs. */
const undo = async (on: Page) =>
  on.keyboard.press(
    (await on.evaluate(() => /Mac/.test(navigator.appVersion))) ? "Meta+z" : "Control+z",
  );
/** A cell that was emptied leaves a comma behind, which says nothing. */
const said = (csv: string) => csv.replace(/,+(?=\r\n|$)/g, "").trim();
/** What the open sheet holds, without reloading it. */
const shows = (on: Page, csv: string, timeout = SOON) =>
  expect.poll(async () => said(await sheetCsv(on)), { timeout, intervals: [500] }).toBe(said(csv));
async function choose(on: Page, menu: string, ...items: string[]) {
  await sheetMenu(on, menu);
  for (const name of items) {
    const item = on
      .getByRole("menuitem", { name, exact: true })
      .or(on.getByRole("menuitemcheckbox", { name, exact: true }));
    // By key: a mouse that jumps from one menu to the next in no time closes the second.
    if (PHONE) await item.click();
    else await item.press("Enter");
  }
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  const people = await Promise.allSettled([
    signedIn(browser, "Alice").then((person) => {
      alice = person;
    }),
    signedIn(browser, "Bob").then((person) => {
      bob = person;
    }),
  ]);
  for (const person of people) if (person.status === "rejected") throw person.reason;
  hers = await alice.context.newPage();
  await hers.goto("/sheets/new");
  await editable(hers);
  await type(hers, "A1", "Seeds");
  await type(hers, "B1", "4");
  await expect(hers.getByText(/^Saved/).first()).toBeVisible();
  await hers.getByRole("button", { name: "Share", exact: true }).click();
  const dialog: Locator = hers.getByRole("dialog", { name: /^Share / });
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill(bob.person.webId);
  await picker.press("Enter");
  await dialog.getByRole("radio", { name: "Editor", exact: true }).check();
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await expect(
    dialog.getByRole("listitem").filter({ hasText: bob.person.name }).getByRole("combobox"),
  ).toContainText("Editor");
  await dialog.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(dialog.getByText("Link copied", { exact: true })).toBeVisible();
  const link = await hers.evaluate(() => navigator.clipboard.readText());
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  his = await bob.context.newPage();
  await his.goto(link);
  await his.getByRole("button", { name: "Open with your account", exact: true }).click();
  await editable(his);
});
test.afterAll(async () => {
  const closed = await Promise.allSettled([alice?.close(), bob?.close()]);
  for (const result of closed) if (result.status === "rejected") throw result.reason;
});

test("each sees what the other types, and formulas follow", async () => {
  await type(his, "A2", "Compost");
  await type(his, "B2", "6");
  await shows(hers, "Seeds,4\r\nCompost,6");
  await type(hers, "A3", "Total");
  await type(hers, "B3", "=SUM(B1:B2)");
  await shows(his, "Seeds,4\r\nCompost,6\r\nTotal,10");
  await type(his, "B2", "16");
  await shows(hers, "Seeds,4\r\nCompost,16\r\nTotal,20");
});

test("both write in the same cell, and both screens end up the same", async () => {
  await Promise.all([type(hers, "C1", "hers"), type(his, "C1", "his")]);
  await Promise.all([settled(hers), settled(his)]);
  await expect
    .poll(
      async () => {
        const [mine, theirs] = [await sheetCsv(hers), await sheetCsv(his)];
        return mine === theirs && /^Seeds,4,(hers|his)\r\n/.test(mine);
      },
      { timeout: SOON, intervals: [500] },
    )
    .toBe(true);
  await select(hers, "C1");
  await hers.keyboard.press("Delete");
  await shows(his, "Seeds,4\r\nCompost,16\r\nTotal,20");
});

test("a row put in above stays above what the other is typing", async () => {
  await select(his, "A4");
  await his.keyboard.type("Barrow");
  // Her new row lands while his cell is still open.
  await select(hers, "A1");
  await choose(hers, "Insert", "Row above");
  await type(hers, "A1", "Allotment");
  await his.keyboard.press("Enter");
  const all = "Allotment,\r\nSeeds,4\r\nCompost,16\r\nTotal,20\r\nBarrow,";
  await shows(his, all);
  await shows(hers, all);
});

test("undo takes back only what that person did", async () => {
  const before = "Allotment,\r\nSeeds,4\r\nCompost,16\r\nTotal,20\r\nBarrow,";
  await type(hers, "B5", "40");
  await shows(his, `${before}40`);
  await type(his, "B2", "5");
  await shows(hers, "Allotment,\r\nSeeds,5\r\nCompost,16\r\nTotal,21\r\nBarrow,40");
  await select(hers, "D9");
  await undo(hers);
  const after = "Allotment,\r\nSeeds,5\r\nCompost,16\r\nTotal,21\r\nBarrow,";
  await shows(hers, after);
  await shows(his, after);
});

/** What a person's screen would save as an Excel file: how A1 looks, and how wide A is. */
async function firstCell(on: Page) {
  await sheetMenu(on, "File");
  const [download] = await Promise.all([
    on.waitForEvent("download"),
    on.getByRole("menuitem", { name: "Download as Excel (.xlsx)", exact: true }).click(),
  ]);
  const files = unzipSync(await readFile(await download.path()));
  const [sheet, styles] = ["xl/worksheets/sheet1.xml", "xl/styles.xml"].map((name) =>
    strFromU8(files[name] as Uint8Array),
  ) as [string, string];
  const column = sheet.match(/<col [^>]*min="1"[^>]*>/)?.[0] ?? "";
  return {
    bold: /<b\/>|<b [^>]*>/.test(styles.slice(styles.indexOf("<font>") + 1)),
    width: Number(column.match(/width="([\d.]+)"/)?.[1] ?? 0),
  };
}
test("formats and column widths appear for the other person", async () => {
  expect((await firstCell(his)).bold).toBe(false);
  await select(hers, "A1");
  await choose(hers, "Format", "Text", "Bold");
  await expect.poll(async () => (await firstCell(his)).bold, { timeout: SOON }).toBe(true);
  // The edge of column A is where the pointer turns into a resizer.
  const box = await hers.locator('canvas[id^="univer-sheet-main-canvas"]').first().boundingBox();
  const { x, y } = box as { x: number; y: number };
  let edge = 0;
  for (let at = x + 90; at < x + 220 && !edge; at += 2) {
    await hers.mouse.move(at, y + 10);
    const cursor = await hers.evaluate(
      ([left, top]) =>
        getComputedStyle(document.elementFromPoint(left as number, top as number) as Element)
          .cursor,
      [at, y + 10],
    );
    if (/resize/.test(cursor)) edge = at;
  }
  expect(edge, "no edge to drag").toBeGreaterThan(0);
  const before = (await firstCell(his)).width;
  await hers.mouse.move(edge, y + 10);
  await hers.mouse.down();
  await hers.mouse.move(edge + 80, y + 10, { steps: 8 });
  await hers.mouse.up();
  await expect
    .poll(async () => (await firstCell(his)).width, { timeout: SOON })
    .toBeGreaterThan(before + 5);
});

test("a new sheet and a chart appear for the other person", async () => {
  await hers.getByRole("button", { name: "Add sheet", exact: true }).click();
  await expect(his.getByText("Sheet2", { exact: true }).first()).toBeVisible({ timeout: SOON });
  await hers.getByText("Sheet1", { exact: true }).first().click();
  await select(hers, "A2:B4");
  await choose(hers, "Insert", "Chart");
  await hers.getByLabel("Chart title", { exact: true }).fill("Costs");
  await hers
    .getByRole("region", { name: "Charts", exact: true })
    .getByRole("button", { name: "Insert", exact: true })
    .click();
  await expect(his.getByRole("group", { name: "Chart: Costs" })).toBeVisible({ timeout: SOON });
});

test("a comment, its reply and its end reach the other while the spreadsheet stays open", async () => {
  await select(his, "B3");
  await his.keyboard.press("Control+Alt+m");
  await his.getByRole("textbox", { name: "Comment on B3" }).fill("Is this for one bed?");
  await his.getByRole("button", { name: "Send", exact: true }).click();
  await expect(his.getByText("Comment sent.")).toBeVisible();
  const count = hers.getByRole("button", { name: "Comments (1 on this sheet)" });
  await expect(count).toBeVisible({ timeout: SOON });
  await count.click();
  const panel = hers.getByRole("region", { name: "Comments", exact: true });
  await expect(panel).toContainText("Is this for one bed?");
  await panel.getByRole("button", { name: "Reply", exact: true }).click();
  await panel.getByRole("textbox", { name: "Reply text" }).fill("For both");
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  const theirs = his.getByRole("region", { name: "Comments", exact: true });
  await expect(theirs).toContainText("For both", { timeout: SOON });
  await panel.getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(theirs).toContainText("Resolved", { timeout: SOON });
  // They cover the cells on a phone.
  for (const on of [hers, his])
    await on.getByRole("button", { name: "Close comments", exact: true }).click();
});

test("what someone writes without a connection arrives when they are back", async () => {
  await bob.context.setOffline(true);
  await type(his, "A7", "Gravel");
  await type(hers, "A8", "String");
  await bob.context.setOffline(false);
  const all =
    "Allotment,\r\nSeeds,5\r\nCompost,16\r\nTotal,21\r\nBarrow,\r\n,\r\nGravel,\r\nString,";
  await shows(hers, all, 45_000);
  await shows(his, all, 45_000);
  await expect(his.getByText(/^Saved/).first()).toBeVisible();
});
