// AUTHORED-BY Claude Opus 5.6
import { fileURLToPath } from "node:url";
import {
  audit,
  capture,
  card,
  expect,
  folders,
  navigate,
  noSidewaysScroll,
  openNote,
  searchBox,
  test,
} from "../fixtures/notes";

const checklist = (...items: string[]) => items.map((item) => `[ ] ${item}`).join("\n");

test.describe("with a mouse at any width", () => {
  // A mouse shows a card's actions in one row, which was wider than a narrow card: Notes used
  // to scroll sideways by 23 px at 375 and 50 px at 320.
  test.use({ hasTouch: false, isMobile: false });
  test("the page never scrolls sideways", async ({ page }) => {
    await page.goto("/notes");
    await capture(page, "Shopping", checklist("Milk", "Bread"));
    await capture(page, "A".repeat(60), `https://example.org/${"long/".repeat(30)}`);
    for (const width of [320, 375, 768]) {
      await page.setViewportSize({ width, height: 812 });
      await card(page, "Shopping").hover();
      await noSidewaysScroll(page, "notes");
      const box = await card(page, "Shopping").boundingBox();
      for (const button of await card(page, "Shopping").getByRole("button").all()) {
        const place = await button.boundingBox();
        if (!box || !place) throw new Error("A card's action has no place");
        expect(place.x + place.width).toBeLessThanOrEqual(box.x + box.width + 1);
      }
    }
  });
});

test("list view puts every card in one column, and grid view brings the columns back", async ({
  page,
}) => {
  await page.goto("/notes");
  for (const title of ["One", "Two", "Three", "Four"]) await capture(page, title, "Words");
  const lefts = async () =>
    new Set(
      await page
        .locator(".notes-card")
        .evaluateAll((cards) => cards.map((card) => Math.round(card.getBoundingClientRect().left))),
    ).size;
  expect(await lefts()).toBeGreaterThan(1);
  await page.getByRole("button", { name: "List view", exact: true }).click();
  // Each card used to keep its place from the grid, so the list was scattered over the page.
  await expect.poll(lefts).toBe(1);
  await noSidewaysScroll(page, "list");
  await page.getByRole("button", { name: "Grid view", exact: true }).click();
  await expect.poll(lefts).toBeGreaterThan(1);
});

test("Tab moves on from a checklist, and nests only an item somebody is writing in", async ({
  page,
}) => {
  await page.goto("/notes");
  await capture(page, "Packing", checklist("Clothes", "Socks", "Tickets"));
  const dialog = await openNote(page, "Packing");
  const body = dialog.getByRole("textbox", { name: "Note body", exact: true });
  await dialog.getByRole("textbox", { name: "Note title", exact: true }).focus();
  // Every Tab from the title used to end up nesting the item with the caret, for ever.
  let left = false;
  for (let step = 0; step < 20 && !left; step++) {
    await page.keyboard.press("Tab");
    left = await page.evaluate(() => {
      const editor = document.querySelector('[aria-label="Note body"]');
      const active = document.activeElement;
      return Boolean(
        editor &&
          active &&
          !editor.contains(active) &&
          editor.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
    });
  }
  expect(left, "Tab leaves the note's text").toBe(true);
  await expect(body.locator("li li")).toHaveCount(0);

  await body.getByRole("paragraph").filter({ hasText: "Socks" }).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Tab");
  await expect(body.locator("li li p")).toHaveText("Socks");
  await page.keyboard.press("Shift+Tab");
  await expect(body.locator("li li")).toHaveCount(0);
  await expect(body.locator("li p")).toHaveText(["Clothes", "Socks", "Tickets"]);
});

test("a card moved by key says where it went", async ({ page }) => {
  await page.goto("/notes");
  for (const title of ["Third", "Second", "First"]) await capture(page, title, "Words");
  await expect(page.locator(".notes-card h3")).toHaveText(["First", "Second", "Third"]);
  await card(page, "First").getByRole("button", { name: "First" }).focus();
  await page.keyboard.press("Shift+J");
  const said = page.getByRole("status").filter({ hasText: "Moved to" });
  await expect(said).toContainText("Moved to 2 of 3");
  await page.keyboard.press("Shift+J");
  await expect(said).toContainText("Moved to 3 of 3");
  await page.keyboard.press("Shift+K");
  await expect(said).toContainText("Moved to 2 of 3");
});

test("a checklist item that is only a link has the link's name", async ({ page }) => {
  await page.goto("/notes");
  await capture(page, "Reading", checklist("Library book"));
  const dialog = await openNote(page, "Reading");
  const body = dialog.getByRole("textbox", { name: "Note body", exact: true });
  await body.getByRole("paragraph").filter({ hasText: "Library book" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("https://example.org/guide ");
  // It used to be called an empty task item.
  await expect(dialog.getByRole("checkbox", { name: /example\.org\/guide/ })).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: /empty/i })).toHaveCount(0);
});

test("finds words inside a long note, also among ticked items, and Escape keeps the note open", async ({
  page,
}) => {
  await page.goto("/notes");
  await capture(
    page,
    "Allotment",
    [
      "Order seed potatoes",
      ...Array.from({ length: 60 }, (_, n) => `Row ${n + 1}`),
      "Dig in the potatoes",
    ].join("\n"),
  );
  const dialog = await openNote(page, "Allotment");
  await dialog.getByRole("textbox", { name: "Note body", exact: true }).click();
  await page.keyboard.press("ControlOrMeta+f");
  const find = dialog.locator(".notes-find");
  await expect(find.getByRole("textbox").first()).toBeFocused();
  await page.keyboard.type("potatoes");
  await expect(find).toContainText("1 of 2");
  await page.keyboard.press("Enter");
  await expect(find).toContainText("2 of 2");
  await expect(dialog.getByText("Dig in the potatoes")).toBeInViewport();
  await audit(page, "find-in-note");
  await page.keyboard.press("Escape");
  await expect(find).toHaveCount(0);
  await expect(dialog).toBeVisible();
  // A phone has no Ctrl+F, so the menu offers it too.
  await dialog.getByRole("button", { name: "More note actions", exact: true }).click();
  await page.getByRole("button", { name: "Find in note", exact: true }).click();
  await expect(find.getByRole("textbox").first()).toBeFocused();
});

test("a search result shows the words it found, also when they are far down a long note", async ({
  page,
}) => {
  await page.goto("/notes");
  await capture(
    page,
    "House",
    [...Array.from({ length: 30 }, (_, n) => `Row ${n + 1}`), "Ring the plumber on Monday"].join(
      "\n",
    ),
  );
  const search = await searchBox(page);
  await search.fill("plumb");
  await search.press("Enter");
  await expect(card(page, "House").locator("mark")).toHaveText(["plumber"]);
  await expect(card(page, "House")).toContainText("Ring the plumber on Monday");
  await audit(page, "search-result");
});

test("finding shows a ticked item that was folded away", async ({ page }) => {
  await page.goto("/notes");
  await capture(page, "Jobs", "[x] Paint the gate\n[ ] Mow the lawn");
  const dialog = await openNote(page, "Jobs");
  const gate = dialog.locator("li p").filter({ hasText: "Paint the gate" });
  await expect(gate).toBeHidden();
  await dialog.getByRole("textbox", { name: "Note body", exact: true }).click();
  await page.keyboard.press("ControlOrMeta+f");
  await page.keyboard.type("gate");
  await expect(gate).toBeVisible();
});

test("an import from Keep keeps bold, links and formatted list items, also after a reload", async ({
  page,
}) => {
  await page.goto("/notes");
  await (await folders(page)).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Import from Keep", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import from Google Keep", exact: true });
  const note = {
    color: "DEFAULT",
    isTrashed: false,
    isPinned: false,
    isArchived: false,
    title: "Walk",
    textContent: "Read the guide first",
    textContentHtml:
      '<p dir="ltr"><span>Read </span><a href="https://example.org/guide"><span>the guide</span></a><span> </span><span style="font-weight:700">first</span></p>',
  };
  await dialog.getByLabel("Takeout ZIP or note files", { exact: true }).setInputFiles({
    name: "Walk.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(note)),
  });
  await dialog.getByRole("button", { name: "Import 1 note", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("Imported 1 note.");
  await page.goto("/notes");
  const body = (await openNote(page, "Walk")).getByRole("textbox", {
    name: "Note body",
    exact: true,
  });
  await expect(body).toHaveText("Read the guide first");
  await expect(body.getByRole("link", { name: "the guide" })).toHaveAttribute(
    "href",
    "https://example.org/guide",
  );
  await expect(body.locator("strong")).toHaveText("first");
});

test("image clean-up keeps a picture that a note still shows", async ({ page }) => {
  await page.goto("/notes");
  await capture(page, "Garden", "Border");
  const dialog = await openNote(page, "Garden");
  await dialog
    .getByLabel("Choose note image", { exact: true })
    .setInputFiles(fileURLToPath(new URL("../fixtures/notes-image.svg", import.meta.url)));
  await page
    .getByRole("textbox", { name: "Describe this image for people who can't see it", exact: true })
    .fill("A flower");
  await page.getByRole("button", { name: "Insert image", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("Saved");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await navigate(page, "Notes");
  await (await folders(page)).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Clean up unused images", exact: true }).click();
  const cleanup = page.getByRole("dialog", { name: "Clean up unused images", exact: true });
  await expect(cleanup.getByRole("status")).toContainText("No unused images found");
  await expect(cleanup.getByRole("button", { name: "Delete unused images" })).toHaveCount(0);
  await audit(page, "image-cleanup");
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } });
  test("labels on a phone are easy to press", async ({ page }) => {
    await page.goto("/notes");
    await capture(page, "Trip", "Book the train");
    const dialog = await openNote(page, "Trip");
    await dialog.getByRole("button", { name: "Edit note labels", exact: true }).click();
    await page.getByRole("textbox", { name: "New label", exact: true }).fill("Travel");
    await page.getByRole("button", { name: "Add label", exact: true }).click();
    await dialog.getByRole("textbox", { name: "Note title", exact: true }).click();
    await expect(dialog.getByRole("status")).toHaveText("Saved");
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    const chip = card(page, "Trip").getByRole("link", { name: "Travel", exact: true });
    const box = await chip.boundingBox();
    if (!box) throw new Error("The label has no box");
    // The chip looks 28 px tall; pressing 7 px above it must still open the label.
    await page.touchscreen.tap(box.x + box.width / 2, box.y - 7);
    await expect(page).toHaveURL(/\/notes\/label\//);
  });
});
