// AUTHORED-BY Codex GPT-6
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { scenes } from "../../test/photos-scenes";
import { carol, checkLargeWarning, collectionDemo, refuse, shareWithCarol } from "../collection-helpers";

test.use({ locale: "en" });
const opened = { timeout: 45_000 };

async function shareTrip(page: Page) {
  await collectionDemo(page);
  await page.goto("/photos/albums");
  await page.getByRole("link", { name: /^Ghent trip/ }).click();
  await shareWithCarol(page, "Share album");
  await expect(page.locator(".pho-save-status")).not.toContainText("Updating who can open", opened);
}

test("an import matching a shared album by name stays separate", async ({ page }, info) => {
  test.slow();
  await shareTrip(page);
  const root = info.outputPath("Google Photos");
  const folder = join(root, "Trip");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "Private.png"), Buffer.from(scenes[0][0], "base64"));
  await writeFile(join(folder, "metadata.json"), JSON.stringify({ title: "Ghent trip" }));
  await page.goto("/photos/import");
  // Chromium cancels the native folder picker below 400 px. Restore the phone width immediately.
  const size = page.viewportSize() ?? { width: 1280, height: 900 };
  await page.setViewportSize({ ...size, width: Math.max(480, size.width) });
  await page.locator(".pho-takeout-pick").getByLabel("Choose folder").setInputFiles(root);
  await page.setViewportSize(size);
  await page.getByRole("button", { name: "Import 1 item", exact: true }).click();
  await expect(page.getByText("Imported 1 item into 1 album.")).toBeVisible(opened);
  await page.goto("/photos/albums");
  const original = page.getByRole("link", { name: /^Ghent trip 8 photos/ });
  await expect(original).toContainText("Shared with 1 person");
  await page.getByRole("link", { name: /^Ghent trip \(imported\) 1 photo/ }).click();
  await page.getByRole("link", { name: /^Open Private/ }).click();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const share = page.getByRole("dialog", { name: /^Share/ });
  await expect(share.getByRole("listitem", { name: /\(you\)/ })).toBeVisible();
  await expect(share.getByRole("listitem", { name: carol })).toHaveCount(0);
  await expect(share.getByRole("combobox", { name: "General access" })).toHaveText("Restricted");
});

test("adding from the timeline checks sharing again and keeps the choice if refused", async ({
  page,
}) => {
  test.slow();
  await shareTrip(page);
  await page.goto("/photos");
  await page.getByRole("button", { name: "Select photos" }).click();
  const grid = page.locator(".pho-page .pho-grid");
  await grid.getByRole("checkbox", { name: "Select Cat on the bed" }).click();
  await grid.getByRole("checkbox", { name: "Select Early walk" }).click();
  await page.getByRole("button", { name: "Add to album" }).click();
  const picker = page.getByRole("dialog", { name: "Add to album" });
  const trip = picker.getByRole("button", { name: /^Ghent trip/ });
  await expect(trip).toContainText("Shared with 1 person");
  await refuse(page, "GET /photos/albums/ghent-trip.ttl.acl");
  await trip.click();
  await expect(picker.getByRole("alert")).toContainText("check who");
  await refuse(page);
  await trip.press("Enter");
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("Ghent trip");
  await expect(question).toContainText("full size");
  await expect(question).toContainText("carol.demo.pod");
  await checkLargeWarning(page);
  await expect(question).toContainText("location");
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trip).toBeFocused();
  await expect(trip).toContainText("8 photos");
  await trip.press("Enter");
  await refuse(page, "PUT /photos/albums/");
  const agree = question.getByRole("button", { name: "Add and share" });
  await agree.press("Enter");
  await expect(picker.getByRole("alert")).toContainText("save");
  await expect(trip).toContainText("8 photos");
  await refuse(page);
  await trip.click();
  await agree.click();
  await expect(picker).toBeHidden();
  await expect(page.locator(".pho-save-status")).not.toContainText("Updating who can open", opened);
  await page.getByRole("link", { name: /^Open Cat on the bed/ }).click();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByRole("listitem", { name: carol })).toBeVisible(opened);
});

test("choosing photos inside a shared album asks too and keeps the selection after a refusal", async ({
  page,
}) => {
  test.slow();
  await shareTrip(page);
  await page.getByRole("button", { name: "Add photos", exact: true }).click();
  const picker = page.getByRole("dialog", { name: /^Add photos to/ });
  const cat = picker.getByRole("checkbox", { name: "Select Cat on the bed" });
  await cat.click();
  const add = picker.getByRole("button", { name: "Add 1 item" });
  await add.click();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("Ghent trip");
  await refuse(page, "PUT /photos/albums/");
  await question.getByRole("button", { name: "Add and share" }).click();
  await expect(picker.getByRole("alert")).toContainText("save");
  await expect(cat).toBeChecked();
  await refuse(page);
  await add.click();
  await question.getByRole("button", { name: "Add and share" }).click();
  await expect(picker).toBeHidden();
  await expect(page.getByRole("link", { name: /^Open Cat on the bed/ })).toBeVisible();
});

test("Back and Escape leave the album name and the photos available for editing", async ({
  page,
}) => {
  await collectionDemo(page);
  await page.goto("/photos");
  const first = page.locator(".pho-page a[data-photo-ref]").first();
  await first.press("Space");
  await page.keyboard.press("Shift+ArrowRight");
  await page.getByRole("button", { name: "Add to album" }).click();
  await page.getByRole("button", { name: "New album", exact: true }).click();
  const title = page.getByRole("textbox", { name: "Album name" });
  await title.fill("At the seaside");
  await page.keyboard.press("Escape");
  const prompt = page.getByRole("alertdialog");
  await prompt.getByRole("button", { name: "Keep editing" }).click();
  await expect(title).toHaveValue("At the seaside");
  await page.goBack();
  await expect(prompt).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(title).toHaveValue("At the seaside");
  await title.press("Enter");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "At the seaside" })).toBeVisible();
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "2");
});

test("an unfinished album name can be resumed after closing the standalone creator", async ({
  page,
}) => {
  await collectionDemo(page);
  await page.goto("/photos/albums");
  const create = page.getByRole("button", { name: "New album", exact: true });
  await create.click();
  const title = page.getByRole("textbox", { name: "Album name" });
  await title.fill("On the long road");
  await page.keyboard.press("Escape");
  await expect(create).toBeFocused();
  await create.press("Enter");
  await expect(title).toHaveValue("On the long road");
  await title.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "On the long road" })).toBeVisible();
});
