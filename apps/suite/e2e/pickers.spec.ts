// AUTHORED-BY GPT-6.3 Astra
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
/** A document takes the picture at once, and asks beside it what it shows. */
async function describeInDocument(page: Page, text: string) {
  const question = page.getByRole("dialog", { name: "Describe the picture", exact: true });
  await question
    .getByRole("textbox", { name: "Describe this picture for people who can't see it" })
    .fill(text);
  await question.getByRole("button", { name: "Save description", exact: true }).click();
  await expect(question).toBeHidden();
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

test.describe("pictures on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("Notes opens the phone's pictures in one tap and still offers Photos and Drive", async ({
    page,
  }) => {
    await page.goto("/notes");
    await capture(page, "On the beach", "Kites");
    const note = await openNote(page, "On the beach");
    const choose = page.waitForEvent("filechooser", { timeout: 10000 });
    await note.getByRole("button", { name: "Add image", exact: true }).tap();
    await (await choose).setFiles([]);
    await expect(page.getByRole("dialog", { name: "Add a picture", exact: true })).toHaveCount(0);
    await note.getByRole("button", { name: "More formatting" }).tap();
    await page.getByRole("menuitem", { name: "Photos or Drive" }).tap();
    const photos = page.getByRole("dialog", { name: "Add a picture", exact: true });
    await photos
      .getByRole("list", { name: "Photos", exact: true })
      .getByRole("button", { name: /^Two gulls/ })
      .tap(FIRST);
    await describe(page, "Two gulls on the beach");
    await expect(note.getByRole("img", { name: "Two gulls on the beach" })).toBeVisible();
    await note.getByRole("button", { name: "Close", exact: true }).tap();
    await page.getByRole("textbox", { name: "Take a note", exact: true }).tap();
    const pick = page.waitForEvent("filechooser", { timeout: 10000 });
    await page.getByRole("button", { name: "Add image", exact: true }).tap();
    await (await pick).setFiles({
      name: "beach.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
    });
    await expect(page.getByRole("textbox", { name: "Description of image 1" })).toBeVisible();
    await page.getByRole("button", { name: "Photos or Drive" }).tap();
    await expect(page.getByRole("dialog", { name: "Add pictures", exact: true })).toBeVisible();
  });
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
  await describeInDocument(page, "Two gulls on a wall");
  await expect(body.getByRole("img", { name: "Two gulls on a wall" })).toBeVisible();
});

test("keeps the box for a new note open while a picture is chosen for it", async ({ page }) => {
  await page.goto("/notes");
  await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
  const text = page.getByRole("textbox", { name: "Note text", exact: true });
  await text.fill("Two pictures of the garden");
  const add = page.getByRole("button", { name: "Add image", exact: true });
  const dialog = page.getByRole("dialog", { name: "Add pictures", exact: true });
  const descriptions = page.getByRole("textbox", { name: /^Description of image/ });

  await add.click();
  const chooser = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "This device", exact: true }).click(FIRST);
  await (await chooser).setFiles({
    name: "bean.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await expect(dialog).toBeHidden();
  await expect(descriptions).toHaveCount(1);

  await add.click();
  await dialog.getByRole("tab", { name: "Drive", exact: true }).click(FIRST);
  await dialog.getByRole("searchbox", { name: "Search Drive", exact: true }).fill("sunset");
  await dialog.getByRole("button", { name: /^sunset\.png/ }).click(FIRST);
  await dialog.getByRole("button", { name: /^Add 1 / }).click();
  await expect(dialog).toBeHidden();
  await expect(descriptions).toHaveCount(2);

  await expect(text).toHaveValue("Two pictures of the garden");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  const card = page.locator(".notes-card").filter({ hasText: "Two pictures of the garden" });
  await expect(card).toHaveCount(1);
});

test("replaces a picture in a document with one from Drive", async ({ page }) => {
  await page.goto("/docs/new");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await body.click();
  await page.keyboard.type("/image");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Add a picture", exact: true });
  await dialog
    .getByRole("list", { name: "Photos", exact: true })
    .getByRole("button", { name: /^Two gulls/ })
    .click(FIRST);
  await describeInDocument(page, "Two gulls on a wall");
  await body.getByRole("img", { name: "Two gulls on a wall" }).click();
  await page
    .getByRole("button", { name: /^(Image details|Alt text)/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Replace image…", exact: true }).click();
  await dialog.getByRole("tab", { name: "Drive", exact: true }).click(FIRST);
  await dialog.getByRole("searchbox", { name: "Search Drive", exact: true }).fill("sunset");
  await dialog.getByRole("button", { name: /^sunset\.png/ }).click(FIRST);
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Replacing with sunset.png" })).toBeVisible();
});
