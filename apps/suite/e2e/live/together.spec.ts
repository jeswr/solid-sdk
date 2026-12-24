// AUTHORED-BY Claude Opus 5.6
// What two people do with one thing, across apps: write in a document at the same time, talk about
// it in its margin, pass a Word file around, and look through each other's photos.
import { fileURLToPath } from "node:url";
import { type Page, test } from "@playwright/test";
import { addComment } from "../docs/controls";
import { markKnownGap } from "./known-gaps";
import { expect, settled, sidebar } from "./people";
import { copiedLink, twoPeople } from "./two-people";

test.beforeEach(() => markKnownGap(test.info()));
const people = twoPeople();

const body = (page: Page) => page.getByRole("textbox", { name: "Document body" });
const comments = (page: Page) => page.getByRole("complementary", { name: "Comments", exact: true });
/** Comments are read again when a person comes back to the window, not yet as they are made. */
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));
const saved = (page: Page) => expect(page.getByText(/^Saved/).first()).toBeVisible();
async function shareDocument(page: Page) {
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await people.shareWithBob(page, dialog, "Editor");
  return copiedLink(page, dialog);
}

test("two people write in one document at once, and settle a comment in its margin", async () => {
  test.slow();
  const page = await people.alice.context.newPage();
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document title", exact: true }).fill("Show programme");
  await body(page).fill("Judging at noon.");
  await saved(page);
  const theirs = await people.openAsBob(await shareDocument(page));
  await expect(body(theirs)).toContainText("Judging at noon.");
  await test.step("each sees the other's words without loading the page again", async () => {
    await body(theirs).press("Control+End");
    await body(theirs).pressSequentially(" Prizes at three.");
    await expect(body(page)).toContainText("Prizes at three.", { timeout: 45_000 });
    await body(page).focus();
    // Just after it gets the focus the editor puts the caret back where it was, over this key.
    await page.waitForTimeout(100);
    await body(page).press("Control+Home");
    await body(page).pressSequentially("Gates at ten. ");
    await expect(body(theirs)).toContainText("Gates at ten.", { timeout: 45_000 });
    for (const on of [page, theirs])
      await expect(body(on)).toContainText("Gates at ten. Judging at noon. Prizes at three.");
  });
  await test.step("a question in the margin is answered and resolved", async () => {
    await settled(theirs);
    await body(theirs).press("Control+a");
    await expect(addComment(theirs)).toHaveAttribute("aria-disabled", "false");
    await theirs.keyboard.press("Control+Alt+m");
    await comments(theirs)
      .getByRole("textbox", { name: "Add comment", exact: true })
      .fill("Who is judging?");
    await comments(theirs).getByRole("button", { name: "Comment", exact: true }).click();
    await expect(comments(theirs).getByRole("article")).toContainText("Who is judging?");
    await settled(theirs);
    await comeBack(page);
    await page.getByRole("button", { name: "Comments, 1 open", exact: true }).click();
    const thread = comments(page).getByRole("article");
    await expect(thread).toContainText("Who is judging?");
    await expect(thread).toContainText(people.bob.person.name);
    await thread.getByRole("button", { name: "Reply to thread", exact: true }).click();
    await thread.getByRole("textbox", { name: "Reply", exact: true }).fill("Mrs Fenn is");
    await thread.getByRole("button", { name: "Reply", exact: true }).click();
    await settled(page);
    await comeBack(theirs);
    const same = comments(theirs).getByRole("article");
    await expect(same).toContainText("Mrs Fenn is");
    await same.getByRole("button", { name: "Resolve", exact: true }).click();
    await expect(same).toHaveCount(0);
    await settled(theirs);
    await comeBack(page);
    await expect(thread).toHaveCount(0);
  });
});

test("a Word file in Drive opens in Docs, takes another person's edits, and leaves as Word", async () => {
  test.slow();
  const page = await people.alice.context.newPage();
  await page.goto("/drive");
  await page
    .getByTestId("drive-upload-input")
    .setInputFiles(fileURLToPath(new URL("../fixtures/docs-import.docx", import.meta.url)));
  const file = page.getByRole("row", { name: /docs-import\.docx/ }).first();
  await expect(file).toBeVisible();
  await expect(page.getByRole("heading", { name: "1 upload complete" })).toBeVisible();
  await file.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open with", exact: true }).press("ArrowRight");
  await page.getByRole("menuitem", { name: /^Docs/ }).click();
  // Its footnote has no place in Docs, which says so.
  await expect(page.getByText("Some items weren't imported")).toBeVisible();
  await expect(body(page)).toBeVisible();
  const theirs = await people.openAsBob(await shareDocument(page));
  await body(theirs).press("Control+End");
  await body(theirs).pressSequentially("Checked by Bob");
  await saved(theirs);
  await settled(theirs);
  await expect(body(page)).toContainText("Checked by Bob", { timeout: 45_000 });
  const menu = page.getByRole("menuitem", { name: "File", exact: true });
  await menu.click();
  await page.getByRole("menuitem", { name: "Download", exact: true }).press("ArrowRight");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Microsoft Word (.docx)", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("docs-import.docx");
});

test("an album shared from Photos opens for that person, who keeps a picture of their own", async () => {
  test.slow();
  const page = await people.alice.context.newPage();
  await page.goto("/photos");
  await page.getByRole("button", { name: "Upload", exact: true }).first().waitFor();
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    canvas.getContext("2d")?.fillRect(0, 0, 32, 64);
    return canvas.toDataURL("image/png").split(",")[1] as string;
  });
  await page.getByLabel("Upload photos and videos", { exact: true }).setInputFiles({
    name: "marrow.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  await expect(page.getByRole("link", { name: /^Open marrow/ })).toBeVisible({ timeout: 45_000 });
  await settled(page);
  await sidebar(page);
  await page
    .getByRole("link", { name: /^Albums/ })
    .first()
    .click();
  await page.getByRole("button", { name: "New album", exact: true }).first().click();
  const create = page.getByRole("dialog", { name: "New album", exact: true });
  await create.getByLabel("Album name", { exact: true }).fill("Flower show");
  await create.getByRole("button", { name: "Create album", exact: true }).click();
  await page.getByRole("button", { name: "Add photos", exact: true }).first().click();
  const picker = page.getByRole("dialog", { name: "Add photos to Flower show", exact: true });
  await picker.getByRole("checkbox", { name: /^Select marrow/ }).check();
  await picker.getByRole("button", { name: "Add 1 item", exact: true }).click();
  await expect(picker).toBeHidden();
  await settled(page);
  await page.getByRole("button", { name: "Share album", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^Share/ });
  await people.shareWithBob(page, dialog, "Viewer");
  const link = await copiedLink(page, dialog);
  await settled(page);

  const theirs = await people.openAsBob(link);
  await expect(theirs.getByRole("heading", { level: 1, name: "Flower show" })).toBeVisible();
  await theirs.getByRole("link", { name: /^Open marrow/ }).click();
  const viewer = theirs.getByRole("dialog", { name: /^marrow/ });
  await viewer.getByRole("button", { name: "Save to my photos", exact: true }).click();
  await viewer.getByRole("button", { name: "Close photo", exact: true }).click();
  await expect(theirs.getByText(/^1 (of 1 )?uploaded$/).first()).toBeVisible({ timeout: 45_000 });
  await settled(theirs);

  await test.step("taken out, he keeps his copy and loses the album", async () => {
    await page.getByRole("button", { name: "Share album", exact: true }).click();
    await people.bobIn(dialog).getByRole("combobox").click();
    await page.getByRole("option", { name: /Remove/ }).click();
    await expect(people.bobIn(dialog)).toHaveCount(0);
    await settled(page);
    await theirs.goto(link);
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(theirs.getByRole("heading", { name: "You can't open this album" })).toBeVisible();
    await theirs.goto("/photos");
    await expect(theirs.getByRole("link", { name: /^Open marrow/ })).toBeVisible({
      timeout: 45_000,
    });
  });
});
