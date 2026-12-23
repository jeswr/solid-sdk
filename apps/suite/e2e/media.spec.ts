// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));

const PHONE = { width: 390, height: 844 };
const opened = { timeout: 60_000 };
const shelf = (page: Page) => page.getByRole("list", { name: "Media items" });
const saved = (page: Page) => expect(page.locator(".media-save-status")).toHaveText("", opened);
/** A year in which the samples, which are dated from today, have something finished. */
const YEAR_PAGE = `/media/year?year=${new Date(Date.now() - 8 * 86_400_000).getFullYear()}`;
async function open(page: Page, path = "/media") {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeAttached(opened);
  await expect(page.getByLabel("Loading your shelf")).toHaveCount(0, opened);
}
/** Search is behind a button on phones. */
async function searchFor(page: Page, text: string) {
  const box = page.getByRole("searchbox", { name: "Search Media" });
  if (!(await box.isVisible()))
    await page.getByRole("button", { name: "Search Media" }).first().click();
  await box.fill(text);
  await box.press("Enter");
}
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("the front page carries on, finishes, sorts and searches", async ({ page }) => {
  await open(page);
  await expect(shelf(page).getByRole("listitem")).toHaveCount(26, opened);
  await page.getByRole("button", { name: "Read 10 more pages of Letters from the Moon" }).click();
  await expect(page.getByText("Page 106 since")).toBeVisible();
  await page.getByRole("button", { name: "Finished Night Ferry" }).click();
  const dialog = page.getByRole("dialog", { name: "Finished Night Ferry" });
  await dialog.getByRole("slider", { name: "Rating" }).press("4");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden(opened);
  await expect(
    page.getByRole("region", { name: "Recently finished" }).getByRole("article").first(),
  ).toContainText("Night Ferry");
  await accessible(page);

  await page.getByRole("combobox", { name: "Sort by" }).click();
  await page.getByRole("option", { name: "Title" }).click();
  await expect(shelf(page).getByRole("listitem").first()).toContainText("A Map of Small Things");
  await page.getByRole("button", { name: "Show as a list" }).click();
  await expect(shelf(page).getByRole("listitem").first()).toContainText("Finley Moss");
  await expect(page).toHaveURL(/sort=title.*view=list|view=list.*sort=title/);
  await searchFor(page, "harbour wall");
  await expect(shelf(page).getByRole("listitem")).toHaveCount(1);
  await accessible(page);
});

test("adds by keyboard, then rates, reviews, dates, deletes and undoes on the item's page", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("button", { name: "Add item" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog").getByLabel("Title", { exact: true })).toBeFocused();
  await page.keyboard.type("Lanterns over the Estuary");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeHidden(opened);
  await saved(page);

  await shelf(page).getByRole("link", { name: "Lanterns over the Estuary" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Lanterns over the Estuary" }),
  ).toBeVisible(opened);
  await page.getByRole("radio", { name: "Finished" }).check();
  const rating = page.getByRole("slider", { name: "Your rating of Lanterns over the Estuary" });
  const stars = await rating.boundingBox();
  if (!stars) throw new Error("No stars to tap");
  await rating.click({ position: { x: stars.width * 0.87, y: stars.height / 2 } });
  await expect(rating).toHaveAttribute("aria-valuenow", "4.5");
  await page.getByLabel("Review and notes").fill("A beautiful fictional journey.");
  await page
    .getByLabel("Finished", { exact: true })
    .and(page.locator("[type=date]"))
    .fill("2026-11-11");
  await page.getByRole("heading", { level: 1 }).click();
  await saved(page);
  await accessible(page);
  // Typed just before leaving, so it is saved on the way out.
  await page.getByLabel("Review and notes").fill("A beautiful fictional journey, twice.");
  await page.getByRole("link", { name: "Back to your shelf" }).click();
  await saved(page);

  await shelf(page).getByRole("link", { name: "Lanterns over the Estuary" }).click();
  await expect(page.getByLabel("Review and notes")).toBeVisible(opened);
  await page.reload();
  await expect(page.getByLabel("Review and notes")).toHaveValue(
    "A beautiful fictional journey, twice.",
    opened,
  );
  await expect(rating).toHaveAttribute("aria-valuenow", "4.5");
  await expect(
    page.getByLabel("Finished", { exact: true }).and(page.locator("[type=date]")),
  ).toHaveValue("2026-11-11");

  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(shelf(page).getByRole("listitem")).toHaveCount(26, opened);
  await expect(page.getByText("Deleted 'Lanterns over the Estuary'")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(shelf(page).getByRole("link", { name: "Lanterns over the Estuary" })).toBeVisible(
    opened,
  );
});

test("a review keeps its last space, and a status can be undone with its dates", async ({
  page,
}) => {
  await open(page);
  await shelf(page).getByRole("link", { name: "Canal Street" }).click();
  // Each save used to trim the text in the box, so the next word joined the last.
  const review = page.getByLabel("Review and notes");
  await review.fill("Quiet, then loud. ");
  await expect(page.locator(".media-review [role=status]")).toHaveText("", opened);
  await saved(page);
  await review.pressSequentially("The end");
  await page.getByRole("heading", { level: 1 }).click();
  await expect(review).toHaveValue("Quiet, then loud. The end");
  await saved(page);

  await page.getByRole("radio", { name: "Finished" }).check();
  const finished = page.getByLabel("Finished", { exact: true }).and(page.locator("[type=date]"));
  await finished.fill("2026-02-03");
  await page.getByRole("heading", { level: 1 }).click();
  await saved(page);
  // Arrow keys used to save every status they passed.
  await page.getByRole("radio", { name: "Finished" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Gave up" })).toBeChecked();
  await expect(finished).toHaveValue("2026-02-03");
  await page.keyboard.press("Tab");
  await expect(finished).toHaveCount(0, opened);
  await page.getByText("'Canal Street': Gave up").waitFor();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(finished).toHaveValue("2026-02-03", opened);
  await accessible(page);
});

test("gives an item a cover from a file and takes it away again", async ({ page }) => {
  await open(page);
  await shelf(page).getByRole("link", { name: "Canal Street" }).click();
  const cover = page.locator(".media-item-cover .media-cover");
  await expect(cover.locator("svg").first()).toBeVisible(opened);
  await page.getByRole("button", { name: "Change cover" }).click();
  const dialog = page.getByRole("dialog", { name: "Cover" });
  const png = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 1200;
    canvas.getContext("2d")?.fillRect(0, 0, 800, 1200);
    return canvas.toDataURL("image/png").split(",")[1] as string;
  });
  await dialog.getByLabel("Picture file").setInputFiles({
    name: "cover.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  await expect(dialog).toBeHidden(opened);
  await expect(cover.locator("img")).toHaveAttribute("src", /^blob:/);
  await page.reload();
  await expect(cover.locator("img")).toHaveAttribute("src", /^blob:/, opened);
  await page.getByRole("button", { name: "Change cover" }).click();
  await page.getByRole("button", { name: "Remove this cover" }).click();
  await expect(cover.locator("img")).toHaveCount(0, opened);
});

test("imports a list once, and exports the shelf", async ({ page }) => {
  await open(page, "/media?do=import");
  const dialog = page.getByRole("dialog", { name: "Import and export" });
  await dialog.getByLabel("CSV files").setInputFiles({
    name: "watched.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Name,Year,Watched Date,Rating\nThe Copper Shore,2025,2026-10-12,4"),
  });
  await expect(dialog.getByText("1 to add from Letterboxd")).toBeVisible();
  await accessible(page);
  await dialog.getByRole("button", { name: "Import 1 item" }).click();
  await expect(page.getByText("Added 1 item.")).toBeVisible(opened);
  await expect(shelf(page).getByRole("link", { name: "The Copper Shore" })).toBeVisible();
  await saved(page);

  await page.goto("/media?do=import");
  await dialog.getByLabel("CSV files").setInputFiles({
    name: "diary.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Date,Name,Year,Letterboxd URI,Watched Date,Rating\n2026-10-12,The Copper Shore,2025,https://letterboxd.com/aster-fiction/film/the-copper-shore/1/,2026-10-12,4",
    ),
  });
  await expect(dialog.getByText("1 already on your shelf")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Import items" })).toBeDisabled();
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Export 27 items" }).click();
  expect((await download).suggestedFilename()).toMatch(/^media-\d{4}-\d\d-\d\d\.csv$/);
});

test("the year shows its months, ratings, a goal, a table and a picture to save", async ({
  page,
}) => {
  await open(page, YEAR_PAGE);
  await expect(page.getByRole("region", { name: "Month by month" })).toBeVisible(opened);
  await expect(page.getByRole("region", { name: "Your ratings" })).toBeVisible();
  await page.getByRole("button", { name: "Set a goal" }).click(opened);
  await page.getByLabel("Things to finish").fill("40");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("progressbar", { name: /Goal for/ })).toBeVisible(opened);
  await page.getByText("Show as a table").click();
  await expect(page.getByRole("table")).toBeVisible();
  await accessible(page);
  await page.reload();
  await expect(page.getByRole("progressbar", { name: /Goal for/ })).toBeVisible(opened);
  await page.getByRole("button", { name: "Save as a picture" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("dialog").getByRole("button", { name: /Save/ }).click();
  expect((await download).suggestedFilename()).toMatch(/\.png$/);
});

test.describe("on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true });
  test("three covers stand side by side and adding is within reach", async ({ page }) => {
    await open(page);
    const items = shelf(page).getByRole("listitem");
    await expect(items).toHaveCount(26, opened);
    const tops = await items.evaluateAll((all) =>
      all.slice(0, 4).map((item) => Math.round(item.getBoundingClientRect().top)),
    );
    expect(tops[2]).toBe(tops[0]);
    expect(tops[3]).toBeGreaterThan(tops[0] as number);
    await accessible(page);
    const add = page.getByRole("button", { name: "Add item" });
    const box = await add.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.y).toBeGreaterThan(PHONE.height / 2);
    await add.click();
    await expect(page.getByRole("dialog", { name: "Add to your shelf" })).toBeVisible();
    await accessible(page);
    await page.keyboard.press("Escape");
    await items.first().getByRole("link").click();
    await expect(page.getByRole("button", { name: "Delete", exact: true })).toBeVisible(opened);
    await accessible(page);
    await page.goto(YEAR_PAGE);
    await expect(page.getByRole("region", { name: "Month by month" })).toBeVisible(opened);
    await accessible(page);
  });
});
