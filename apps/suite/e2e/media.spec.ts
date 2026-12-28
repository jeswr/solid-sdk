// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6

import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { serializeSharedMediaList } from "@jeswr/solid-media-log";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { sharedHref } from "../src/apps/media/lib/shared/address";
import { seedDemoSession } from "./demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));

const PHONE = { width: 390, height: 844 };
const opened = { timeout: 60_000 };
const shelf = (page: Page) => page.getByRole("list", { name: "Media items" });
/** What is said once a change was saved. */
const said = (page: Page) => page.locator("[data-media-said]");
const saved = (page: Page) => expect(page.locator(".media-save-status")).toHaveText("", opened);
/** A year in which the samples, which are dated from today, have something finished. */
const YEAR_PAGE = `/media/year?year=${new Date(Date.now() - 8 * 86_400_000).getFullYear()}`;
async function open(page: Page, path = "/media") {
  await page.goto(path);
  // The import dialog can open first, and then hides the page from screen readers.
  await expect(page.getByRole("heading", { level: 1, includeHidden: true })).toBeAttached(opened);
  await expect(page.getByLabel("Loading your shelf")).toHaveCount(0, opened);
}
/** Search is behind a button on phones. */
async function searchFor(page: Page, text: string) {
  const box = page.getByRole("combobox", { name: "Search Media" });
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
  const reached = page.getByLabel("Page reached in Letters from the Moon");
  await expect(reached).toHaveValue("106");
  // Every save used to end in silence for people who can't see the page.
  await expect(said(page)).toHaveText("Letters from the Moon: page 106 of 288", opened);
  await reached.fill("131");
  await reached.press("Enter");
  await expect(said(page)).toHaveText("Letters from the Moon: page 131 of 288", opened);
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
  await expect(page.getByText("Added Lanterns over the Estuary")).toBeVisible(opened);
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
  await page.getByLabel("Review", { exact: true }).fill("A beautiful fictional journey.");
  await page
    .getByLabel("Finished", { exact: true })
    .and(page.locator("[type=date]"))
    .fill("2026-11-11");
  await page.getByRole("heading", { level: 1 }).click();
  await saved(page);
  await accessible(page);
  // Typed just before leaving, so it is saved on the way out.
  await page.getByLabel("Review", { exact: true }).fill("A beautiful fictional journey, twice.");
  await page.getByRole("link", { name: "Back to your shelf" }).click();
  await saved(page);

  await shelf(page).getByRole("link", { name: "Lanterns over the Estuary" }).click();
  await expect(page.getByLabel("Review", { exact: true })).toBeVisible(opened);
  await page.reload();
  await expect(page.getByLabel("Review", { exact: true })).toHaveValue(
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
  const review = page.getByLabel("Review", { exact: true });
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
  await dialog.getByLabel("Export files").setInputFiles({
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
  await dialog.getByLabel("Export files").setInputFiles({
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

test("exports lists separately and restores order, titles and notes once", async ({ page }) => {
  await open(page, "/media?do=import");
  const dialog = page.getByRole("dialog", { name: "Import and export" });
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: /^Export \d+ lists?$/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^media-lists-\d{4}-\d\d-\d\d\.csv$/);
  const text = await readFile(await file.path(), "utf8");
  expect(text).toContain("Before Lisbon.");
  expect(text).not.toContain("Private note");
  const restored = {
    name: "lists.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(text.replaceAll("To watch with Bob", "A rainy weekend")),
  };
  await dialog.getByLabel("Export files").setInputFiles(restored);
  await expect(dialog.getByRole("list", { name: "Lists to add" })).toContainText("A rainy weekend");
  await accessible(page);
  await dialog.getByRole("button", { name: "Import 1 list" }).click();
  await expect(page.getByText("Added 1 list.")).toBeVisible(opened);
  const cards = page.getByRole("main").getByRole("list", { name: "Your lists" });
  await cards.getByRole("link", { name: /A rainy weekend/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "A rainy weekend" })).toBeVisible(
    opened,
  );
  await page.reload();
  const restoredList = page.getByRole("list", { name: "A rainy weekend" });
  const restoredRows = restoredList.getByRole("listitem");
  await expect(restoredRows).toHaveCount(3, opened);
  await placeOf(restoredList, "After the Rain", 1, 3);
  await placeOf(restoredList, "The Last Lighthouse", 2, 3);
  await placeOf(restoredList, "Rua das Flores", 3, 3);
  const titles = await restoredRows.locator(".media-list-item").allTextContents();
  await expect(page.getByRole("list", { name: "A rainy weekend" })).toContainText("Before Lisbon.");
  await open(page, "/media/lists");
  await cards.getByRole("link", { name: /To watch with Bob/ }).click();
  await expect(
    page.getByRole("list", { name: "To watch with Bob" }).locator(".media-list-item"),
  ).toHaveText(titles);
  await open(page, "/media?do=import");
  await dialog.getByLabel("Export files").setInputFiles(restored);
  await expect(dialog.getByText(/left out, as you have/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Import items" })).toBeDisabled();
});

/** A Letterboxd diary with this many fictional films, all finished in the past. */
const diary = (count: number) =>
  [
    "Name,Year,Watched Date,Rating",
    ...Array.from({ length: count }, (_, index) => {
      const name = ["Amber", "Paper", "Winter"][index % 3];
      const day = `${2023 + (index % 3)}-0${1 + (index % 9)}-15`;
      return `${name} Harbour ${index},${1980 + index},${day},${1 + (index % 5)}`;
    }),
  ].join("\n");
async function importFile(page: Page, name: string, text: string, items: number) {
  await open(page, "/media?do=import");
  const dialog = page.getByRole("dialog", { name: "Import and export" });
  await dialog
    .getByLabel("Export files")
    .setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
  await dialog.getByRole("button", { name: `Import ${items} items` }).click();
  await expect(page.getByText(`Added ${items} items.`)).toBeVisible({ timeout: 90_000 });
}

test("a long shelf comes in parts, filters, and is found again where it was left", async ({
  page,
}) => {
  test.slow();
  await importFile(page, "diary.csv", diary(45), 45);
  const whole = page.locator("#shelf");
  // Part of the shelf used to be shown below everything else, out of sight.
  await page.getByRole("button", { name: "Finished", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Up next" })).toHaveCount(0);
  await expect(whole.getByRole("heading", { name: "Everything" })).toBeInViewport();
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByRole("combobox", { name: "Finished in" }).click();
  await page.getByRole("option", { name: "2024" }).click();
  await expect(page.getByRole("button", { name: "Filters (1)" })).toBeVisible();
  await expect(whole.getByText("15 items")).toBeVisible();
  await expect(page).toHaveURL(/finished=2024/);
  await accessible(page);
  await page.getByRole("button", { name: "Clear filters" }).click();

  await page.getByRole("combobox", { name: "Sort by" }).click();
  await page.getByRole("option", { name: "Title" }).click();
  await expect(page).toHaveURL("/media?status=finished&sort=title");
  await expect(page.getByRole("combobox", { name: "Finished in" })).toHaveText("Any year");
  await page
    .getByRole("navigation", { name: "Jump to" })
    .getByRole("button", { name: "W", exact: true })
    .click();
  const film = whole.getByRole("link", { name: "Winter Harbour 26" });
  await film.scrollIntoViewIfNeeded();
  await expect(film).toBeInViewport();
  await accessible(page);
  await film.click();
  // The page used to open part of the way down, and Back used to go to the top of the shelf.
  await expect(page.getByRole("link", { name: "Back to your shelf" })).toBeInViewport(opened);
  await page.goBack();
  await expect(film).toBeInViewport(opened);
  await expect(film).toBeFocused();
});

test("a film is watched again with its own date, and stands on the shelf once", async ({
  page,
}) => {
  await open(page);
  await shelf(page).getByRole("link", { name: "Canal Street" }).click();
  await page.getByRole("button", { name: "Watched again" }).click();
  const dialog = page.getByRole("dialog", { name: "Watched Canal Street again" });
  await dialog.getByRole("slider", { name: "Rating" }).press("5");
  await accessible(page);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden(opened);
  await expect(page.getByText("This one")).toBeVisible();
  await page.getByRole("link", { name: "Back to your shelf" }).click();
  await expect(shelf(page).getByRole("link", { name: "Canal Street" })).toHaveCount(1);
  await expect(shelf(page).getByRole("listitem").filter({ hasText: "Canal Street" })).toContainText(
    "Watched 2 times",
  );
});

test("what was typed is kept when a tap or Back would close the form", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add item" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add to your shelf" });
  const title = dialog.getByLabel("Title", { exact: true });
  await title.fill("Half a title");
  // Both used to throw it away, and Back left Media as well.
  await page.mouse.click(3, 300);
  await expect(dialog.getByText("Discard what you entered?")).toBeVisible();
  await accessible(page);
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog.getByText("Discard what you entered?")).toHaveCount(0);
  await page.goBack();
  await expect(dialog.getByText("Discard what you entered?")).toBeVisible();
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(title).toHaveValue("Half a title");
  await dialog.getByRole("button", { name: "Close" }).click();
  await dialog.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/media$/);
});

test("a form's title and buttons stay clear of the close button and of what was just said", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  // A list used to line up with the pages above it, as if it were one of them.
  const nav = page.getByRole("navigation", { name: "Media", exact: true });
  const icon = await nav
    .getByRole("link", { name: /^Lists/ })
    .locator("svg")
    .boundingBox();
  const range = (link: Element) => {
    const text = document.createRange();
    text.selectNodeContents(link);
    return Array.from(text.getClientRects(), (part) => [
      part.left,
      part.top,
      part.right,
      part.bottom,
    ]);
  };
  const named = await nav.getByRole("link", { name: "To watch with Bob" }).evaluate(range);
  expect(Math.max(...named.map(([left]) => left as number))).toBeGreaterThan(
    (icon?.x as number) + (icon?.width as number),
  );
  await page.getByRole("button", { name: "Finished Night Ferry" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden(opened);
  const said = page.locator("[data-sonner-toast]").first();
  await expect(said).toBeVisible();
  await page.getByRole("button", { name: "Add item" }).first().click();
  // It used to lie over Add and Cancel while it was on the screen.
  await expect(async () => {
    const toast = await said.boundingBox();
    const form = await page.getByRole("dialog").boundingBox();
    expect((toast?.x as number) + (toast?.width as number)).toBeLessThanOrEqual(form?.x as number);
  }).toPass({ timeout: 3_000 });
  await page.keyboard.press("Escape");

  await page.setViewportSize(PHONE);
  await page.getByRole("button", { name: "Finished Lisbon on Foot" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden(opened);
  await expect(said).toContainText("Lisbon on Foot");
  await page.getByRole("button", { name: "Add item" }).first().click();
  await expect(async () => {
    const toast = await said.boundingBox();
    const field = await page.getByRole("dialog").getByLabel("Title", { exact: true }).boundingBox();
    expect(toast?.y).toBeGreaterThanOrEqual(0);
    expect((toast?.y as number) + (toast?.height as number)).toBeLessThanOrEqual(
      field?.y as number,
    );
  }).toPass({ timeout: 3_000 });
  await page.keyboard.press("Escape");
  await shelf(page).getByRole("link", { name: "The Last Lighthouse" }).click();
  await page.getByRole("button", { name: "Watched again" }).click();
  const dialog = page.getByRole("dialog", { name: "Watched The Last Lighthouse again" });
  const close = await dialog.getByRole("button", { name: "Close" }).boundingBox();
  const title = await dialog.getByRole("heading").first().evaluate(range);
  expect(Math.max(...title.map(([, , right]) => right as number))).toBeLessThanOrEqual(
    close?.x as number,
  );
});

test("with the keyboard open on a phone, saving stays in view in every form", async ({ page }) => {
  test.slow();
  await page.setViewportSize(PHONE);
  /** The keyboard lies over the page, as in Safari, or makes it shorter, as in some apps. */
  const keyboard = async (way: "over" | "shorter" | "closed") => {
    await page.setViewportSize(way === "shorter" ? { width: 390, height: 450 } : PHONE);
    await page.evaluate(
      (height) => {
        const view = window.visualViewport as VisualViewport;
        Object.defineProperty(view, "height", { configurable: true, get: () => height });
        view.dispatchEvent(new Event("resize"));
      },
      way === "closed" ? PHONE.height : 450,
    );
  };
  const dialog = page.getByRole("dialog");
  /** Every field in turn, with the button that saves in view and not over the field. */
  const reachable = async (save: string) => {
    const button = dialog.getByRole("button", { name: save, exact: true });
    for (const way of ["over", "shorter"] as const) {
      const fields = dialog.locator("input:not([type=radio], [type=file]), textarea");
      for (let index = 0; index < (await fields.count()); index++) {
        const field = fields.nth(index);
        if (!(await field.isVisible())) continue;
        await field.focus();
        await keyboard(way);
        await expect(async () => {
          const at = await button.boundingBox();
          const typing = await field.boundingBox();
          expect(at && at.y + at.height).toBeLessThanOrEqual(450);
          expect(at?.y).toBeGreaterThanOrEqual(0);
          expect(typing?.y).toBeGreaterThanOrEqual(0);
          expect(typing?.y).toBeLessThan(at?.y as number);
        }).toPass({ timeout: 5_000 });
        await keyboard("closed");
      }
    }
  };
  const leave = async () => {
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  };
  await open(page);
  await page.getByRole("button", { name: "Add item" }).first().click();
  await dialog.getByRole("radio", { name: "TV series" }).check();
  await dialog.getByRole("radio", { name: "Watching" }).check();
  await dialog.getByText("More details").click();
  await reachable("Add");
  await dialog.getByRole("button", { name: "Close" }).click();
  await dialog.getByRole("button", { name: "Discard", exact: true }).click();
  await page.getByRole("button", { name: "Finished Night Ferry" }).click();
  await reachable("Save");
  await leave();
  await page.locator("#shelf").getByRole("link", { name: "Paper Moons" }).first().click();
  await page.getByRole("button", { name: "Edit details" }).click();
  await reachable("Save");
  await leave();
  await page.getByRole("button", { name: "Add to list" }).click();
  await dialog.getByRole("button", { name: "New list" }).click();
  await reachable("Done");
  // The name of a list used to be lost when Back closed the form.
  await dialog.getByLabel("Name of the new list").fill("Half a name");
  await page.goBack();
  await expect(dialog.getByText("Discard what you entered?")).toBeVisible();
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog.getByLabel("Name of the new list")).toHaveValue("Half a name");
  await dialog.getByRole("button", { name: "Close" }).click();
  await dialog.getByRole("button", { name: "Discard", exact: true }).click();
  await open(page, "/media/lists");
  await page.getByRole("button", { name: "New list" }).first().click();
  await reachable("Create");
  await leave();
  await page
    .getByRole("main")
    .getByRole("link", { name: /To watch with Bob/ })
    .click();
  await menu(page, "The Last Lighthouse", "Add a note");
  await reachable("Save");
  await leave();
  await open(page, "/media/year");
  await page.getByRole("button", { name: "Set a goal", exact: true }).click(opened);
  await expect(dialog.getByRole("combobox", { name: "Count" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByLabel("Things to finish")).toBeFocused();
  await reachable("Save");
});

test("single keys add, edit, finish and list, and are named under ?", async ({ page }) => {
  await open(page);
  const dialog = page.getByRole("dialog");
  await page.keyboard.press("c");
  await expect(dialog.getByLabel("Title", { exact: true })).toBeFocused();
  // In a form they are letters.
  await page.keyboard.type("celf");
  await expect(dialog.getByLabel("Title", { exact: true })).toHaveValue("celf");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.getByRole("button", { name: "Discard", exact: true }).click();
  await page.getByRole("article").getByRole("link", { name: "Night Ferry" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Night Ferry" })).toBeVisible();
  for (const [key, name] of [
    ["e", "Edit details"],
    ["l", "Add to a list"],
    ["f", "Finished Night Ferry"],
  ] as const) {
    await page.keyboard.press(key);
    await expect(page.getByRole("dialog", { name })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }
  await page.keyboard.press("?");
  for (const label of ["Add item", "Edit details", "Add to a list", "Mark as finished"])
    await expect(dialog.getByText(label, { exact: true })).toBeVisible();
});

test("a book is filled in from Open Library, only once that is allowed", async ({ page }) => {
  const asked: { url: string; headers: Record<string, string> }[] = [];
  let down = true;
  await page.route(/^https:\/\/(covers\.)?openlibrary\.org\//, async (route) => {
    const request = route.request();
    asked.push({ url: request.url(), headers: await request.allHeaders() });
    if (down) return route.abort();
    const headers = { "access-control-allow-origin": "*" };
    if (request.url().includes("/b/id/")) {
      const png = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 200;
        canvas.height = 300;
        canvas.getContext("2d")?.fillRect(0, 0, 200, 300);
        return canvas.toDataURL("image/png").split(",")[1] as string;
      });
      return route.fulfill({ headers, contentType: "image/png", body: Buffer.from(png, "base64") });
    }
    return route.fulfill({
      headers,
      json: {
        docs: [
          {
            key: "/works/OL1W",
            title: "The Lantern Keeper",
            author_name: ["Oda Finch"],
            first_publish_year: 1987,
            cover_i: 7,
          },
        ],
      },
    });
  });
  await open(page, "/media?kind=book");
  await page.getByRole("button", { name: "Add item" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add to your shelf" });
  await dialog.getByLabel("Title", { exact: true }).fill("lantern keeper");
  const look = dialog.getByRole("button", { name: "Look up details" });
  await look.click();
  await expect(
    dialog.getByText("Look up its author, year, number of pages and cover on Open Library?"),
  ).toBeVisible();
  await accessible(page);
  expect(asked).toEqual([]);
  await dialog.getByRole("button", { name: "Allow and look up" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Couldn't reach Open Library");
  down = false;
  await look.click();
  await dialog.getByRole("button", { name: /The Lantern Keeper/ }).click();
  await expect(dialog.getByRole("img", { name: "Cover found" })).toBeVisible();
  await expect(dialog.getByLabel("Author")).toHaveValue("Oda Finch");
  await accessible(page);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden(opened);
  for (const { headers } of asked) {
    expect(headers.cookie).toBeUndefined();
    expect(headers.referer).toBeUndefined();
    expect(headers.authorization).toBeUndefined();
  }
  await saved(page);
  await page.locator("#shelf").getByRole("link", { name: "The Lantern Keeper" }).click();
  await expect(page.getByText("Book · 1987")).toBeVisible(opened);
  await expect(page.getByRole("link", { name: /^Open Library/ })).toHaveAttribute(
    "href",
    "https://openlibrary.org/works/OL1W",
  );
  await page.reload();
  await expect(page.locator(".media-item-cover .media-cover img")).toHaveAttribute(
    "src",
    /^blob:/,
    opened,
  );
});

test("an old export says which rows match changed items, and skips them", async ({ page }) => {
  await open(page);
  await shelf(page).getByRole("link", { name: "Canal Street" }).click();
  const day = await page
    .getByLabel("Finished", { exact: true })
    .and(page.locator("[type=date]"))
    .inputValue();
  const old = [
    "Title,Kind,Status,Year,Creator,Finished,Rating",
    `Canal Street,film,finished,2019,Lotte Maes,${day},1`,
    "Slate and Salt,film,want,2024,,,",
  ].join("\n");
  await open(page, "/media?do=import");
  const dialog = page.getByRole("dialog", { name: "Import and export" });
  await dialog
    .getByLabel("Export files")
    .setInputFiles({ name: "media.csv", mimeType: "text/csv", buffer: Buffer.from(old) });
  await expect(dialog.getByText(/1 row matches an item on your shelf/)).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "Skip it" })).toBeChecked();
  await accessible(page);
  await dialog.getByRole("button", { name: "Import 1 item" }).click();
  await expect(page.getByText("Added 1 item. 1 already on your shelf.")).toBeVisible(opened);
  await expect(shelf(page).getByRole("link", { name: "Slate and Salt" })).toBeVisible();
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
  // Books alone, as most reading goals are.
  await page.getByRole("button", { name: "Add another goal" }).click();
  await page.getByRole("combobox", { name: "Count" }).click();
  await page.getByRole("option", { name: "Books" }).click();
  await page.getByLabel("Books to finish").fill("12");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("progressbar", { name: /Goal for \d{4}, Books/ })).toBeVisible(
    opened,
  );
  await accessible(page);
  await page.reload();
  await expect(page.getByRole("progressbar", { name: /Goal for/ })).toHaveCount(2, opened);
  await page.locator(".media-year").getByRole("link", { name: "Books", exact: true }).click();
  await expect(page.getByRole("progressbar", { name: /Goal for/ })).toHaveCount(1);
  await expect(page.locator(".media-year-total")).not.toContainText("film");
  await page.locator(".media-year").getByRole("link", { name: "All", exact: true }).click();
  await page.getByRole("button", { name: "Save as a picture" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("dialog").getByRole("button", { name: /Save/ }).click();
  expect((await download).suggestedFilename()).toMatch(/\.png$/);
});

test("goals carry forward by choice, Back keeps the number, and finished years compare by kind", async ({
  page,
}) => {
  test.slow();
  const history = [
    "Title,Kind,Status,Finished,Rating",
    "White Cliff,film,finished,2002-07-22,4",
    "Black Hill,book,finished,2003-02-02,5",
    "Blue Sky,film,finished,2004-02-02,4",
    "Gold Dust,book,finished,2004-02-03,3",
    "Sand Castle,book,finished,2004-03-01,5",
  ];
  await importFile(page, "media.csv", history.join("\n"), 5);
  const goal = page.getByRole("dialog", { name: /Goal for/ });
  const setGoal = () => page.getByRole("button", { name: "Set a goal", exact: true }).click(opened);
  const number = goal.getByLabel("Things to finish");
  const save = () => goal.getByRole("button", { name: "Save", exact: true }).click();
  await open(page, "/media/year?year=2003");
  await setGoal();
  await number.fill("4");
  await save();
  await expect(page.getByRole("progressbar", { name: "Goal for 2003" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );
  await open(page, "/media/year?year=2004");
  await setGoal();
  await number.fill("12");
  await page.goBack();
  await goal.getByRole("button", { name: "Keep editing" }).click();
  await expect(number).toHaveValue("12");
  await goal.getByRole("button", { name: "Use the 2003 goal of 4" }).click();
  await expect(number).toHaveValue("4");
  await accessible(page);
  await save();
  await expect(page.getByRole("progressbar", { name: "Goal for 2004" })).toHaveAttribute(
    "aria-valuenow",
    "3",
  );
  await page.reload();
  const compare = page.getByRole("region", { name: "Compare years" });
  await expect(compare).toContainText("2 more finished in 2004 than in 2003", opened);
  for (const year of ["2003", "2004"])
    await expect(compare.getByRole("region", { name: year })).toContainText("Year goal4");
  await compare.getByRole("combobox", { name: "Compare with" }).click();
  await page.getByRole("option", { name: "2002" }).click();
  await expect(compare).toContainText("2 more finished in 2004 than in 2002");
  await page
    .getByRole("navigation", { name: "Kinds" })
    .getByRole("link", { name: "Books", exact: true })
    .click();
  await expect(compare.getByRole("region", { name: "2004" })).toContainText("2 finished");
  await expect(compare).not.toContainText("Films");
  await accessible(page);
});

test("the diary lists what was finished by day, and logs a film from the list as seen", async ({
  page,
}) => {
  await open(page);
  // A film on the list used to be started, as if it took days.
  await page.getByRole("button", { name: "Watched After the Rain" }).click();
  const finish = page.getByRole("dialog", { name: "Finished After the Rain" });
  await finish.getByRole("slider", { name: "Rating" }).press("4");
  await finish.getByLabel("Review", { exact: true }).fill("Worth the wait.");
  await finish.getByRole("button", { name: "Save", exact: true }).click();
  await expect(finish).toBeHidden(opened);
  await page.getByRole("link", { name: "Open the diary" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Diary \d{4}$/ })).toBeVisible(opened);
  const latest = page.locator(".media-diary-month").first().getByRole("link").first();
  await expect(latest).toContainText("After the Rain");
  await expect(latest).toContainText("Worth the wait.");
  await accessible(page);

  // Something already on the shelf used to be added beside itself, without its director or year.
  await page.getByRole("button", { name: "Add item" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add to your shelf" });
  await expect(dialog.getByRole("radio", { name: "Finished" })).toBeChecked();
  await dialog.getByLabel("Title", { exact: true }).fill("rua das flores");
  await expect(dialog.getByText("want to watch. This updates it.")).toBeVisible();
  await accessible(page);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden(opened);
  await expect(page.getByText("Updated Rua das Flores")).toBeVisible(opened);
  const film = page.locator(".media-diary").getByRole("link", { name: /Rua das Flores/ });
  await expect(film).toHaveCount(1);
  await expect(film).toContainText("Inês Tavares");

  await page.locator(".media-diary").getByRole("link", { name: "Books", exact: true }).click();
  await expect(film).toHaveCount(0);
  await expect(page).toHaveURL(/kind=book/);
  const book = page.locator(".media-diary-entry").last();
  await book.click();
  await expect(page.getByRole("button", { name: "Edit details" })).toBeVisible(opened);
  await page.goBack();
  await expect(book).toBeFocused(opened);
});

test("adding a title that is under way shows its notes, says what it does, and can be undone", async ({
  page,
}) => {
  await open(page);
  const dialog = page.getByRole("dialog", { name: "Add to your shelf" });
  const title = dialog.getByLabel("Title", { exact: true });
  const add = async (name: string) => {
    await page.getByRole("button", { name: "Add item" }).first().click();
    await title.fill(name);
  };
  const save = async () => {
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden(opened);
    await saved(page);
  };
  await add("The Reed Clock");
  await dialog.getByRole("radio", { name: "Book" }).check();
  await dialog.getByRole("radio", { name: "Reading" }).check();
  await dialog.getByText("More details").click();
  await dialog.getByLabel("Author").fill("Mara Quill");
  await dialog.getByLabel("Review", { exact: true }).fill("Slow start.");
  await save();

  // The notes used to be replaced without having been shown.
  await add("the reed clock");
  await dialog.getByRole("radio", { name: "Book" }).check();
  await expect(dialog.getByText("reading. This updates it.")).toBeVisible();
  await dialog.getByRole("radio", { name: "Finished" }).check();
  const notes = dialog.getByLabel("Review", { exact: true });
  await expect(notes).toHaveValue("Slow start.");
  await accessible(page);
  await notes.fill("Slow start. Great end.");
  // Another author's book of the same name used to overwrite this one.
  await dialog.getByText("More details").click();
  await dialog.getByLabel("Author").fill("Ivo Lund");
  await expect(dialog.getByText("This updates it.")).toHaveCount(0);
  await dialog.getByLabel("Author").fill("Mara Quill");
  await expect(dialog.getByText("This updates it.")).toBeVisible();
  await save();
  await expect(page.getByText("Updated The Reed Clock")).toBeVisible();
  const book = page.locator("#shelf").getByRole("link", { name: "The Reed Clock" });
  await expect(book).toHaveCount(1);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await saved(page);
  await book.click();
  await expect(page.getByLabel("Review", { exact: true })).toHaveValue("Slow start.", opened);
  await expect(page.getByRole("radio", { name: "Reading" })).toBeChecked();
});

test("Ctrl+Z right after a deletion brings back what was deleted last", async ({ page }) => {
  await open(page);
  for (const name of ["Canal Street", "Rua das Flores"]) {
    await shelf(page).getByRole("link", { name }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(shelf(page).getByRole("link", { name })).toHaveCount(0, opened);
  }
  // The first one used to come back when the second was still being deleted.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(shelf(page).getByRole("link", { name: "Rua das Flores" })).toBeVisible(opened);
  await expect(shelf(page).getByRole("link", { name: "Canal Street" })).toHaveCount(0);
});

test("search finds what is on the shelf while typing, without its accents", async ({ page }) => {
  await open(page);
  await expect(shelf(page).getByRole("listitem")).toHaveCount(26, opened);
  const box = page.getByRole("combobox", { name: "Search Media" });
  if (!(await box.isVisible()))
    await page.getByRole("button", { name: "Search Media" }).first().click();
  await box.pressSequentially("ines tav");
  await page
    .getByRole("group", { name: "Matches in Media" })
    .getByRole("option", { name: /Rua das Flores/ })
    .click(opened);
  await expect(page.getByRole("heading", { level: 1, name: "Rua das Flores" })).toBeVisible(opened);
  await open(page);
  await searchFor(page, "ines");
  await expect(shelf(page).getByRole("listitem")).toHaveCount(1);
});

test("a new item is added and never called a duplicate of itself", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    new MutationObserver(() => {
      for (const region of document.querySelectorAll("[role=status]"))
        if (region.textContent && heard.at(-1) !== region.textContent)
          heard.push(region.textContent);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await page.getByRole("button", { name: "Add item" }).first().click();
  await page.keyboard.type("Zeb film");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Added Zeb film")).toBeVisible(opened);
  const heard = await page.evaluate(() => (window as unknown as { heard: string[] }).heard);
  expect(heard.join("\n")).not.toContain("Already on your shelf");
});

test("a cover is pasted from the clipboard", async ({ page }) => {
  await open(page);
  await shelf(page).getByRole("link", { name: "Canal Street" }).click();
  await page.getByRole("button", { name: "Change cover" }).click(opened);
  await expect(page.getByRole("button", { name: "Upload a picture" })).toBeEnabled(opened);
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 200;
    canvas.height = 300;
    canvas.getContext("2d")?.fillRect(0, 0, 200, 300);
    const picture = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([picture as Blob], "image.png", { type: "image/png" }));
    document.activeElement?.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  await expect(page.getByRole("dialog")).toBeHidden(opened);
  await expect(page.locator(".media-item-cover .media-cover img")).toHaveAttribute(
    "src",
    /^blob:/,
    opened,
  );
});

test("a whole ZIP from Letterboxd and a Netflix history are read as they come", async ({
  page,
}) => {
  await open(page, "/media?do=import");
  const dialog = page.getByRole("dialog", { name: "Import and export" });
  const zip = zipSync({
    "letterboxd-aster/diary.csv": strToU8(
      "Name,Year,Watched Date,Rating\nThe Paper Pier,2020,2026-10-12,4.5",
    ),
    "letterboxd-aster/watchlist.csv": strToU8("Name,Year\nNext Winter,2027"),
    "letterboxd-aster/likes/films.csv": strToU8("Name,Year\nLiked Only,2001"),
  });
  await dialog.getByLabel("Export files").setInputFiles({
    name: "letterboxd-aster.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(zip),
  });
  await expect(dialog.getByText("2 to add from Letterboxd")).toBeVisible();
  await expect(dialog.getByText("Liked Only")).toHaveCount(0);
  await dialog.getByLabel("Export files").setInputFiles({
    name: "NetflixViewingHistory.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "Title,Date",
        '"Tide Tables: Season 2: Slack Water","12/20/26"',
        '"Tide Tables: Season 2: Neap","12/19/26"',
        '"The Glass Mile","12/1/26"',
        '"Old Mooring: Season 1: Rope","3/9/26"',
      ].join("\n"),
    ),
  });
  await expect(dialog.getByText("3 to add from Netflix")).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "Count 1 series as finished" })).toBeChecked();
  await accessible(page);
  await dialog.getByRole("button", { name: "Import 3 items" }).click();
  await expect(page.getByText("Added 3 items.")).toBeVisible(opened);
  await expect(page.getByLabel("Episode reached in Tide Tables")).toHaveValue("2");
});

test("an empty date says that it isn't set", async ({ page }) => {
  await open(page);
  await shelf(page).getByRole("link", { name: "Canal Street" }).click();
  // Safari shows today's date in an empty field.
  const started = page.locator(".media-date").filter({ hasText: "Started" });
  await expect(started.getByText("Not set")).toBeVisible(opened);
  // Its label must not push it out of line with the date beside it.
  const top = async (name: string) =>
    (await page.locator(".media-date").filter({ hasText: name }).locator("input").boundingBox())?.y;
  if ((page.viewportSize()?.width ?? 0) > 1000)
    expect(await top("Started")).toBeCloseTo((await top("Finished")) ?? -1, 0);
  await started.getByLabel("Started").fill("2026-01-02");
  await expect(started.getByText("Not set")).toHaveCount(0);
});

test.describe("on the smallest screens", () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test("nothing is wider than the page", async ({ page }) => {
    for (const path of [
      "/media",
      "/media?status=want&sort=mine",
      "/media/diary",
      "/media/lists",
      YEAR_PAGE,
    ]) {
      await open(page, path);
      // The frame scrolls inside the window, so the window's own width says nothing.
      expect(
        await page.locator(".suite-main").evaluate((main) => main.scrollWidth - main.clientWidth),
      ).toBeLessThanOrEqual(0);
    }
  });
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

const row = (list: Locator, name: string) => list.getByRole("listitem").filter({ hasText: name });
/** Where something stands in a list, by the number its handle says. */
const placeOf = (list: Locator, name: string, position: number, of: number) =>
  expect(
    list.getByRole("button", { name: `Move ${name}, position ${position} of ${of}`, exact: true }),
  ).toBeVisible(opened);
async function menu(page: Page, title: string, item: string) {
  await page.getByRole("button", { name: `More actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}
/** Drags something by its handle, as a mouse does, to where another one stands. */
async function drag(page: Page, handle: Locator, to: Locator) {
  await handle.scrollIntoViewIfNeeded();
  const from = await handle.boundingBox();
  const target = await to.boundingBox();
  if (!from || !target) throw new Error("Nothing to drag");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 12, { steps: 3 });
  await page.mouse.move(from.x + from.width / 2, target.y + target.height / 2, { steps: 8 });
  await page.mouse.up();
}

test("a list is made, filled by typing, put in order, noted on, and survives a reload", async ({
  page,
}) => {
  test.slow();
  await open(page, "/media/lists");
  const lists = page.getByRole("main").getByRole("list", { name: "Your lists" });
  await expect(lists.getByRole("link", { name: /To watch with Bob/ })).toContainText(
    "3 titles · 1 finished",
    opened,
  );
  await accessible(page);
  await page.getByRole("button", { name: "New list" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("For the long flight");
  await dialog.getByLabel("Description").fill("Nothing sad.");
  await accessible(page);
  await page.keyboard.press("Tab");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "For the long flight" })).toBeVisible(
    opened,
  );
  await expect(page.getByText("Nothing on it yet")).toBeVisible();
  await accessible(page);

  const add = page.getByRole("combobox", { name: "Add a title to this list" });
  for (const title of ["Paper Moons", "Canal Street", "The Salt Road"]) {
    await add.fill(title.toLowerCase());
    await expect(page.getByRole("option", { name: new RegExp(title) })).toBeVisible();
    await add.press("Enter");
    await expect(page.getByText(`Added ${title}`)).toBeVisible(opened);
  }
  // Something that isn't on the shelf goes on both.
  await add.fill("Cloud Atlas of Porto");
  await page.getByRole("option", { name: /Add “Cloud Atlas of Porto”/ }).click();
  await expect(dialog.getByLabel("Title", { exact: true })).toHaveValue("Cloud Atlas of Porto");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden(opened);
  const list = page.getByRole("list", { name: "For the long flight" });
  await placeOf(list, "Cloud Atlas of Porto", 4, 4);
  await expect(page.getByText("3 of 4 finished")).toBeVisible();
  // Seen: said from the list itself.
  await menu(page, "Cloud Atlas of Porto", "Mark as finished");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("4 of 4 finished")).toBeVisible(opened);

  await list.getByRole("button", { name: "Move Paper Moons, position 1 of 4" }).focus();
  await page.keyboard.press("ArrowDown");
  await placeOf(list, "Paper Moons", 2, 4);
  await expect(page.locator("[data-media-moved]")).toHaveText(
    "Moved Paper Moons to position 2 of 4",
  );
  await page.keyboard.press("End");
  await placeOf(list, "Paper Moons", 4, 4);
  await expect(
    list.getByRole("button", { name: "Move Paper Moons, position 4 of 4" }),
  ).toBeFocused();
  await menu(page, "Paper Moons", "Move to top");
  await placeOf(list, "Paper Moons", 1, 4);
  await menu(page, "Paper Moons", "Add a note");
  await dialog.getByLabel("Why is it on this list?").fill("Better the second time");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(row(list, "Paper Moons")).toContainText("Better the second time", opened);
  await saved(page);
  await accessible(page);
  await page.reload();
  await placeOf(list, "Paper Moons", 1, 4);
  await expect(row(list, "Paper Moons")).toContainText("Better the second time");
});

test("a list is dragged into order, shown as covers, renamed and deleted, with Undo", async ({
  page,
}) => {
  test.slow();
  await open(page, "/media/lists");
  await page
    .getByRole("main")
    .getByRole("list", { name: "Your lists" })
    .getByRole("link", { name: /To watch with Bob/ })
    .click(opened);
  const list = page.getByRole("list", { name: "To watch with Bob" });
  await placeOf(list, "After the Rain", 1, 3);
  await drag(
    page,
    list.getByRole("button", { name: /^Move Rua das Flores/ }),
    list.getByRole("listitem").first(),
  );
  await placeOf(list, "Rua das Flores", 1, 3);
  await placeOf(list, "After the Rain", 2, 3);

  await menu(page, "After the Rain", "Remove from this list");
  await expect(list.getByRole("listitem")).toHaveCount(2, opened);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await placeOf(list, "After the Rain", 2, 3);
  await expect(row(list, "After the Rain")).toContainText("Bob has wanted to see this");

  await page.getByRole("button", { name: "Show as covers" }).click();
  await expect(page).toHaveURL(/view=covers/);
  await list.getByRole("button", { name: "Move Rua das Flores, position 1 of 3" }).focus();
  await page.keyboard.press("ArrowRight");
  await placeOf(list, "Rua das Flores", 2, 3);
  await accessible(page);

  await page.getByRole("button", { name: "Edit name and description" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit list" });
  await dialog.getByLabel("Name").fill("Sundays with Bob");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sundays with Bob" })).toBeVisible(
    opened,
  );
  await page.getByRole("button", { name: "Delete list" }).click();
  await expect(page).toHaveURL(/\/media\/lists$/, opened);
  await expect(page.getByRole("heading", { name: "Make a list" })).toBeVisible();
  await expect(page.getByText("Deleted 'Sundays with Bob'")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).first().click();
  await page
    .getByRole("link", { name: /Sundays with Bob/ })
    .last()
    .click(opened);
  await placeOf(page.getByRole("list", { name: "Sundays with Bob" }), "After the Rain", 1, 3);
});

test("an item, or several from the shelf, are put on lists, which keep one that is deleted", async ({
  page,
}) => {
  await open(page);
  await shelf(page).getByRole("link", { name: "Canal Street" }).click();
  await page.getByRole("button", { name: "Add to list" }).click();
  const dialog = page.getByRole("dialog", { name: "Add to a list" });
  const bob = dialog.getByRole("button", { name: /To watch with Bob/ });
  await expect(bob).toHaveAttribute("aria-pressed", "false");
  await bob.click();
  await expect(bob).toHaveAttribute("aria-pressed", "true", opened);
  await expect(dialog.getByText("Added Canal Street to 'To watch with Bob'")).toBeVisible();
  await accessible(page);
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.getByRole("definition").getByRole("link", { name: "To watch with Bob" }).click();
  const list = page.getByRole("list", { name: "To watch with Bob" });
  await placeOf(list, "Canal Street", 4, 4);

  await list.getByRole("link", { name: /Canal Street/ }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Deleted 'Canal Street'")).toBeVisible(opened);
  await open(page, "/media/lists");
  await page
    .getByRole("main")
    .getByRole("list", { name: "Your lists" })
    .getByRole("link")
    .last()
    .click(opened);
  await expect(row(list, "Canal Street")).toContainText("Not on your shelf", opened);

  await open(page);
  await page.getByRole("button", { name: "Select several" }).click();
  await shelf(page).getByRole("checkbox", { name: "Paper Moons" }).check();
  await shelf(page).getByRole("checkbox", { name: "Tessellate" }).check();
  const bar = page.getByRole("region", { name: "Selected items" });
  await expect(bar.getByRole("status")).toHaveText("2 selected");
  await accessible(page);
  await bar.getByRole("button", { name: "Add to list" }).click();
  await dialog.getByRole("button", { name: "New list" }).click();
  await dialog.getByLabel("Name of the new list").fill("Favourites");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog.getByText("Added 2 titles to 'Favourites'")).toBeVisible(opened);
  await dialog.getByRole("button", { name: "Done" }).click();
  await bar.getByRole("button", { name: "Done" }).click();
  await expect(bar).toHaveCount(0);
});

test("what is next keeps an order, and starting something takes it out until it is undone", async ({
  page,
}) => {
  test.slow();
  await open(page);
  const next = page.getByRole("region", { name: "Up next" });
  const mine = page.getByRole("list", { name: "Up next, in your order" });
  await expect(next.getByRole("listitem")).toHaveCount(5, opened);
  // On phones the row scrolls sideways under the finger, and is put in order on its own page.
  const narrow = (page.viewportSize()?.width ?? 0) < 768;
  if (narrow) await next.getByRole("link", { name: "Change order" }).click();
  const first = narrow ? mine : next;
  await placeOf(first, "After the Rain", 1, 5);
  await placeOf(first, "The Greenhouse Year", 4, 5);
  await first.getByRole("button", { name: /^Move The Greenhouse Year/ }).focus();
  await page.keyboard.press("Home");
  await placeOf(first, "The Greenhouse Year", 1, 5);
  await saved(page);
  if (!narrow) await next.getByRole("link", { name: "Change order" }).click();
  await placeOf(mine, "The Greenhouse Year", 1, 5);
  await expect(page.getByRole("combobox", { name: "Sort by" })).toHaveText("My order");
  await drag(
    page,
    mine.getByRole("button", { name: /^Move Rua das Flores/ }),
    row(mine, "After the Rain"),
  );
  await placeOf(mine, "Rua das Flores", 2, 5);
  await saved(page);
  await accessible(page);

  await page.reload();
  await placeOf(mine, "The Greenhouse Year", 1, 5);
  await placeOf(mine, "Rua das Flores", 2, 5);
  await mine.getByRole("button", { name: "Start The Greenhouse Year" }).click();
  await placeOf(mine, "Rua das Flores", 1, 4);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await placeOf(mine, "The Greenhouse Year", 1, 5);
  await placeOf(mine, "Rua das Flores", 2, 5);
});

test("a series is followed by season and episode, and goes to the next season", async ({
  page,
}) => {
  await open(page);
  const card = page.getByRole("article").filter({ hasText: "Signal Station" }).first();
  await expect(card).toContainText("Season 2");
  await expect(card).toContainText("of 8");
  await expect(card.getByRole("progressbar")).toHaveAttribute(
    "aria-valuetext",
    "50%, season 2, episode 4 of 8",
  );
  const place = page.getByLabel("Episode reached in Signal Station");
  await place.fill("9");
  await place.press("Enter");
  // Nothing used to say why a number went back to what it was.
  await expect(card.getByRole("alert")).toContainText("past the last one, 8");
  await expect(place).toHaveValue("9");
  await accessible(page);
  await place.fill("8");
  await place.press("Enter");
  await expect(said(page)).toHaveText("Signal Station: season 2, episode 8 of 8", opened);
  await card.getByRole("button", { name: "Start season 3 of Signal Station" }).click();
  await expect(place).toHaveValue("0", opened);
  await expect(card).toContainText("Season 3");
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(place).toHaveValue("8", opened);
  await card.getByRole("link", { name: "Signal Station" }).click();
  await expect(page.getByLabel("Episodes in the season")).toHaveValue("8", opened);
  await page.getByRole("button", { name: "Start season 3" }).click();
  await expect(page.getByLabel("Season", { exact: true })).toHaveValue("3", opened);
  await accessible(page);
});

test("a book says how much of it is read, takes a percentage, and explains its length", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("link", { name: "Letters from the Moon", exact: true }).first().click();
  const reached = page.getByLabel("Page", { exact: true });
  await expect(reached).toHaveValue("96", opened);
  const percent = page.getByLabel("Percentage read");
  await expect(percent).toHaveValue("33");
  await percent.fill("50");
  await percent.press("Enter");
  await expect(reached).toHaveValue("144", opened);
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
  await accessible(page);
  await page.getByRole("button", { name: "Edit details" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit details" });
  await dialog.getByLabel("Number of pages").fill("100");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Page 144 is past the last one, 100. Change one of the two.",
  );
  await dialog.getByLabel("Number of pages").fill("300");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden(opened);
  await expect(page.getByText("Book · 2023 · 300 pages")).toBeVisible();
});

test("a private note stands apart from the review and goes along in the export", async ({
  page,
}) => {
  await open(page);
  await shelf(page).getByRole("link", { name: "Canal Street" }).click();
  await expect(page.getByLabel("Private note")).toHaveCount(0);
  await page.getByRole("button", { name: "Add a private note" }).click();
  const note = page.getByLabel("Private note");
  await expect(note).toBeFocused();
  await note.fill("Carol cried at the second bridge.");
  await page.getByRole("heading", { level: 1 }).click();
  await saved(page);
  await accessible(page);
  await page.reload();
  await expect(note).toHaveValue("Carol cried at the second bridge.", opened);
  await expect(page.getByLabel("Review", { exact: true })).toHaveValue(/Watched with Carol/);
  await open(page, "/media?do=import");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export 26 items" }).click();
  const text = await readFile(await (await download).path(), "utf8");
  expect(text).toContain("Private note");
  expect(text).toContain("Carol cried at the second bridge.");
});

test("the shelf sorts by when things were added", async ({ page }) => {
  await open(page, "/media?sort=added&view=list");
  // Finished three days ago and on the list for two: the list comes first by date added.
  await expect(shelf(page).getByRole("listitem").first()).toContainText("After the Rain", opened);
  await expect(page.getByRole("combobox", { name: "Sort by" })).toHaveText("Date added");
});

test.describe("with a finger", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });
  test("what is next is dragged into order, and a list is made and filled", async ({ page }) => {
    test.slow();
    await open(page, "/media?status=want&sort=mine");
    const mine = page.getByRole("list", { name: "Up next, in your order" });
    await placeOf(mine, "Rua das Flores", 3, 5);
    const handle = await mine.getByRole("button", { name: /^Move Rua das Flores/ }).boundingBox();
    const top = await row(mine, "After the Rain").boundingBox();
    if (!handle || !top) throw new Error("Nothing to drag");
    const x = handle.x + handle.width / 2;
    const from = handle.y + handle.height / 2;
    const to = top.y + top.height / 2;
    const touch = await page.context().newCDPSession(page);
    const send = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: y === undefined ? [] : [{ x, y }],
      });
    await send("touchStart", from);
    for (let step = 1; step <= 8; step++) await send("touchMove", from + ((to - from) * step) / 8);
    await send("touchEnd");
    await placeOf(mine, "Rua das Flores", 1, 5);
    await saved(page);
    await accessible(page);

    await open(page, "/media/lists");
    await page.getByRole("button", { name: "New list" }).tap();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("Rainy days");
    await dialog.getByRole("button", { name: "Create" }).tap();
    await page.getByRole("combobox", { name: "Add a title to this list" }).fill("canal");
    await page.getByRole("option", { name: /Canal Street/ }).tap();
    await expect(
      page.getByRole("list", { name: "Rainy days" }).getByRole("listitem"),
    ).toContainText("Canal Street", opened);
    await accessible(page);
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "Lists" })).toBeVisible(opened);
  });
});

const CAROL = "https://carol.demo.pod/profile/card#me";
test("a list is shared, seen as others see it, follows its changes, and is closed again", async ({
  page,
}) => {
  test.slow();
  await open(page, "/media/lists");
  await page
    .getByRole("main")
    .getByRole("link", { name: /To watch with Bob/ })
    .click();
  await page.getByRole("button", { name: "Share list" }).click();
  const dialog = page.getByRole("dialog", { name: /^Share/ });
  await expect(dialog).toContainText("Your ratings, reviews, dates, private notes", opened);
  await dialog.getByRole("combobox", { name: "Add people", exact: true }).fill(CAROL);
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await expect(
    dialog.getByRole("listitem", { name: /^(Carol Wilder|https:\/\/carol\.demo\.pod\/)/ }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  const sharing = page.getByRole("region", { name: "Sharing", exact: true });
  await expect(sharing).toContainText("Shared with 1 person", opened);
  await accessible(page);

  await sharing.getByRole("link", { name: "See what they see" }).click();
  await expect(page.getByText(/This is what the people you shared it with see/)).toBeVisible(
    opened,
  );
  const seen = page.getByRole("list", { name: "To watch with Bob" });
  await expect(seen.getByRole("listitem")).toHaveCount(3);
  await expect(seen).toContainText("Before Lisbon.");
  await accessible(page);

  // Back on the list, another name reaches them without doing anything more.
  await page.goBack();
  await page.getByRole("button", { name: "Edit name and description" }).click();
  const edit = page.getByRole("dialog");
  await edit.getByLabel("Name").fill("Friday films");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await saved(page);
  await expect(async () => {
    await sharing.getByRole("link", { name: "See what they see" }).click();
    // The source page already has the new heading. Wait for the reader's page too.
    await expect(page.getByText(/This is what the people you shared it with see/)).toBeVisible(
      opened,
    );
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toHaveText(/Friday films|To watch with Bob/);
    const name = await heading.textContent();
    if (name !== "Friday films") await page.goBack();
    expect(name).toBe("Friday films");
  }).toPass(opened);
  const address = page.url();
  await page.goBack();

  await sharing.getByRole("button", { name: "Stop sharing" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("can't open it any more");
  await accessible(page);
  await confirm.getByRole("button", { name: "Stop sharing" }).click();
  await expect(page.getByText("'Friday films' is no longer shared")).toBeVisible(opened);
  await expect(sharing).toHaveCount(0);
  await page.goto(address);
  await expect(page.getByText("This list is no longer shared")).toBeVisible(opened);
});
test("titles from a friend's list go on the reader's own shelf", async ({ page }) => {
  const folder = `https://friend.example/media/shared/${"a".repeat(32)}-${"b".repeat(20)}/`;
  const body = await serializeSharedMediaList(`${folder}list.ttl`, {
    title: "Best of the year",
    description: "Start at the top.",
    items: [
      { title: "The Glass Orchard", kind: "film", year: 2024, note: "Bring tissues" },
      { title: "A Field Guide to Fog", kind: "book", creator: "Ines Marlow" },
    ],
  });
  await page.route("https://friend.example/**", (route) =>
    route.request().url() === `${folder}list.ttl`
      ? route.fulfill({
          body,
          contentType: "text/turtle",
          headers: { "access-control-allow-origin": "*" },
        })
      : route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" } }),
  );
  await open(page, sharedHref(folder));
  await expect(page.getByRole("heading", { level: 1, name: "Best of the year" })).toBeVisible(
    opened,
  );
  const list = page.getByRole("list", { name: "Best of the year" });
  await expect(list).toContainText("Bring tissues");
  await accessible(page);
  await list.getByRole("button", { name: "Want to watch: The Glass Orchard" }).click();
  await expect(list.getByRole("link", { name: /The Glass Orchard, on your shelf/ })).toBeVisible();
  await list.getByRole("button", { name: "Read it: A Field Guide to Fog" }).click();
  await expect(
    list.getByRole("link", { name: /A Field Guide to Fog, on your shelf/ }),
  ).toBeVisible();
  await saved(page);
  await page.goto("/media/lists");
  const received = page.getByRole("region", { name: "Shared with you" });
  await expect(received.getByRole("link", { name: "Best of the year" })).toBeVisible(opened);
  await received.getByRole("button", { name: "Remove Best of the year from here" }).click();
  await expect(received).toHaveCount(0);
});
