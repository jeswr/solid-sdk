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
  // Some buttons wait for the pod's data.
  await expect(control.first()).toBeEnabled({ timeout: 20_000 });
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

for (const [path, name] of [
  ["/docs", "From template"],
  ["/slides", "Import"],
  ["/mail", "New label"],
  ["/contacts", "New label"],
  ["/calendar", "Create calendar"],
  ["/media", "Add item"],
  ["/events", "New event"],
] as const)
  test(`in ${path} "${name}" has focus again after Escape`, async ({ page }) => {
    await page.goto(path);
    // Below 1024 px the sidebar, where these buttons are, is a drawer.
    const inDrawer =
      ["/mail", "/contacts", "/calendar"].includes(path) &&
      (page.viewportSize()?.width ?? 0) < 1024;
    if (inDrawer) {
      // The drawer closes when the address changes, as /calendar does to /calendar/week.
      await page.waitForLoadState("networkidle");
      await press(page.getByRole("button", { name: "Toggle sidebar", exact: true }));
    }
    const opener = page.getByRole("button", { name }).filter({ visible: true }).first();
    await press(opener);
    // The drawer is a dialog too, hidden from everyone while this one is over it.
    const open = page.getByRole("dialog", { includeHidden: true });
    await expect(open).toHaveCount(inDrawer ? 2 : 1);
    await expect(open.last()).toBeVisible();
    // The drawer learns a frame later that Escape is no longer for it.
    if (inDrawer) await expect(open.first()).toHaveCSS("pointer-events", "none");
    await page.keyboard.press("Escape");
    await expect(open).toHaveCount(inDrawer ? 1 : 0);
    await expect(opener).toBeFocused();
  });

for (const path of ["/slides", "/whiteboard", "/docs"])
  test(`deleting in ${path} moves to the next one`, async ({ page }) => {
    await page.goto(path);
    const menus = main(page).getByRole("button", { name: /^(Options|Actions|More|Menu)\b.* for / });
    await menus.nth(1).waitFor();
    const first = (await menus.first().getAttribute("aria-label")) ?? "";
    const second = (await menus.nth(1).getAttribute("aria-label")) ?? "";
    await choose(page, menus.first(), /^(Delete|Move to trash)/i);
    await expect(main(page).getByRole("button", { name: first, exact: true })).toHaveCount(0);
    // Whiteboard focuses the next board's preview. Slides focuses the title and Docs the menu.
    const title = second.replace(/^.*? for /, "");
    const next = path === "/whiteboard" ? `Open ${title}` : path === "/slides" ? title : second;
    if (path === "/whiteboard")
      await expect(main(page).getByRole("button", { name: second, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: next, exact: true })).toBeFocused();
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
  const nameOf = async (at: number) => (await menus.nth(at).getAttribute("aria-label")) ?? "";
  const first = await nameOf(0);
  const second = await nameOf(1);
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

test("closing a new note goes back to the note box without opening it again", async ({ page }) => {
  await page.goto("/notes");
  const box = page.getByRole("textbox", { name: "Take a note", exact: true });
  const text = page.getByRole("textbox", { name: "Note text", exact: true });
  await expect(box).toBeEnabled({ timeout: 20_000 });
  await press(box);
  await text.fill("Ring the plumber");
  await press(page.getByRole("button", { name: "Close", exact: true }));
  await expect(box).toBeFocused();
  // Focus given back used to open the box again. It stays closed until something is typed.
  await expect(text).toHaveCount(0);
  await page.keyboard.type("Milk");
  await expect(text).toHaveValue("Milk");
  await expect(text).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(box).toBeFocused();
  await expect(text).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(text).toBeFocused();
  await expect(text).toHaveValue("");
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
