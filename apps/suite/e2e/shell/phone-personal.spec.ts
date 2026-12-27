// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { noSidewaysScroll } from "../fixtures/notes";
import { searchBox, searchFor } from "../header-search";
import { historySettled } from "../history";

test.use({ hasTouch: true, isMobile: true, locale: "en-GB", actionTimeout: 20_000 });
test.beforeEach(({ page }) => seedDemoSession(page));
const action = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("Media keeps the last words of a review through Back, search and Undo", async ({ page }) => {
  await page.goto("/media");
  const shelf = page.getByRole("list", { name: "Media items" });
  const film = shelf.getByRole("link", { name: "Canal Street", exact: true });
  await film.tap();
  const review = page.getByLabel("Review", { exact: true });
  const sentence = "The songs stayed with me all the way home.";
  await review.fill(sentence);
  await page.goBack();
  await expect(film).toBeVisible();
  await expect(page.locator(".media-save-status")).toHaveText("");
  await searchFor(page, "Search Media", "canal street");
  await expect(shelf.getByRole("listitem")).toHaveCount(1);
  await film.tap();
  await expect(review).toHaveValue(sentence);
  await noSidewaysScroll(page, "Media review");
  await action(page, "Delete").tap();
  await expect(page.getByText("Deleted 'Canal Street'", { exact: true })).toBeVisible();
  await expect(film).toHaveCount(0);
  await action(page, "Undo").tap();
  await expect(film).toBeVisible();
  await expect(page.locator(".media-save-status")).toHaveText("");
  await historySettled(page);
  await page.reload();
  await film.tap();
  await expect(review).toHaveValue(sentence);
});

test("Wallet restores an edited passport and keeps its number and notes out of search suggestions", async ({
  page,
}) => {
  await page.goto("/wallet");
  await action(page, "Alice's passport").tap();
  const passport = page.getByRole("dialog", { name: "Alice's passport", exact: true });
  await passport.getByRole("button", { name: "Edit", exact: true }).tap();
  const edit = page.getByRole("dialog", { name: "Edit Alice's passport", exact: true });
  const name = "Passport for Amsterdam";
  const privateNote = "Locker near the stairs";
  await edit.getByLabel("Name for this card").fill(name);
  await edit.getByLabel("Notes", { exact: true }).fill(privateNote);
  await edit.getByRole("button", { name: "Save changes" }).tap();
  const updated = page.getByRole("dialog", { name, exact: true });
  await expect(updated).toContainText(privateNote);
  await expect(updated).not.toContainText("DEMO-P000042");
  await noSidewaysScroll(page, "Updated passport");
  await updated.getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(page.getByText(`Deleted “${name}”`)).toBeVisible();
  await expect(action(page, name)).toHaveCount(0);
  await action(page, "Undo").tap();
  await expect(action(page, name)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Saving changes" })).toHaveCount(0);
  await historySettled(page);
  await page.reload();
  const search = await searchBox(page, "Search your cards");
  await search.fill("amsterdam");
  const results = page.getByRole("group", { name: "Matches in Wallet" });
  const result = results.getByRole("option", { name: /Passport for Amsterdam/ });
  await expect(result).toBeVisible();
  await expect(results).not.toContainText("DEMO-P000042");
  await expect(results).not.toContainText(privateNote);
  await result.tap();
  await expect(updated).toContainText(privateNote);
  await expect(updated).toContainText("•••• 0042");
  await updated.getByRole("button", { name: "Show number" }).tap();
  await expect(updated).toContainText("DEMO-P000042");
});
