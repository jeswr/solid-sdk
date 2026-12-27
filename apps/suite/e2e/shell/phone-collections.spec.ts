// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { noSidewaysScroll } from "../fixtures/notes";
import { searchBox, searchFor } from "../header-search";
import { historySettled } from "../history";

test.use({ hasTouch: true, isMobile: true, actionTimeout: 20_000 });
test.beforeEach(({ page }) => seedDemoSession(page));
const action = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const deleteFromMenu = (page: Page) =>
  page.getByRole("menuitem", { name: "Delete", exact: true }).tap();

test("Forms keeps a private form and its question through search, Delete and Undo", async ({
  page,
}) => {
  await page.goto("/forms");
  await expect(page.getByRole("heading", { name: "Your forms" })).toBeVisible();
  await page.getByRole("button", { name: /^Blank form/ }).tap();
  const name = "Orchard volunteering";
  const title = page.getByLabel("Form title", { exact: true });
  await title.fill(name);
  await page.getByRole("button", { name: /^Edit question 1/ }).tap();
  const question = page.getByLabel("Question", { exact: true });
  await question.fill("Which trees should we plant?");
  await question.press("Escape");
  await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible();
  await page.getByRole("link", { name: "All forms", exact: true }).last().tap();
  const form = page.getByRole("heading", { name, exact: true });
  await expect(form).toBeVisible();
  await action(page, `More for ${name}`).tap();
  await deleteFromMenu(page);
  await expect(form).toBeHidden();
  await action(page, "Undo").tap();
  await expect(form).toBeVisible();
  await expect(page.getByRole("listitem").filter({ has: form })).toContainText("Not open yet");
  await historySettled(page);
  await page.reload();
  await expect(form).toBeVisible();
  const search = await searchBox(page, "Search");
  await search.fill("Orchard volunteering");
  await page.getByRole("option", { name: /Orchard volunteering/ }).tap();
  await expect(title).toHaveValue(name);
  await expect(action(page, "Edit question 1: Which trees should we plant?")).toBeVisible();
  await noSidewaysScroll(page, "Form editor");
});

test("Events finds a draft, edits it with the keyboard up and restores it without publishing", async ({
  page,
}) => {
  await page.goto("/events");
  const drafts = page
    .getByRole("navigation", { name: "Event lists" })
    .getByRole("link", { name: /^Drafts/ })
    .filter({ visible: true });
  await drafts.tap();
  await page.getByRole("article", { name: "Seed swap" }).getByRole("link").tap();
  await expect(page.getByRole("heading", { name: "2 people invited" })).toBeVisible();
  await action(page, "Edit").tap();
  const dialog = page.getByRole("dialog", { name: "Edit event" });
  const name = "Seed swap in the old hall";
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing viewport");
  const title = dialog.getByLabel("Name", { exact: true });
  await title.focus();
  await page.setViewportSize({ ...viewport, height: 400 });
  await title.fill(name);
  const save = dialog.getByRole("button", { name: "Save draft", exact: true });
  await expect(save).toBeInViewport();
  await save.tap();
  await expect(dialog).toBeHidden();
  await page.setViewportSize(viewport);
  await historySettled(page);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await action(page, "More actions").tap();
  await deleteFromMenu(page);
  const event = page.getByRole("article", { name, exact: true });
  await expect(page.getByText(`Deleted '${name}'`, { exact: true })).toBeVisible();
  await expect(event).toHaveCount(0);
  await action(page, "Undo").tap();
  await expect(event).toBeVisible();
  await expect(page.getByText("Saving…", { exact: true })).toHaveCount(0);
  await historySettled(page);
  await page.reload();
  await expect(page).toHaveURL(/show=drafts/);
  await event.getByRole("link").tap();
  await expect(page.getByRole("heading", { name: "2 people invited" })).toBeVisible();
  await noSidewaysScroll(page, "Restored event draft");
});

test("Recipes finds a dish by the cook's new note and restores it with Undo", async ({ page }) => {
  await page.goto("/recipes");
  const recipe = page.getByRole("link", { name: "Red lentil dal", exact: true });
  await recipe.tap();
  await action(page, "Edit").tap();
  const form = page.getByRole("dialog", { name: "Edit recipe" });
  const note = "Use spring onions from the allotment";
  await form.getByLabel("Notes", { exact: true }).fill(note);
  await form.getByRole("button", { name: "Save recipe" }).tap();
  await expect(form).toBeHidden();
  await expect(page.getByText("Saving", { exact: true })).toHaveCount(0);
  await historySettled(page);
  await page.getByRole("link", { name: "All recipes", exact: true }).tap();
  await searchFor(page, "Search recipes", "allotment");
  await expect(page.getByRole("status").filter({ hasText: "1 recipe" })).toBeVisible();
  await recipe.tap();
  await expect(page.getByText(note, { exact: true })).toBeVisible();
  await action(page, "More actions").tap();
  await deleteFromMenu(page);
  await expect(page.getByText("Deleted 'Red lentil dal'")).toBeVisible();
  await expect(recipe).toHaveCount(0);
  await action(page, "Undo").tap();
  await expect(recipe).toBeVisible();
  await expect(page.getByText("Saving", { exact: true })).toHaveCount(0);
  await historySettled(page);
  await page.reload();
  await recipe.tap();
  await expect(page.getByText(note, { exact: true })).toBeVisible();
  await noSidewaysScroll(page, "Restored recipe");
});
