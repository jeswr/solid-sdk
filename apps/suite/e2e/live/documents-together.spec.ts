// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// Two accounts in one document, spreadsheet, presentation or form at the same time, on the live
// server: what one saves reaches the other's open page, nobody's words are lost when the connection
// drops or the tab is closed, and someone whose access is taken away is told and keeps their words.

import { type Browser, type Locator, type Page, test } from "@playwright/test";
import { reviewReader } from "../sheets/review-reader";
import { markKnownGap } from "./known-gaps";
import {
  expect,
  newContext,
  pageErrors,
  type SignedIn,
  setConnected,
  settled,
  sheetCsv,
  sheetMenu,
  signedIn,
} from "./people";

const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/eL9GtQAAAABJRU5ErkJggg==",
  "base64",
);

/** Each test makes its own item, so they need no order and one that fails leaves the others. */
test.describe.configure({ mode: "parallel" });
test.beforeEach(() => {
  // Two people, and every change waited for on both screens.
  test.slow();
  markKnownGap(test.info());
});
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

let alice: SignedIn;
let bob: SignedIn;
test.beforeAll(async ({ browser }) => {
  [alice, bob] = await Promise.all([signedIn(browser, "Alice"), signedIn(browser, "Bob")]);
});
test.afterAll(async () => {
  await alice?.context.close();
  await bob?.context.close();
});
test.afterEach(async () => {
  await bob.context.setOffline(false);
  for (const { context } of [alice, bob]) for (const page of context.pages()) await page.close();
});

/**
 * Without the page being loaded again. This server is looked at every 3 seconds, and test/watch-live
 * keeps it so; the rest is room for a busy machine.
 */
const SOON = { timeout: 25_000 };

/**
 * Puts the caret first or last in a field. The editor puts its own caret back a moment after it gets
 * the focus, quicker than a person can press a key and slower than a test does, so look before typing.
 */
async function caret(field: Locator, at: "Home" | "End") {
  await field.click();
  await expect(async () => {
    await field.press(`ControlOrMeta+${at}`);
    await field.page().waitForTimeout(100);
    const between = await field.evaluate((element, start) => {
      const { focusNode, focusOffset } = getSelection() as Selection;
      const range = document.createRange();
      range.selectNodeContents(element);
      if (start) range.setEnd(focusNode as Node, focusOffset);
      else range.setStart(focusNode as Node, focusOffset);
      return range.toString();
    }, at === "Home");
    expect(between).toBe("");
  }).toPass(SOON);
}

async function openShare(page: Page) {
  await page.getByRole("button", { name: "Share", exact: true }).click();
  return page.getByRole("dialog", { name: /^Share / });
}
const bobsRow = (dialog: Locator) =>
  dialog.getByRole("listitem").filter({ hasText: bob.person.name });
/** Shares what is open with Bob, who may edit it, and gives the link to it. */
async function shareWithBob(page: Page): Promise<string> {
  const dialog = await openShare(page);
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill(bob.person.webId);
  await picker.press("Enter");
  await dialog.getByRole("radio", { name: "Editor", exact: true }).check();
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await expect(bobsRow(dialog).getByRole("combobox")).toContainText("Editor");
  await dialog.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(dialog.getByText("Link copied", { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  return link;
}
async function makeViewer(page: Page) {
  const dialog = await openShare(page);
  await bobsRow(dialog).getByRole("combobox").click();
  await page.getByRole("option", { name: "Viewer", exact: true }).click();
  await expect(bobsRow(dialog).getByRole("combobox")).toContainText("Viewer");
  await settled(page);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
}
async function openShared(link: string): Promise<Page> {
  const page = await bob.context.newPage();
  await page.goto(link);
  await page.getByRole("button", { name: "Open with your account", exact: true }).click();
  return page;
}

test.describe("in one document", () => {
  const body = (page: Page) => page.getByRole("textbox", { name: "Document body" });
  const text = (page: Page) => body(page).innerText();
  async function together(title: string, words: string) {
    const page = await alice.context.newPage();
    await page.goto("/docs/new");
    await page.getByRole("textbox", { name: "Document title", exact: true }).fill(title);
    await body(page).fill(words);
    await expect(page.getByText(/^Saved/).first()).toBeVisible({ timeout: 45_000 });
    const link = await shareWithBob(page);
    const theirs = await openShared(link);
    await expect(body(theirs)).toContainText(words);
    return { page, theirs, link };
  }

  // On this server a change took up to 30 seconds, and a comment showed only once the list was opened.
  test("two people type in the same paragraph and see each other's words and comments", async () => {
    const { page, theirs } = await together("Rota", "Water the beds.");
    await caret(body(page), "Home");
    await caret(body(theirs), "End");
    await Promise.all([
      page.keyboard.type("On Monday before ten: ", { delay: 40 }),
      theirs.keyboard.type(" Then lock the gate.", { delay: 40 }),
    ]);
    const all = "On Monday before ten: Water the beds. Then lock the gate.";
    await expect(body(page)).toHaveText(all, SOON);
    await expect(body(theirs)).toHaveText(all, SOON);
    await caret(body(theirs), "Home");
    await theirs.keyboard.press("Shift+End");
    await theirs.keyboard.press("ControlOrMeta+Alt+m");
    await theirs.keyboard.type("Which gate?");
    await theirs
      .getByRole("button", { name: /^(Comment|Add comment|Post)$/ })
      .last()
      .click();
    await expect(page.getByRole("button", { name: "Comments, 1 open" })).toBeVisible(SOON);
    // What the server holds, read afresh.
    await Promise.all([settled(page), settled(theirs)]);
    await page.reload();
    await expect(body(page)).toHaveText(all);
  });

  test("words written offline, and in a tab that was closed, arrive beside the other's", async () => {
    const { page, theirs, link } = await together("Minutes", "Start.");
    await bob.context.setOffline(true);
    await caret(body(theirs), "End");
    await theirs.keyboard.type(" OFFLINE");
    await expect(theirs.getByText(/^Offline/).first()).toBeVisible();
    await caret(body(page), "Home");
    await page.keyboard.type("MEANWHILE ");
    await settled(page);
    await bob.context.setOffline(false);
    await expect(body(theirs)).toHaveText("MEANWHILE Start. OFFLINE", SOON);
    await expect(body(page)).toHaveText("MEANWHILE Start. OFFLINE", SOON);
    await setConnected(theirs, false);
    await caret(body(theirs), "End");
    await theirs.keyboard.type(" CLOSED");
    await expect(theirs.getByText(/^Offline/).first()).toBeVisible();
    // The words are on the device a moment after they are typed.
    await theirs.waitForTimeout(500);
    await theirs.close();
    await bob.context.setOffline(false);
    const again = await openShared(link);
    await expect(body(again)).toHaveText("MEANWHILE Start. OFFLINE CLOSED", SOON);
    await expect(body(page)).toHaveText("MEANWHILE Start. OFFLINE CLOSED", SOON);
  });

  test("a picture and a page header put in by one arrive for the other", async () => {
    const { page, theirs } = await together("Harbour walk", "Meet at the quay.");
    await caret(body(page), "End");
    await page.getByLabel("Upload image", { exact: true }).setInputFiles({
      name: "quay.png",
      mimeType: "image/png",
      buffer: PICTURE,
    });
    const picture = (of: Page) => body(of).locator('img[data-docs-image-state="loaded"]');
    await expect(picture(page)).toBeVisible();
    await page.keyboard.type("Bring a coat.");
    const setup = async (of: Page) => {
      await of.getByRole("menuitem", { name: "File", exact: true }).click();
      await of.getByRole("menuitem", { name: "Page setup…", exact: true }).click();
      return of.getByRole("dialog", { name: "Page setup", exact: true });
    };
    const dialog = await setup(page);
    await dialog.getByLabel("Header", { exact: true }).fill("Walking club");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    // Bytes the server gave out, not the ones on the first person's device.
    await expect(picture(theirs)).toBeVisible(SOON);
    await expect(body(theirs)).toContainText("Bring a coat.", SOON);
    await expect(async () => {
      const shown = await setup(theirs);
      const header = await shown.getByLabel("Header", { exact: true }).inputValue();
      await theirs.keyboard.press("Escape");
      expect(header).toBe("Walking club");
    }).toPass(SOON);
    await Promise.all([settled(page), settled(theirs)]);
    await page.reload();
    await expect(picture(page)).toBeVisible();
    await expect(body(page)).toContainText("Meet at the quay.");
  });

  // A reader saw the document as it was when opened.
  test("someone who may only read follows what is written, and is told", async () => {
    const { page, theirs } = await together("Notice", "Closed today.");
    await makeViewer(page);
    await expect(theirs.getByText(/view only/i).first()).toBeVisible({ timeout: 45_000 });
    await expect(body(theirs)).toHaveAttribute("contenteditable", "false");
    await caret(body(page), "End");
    await page.keyboard.type(" Open tomorrow.");
    await expect.poll(() => text(theirs), SOON).toContain("Closed today. Open tomorrow.");
  });
});

test.describe("in one spreadsheet", () => {
  const grid = (page: Page) => page.getByRole("region", { name: "Spreadsheet grid", exact: true });
  const editable = (page: Page) =>
    expect(grid(page)).toHaveAttribute("data-editable", "true", { timeout: 45_000 });
  const cells = async (page: Page) => (await sheetCsv(page)).split("\r\n");
  const tab = (page: Page, name: string) => grid(page).getByRole("tab", { name, exact: true });
  /** Cells are drawn on a canvas, so a row is a distance from the top. */
  const type = async (page: Page, row: number, words: string) => {
    await page
      .locator('canvas[id^="univer-sheet-main-canvas"]')
      .click({ position: { x: 80, y: 32 + (row - 1) * 24 } });
    await page.keyboard.type(words);
    await page.keyboard.press("Enter");
  };

  test("two people see each other's cells, offline ones too, until one may only view", async () => {
    const page = await alice.context.newPage();
    await page.goto("/sheets/new");
    await editable(page);
    await type(page, 1, "Compost");
    await expect(page.getByText(/^Saved/).first()).toBeVisible();
    const theirs = await openShared(await shareWithBob(page));
    await editable(theirs);
    await Promise.all([type(page, 2, "Netting"), type(theirs, 3, "Twine")]);
    for (const on of [page, theirs])
      await expect.poll(() => cells(on), SOON).toEqual(["Compost", "Netting", "Twine"]);
    await test.step("the same cell ends the same for both", async () => {
      await Promise.all([type(page, 4, "Canes"), type(theirs, 4, "Poles")]);
      await Promise.all([settled(page), settled(theirs)]);
      await expect
        .poll(async () => (await cells(page)).join() === (await cells(theirs)).join(), SOON)
        .toBe(true);
      expect(["Canes", "Poles"]).toContain((await cells(page))[3]);
    });
    await test.step("cells filled in offline arrive", async () => {
      await bob.context.setOffline(true);
      await type(theirs, 5, "Offline");
      await type(page, 6, "Meanwhile");
      await settled(page);
      await bob.context.setOffline(false);
      for (const on of [page, theirs])
        await expect
          .poll(async () => (await cells(on)).slice(4), { timeout: 30_000 })
          .toEqual(["Offline", "Meanwhile"]);
    });
    await test.step("without the right to edit, words are kept, and changes go on showing", async () => {
      await settled(theirs);
      await makeViewer(page);
      await type(theirs, 8, "Too late");
      await expect(theirs.getByText(/^You can't edit this spreadsheet any more/)).toBeVisible();
      await expect(theirs.getByRole("button", { name: "Keep my changes as a copy" })).toBeVisible();
      await expect(grid(theirs)).toHaveAttribute("data-editable", "false");
      await type(page, 7, "For readers");
      await expect.poll(() => cells(theirs), SOON).toContain("For readers");
      expect(await cells(page)).not.toContain("Too late");
      expect(await cells(theirs)).not.toContain("Too late");
      await reviewReader(theirs, "reading");
      const versions = theirs.getByRole("button", { name: "View unsaved versions" });
      if (process.env.SHEETS_REVIEW_DIR && (await versions.isVisible())) {
        await versions.click();
        await expect(theirs.getByRole("dialog", { name: "Unsaved versions" })).toBeVisible();
        await reviewReader(theirs, "versions");
        await theirs.keyboard.press("Escape");
      }
    });
    await test.step("the reader follows a new sheet by its identity through a rename", async () => {
      await type(page, 3, "Cord");
      await type(page, 8, "Delivered");
      await expect.poll(async () => (await cells(theirs))[7], SOON).toBe("Delivered");
      await page.locator('[data-u-comp="sheet-bar-append-button"]').first().click();
      await expect(tab(theirs, "Sheet2")).toBeVisible(SOON);
      await tab(theirs, "Sheet2").click();
      await type(page, 1, "12");
      await type(page, 2, "18");
      await expect.poll(() => cells(theirs), SOON).toEqual(["12", "18"]);
      await tab(page, "Sheet2").dblclick();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("Harvest");
      await page.keyboard.press("Enter");
      await expect(tab(theirs, "Harvest")).toBeVisible(SOON);
      await expect(tab(theirs, "Sheet2")).toHaveCount(0);
      expect(await cells(theirs)).toEqual(["12", "18"]);
    });
    await test.step("the reader sees the chart and its new title while the sheet stays open", async () => {
      await page.locator('canvas[id^="univer-sheet-main-canvas"]').click({
        position: { x: 80, y: 32 },
      });
      await sheetMenu(page, "Insert");
      await page.getByRole("menuitem", { name: "Chart", exact: true }).click();
      const panel = page.getByRole("region", { name: "Charts", exact: true });
      const title = panel.getByLabel("Chart title", { exact: true });
      await title.fill("Weekly totals");
      await panel.getByRole("button", { name: "Insert", exact: true }).click();
      const first = theirs.getByRole("img", { name: /^Weekly totals/ });
      await expect(first).toBeVisible(SOON);
      await sheetMenu(page, "View");
      await page.getByRole("menuitem", { name: "Show charts", exact: true }).click();
      await panel.getByRole("button", { name: "Edit chart", exact: true }).click();
      await title.fill("Latest harvest");
      await panel.getByLabel("Chart type").selectOption("line");
      await panel.getByRole("button", { name: "Apply", exact: true }).click();
      await expect(theirs.getByRole("img", { name: /^Latest harvest/ })).toBeVisible(SOON);
      await expect(first).toHaveCount(0);
      await expect(grid(theirs)).toHaveAttribute("data-editable", "false");
      await reviewReader(theirs, "chart");
      await panel.getByRole("button", { name: "Close charts" }).click();
    });
    await test.step("deleting the active sheet takes the reader to a remaining sheet", async () => {
      await tab(page, "Harvest").click({ button: "right" });
      await page.getByText("Delete", { exact: true }).click();
      await page.getByRole("button", { name: "OK", exact: true }).click();
      await expect(tab(theirs, "Harvest")).toHaveCount(0, SOON);
      await expect(theirs.getByRole("img", { name: /^Latest harvest/ })).toHaveCount(0);
      await expect.poll(async () => (await cells(theirs))[2], SOON).toBe("Cord");
      await theirs.keyboard.press("ControlOrMeta+z");
      await theirs.keyboard.press("ControlOrMeta+Shift+z");
      await expect(tab(theirs, "Harvest")).toHaveCount(0);
      expect(await cells(theirs)).toEqual(await cells(page));
    });
    await test.step("restored access keeps the refused words private and allows a fresh edit", async () => {
      const dialog = await openShare(page);
      await bobsRow(dialog).getByRole("combobox").click();
      await page.getByRole("option", { name: "Editor", exact: true }).click();
      await expect(bobsRow(dialog).getByRole("combobox")).toContainText("Editor");
      await dialog.getByRole("button", { name: "Done", exact: true }).click();
      await theirs.getByRole("button", { name: "Check access" }).click();
      await expect(theirs.getByRole("button", { name: "Keep a copy and edit here" })).toBeVisible();
      await expect(grid(theirs)).toHaveAttribute("data-editable", "false");
      await expect(theirs.getByRole("button", { name: "Keep a copy and edit here" })).toBeEnabled();
      await expect(theirs.getByText("Opening this spreadsheet…")).toHaveCount(0);
      await reviewReader(theirs, "editing-again");
      const original = theirs.url();
      await theirs.getByRole("button", { name: "Keep my changes as a copy" }).click();
      await expect(theirs).not.toHaveURL(original);
      await editable(theirs);
      await expect(tab(theirs, "On this device")).toBeVisible();
      expect(await cells(theirs)).toEqual(["Sheet,Cell,On this device", "Sheet1,A8,Too late"]);
      await reviewReader(theirs, "copy");
      await theirs.goto(original);
      await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
      await editable(theirs);
      expect(await cells(theirs)).toEqual(await cells(page));
      await type(theirs, 1, "Fresh compost");
      await expect.poll(async () => (await cells(page))[0], SOON).toBe("Fresh compost");
      expect(await cells(page)).not.toContain("Too late");
    });
  });

  test("a cell in progress stays private through renewed consent and editing resumes in place", async () => {
    const page = await alice.context.newPage();
    await page.goto("/sheets/new");
    await editable(page);
    await page.getByRole("button", { name: /^Spreadsheet title:/ }).click();
    const title = page.getByRole("textbox", { name: "Spreadsheet title" });
    await title.fill("Seed trays");
    await title.press("Enter");
    await type(page, 1, "Lettuce");
    await expect(page.getByText(/^Saved/).first()).toBeVisible();
    const theirs = await openShared(await shareWithBob(page));
    const original = theirs.url();
    await editable(theirs);
    await makeViewer(page);
    await theirs
      .locator('canvas[id^="univer-sheet-main-canvas"]')
      .click({ position: { x: 80, y: 56 } });
    await theirs.keyboard.type("Still typing");
    await expect(theirs.locator(".sht-save")).toHaveText("Not saved yet");
    await page.locator('[data-u-comp="sheet-bar-append-button"]').first().click();
    await expect(tab(theirs, "Sheet2")).toBeVisible(SOON);
    await expect(grid(theirs)).toHaveAttribute("data-editable", "false");
    await expect(theirs.getByText(/unsent cell values/)).toBeVisible();
    expect(await cells(theirs)).toEqual(["Lettuce"]);
    await test.step("an unsuccessful check keeps the copy and asks again before using the account", async () => {
      const sharing = await openShare(page);
      await bobsRow(sharing).getByRole("combobox").click();
      await page.getByRole("option", { name: /^Remove/ }).click();
      await expect(bobsRow(sharing)).toHaveCount(0);
      await sharing.getByRole("button", { name: "Done", exact: true }).click();
      await theirs.getByRole("button", { name: /^(Check access|Reload)$/ }).click();
      await expect(theirs.getByText(/Open with your account to reload/)).toBeVisible();
      await expect(theirs.getByRole("button", { name: "Keep my changes as a copy" })).toBeEnabled();
      await reviewReader(theirs, "consent");
      await shareWithBob(page);
      await theirs.getByRole("button", { name: "Open with your account" }).press("Enter");
      const consent = theirs.getByRole("dialog", { name: "Open with your account" });
      await expect(consent).toBeVisible();
      await reviewReader(theirs, "consent-dialog");
      await consent.getByRole("button", { name: "Open with your account" }).click();
      await expect(consent).toHaveCount(0);
    });
    await theirs.getByRole("button", { name: "Keep a copy and edit here" }).click();
    await editable(theirs);
    await expect(theirs).toHaveURL(original);
    expect(await cells(theirs)).toEqual(["Lettuce"]);
    await reviewReader(theirs, "resumed");
    await tab(page, "Sheet1").click();
    await type(theirs, 2, "New seeds");
    await expect.poll(() => cells(page), SOON).toEqual(["Lettuce", "New seeds"]);
    await settled(theirs);
    await theirs.goto("/sheets");
    await theirs.getByRole("link", { name: /^Seed trays \(my copy\)/ }).click();
    await editable(theirs);
    await expect(tab(theirs, "On this device")).toBeVisible();
    expect(await cells(theirs)).toEqual(["Sheet,Cell,On this device", "Sheet1,A2,Still typing"]);
    await expect(tab(theirs, "Sheet2")).toBeVisible();
  });
});

test.describe("in one presentation", () => {
  const title = (page: Page) => page.getByRole("textbox", { name: "Slide title", exact: true });
  const words = (page: Page) => page.getByRole("textbox", { name: "Slide text", exact: true });
  const slide = (page: Page, number: number) =>
    page
      .getByRole("navigation", { name: "Slides" })
      .getByRole("button")
      .nth(number - 1);

  // Nobody saw the other's changes, and the second to save had to give up one of the two versions.
  test("two people write on one slide, and one of them offline, without being asked to choose", async () => {
    const page = await alice.context.newPage();
    await page.goto("/slides");
    await page.getByRole("button", { name: "Blank", exact: true }).click();
    await title(page).click();
    await page.keyboard.type("Seed swap");
    await page.getByRole("button", { name: "New slide", exact: true }).click();
    await page.keyboard.type("Where");
    await page.keyboard.press("Enter");
    await page.keyboard.type("By the gate");
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/slides\?deck=/);
    await settled(page);
    const theirs = await openShared(await shareWithBob(page));
    await slide(theirs, 2).click();
    await caret(words(page), "Home");
    await caret(words(theirs), "End");
    await Promise.all([
      page.keyboard.type("Saturday at ten. ", { delay: 40 }),
      theirs.keyboard.type(", under the oak", { delay: 40 }),
    ]);
    for (const on of [page, theirs])
      await expect(words(on)).toHaveText("Saturday at ten. By the gate, under the oak", SOON);
    await bob.context.setOffline(true);
    await theirs.keyboard.type(" OFFLINE");
    await expect(theirs.getByText(/^Offline/).first()).toBeVisible();
    await slide(page, 1).click();
    await title(page).press("End");
    await page.keyboard.type(" 2027");
    await settled(page);
    await bob.context.setOffline(false);
    await expect(slide(theirs, 1)).toContainText("Seed swap 2027", SOON);
    await expect(slide(page, 2)).toContainText("under the oak OFFLINE", SOON);
    await expect(theirs.getByRole("dialog")).toHaveCount(0);
    await Promise.all([settled(page), settled(theirs)]);
    await page.reload();
    await expect(slide(page, 1)).toContainText("Seed swap 2027");
    await expect(slide(page, 2)).toContainText("under the oak OFFLINE");
  });
});

test.describe("with one form", () => {
  const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
  async function answer(browser: Browser, link: string, words: string) {
    const context = await newContext(browser);
    const page = await context.newPage();
    await page.goto(link);
    await page.getByRole("textbox", { name: "What will you bring?" }).fill(words);
    await button(page, "Send answers").click();
    await expect(page.getByRole("heading", { name: "Your answers were sent" })).toBeVisible();
    await context.close();
  }

  test("answers sent at the same moment all appear while the owner is reading", async ({
    browser,
  }) => {
    const page = await alice.context.newPage();
    await page.goto("/forms");
    await page.getByRole("button", { name: /^Blank form/ }).click();
    await page.getByLabel("Form title", { exact: true }).fill("Shared lunch");
    await page.getByRole("button", { name: /^Edit question 1/ }).click();
    await page.getByLabel("Question", { exact: true }).fill("What will you bring?");
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await settled(page);
    await button(page, "Share").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: /^Anyone with the link/ }).click();
    await button(page, "Open for answers").click();
    const link = await dialog.getByLabel("Link to send people", { exact: true }).inputValue();
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: /^Answers/ }).click();
    const dishes = ["Soup", "Bread", "Plums", "Cheese"];
    await Promise.all(dishes.map((dish) => answer(browser, link, dish)));
    await expect(page.getByRole("heading", { name: "4 answers", exact: true })).toBeVisible(SOON);
    for (const dish of dishes) await expect(page.getByText(dish).first()).toBeVisible();
  });
});
