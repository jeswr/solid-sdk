// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

// The demo a visitor sees: the other specs open it without its story.
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});
/** Fails on the messages that apps show when they cannot read the pod. */
async function shows(page: Page, path: string, ...texts: string[]) {
  await page.goto(path);
  const main = page.getByRole("main");
  for (const text of texts)
    await expect(main.getByText(text).filter({ visible: true }).first(), path).toBeVisible({
      timeout: 20_000,
    });
  await expect(main.getByText(/can't reach|couldn't (?:load|open|read)/i), path).toHaveCount(0);
}

test("every app of the demo tells the same story", async ({ page }) => {
  test.setTimeout(180_000);
  await shows(page, "/tasks", "Fix the map labels on small screens");
  await shows(page, "/notes", "Packing for Lisbon", "Design review notes");
  await shows(page, "/docs", "Launch plan", "Three days in Ghent");
  await shows(page, "/sheets", "Lisbon costs", "Harbour Map budget");
  await shows(page, "/slides", "Harbour Map", "A greener neighbourhood");
  await shows(page, "/mail", "Bram Kerst");
  await shows(page, "/chat", "Lisbon weekend", "Carol Wilder");
  await shows(page, "/trips", "A long weekend in Lisbon", "Ghent by train");
  await shows(page, "/places", "Little Lantern garden");
  await shows(page, "/photos/albums", "Ghent trip");
  await shows(page, "/money", "Groceries");
  await shows(page, "/contacts?q=Carol+Wilder", "Carol Wilder");
});
