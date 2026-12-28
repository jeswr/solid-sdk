// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { expect, type Page } from "@playwright/test";
import { decodeRef } from "../../src/lib/refs";
import { chooseFrom, test, waitForEngine } from "./fixtures";

/**
 * The grid holds what is typed in a cell until Enter or a press on another cell. Leaving the page
 * before that used to lose the value, while the header said "Saved to your pod".
 */
const grid = (page: Page) =>
  page
    .getByTestId("univer-container")
    .locator('canvas[data-u-comp="render-canvas"][id^="univer-sheet-main-canvas"]')
    .first();
const csv = (page: Page) => page.evaluate(() => window.__sheetsEngine?.exportCsv().trim());
const header = (page: Page) => page.locator(".sht-save");

/** A new spreadsheet with `text` typed in A1, and no Enter. */
async function typed(page: Page, text: string) {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const url = page.url();
  await grid(page).click({ position: { x: 80, y: 32 } });
  await page.keyboard.type(text);
  await expect(header(page)).toHaveText("Not saved yet");
  return url;
}
async function reopened(page: Page, url: string) {
  await page.goto(url);
  await waitForEngine(page);
  return expect.poll(() => csv(page));
}

test("a new copy includes the text being typed and leaves the original saved", async ({ page }) => {
  const url = await typed(page, "A few last words");
  await chooseFrom(page, "File", "Make a copy");
  await expect(page).not.toHaveURL(url);
  await waitForEngine(page);
  await expect.poll(() => csv(page)).toBe("A few last words");
  await (await reopened(page, url)).toBe("A few last words");
});

test("keeps a typed value after a link, Back and another app", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/sheets");
  let url = await typed(page, "1234");
  await page.getByRole("link", { name: "Back to spreadsheets" }).click();
  await expect(page).toHaveURL(/\/sheets$/);
  await (await reopened(page, url)).toBe("1234");

  // Back and Forward inside the suite: no press lands outside the grid.
  await page.goto("/sheets");
  await page
    .getByRole("link", { name: /Untitled spreadsheet/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/sheets\/s\//);
  await waitForEngine(page);
  await grid(page).click({ position: { x: 80, y: 32 } });
  await page.keyboard.type("5678");
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Spreadsheets", exact: true })).toBeVisible();
  await page.goForward();
  await waitForEngine(page);
  await expect.poll(() => csv(page)).toBe("5678");

  url = await typed(page, "another app");
  await page.locator('a[href="/home"], a[href="/drive"]').filter({ visible: true }).first().click();
  await expect(page).not.toHaveURL(/\/sheets/);
  await (await reopened(page, url)).toBe("another app");
  expect(errors).toEqual([]);
});

test("asks before a reload while a typed value is not saved, and keeps it", async ({ page }) => {
  await typed(page, "42");
  let asked = 0;
  page.on("dialog", async (dialog) => {
    asked += Number(dialog.type() === "beforeunload");
    await dialog.dismiss();
  });
  await page.evaluate(() => location.reload());
  await expect.poll(() => asked).toBe(1);
  // Staying on the page, the value is in its cell and saved.
  expect(await csv(page)).toBe("42");
  await expect(header(page)).toHaveText("Saved to your pod");
  await page.reload();
  await waitForEngine(page);
  expect(asked).toBe(1);
  await expect.poll(() => csv(page)).toBe("42");
});

test("saves a typed value when the tab is hidden, and when the formula bar was used", async ({
  page,
}) => {
  const url = await typed(page, "hidden");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => csv(page)).toBe("hidden");
  await expect(header(page)).toHaveText("Saved to your pod");
  await page.evaluate(() => Reflect.deleteProperty(document, "visibilityState"));
  // Typed in the formula bar instead of the cell.
  await grid(page).click({ position: { x: 80, y: 60 } });
  await page.locator('[data-u-comp="formula-bar"] canvas').first().click();
  await page.keyboard.type("from the bar");
  await expect(header(page)).toHaveText("Not saved yet");
  await page.getByRole("link", { name: "Back to spreadsheets" }).click();
  await expect(page).toHaveURL(/\/sheets$/);
  await (await reopened(page, url)).toBe("hidden\r\nfrom the bar");
});

test("Escape still cancels, and a half-typed formula stays as it was typed", async ({ page }) => {
  const url = await typed(page, "never mind");
  await page.keyboard.press("Escape");
  await expect(header(page)).toHaveText("Saved to your pod");
  expect(await csv(page)).toBe("");
  await page.keyboard.type("=SUM(");
  await page.getByRole("link", { name: "Back to spreadsheets" }).click();
  await expect(page).toHaveURL(/\/sheets$/);
  await page.goto(url);
  await waitForEngine(page);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const engine = window.__sheetsEngine;
        const sheets = engine?.snapshot().sheets as
          | Record<string, { cellData?: Record<number, Record<number, { f?: string }>> }>
          | undefined;
        return sheets?.[engine?.activeSheet().id ?? ""]?.cellData?.[0]?.[0]?.f;
      }),
    )
    .toBe("=SUM()");
});

// The press used to put the unfinished formula in the cell, and the rest replaced it.
test("a suggested function can be clicked while typing a formula", async ({ page }) => {
  await typed(page, "=SU");
  await page.getByText("SUM", { exact: true }).first().click();
  // The function is in, and the caret inside its bracket, once the help for it shows.
  await expect(page.getByText("SUM(", { exact: false }).last()).toBeVisible();
  await page.keyboard.type("1,2)");
  await page.keyboard.press("Enter");
  await expect.poll(() => csv(page)).toBe("3");
});

test("keeps text still being composed by an input method", async ({ page }) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const url = page.url();
  await grid(page).click({ position: { x: 80, y: 32 } });
  const session = await page.context().newCDPSession(page);
  await session.send("Input.imeSetComposition", {
    text: "にほん",
    selectionStart: 3,
    selectionEnd: 3,
  });
  await expect(header(page)).toHaveText("Not saved yet");
  await page.getByRole("link", { name: "Back to spreadsheets" }).click();
  await expect(page).toHaveURL(/\/sheets$/);
  await (await reopened(page, url)).toBe("にほん");
});

test("keeps a typed value when the person switches account or signs out", async ({ page }) => {
  await page.goto("/sheets");
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("suite.accounts.v1") ?? "{}");
    state.accounts.push({
      id: "test-second-demo",
      kind: "demo",
      name: "Rowan Vale",
      webId: "https://example.org/rowan/profile#me",
      storageUrl: "https://example.org/rowan/",
    });
    localStorage.setItem("suite.accounts.v1", JSON.stringify(state));
  });
  const account = (name: string) =>
    page.getByRole("button", { name: `Account: ${name}`, exact: true }).filter({ visible: true });
  const menu = page.getByRole("dialog", { name: "Account menu", exact: true });
  const url = await typed(page, "mine");
  await account("Alice Wilder").click();
  await menu.getByRole("button", { name: /Rowan Vale/ }).click();
  await expect(account("Rowan Vale")).toBeVisible();
  await account("Rowan Vale").click();
  await menu.getByRole("button", { name: /Alice Wilder/ }).click();
  await expect(account("Alice Wilder")).toBeVisible();
  await (await reopened(page, url)).toBe("mine");

  await grid(page).click({ position: { x: 80, y: 60 } });
  await page.keyboard.type("signing out");
  await account("Alice Wilder").click();
  await expect.poll(() => csv(page)).toBe("mine\r\nsigning out");
  await expect(header(page)).toHaveText("Saved to your pod");
  await menu.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(account("Rowan Vale")).toBeVisible();
});

test("a menu command finds the typed value in its cell", async ({ page }) => {
  await typed(page, "bold me");
  await chooseFrom(page, "Format", "Bold");
  expect(await csv(page)).toBe("bold me");
  await expect(header(page)).toHaveText("Saved to your pod");
});

test("a view-only spreadsheet never says there is something to save", async ({ page }) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const container = decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);
  await page.evaluate((url) => sessionStorage.setItem("sheets-read-only", url), container);
  await page.reload();
  await waitForEngine(page, false);
  await grid(page).click({ position: { x: 80, y: 32 } });
  await page.keyboard.type("blocked");
  await expect(header(page)).toHaveText("View only");
  await page.keyboard.press("Escape");
  let asked = false;
  page.on("dialog", (dialog) => {
    asked = true;
    void dialog.accept();
  });
  await page.reload();
  await waitForEngine(page, false);
  expect(asked).toBe(false);
  expect(await csv(page)).toBe("");
});
