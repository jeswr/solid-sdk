// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
import { capture, openNote } from "./fixtures/notes";

// Files and pictures from Drive and Photos, in the apps that take them.
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});
async function accessible(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
/** The app's own next step for a new picture, the same as for one from this device. */
async function describe(page: Page, text: string) {
  const words = page.getByRole("textbox", {
    name: "Describe this image for people who can't see it",
  });
  await words.fill(text);
  await page.getByRole("button", { name: "Insert image", exact: true }).last().click();
  await expect(words).toBeHidden();
}
/** The demo makes its files and photos the first time something asks for them. */
const FIRST = { timeout: 40_000 };

test("attaches a file from Drive and a photo to a message", async ({ page }) => {
  await page.goto("/mail/compose");
  await page.getByLabel("Subject", { exact: true }).fill("For the open day");
  await page.getByRole("button", { name: "Attach files", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add files", exact: true });
  const recent = dialog.getByRole("list", { name: "Recent", exact: true });
  await expect(recent.getByRole("button", { name: /^notes\.md/ })).toBeVisible(FIRST);
  await accessible(page);

  // With the keyboard: down the recent files, and on into the folders below.
  await recent.getByRole("button").first().focus();
  await page.keyboard.press("End");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await expect(recent.getByRole("button").nth(1)).toBeFocused();
  await dialog.getByRole("button", { name: "Folder Work", exact: true }).click();
  const report = dialog.getByRole("button", { name: /^Report\.pdf/ });
  await report.click();
  await expect(report).toHaveAttribute("aria-pressed", "true");

  await dialog.getByRole("tab", { name: "Photos", exact: true }).click();
  const photos = dialog.getByRole("list", { name: "Photos", exact: true });
  await expect(photos.getByRole("button").first()).toBeVisible(FIRST);
  await dialog.getByRole("searchbox", { name: "Search Photos", exact: true }).fill("gulls");
  await expect(photos.getByRole("button")).toHaveCount(1);
  await expect(photos.locator("img")).toBeVisible();
  await photos.getByRole("button").click();
  await accessible(page);
  await dialog.getByRole("button", { name: "Add 2 items", exact: true }).click();
  await expect(dialog).toBeHidden();

  const files = page.getByRole("region", { name: "Attachments", exact: true });
  await expect(files.getByRole("listitem")).toHaveText([
    /^Report\.pdf · [\d.]+ K?B/,
    /^Two gulls\.jpg · [\d.]+ KB/,
  ]);
  await expect(page.getByRole("button", { name: "Attach files", exact: true })).toBeFocused();
  await page.reload();
  await expect(files.getByRole("listitem")).toHaveCount(2);
});

test("still opens this device's own window, and Escape changes nothing", async ({ page }) => {
  await page.goto("/mail/compose");
  const attach = page.getByRole("button", { name: "Attach files", exact: true });
  await attach.click();
  const dialog = page.getByRole("dialog", { name: "Add files", exact: true });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(attach).toBeFocused();
  await attach.click();
  const chooser = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "This device", exact: true }).click();
  await (await chooser).setFiles({
    name: "seeds.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("beans"),
  });
  await expect(page.getByRole("region", { name: "Attachments" }).getByRole("listitem")).toHaveText(
    /^seeds\.txt/,
  );
});

test("puts a photo in a note over the open note", async ({ page }) => {
  await page.goto("/notes");
  await capture(page, "By the harbour", "Two of them");
  const note = await openNote(page, "By the harbour");
  await note.getByRole("button", { name: "Add image", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add a picture", exact: true });
  const photos = dialog.getByRole("list", { name: "Photos", exact: true });
  await photos.getByRole("button", { name: /^Two gulls/ }).click(FIRST);
  await expect(dialog).toBeHidden();
  await describe(page, "Two gulls on a wall");
  await expect(note.getByRole("img", { name: "Two gulls on a wall" })).toBeVisible();
});

test("puts a photo in a document with its description", async ({ page }) => {
  await page.goto("/docs/new");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await body.click();
  await page.keyboard.type("/image");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Add a picture", exact: true });
  const photos = dialog.getByRole("list", { name: "Photos", exact: true });
  await photos.getByRole("button", { name: /^Two gulls/ }).click(FIRST);
  await expect(dialog).toBeHidden();
  await describe(page, "Two gulls on a wall");
  await expect(body.getByRole("img", { name: "Two gulls on a wall" })).toBeVisible();
});
