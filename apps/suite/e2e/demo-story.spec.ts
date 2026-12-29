// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

// The demo a visitor sees: the other specs open it without its story.
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page, { story: true });
});
/** Fails on the messages that apps show when they cannot read the pod. */
async function shows(page: Page, path: string, ...texts: string[]) {
  await page.goto(path);
  for (const text of texts)
    await expect(page.getByText(text).filter({ visible: true }).first(), path).toBeVisible({
      timeout: 20_000,
    });
  await expect(page.getByText(/can't reach|couldn't (?:load|open|read)/i), path).toHaveCount(0);
}

test("a message keeps a document, spreadsheet and presentation as Office attachments", async ({
  page,
}) => {
  await page.goto("/mail/compose");
  await page.getByLabel("Subject", { exact: true }).fill("For the planning meeting");
  await page.getByRole("button", { name: "Attach files", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Add files", exact: true });
  const search = picker.getByRole("searchbox", { name: "Search Drive", exact: true });
  for (const extension of ["docx", "xlsx", "pptx"]) {
    await search.fill(`.${extension}`);
    const file = picker
      .getByRole("button", { name: new RegExp(`\\.${extension}\\b`, "i") })
      .first();
    await expect(file).toBeVisible({ timeout: 40_000 });
    await file.click();
    await expect(file).toHaveAttribute("aria-pressed", "true");
  }
  await picker.getByRole("button", { name: "Add 3 items", exact: true }).click();
  await expect(picker).toBeHidden();
  const files = page
    .getByRole("region", { name: "Attachments", exact: true })
    .getByRole("listitem");
  const names = [/\.docx · [\d.]+ K?B/, /\.xlsx · [\d.]+ K?B/, /\.pptx · [\d.]+ K?B/];
  await expect(files).toHaveText(names);
  await page.reload();
  await expect(files).toHaveText(names);
});

test("Drive and Settings both leave the bundled sample files out of the storage used", async ({
  page,
}) => {
  await page.goto("/drive");
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await page
      .getByRole("button", { name: /menu|sidebar/i })
      .first()
      .click();
  const drive = page.locator(".drv-usage");
  await expect(drive.locator("strong")).toHaveText(/^[\d,.]+ kB$/i, { timeout: 30_000 });
  await expect(drive).toContainText("Sample files don't use storage.");
  await drive.getByRole("link", { name: "See all your storage" }).click();
  const region = page.getByRole("region", { name: "Storage usage" });
  await expect(region.getByRole("status")).toHaveText(/^[\d,.]+ [kM]B used/i);
  await expect(
    page.getByText("Sample files don't use storage, so they're left out."),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Largest items" })
      .getByRole("listitem")
      .filter({ hasText: /\.jpg in drive/ }),
  ).toHaveCount(0);
});

test("every app of the demo tells the same story", async ({ page }) => {
  test.setTimeout(180_000);
  await shows(page, "/tasks/today", "Fix the map labels on small screens");
  await shows(page, "/notes", "Packing for Lisbon", "Design review notes");
  await shows(page, "/docs", "Launch plan", "Three days in Ghent");
  await shows(page, "/sheets", "Lisbon costs", "Harbour Map budget");
  await shows(page, "/slides", "Harbour Map", "A greener neighbourhood");
  await shows(page, "/mail", "Bram Kerst");
  await shows(page, "/chat", "Lisbon weekend", "Carol Wilder");
  await shows(page, "/trips", "A long weekend in Lisbon");
  await shows(page, "/places", "The little blue house");
  await shows(page, "/photos/albums", "Ghent trip");
  await shows(page, "/money", "Groceries");
  await shows(page, "/contacts?q=Carol+Wilder", "Carol Wilder");
});
