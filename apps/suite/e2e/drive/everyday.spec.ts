// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// Drive as a person uses it, on the demo's story: pictures of files, previews, everyday file
// work, documents from the other apps, and the same on a phone.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.beforeEach(({ page }) => seedDemoSession(page, { story: true }));

const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const desktop = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024;
const row = (page: Page, name: string): Locator =>
  page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
const myDrive = (page: Page) =>
  page.locator(".drv-sidebar").getByRole("link", { name: "My Drive", exact: true });
const listing = (page: Page) => page.locator("[data-drive-listing]");

test("the demo counts only saved files in My Drive and in Settings", async ({ page }) => {
  await page.goto("/drive/my");
  await expect(row(page, "Harbour Map")).toBeVisible();
  if (!desktop(page))
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  const usage = page.locator(".drv-usage");
  await expect(usage.locator("strong")).toBeVisible();
  const bytes = (copy: string) => {
    const match = /([\d.,]+) ([kKmM]B|B)/.exec(copy);
    if (!match) throw new Error(`No storage amount in ${copy}`);
    return (
      Number(match[1]?.replaceAll(",", "")) *
      ({ B: 1, KB: 1_000, MB: 1_000_000 }[match[2]?.toUpperCase() ?? ""] ?? 0)
    );
  };
  const drive = bytes(await usage.innerText());
  await usage.getByRole("link", { name: "See all your storage" }).click();
  const settings = page.getByRole("region", { name: "Storage usage" });
  await expect(settings).toContainText("used");
  expect(drive).toBeGreaterThan(0);
  expect(drive).toBeLessThanOrEqual(bytes(await settings.innerText()));
  await expect(page.getByRole("region", { name: "Largest items" })).toContainText("Sample files");
});

async function openFolder(page: Page, name: string) {
  await page.goto("/drive/my");
  if (phone(page)) await row(page, name).click();
  else await row(page, name).dblclick();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.locator("[data-url]").first()).toBeVisible();
}
async function openFile(page: Page, name: string) {
  if (phone(page)) await row(page, name).click();
  else await row(page, name).dblclick();
  await expect(page.getByRole("dialog", { name })).toBeVisible();
}

test("the first page offers recent files, and the grid shows what is in them", async ({ page }) => {
  await page.goto("/drive/my");
  // The first visit also fills the demo pod with its story.
  await page
    .getByRole("region", { name: "Recently changed" })
    .getByRole("button")
    .first()
    .waitFor();
  await page.getByRole("button", { name: "Grid view" }).click();
  const cat = page.locator(".drv-card").filter({ hasText: "Cat on the bed.jpg" });
  await cat.scrollIntoViewIfNeeded();
  await expect(cat.locator("img")).toBeVisible();
  // Folders are tiles of their own above the files.
  const folder = await page.locator('.drv-card[data-kind="folder"]').last().boundingBox();
  const file = await page.locator('.drv-card[data-kind="file"]').first().boundingBox();
  expect(file?.y).toBeGreaterThanOrEqual((folder?.y ?? 0) + (folder?.height ?? 0));
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter((item) => item.impact === "serious" || item.impact === "critical"),
  ).toEqual([]);
});

test("previews zoom pictures, format Markdown and list a ZIP", async ({ page }) => {
  await openFolder(page, "Harbour Map");
  await openFile(page, "Map sketch.svg");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("100%")).toBeVisible();
  await page.keyboard.press("+");
  await expect(dialog.getByText("100%")).toHaveCount(0);
  await page.keyboard.press("0");
  await expect(dialog.getByText("100%")).toBeVisible();
  // The next file, by key.
  await page.keyboard.press("ArrowRight");
  await expect(dialog.locator(".drv-preview-title")).toHaveText("Places on the map.csv");
  await expect(dialog.getByRole("columnheader", { name: "Step free" })).toBeVisible();
  await page.keyboard.press("Escape");
  await openFile(page, "Interview notes.md");
  await expect(dialog.getByRole("heading", { name: "What they said" })).toBeVisible();
  const steps = await page.evaluate(() => history.state);
  await page.keyboard.press("Escape");
  // Closing takes the preview's own history entry away, which would cut a page load short.
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => "suiteLayer" in (history.state ?? {}))).toBe(false);
  await openFolder(page, "Little Lantern");
  await openFile(page, "Poster print files.zip");
  await expect(dialog.getByText("Read me.txt")).toBeVisible();
});

test("a phone's preview fills the screen", async ({ page }) => {
  test.skip(!phone(page), "The full-screen preview is the phone layout.");
  await openFolder(page, "Harbour Map");
  await openFile(page, "Map sketch.svg");
  const size = page.viewportSize();
  await expect
    .poll(async () => page.getByRole("dialog").boundingBox())
    .toEqual({ x: 0, y: 0, width: size?.width, height: size?.height });
});

test("a box selects files, and they paste into another folder", async ({ page }) => {
  test.skip(!desktop(page), "Needs a mouse, and the sidebar beside the list.");
  await openFolder(page, "Receipts");
  const area = await listing(page).boundingBox();
  const first = await page.locator("tr[data-url]").first().boundingBox();
  const last = await page.locator("tr[data-url]").last().boundingBox();
  if (!area || !first || !last) throw new Error("No listing");
  const count = await page.locator("tr[data-url]").count();
  // The empty page under the last row belongs to the listing.
  const below = last.y + last.height + 40;
  await page.mouse.move(area.x + 200, below);
  await page.mouse.down();
  await page.mouse.move(area.x + 100, first.y + first.height * 1.5, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByText(`${count - 1} selected`)).toBeVisible();
  // A press on empty space lets go of them.
  await page.mouse.click(area.x + 200, below);
  await expect(page.getByText(/\d selected/)).toHaveCount(0);

  await row(page, "Receipts.csv").click();
  await page.keyboard.press("ControlOrMeta+c");
  await expect(page.getByText("Copied Receipts.csv")).toBeVisible();
  await myDrive(page).click();
  await row(page, "Home").dblclick();
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  // The right-hand edge is clear of the messages at the bottom of the page.
  const home = await listing(page).boundingBox();
  await page.mouse.click(
    (home?.x ?? 0) + (home?.width ?? 0) - 30,
    (home?.y ?? 0) + (home?.height ?? 0) - 6,
    {
      button: "right",
    },
  );
  await page.getByRole("menuitem", { name: "Paste" }).click();
  // Elsewhere a copy keeps its name.
  await expect(row(page, "Receipts.csv")).toBeVisible();
});

test("a rename can be undone, and a taken name is kept beside the other", async ({ page }) => {
  test.skip(!desktop(page), "Needs a mouse, and the sidebar beside the list.");
  await page.goto("/drive/my");
  await row(page, "notes.md").click();
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "Name" }).fill("ideas.md");
  await page.keyboard.press("Enter");
  await expect(row(page, "ideas.md")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "notes.md")).toBeVisible();
  await expect(row(page, "ideas.md")).toHaveCount(0);
  await row(page, "notes.md").click();
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "Name" }).fill("Cat on the bed.jpg");
  await page.keyboard.press("Enter");
  await expect(page.getByText("already an item named Cat on the bed.jpg")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row(page, "notes.md")).toBeFocused();

  // The same name again in another folder.
  await row(page, "notes.md").press("ControlOrMeta+c");
  await row(page, "Home").dblclick();
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  await listing(page).focus();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.getByText("Created notes.md")).toBeVisible();
  await expect(row(page, "notes.md")).toBeVisible();
  await row(page, "notes.md").dragTo(myDrive(page));
  await expect(page.getByText("My Drive already has notes.md")).toBeVisible();
  await page.getByRole("button", { name: "Keep both" }).click();
  await myDrive(page).click();
  await expect(row(page, "notes (1).md")).toBeVisible();
  await expect(row(page, "notes.md")).toBeVisible();
});

test("a name is edited where it stands, in the list and on a card", async ({ page }) => {
  test.skip(!desktop(page), "A phone's keyboard needs the room: it has a dialog.");
  await page.goto("/drive/my");
  const field = page.getByRole("textbox", { name: "New name for notes.md" });
  // From the menu, whose closing must not take the keyboard away again.
  await row(page, "notes.md").getByRole("button", { name: "More actions for notes.md" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await expect(field).toBeFocused();
  // Only the name is selected: the type stays.
  await page.keyboard.type("ideas");
  await expect(field).toHaveValue("ideas.md");
  await page.keyboard.press("Escape");
  await expect(row(page, "notes.md")).toBeFocused();
  await page.keyboard.press("F2");
  await field.fill("a/b");
  await page.keyboard.press("Enter");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  // Leaving the field with a good name keeps it.
  await field.fill("plans.md");
  await page.getByRole("heading", { name: "My Drive", exact: true }).click();
  await expect(row(page, "plans.md")).toBeVisible();
  await expect(row(page, "notes.md")).toHaveCount(0);
  // The new name shows at once; the storage has it when the address follows.
  await expect(listing(page).locator('[data-url$="/plans.md"]')).toBeVisible();

  await page.keyboard.press("Escape");
  await row(page, "plans.md").focus();
  await page.keyboard.press("v");
  await expect(listing(page).locator(".drv-card").first()).toBeVisible();
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "New name for plans.md" }).fill("notes.md");
  await page.keyboard.press("Enter");
  const card = listing(page).locator('[data-url$="/notes.md"]');
  await expect(card).toHaveAttribute("aria-pressed", "true");
  await expect(card).toBeFocused();
});

test("column headings sort, and details name who has access", async ({ page }) => {
  test.skip(phone(page), "A phone's list has no column headings.");
  await openFolder(page, "Harbour Map");
  await page.getByRole("button", { name: "Size", exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "Size" })).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  await page.goto("/drive/my");
  await row(page, "Harbour Map").click();
  await page.keyboard.press("d");
  const people = page.getByRole("list", { name: "People with access" });
  await expect(people.getByText("Bob Meadow")).toBeVisible();
  await expect(page.getByText(/\d+ files, 1 folder/)).toBeVisible();
});

test("documents from other apps are listed by title, and the whole pod can be browsed", async ({
  page,
}) => {
  await page.goto("/drive/documents");
  const brief = row(page, "Harbour Map brief");
  await brief.waitFor();
  await page.getByRole("button", { name: "Sheets", exact: true }).click();
  await expect(brief).toHaveCount(0);
  await expect(row(page, "Lisbon costs")).toBeVisible();
  await page.goto("/drive/search?q=harbour");
  await expect(row(page, "Harbour Map brief")).toBeVisible();
  await expect(page.getByRole("link", { name: "Search all your apps" })).toBeVisible();
});

test("a finger selects from the menu, then by tapping", async ({ browser, page: _page }, info) => {
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL as string,
    colorScheme: info.project.use.colorScheme ?? "light",
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await seedDemoSession(page, { story: true });
  await openFolder(page, "Harbour Map");
  // With a mouse on such a screen, letting go used to choose the action that had come up under it.
  await page.getByRole("button", { name: "More actions for Interview notes.md" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "More actions for Interview notes.md" }).tap();
  await page.getByRole("menuitem", { name: "Select", exact: true }).tap();
  await row(page, "Map sketch.svg").tap();
  await expect(page.getByText("2 selected")).toBeVisible();
  await row(page, "Interview notes.md").tap();
  await expect(page.getByText("1 selected")).toBeVisible();
  await context.close();
});

// The list used to open beside a menu as wide as the screen, where no finger could reach it.
test("a finger chooses from a menu inside a file's menu", async ({
  browser,
  page: _page,
}, info) => {
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL as string,
    colorScheme: info.project.use.colorScheme ?? "light",
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await seedDemoSession(page, { story: true });
  await openFolder(page, "Harbour Map");
  await page.getByRole("button", { name: "More actions for Interview notes.md" }).tap();
  await page.getByRole("menuitem", { name: "Open with", exact: true }).tap();
  const docs = page.getByRole("menuitem", { name: /^Docs/ });
  await expect(docs).toBeInViewport({ ratio: 1 });
  // Beside it is no way to choose from the menu it covers.
  await page.touchscreen.tap(100, 230);
  await expect(docs).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Open with", exact: true }).tap();
  await expect(docs).toBeInViewport({ ratio: 1 });
  await docs.tap();
  await expect(page).toHaveURL(/\/docs\/d\//);
  await context.close();
});
