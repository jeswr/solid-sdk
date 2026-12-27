// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { noSidewaysScroll } from "../fixtures/notes";
import { searchFor } from "../header-search";
import { historySettled } from "../history";

test.use({ hasTouch: true, isMobile: true, actionTimeout: 20_000 });
test.beforeEach(({ page }) => seedDemoSession(page));
const action = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("Drive finds the words of a file after editing, deleting and restoring it", async ({
  page,
}) => {
  await page.goto("/drive/my");
  const name = "Ferry timetable.txt";
  await page.getByTestId("drive-upload-input").setInputFiles({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from("First departure at nine"),
  });
  const row = page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
  await expect(row).toBeVisible();
  const preview = page.getByRole("dialog", { name, exact: true });
  await row.press("Enter");
  await preview.getByRole("button", { name: "Edit", exact: true }).tap();
  const editor = preview.getByRole("textbox", { name: `Edit ${name}`, exact: true });
  await expect(editor).toBeFocused();
  const words = "First departure at nine\nLast trip at twilight";
  await editor.fill(words);
  await preview.getByRole("button", { name: "Save", exact: true }).tap();
  await expect(preview.locator(".drv-preview-text")).toHaveText(words);
  await preview.getByRole("button", { name: "Close", exact: true }).tap();
  await expect(preview).toBeHidden();
  await action(page, `More actions for ${name}`).tap();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).tap();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: `Deleted '${name}'` });
  await expect(row).toHaveCount(0);
  await toast.getByRole("button", { name: "Undo", exact: true }).tap();
  await expect(row).toBeVisible();
  await historySettled(page);
  await page.reload();
  await searchFor(page, "Search in Drive", "twilight");
  await expect(row).toBeVisible();
  await noSidewaysScroll(page, "Drive search");
  await row.press("Enter");
  await expect(preview.locator(".drv-preview-text")).toHaveText(words);
});

test("Photos keeps a new caption and keyword when Undo brings back the photo", async ({ page }) => {
  await page.goto("/photos");
  const open = page.getByRole("link", { name: /^Open Early walk/ });
  await open.tap();
  const viewer = page.getByRole("dialog", { name: "Early walk", exact: true });
  await viewer.getByRole("button", { name: "Show information", exact: true }).tap();
  const caption = viewer.getByLabel("Caption");
  const words = "Through the dunes at dawn";
  await caption.fill(words);
  const keyword = viewer.getByLabel("New keyword");
  await keyword.fill("sandpiper");
  await keyword.press("Enter");
  await expect(action(page, "Remove sandpiper")).toBeVisible();
  const saving = page.locator(".pho-save-status");
  await expect(saving).not.toHaveText(/^(Saving|Deleting|Restoring)/);
  await viewer.getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(viewer).toHaveCount(0);
  await expect(page.getByText("Deleted “Early walk”")).toBeVisible();
  await action(page, "Undo").tap();
  await action(page, "Close photo").tap();
  await expect(open).toBeVisible();
  await expect(saving).not.toHaveText(/^(Saving|Deleting|Restoring)/);
  await historySettled(page);
  await page.reload();
  await searchFor(page, "Search in Photos", "sandpiper");
  await expect(page.getByRole("link", { name: /^Open / })).toHaveCount(1);
  await noSidewaysScroll(page, "Photos search");
  await open.tap();
  await viewer.getByRole("button", { name: "Show information", exact: true }).tap();
  await expect(caption).toHaveValue(words);
  await expect(action(page, "Remove sandpiper")).toBeVisible();
});

test("Music keeps a renamed song in its album after deleting from search and undoing", async ({
  page,
}) => {
  await page.goto("/music/albums");
  const album = page
    .locator(".mus-content")
    .getByRole("link", { name: /Soft Horizons/ })
    .first();
  await album.tap();
  const row = page.locator(".mus-row");
  await row
    .first()
    .getByRole("button", { name: /^More actions for / })
    .tap();
  await page.getByRole("menuitem", { name: "Edit details…", exact: true }).tap();
  const details = page.getByRole("dialog", { name: "Edit song", exact: true });
  const name = "Blackbird singing";
  await details.getByRole("textbox", { name: "Title", exact: true }).fill(name);
  await details.getByRole("button", { name: /^Save/ }).tap();
  await expect(details).toBeHidden();
  const track = row.filter({ hasText: name });
  await expect(track).toBeVisible();
  const saving = page.locator(".mus-save");
  await expect(saving).toBeHidden();
  await historySettled(page);
  await searchFor(page, "Search in Music", "blackbird");
  await expect(page).toHaveURL(/search/);
  await expect(track).toHaveCount(1);
  await noSidewaysScroll(page, "Music search");
  await track.getByRole("button", { name: `More actions for ${name}`, exact: true }).tap();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).tap();
  await expect(page.getByText(`Deleted “${name}”`).first()).toBeVisible();
  await expect(track).toHaveCount(0);
  await action(page, "Undo").tap();
  await expect(track).toBeVisible();
  await expect(saving).toBeHidden();
  await historySettled(page);
  await page.goto("/music/albums");
  await album.tap();
  await expect(row.first().locator(".mus-track-name strong")).toHaveText(name);
});
