// AUTHORED-BY Claude Opus 5.6
// The things people do most in a file manager, from the first press to the last: bring a folder in,
// look through files, move, delete and take it back, and the same with a thumb.
import { mkdir, writeFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.beforeEach(({ page }) => seedDemoSession(page, { story: true }));

const desktop = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024;
const row = (page: Page, name: string): Locator =>
  page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
const message = (page: Page, text: string) =>
  page.locator("[data-sonner-toast]").filter({ hasText: text });

async function myDrive(page: Page) {
  await page.goto("/drive/my");
  // The first visit also fills the demo pod with its story.
  await row(page, "notes.md").waitFor();
}
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
}
/** A touch screen the size of a phone, whatever the project runs at. */
async function phone(browser: Browser, info: { project: { use: { baseURL?: string } } }) {
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL as string,
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await seedDemoSession(page, { story: true });
  return { context, page };
}

test("a dropped folder arrives with everything inside it", async ({ page }) => {
  await myDrive(page);
  // A browser makes directory entries only for a drop from the desktop, so this stands in for one.
  await page.locator("[data-drive-listing]").evaluate((listing) => {
    const file = (name: string) => ({
      isFile: true,
      isDirectory: false,
      name,
      file: (done: (value: File) => void) => done(new File([name], name, { type: "text/plain" })),
    });
    const folder = (name: string, children: object[]) => ({
      isFile: false,
      isDirectory: true,
      name,
      createReader: () => {
        const batches = [children, []];
        return { readEntries: (done: (value: object[]) => void) => done(batches.shift() ?? []) };
      },
    });
    const tree = folder("Trip", [file("tickets.txt"), folder("Day 1", [file("walk.txt")])]);
    const data = new DataTransfer();
    data.items.add(new File([""], "Trip"));
    DataTransferItem.prototype.webkitGetAsEntry = () => tree as unknown as FileSystemEntry;
    for (const type of ["dragenter", "dragover", "drop"])
      listing.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }),
      );
  });
  await expect(page.getByRole("heading", { name: "2 uploads complete" })).toBeVisible();
  await row(page, "Trip").press("Enter");
  await expect(row(page, "tickets.txt")).toBeVisible();
  await row(page, "Day 1").press("Enter");
  await expect(row(page, "walk.txt")).toBeVisible();
  await expect(page.locator("[data-uploading]")).toHaveCount(0);
});

test("a folder is chosen from the New menu, and one name for all clashes", async ({
  page,
}, info) => {
  test.skip(!desktop(page), "A phone's file chooser has no folders.");
  await myDrive(page);
  const folder = info.outputPath("Plans");
  await mkdir(folder, { recursive: true });
  for (const name of ["a.txt", "b.txt"]) await writeFile(`${folder}/${name}`, name);
  const input = page.getByTestId("drive-folder-upload-input");
  await input.setInputFiles(folder);
  await expect(page.getByRole("heading", { name: "2 uploads complete" })).toBeVisible();
  // The same folder again: asked once, answered for both.
  await input.setInputFiles(folder);
  const options = page.getByRole("dialog", { name: "Upload options" });
  await options.getByRole("checkbox").check();
  await options.getByRole("button", { name: "Keep both", exact: true }).click();
  await expect(options).toBeHidden();
  await row(page, "Plans").press("Enter");
  for (const name of ["a.txt", "a (1).txt", "b.txt", "b (1).txt"])
    await expect(row(page, name)).toBeVisible();
});

test("a file is found by part of its name and by its type", async ({ page }) => {
  await page.goto("/drive/search?q=interview");
  await row(page, "Interview notes.md").waitFor();
  await page.goto("/drive/search?q=map");
  await expect(row(page, "Map sketch.svg")).toBeVisible();
  const all = await page.locator("tr[data-url]").count();
  await page.getByRole("button", { name: /^Type/ }).click();
  await page.getByRole("menuitemcheckbox", { name: "Images", exact: true }).click();
  await expect(row(page, "Map sketch.svg")).toBeVisible();
  await expect.poll(() => page.locator("tr[data-url]").count()).toBeLessThan(all);
});

test("stepping through files says which one is on show, also from a button", async ({ page }) => {
  await myDrive(page);
  await row(page, "Harbour Map").press("Enter");
  await expect(row(page, "Map sketch.svg")).toBeVisible();
  await row(page, "Interview notes.md").press("Enter");
  const preview = page.getByRole("dialog");
  await expect(preview).toBeVisible();
  const title = preview.locator(".drv-preview-title");
  const first = await title.textContent();
  // The arrow keys used to stop working once a button had been pressed.
  await preview.getByRole("button", { name: "Star", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(title).not.toHaveText(first ?? "");
  const now = await title.textContent();
  await expect(preview.getByRole("status").filter({ hasText: /file \d+ of \d+/ })).toContainText(
    now ?? "",
  );
  await page.keyboard.press("ArrowLeft");
  await expect(title).toHaveText(first ?? "");
  await preview.getByRole("button", { name: "Close", exact: true }).click();
  await expect(preview).toBeHidden();
});

test("the focused file is deleted with Delete and comes back with Ctrl+Z", async ({ page }) => {
  test.skip(!desktop(page), "A keyboard journey.");
  await myDrive(page);
  await row(page, "notes.md").focus();
  await page.keyboard.press("Delete");
  await expect(row(page, "notes.md")).toHaveCount(0);
  await expect(message(page, "Deleted 'notes.md'")).toBeVisible();
  // Ctrl+Z did nothing in Drive: only the button in the message worked.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(row(page, "notes.md")).toBeVisible();
  await expect(message(page, "Undone")).toBeVisible();
});

test("files are dragged into a folder together, and one undo brings them back", async ({
  page,
}) => {
  test.skip(!desktop(page), "Needs a mouse.");
  await myDrive(page);
  await row(page, "notes.md").click();
  await row(page, "Cat on the bed.jpg").click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByText("2 selected")).toBeVisible();
  await row(page, "notes.md").dragTo(row(page, "Home"));
  await expect(row(page, "notes.md")).toHaveCount(0);
  await expect(row(page, "Cat on the bed.jpg")).toHaveCount(0);
  await message(page, "Moved 2 items").getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "notes.md")).toBeVisible();
  await expect(row(page, "Cat on the bed.jpg")).toBeVisible();
});

test("names stay readable beside the details", async ({ page }) => {
  test.skip(!desktop(page), "The details cover the list on a phone.");
  await myDrive(page);
  await row(page, "Harbour Map").press("Enter");
  await row(page, "Interview notes.md").click();
  await page.keyboard.press("d");
  await expect(page.getByRole("heading", { name: "Details" }).first()).toBeVisible();
  // Every column kept its place, and the names were cut to two letters.
  for (const name of ["Interview notes.md", "Places on the map.csv", "Design proposal.pdf"]) {
    const text = row(page, name).locator(".drv-name");
    expect(await text.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThan(2);
  }
});

test("a file moves into a folder made on the way", async ({ page }) => {
  await myDrive(page);
  await row(page, "notes.md").press("Shift+F10");
  await page.getByRole("menuitem", { name: /^Move/ }).click();
  const move = page.getByRole("dialog", { name: /^Move/ });
  await expect(move.getByText("It's in this folder now. Choose another.")).toBeVisible();
  await move.getByRole("button", { name: "New folder", exact: true }).click();
  await move.getByRole("textbox", { name: "New folder in My Drive" }).fill("Ideas");
  await page.keyboard.press("Enter");
  await expect(move.getByRole("treeitem", { name: "Ideas" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await accessible(page);
  await move.getByRole("button", { name: "Move", exact: true }).click();
  await expect(move).toBeHidden();
  await expect(row(page, "notes.md")).toHaveCount(0);
  await row(page, "Ideas").press("Enter");
  await expect(row(page, "notes.md")).toBeVisible();
});

test("a deleted folder looks like one in the Trash, and an emptied Trash says so", async ({
  page,
}) => {
  await myDrive(page);
  await row(page, "Home").press("Shift+F10");
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  await expect(message(page, "Deleted 'Home'")).toBeVisible();
  await page.goto("/drive/trash");
  await expect(row(page, "Home").locator('[data-type="folder"]')).toBeVisible();
  await page.getByRole("button", { name: "Empty trash", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: /^(Empty trash|Delete for ever)$/ })
    .click();
  // It was a red button that could do nothing over an empty page.
  await expect(page.getByRole("heading", { name: "Trash is empty" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Empty trash", exact: true })).toHaveCount(0);
  await accessible(page);
  await page.getByRole("link", { name: "Go to My Drive" }).click();
  await expect(row(page, "notes.md")).toBeVisible();
});

test("a selection's actions stay in reach at the end of a long list", async ({
  browser,
  page: _,
}, info) => {
  const { context, page } = await phone(browser, info);
  await page.setViewportSize({ width: 390, height: 480 });
  await page.goto("/drive/my");
  // This row is where the menu comes up: the tap that opens it must not also choose from it.
  await page.getByRole("button", { name: "More actions for Archive" }).tap();
  await page.getByRole("menuitem", { name: "Select", exact: true }).tap();
  // The bar used to scroll away with the top of the list.
  await row(page, "notes.md").scrollIntoViewIfNeeded();
  await row(page, "notes.md").tap();
  const bar = page.getByRole("toolbar", { name: "Selection actions" });
  await expect(bar.getByText("2 selected")).toBeInViewport({ ratio: 1 });
  await expect(bar.getByRole("button", { name: /^Delete/ })).toBeInViewport({ ratio: 1 });
  await context.close();
});

test("in a narrow window a right-click opens the menu, and choosing is a second press", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await myDrive(page);
  // The lowest rows are where a phone's menu comes up; letting the button go there chose from it.
  await row(page, "notes.md").click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: /^Rename/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "More actions for notes.md" }).click();
  await expect(menu.getByRole("menuitem", { name: /^Rename/ })).toBeVisible();
});

test("with a thumb: open, close, and act on a file from the bottom of the screen", async ({
  browser,
  page: _,
}, info) => {
  const { context, page } = await phone(browser, info);
  await page.goto("/drive/my");
  await row(page, "Harbour Map").tap();
  await row(page, "Map sketch.svg").tap();
  const preview = page.getByRole("dialog");
  await expect(preview.getByRole("img", { name: "Map sketch.svg" })).toBeVisible();
  await page.goBack();
  await expect(preview).toBeHidden();
  await page.getByRole("button", { name: "More actions for Map sketch.svg" }).tap();
  // The menu opened beside the row, its first actions at the top of the screen and Delete cut off.
  const menu = page.getByRole("menu");
  await expect(menu.getByText("Map sketch.svg")).toBeVisible();
  await expect
    .poll(async () => {
      const box = await menu.boundingBox();
      return box && [box.x, box.width, Math.round(box.y + box.height)];
    })
    .toEqual([0, 390, 844]);
  await expect(menu.getByRole("menuitem", { name: /^Delete/ })).toBeInViewport({ ratio: 1 });
  for (const item of await menu.getByRole("menuitem").all())
    expect((await item.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(40);
  await page.getByRole("menuitem", { name: /^Move/ }).tap();
  const move = page.getByRole("dialog", { name: /^Move/ });
  await expect(move).toBeVisible();
  await accessible(page);
  await context.close();
});
