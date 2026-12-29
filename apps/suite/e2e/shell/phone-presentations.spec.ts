// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { noSidewaysScroll } from "../fixtures/notes";
import { searchFor } from "../header-search";
import { historySettled } from "../history";

test.use({ hasTouch: true, isMobile: true, actionTimeout: 20_000 });
test.beforeEach(({ page }) => seedDemoSession(page));
const action = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function deleteAndUndo(page: Page, menu: string, name: string) {
  const options = action(page, `${menu} for ${name}`);
  await options.tap();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).tap();
  await expect(page.getByText(`Deleted “${name}”`, { exact: true })).toBeVisible();
  await expect(options).toHaveCount(0);
  await action(page, "Undo").tap();
  await expect(options).toBeVisible();
  await historySettled(page);
}

test("Slides brings back the edited slide and its presentation after Undo", async ({ page }) => {
  const name = "Hawthorn planting";
  await page.goto("/slides");
  await action(page, "Project update").tap();
  const title = page.getByRole("textbox", { name: "Slide title", exact: true });
  await title.fill("Along the path");
  await page.getByLabel("Presentation name", { exact: true }).fill(name);
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await noSidewaysScroll(page, "Slide editor");
  await page.goBack();
  await deleteAndUndo(page, "Options", name);
  await page.goto("/search?q=hawthorn");
  await page.getByRole("link", { name: /Hawthorn planting/ }).tap();
  await expect(page.getByLabel("Presentation name", { exact: true })).toHaveValue(name);
  await expect(title).toHaveValue("Along the path");
  await noSidewaysScroll(page, "Presentation from Search");
});

test("Whiteboard finds a new sticky note after the board is deleted and restored", async ({
  page,
}) => {
  const name = "Garden beds";
  await page.goto("/whiteboard");
  const board = action(page, `Open ${name}`);
  await board.tap();
  const canvas = page.getByRole("application", { name: "Whiteboard canvas" });
  await canvas.focus();
  await page.keyboard.press("n");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Plant calendula");
  await page.keyboard.press("Escape");
  const sticky = page.getByRole("button", { name: /sticky note “Plant calendula”/ });
  await expect(sticky).toHaveCount(1);
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  await noSidewaysScroll(page, "Whiteboard canvas");
  await action(page, "All boards").tap();
  await deleteAndUndo(page, "Actions", name);
  await page.reload();
  await searchFor(page, "Search boards", "calendula");
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(board).toBeVisible();
  await noSidewaysScroll(page, "Whiteboard results");
  await board.tap();
  await expect(canvas).toBeVisible();
  await expect(sticky).toHaveCount(1);
});
