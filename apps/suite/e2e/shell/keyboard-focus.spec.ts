// AUTHORED-BY Claude Opus 5.6
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

/**
 * Whoever uses the keyboard or a screen reader is somewhere on the page. When a dialog closes, a
 * row goes or a page opens, the browser forgot where, and the next Tab began at "Skip to main
 * content" again. Each journey here used to end like that.
 */
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page, { story: true });
});

const main = (page: Page) => page.locator("main");
async function press(control: Locator, key = "Enter") {
  await control.first().waitFor();
  await control.first().focus();
  await control.first().press(key);
}
/** Opens the menu of something by key and picks from it. */
async function choose(page: Page, menu: Locator, item: string | RegExp) {
  await press(menu);
  await press(page.getByRole("menuitem", { name: item, exact: typeof item === "string" }));
}

test("a dialog that closes gives focus back to what opened it", async ({ page }) => {
  await page.goto("/trips");
  const create = main(page)
    .or(page.locator("nav, aside"))
    .getByRole("button", { name: "New trip" });
  const opener = create.filter({ visible: true }).first();
  await press(opener);
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("and to the menu's button when it was opened from a menu", async ({ page }) => {
  await page.goto("/bookmarks");
  const menu = main(page)
    .getByRole("button", { name: /^Actions for / })
    .first();
  await choose(page, menu, "Edit");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(menu).toBeFocused();
});

test("deleting a row moves to the next one, and Ctrl+Z brings it back", async ({ page }) => {
  await page.goto("/bookmarks");
  const menus = main(page).getByRole("button", { name: /^Actions for / });
  await menus.first().waitFor();
  const [first, second] = await Promise.all(
    [0, 1].map(async (at) => (await menus.nth(at).getAttribute("aria-label")) as string),
  );
  await choose(page, menus.first(), "Delete");
  await expect(page.getByRole("button", { name: first, exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: second, exact: true })).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("button", { name: first, exact: true })).toBeVisible();
  await expect(page.getByText(/^Undoing: /).first()).toBeVisible();
});

test("opening an album lands on its name, and Back returns to it", async ({ page }) => {
  await page.goto("/photos/albums");
  const album = main(page)
    .getByRole("link", { name: /Ghent trip/ })
    .first();
  await press(album);
  await expect(page.getByRole("heading", { level: 1, name: "Ghent trip" })).toBeFocused();
  await expect(page).toHaveTitle(/^Ghent trip · /);
  await page.goBack();
  await expect(album).toBeFocused();
});

test("an item opened within one page does the same", async ({ page }) => {
  await page.goto("/trips");
  const trip = main(page)
    .getByRole("link", { name: /A long weekend in Lisbon/ })
    .first();
  await press(trip);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await page.goBack();
  await expect(trip).toBeFocused();
});

test("Tab passes a linked item inside an open note", async ({ page }) => {
  await page.goto("/notes");
  await press(main(page).getByRole("button", { name: /Packing for Lisbon/ }));
  const dialog = page.getByRole("dialog");
  const chip = dialog.locator("[data-chip]").first();
  await chip.waitFor();
  await chip.focus();
  const seen: string[] = [];
  for (let presses = 0; presses < 3; presses++) {
    await page.keyboard.press("Tab");
    seen.push(
      await page.evaluate(() => {
        const at = document.activeElement;
        return at?.getAttribute("role") === "dialog" ? "the dialog" : (at?.tagName ?? "nothing");
      }),
    );
  }
  expect(seen).not.toContain("the dialog");
  expect(seen).not.toContain("BODY");
});

test("Escape in the header's search goes back to where the person was", async ({ page }) => {
  await page.goto("/home");
  const card = main(page).getByRole("link", { name: "Open Tasks" });
  await card.focus();
  await page.keyboard.press("/");
  await expect(page.getByRole("combobox", { name: "Search" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(card).toBeFocused();
});

test("one Escape closes a dialog that opens on a button with a tip", async ({ page }) => {
  await page.goto("/whiteboard");
  await press(main(page).getByRole("button", { name: /Garden beds/ }));
  await page
    .getByRole("application", { name: "Whiteboard canvas" })
    .or(page.getByLabel("Whiteboard canvas"))
    .first()
    .focus();
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
