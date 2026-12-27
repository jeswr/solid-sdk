// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { noSidewaysScroll } from "../fixtures/notes";
import { historySettled } from "../history";
import { waitForEngine } from "../sheets/fixtures";

test.use({ hasTouch: true, isMobile: true, actionTimeout: 20_000 });
test.beforeEach(({ page }) => seedDemoSession(page));
const action = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function putBack(page: Page, name: string) {
  const open = page.getByRole("link", { name: new RegExp(`^${name}`) });
  await expect(open).toBeVisible();
  await action(page, `Actions for ${name}`).tap();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).tap();
  await expect(page.getByText(`Deleted “${name}”`, { exact: true })).toBeVisible();
  await expect(open).toHaveCount(0);
  await expect(page.getByText(`Deleting “${name}”…`, { exact: true })).toHaveCount(0);
  await action(page, "Undo").tap();
  await expect(open).toBeVisible();
  await noSidewaysScroll(page, `Restored ${name}`);
  await historySettled(page);
}

test("Docs finds the restored document by its words, including the last line typed", async ({
  page,
}) => {
  await page.goto("/docs");
  await page
    .getByRole("link", { name: "New document", exact: true })
    .filter({ visible: true })
    .last()
    .tap();
  const name = "Quayside walk";
  const title = page.getByRole("textbox", { name: "Document title", exact: true });
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await title.fill(name);
  await title.press("Enter");
  await expect(body).toBeFocused();
  await page.keyboard.type("Meet at sunrise");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Bring binoculars");
  await expect(body).toContainText("Bring binoculars");
  await noSidewaysScroll(page, "Editing Docs");
  await page.getByRole("link", { name: "Back to documents" }).tap();
  // Back can beat the first save. Reopen the device draft or the finished document,
  // and check the last keystroke even before exercising Delete and Undo.
  await page.getByRole("link", { name: /^(Resume )?Quayside walk$/ }).tap();
  await expect(title).toHaveValue(name);
  await expect(body.locator("p")).toHaveText(["Meet at sunrise", "Bring binoculars"]);
  await expect(page.getByRole("status").filter({ hasText: /^Saved to your pod/ })).toBeVisible();
  await page.getByRole("link", { name: "Back to documents" }).tap();
  await putBack(page, name);
  await page.goto("/search?q=binoculars");
  await page.getByRole("link", { name: /Quayside walk/ }).tap();
  await expect(title).toHaveValue(name);
  await expect(body.locator("p")).toHaveText(["Meet at sunrise", "Bring binoculars"]);
  await noSidewaysScroll(page, "Document from Search");
});

test("Sheets keeps an unfinished cell on leaving and finds it after Undo", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const grid = page
    .getByTestId("univer-container")
    .locator('canvas[data-u-comp="render-canvas"][id^="univer-sheet-main-canvas"]')
    .first();
  await grid.tap({ position: { x: 80, y: 32 } });
  await page.keyboard.type("Peppermint");
  await expect(page.locator(".sht-save")).toHaveText("Not saved yet");
  await noSidewaysScroll(page, "Editing a cell");
  await page.getByRole("link", { name: "Back to spreadsheets" }).tap();
  await action(page, "Actions for Untitled spreadsheet").tap();
  await page.getByRole("menuitem", { name: "Rename", exact: true }).tap();
  const rename = page.getByRole("dialog", { name: "Rename spreadsheet" });
  const name = "Herb sales";
  await rename.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await rename.getByRole("button", { name: "Save", exact: true }).tap();
  await expect(rename).toBeHidden();
  await putBack(page, name);
  await page.goto("/search?q=peppermint");
  await page.getByRole("link", { name: /Herb sales/ }).tap();
  await waitForEngine(page);
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv().trim()))
    .toBe("Peppermint");
  await noSidewaysScroll(page, "Spreadsheet from Search");
});
