// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// A film and a book from the list to the diary, a yearly goal, a list, and an order for what is
// next, in an empty pod on a real server.

import type { Page } from "@playwright/test";
import { expect, newContext, settled, signedIn, test } from "./people";
import { copiedLink } from "./two-people";

test("Media logs a film that was on the list, moves a book on, and keeps a goal", async ({
  page,
}) => {
  test.slow();
  const main = page.getByRole("main");
  const dialog = page.getByRole("dialog");
  await page.goto("/media");
  await page.getByRole("button", { name: "Add item", exact: true }).first().click();
  await dialog.getByLabel("Title", { exact: true }).fill("The Salt Road");
  await dialog.getByRole("button", { name: "Add another", exact: true }).click();
  await expect(dialog.getByText("Added The Salt Road.")).toBeVisible();
  await dialog.getByLabel("Title", { exact: true }).fill("Low Tide");
  await dialog.getByRole("radio", { name: "Book", exact: true }).check();
  await dialog.getByRole("radio", { name: "Reading", exact: true }).check();
  await dialog.getByLabel("Page you're on").fill("12");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();

  const reached = main.getByLabel("Page reached in Low Tide");
  await reached.fill("48");
  await reached.press("Enter");
  await main.getByRole("button", { name: "Watched The Salt Road" }).click();
  await dialog.getByRole("slider", { name: "Rating" }).press("4");
  await dialog.getByLabel("Review", { exact: true }).fill("Quiet, with a good ending.");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  await settled(page);

  await page.reload();
  await expect(reached).toHaveValue("48");
  await main.getByRole("link", { name: "Open the diary" }).first().click();
  const entry = main.getByRole("link", { name: /The Salt Road/ });
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("Quiet, with a good ending.");

  // Adding a title that is under way updates it with its notes in view, and Undo puts it back.
  await page.goto("/media");
  await page.getByRole("button", { name: "Add item", exact: true }).first().click();
  await dialog.getByLabel("Title", { exact: true }).fill("low tide");
  await dialog.getByRole("radio", { name: "Book", exact: true }).check();
  await expect(dialog.getByText("reading, page 48. This updates it.")).toBeVisible();
  await dialog.getByRole("radio", { name: "Finished", exact: true }).check();
  await dialog.getByLabel("Review", { exact: true }).fill("Read in one go.");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Updated Low Tide")).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect(page.getByText("Undone: Updated Low Tide")).toBeVisible();
  await settled(page);
  await page.reload();
  await expect(reached).toHaveValue("48");

  await page.goto("/media/year");
  await main.getByRole("button", { name: "Set a goal" }).click();
  const goalDialog = page.getByRole("dialog", { name: /^Goal for \d{4}$/ });
  const number = goalDialog.getByLabel("Things to finish", { exact: true });
  await expect(goalDialog.getByRole("combobox", { name: "Count", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(number).toBeFocused();
  await number.fill("10");
  await goalDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(goalDialog).toBeHidden();
  const goal = main.getByRole("progressbar", { name: /Goal for/ });
  // Other journeys of the same person may have finished something this year as well.
  await expect(goal).toHaveAttribute("aria-valuenow", /^[1-9]/);
  await settled(page);
  await page.reload();
  await expect(goal).toHaveAttribute("aria-valuemax", "10");
});

/**
 * Something on the shelf, by its name and kind alone. These tests share one person's shelf, so
 * each has titles, or a kind, of its own.
 */
async function shelve(page: Page, titles: readonly string[], kind = "film") {
  const dialog = page.getByRole("dialog");
  await page.goto(`/media?kind=${kind}`);
  await page.getByRole("button", { name: "Add item", exact: true }).first().click();
  for (const title of titles) {
    await dialog.getByLabel("Title", { exact: true }).fill(title);
    await dialog.getByRole("button", { name: "Add another", exact: true }).click();
    await expect(dialog.getByText(`Added ${title}.`)).toBeVisible();
  }
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
}
test("Media keeps a list with its order and notes, and brings a deleted one back", async ({
  page,
}) => {
  test.slow();
  const main = page.getByRole("main");
  const dialog = page.getByRole("dialog");
  await shelve(page, ["Glass Harbour", "North Light"]);
  await page.goto("/media/lists");
  await main.getByRole("button", { name: "New list" }).first().click();
  await dialog.getByLabel("Name").fill("To watch with Sam");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(main.getByRole("heading", { level: 1, name: "To watch with Sam" })).toBeVisible();
  const add = main.getByRole("combobox", { name: "Add a title to this list" });
  for (const title of ["Glass Harbour", "North Light"]) {
    await add.fill(title);
    await page.getByRole("option", { name: new RegExp(`^${title}`) }).click();
    await expect(main.getByText(`Added ${title}`)).toBeVisible();
  }
  const list = main.getByRole("list", { name: "To watch with Sam" });
  // Two changes one after the other, the second over what the first one saved.
  await list.getByRole("button", { name: "Move North Light, position 2 of 2" }).focus();
  await page.keyboard.press("ArrowUp");
  await expect(
    list.getByRole("button", { name: "Move North Light, position 1 of 2" }),
  ).toBeVisible();
  await list.getByRole("button", { name: "More actions for North Light" }).click();
  await page.getByRole("menuitem", { name: "Add a note" }).click();
  await dialog.getByLabel("Why is it on this list?").fill("Sam asked twice");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await settled(page);
  await page.reload();
  await expect(list.getByRole("listitem").first()).toContainText("North Light");
  await expect(list.getByRole("listitem").first()).toContainText("Sam asked twice");

  // New to the shelf, one after another: each goes on the list as well.
  await add.fill("Salt and Iron");
  await page.getByRole("option", { name: /^Add “Salt and Iron”/ }).click();
  await dialog.getByRole("button", { name: "Add another", exact: true }).click();
  await expect(dialog.getByText("Added Salt and Iron.")).toBeVisible();
  await dialog.getByLabel("Title", { exact: true }).fill("Quiet Canal");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(list.getByRole("listitem")).toHaveCount(4);
  await settled(page);

  await main.getByRole("button", { name: "Delete list" }).click();
  await expect(page.getByText("Deleted 'To watch with Sam'")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).first().click();
  await main.getByRole("link", { name: /To watch with Sam/ }).click();
  await settled(page);
  await page.reload();
  await expect(list.getByRole("listitem")).toHaveCount(4);
  await expect(list.getByRole("listitem").first()).toContainText("Sam asked twice");
});

test("Media keeps what is next in order, and starting takes it out until it is undone", async ({
  page,
}) => {
  test.slow();
  const main = page.getByRole("main");
  await shelve(page, ["Hollow Keep", "Red Kite", "Paper Boats"], "game");
  await page.goto("/media?kind=game");
  const row = main.getByRole("region", { name: "Up next", exact: true });
  const narrow = (page.viewportSize()?.width ?? 0) < 768;
  // On a phone the shelf scrolls horizontally. Its Change order link opens
  // the same keyboard controls as the wider shelf.
  const openOrder = async () => {
    await expect(row.getByRole("listitem")).toHaveCount(3);
    if (narrow) await row.getByRole("link", { name: "Change order", exact: true }).click();
  };
  const next = narrow
    ? main.getByRole("list", { name: "Up next, in your order", exact: true })
    : row;
  const at = (title: string, position: number, of: number) =>
    expect(
      next.getByRole("button", {
        name: `Move ${title}, position ${position} of ${of}`,
        exact: true,
      }),
    ).toBeVisible();
  // What was added last comes first until there is an order.
  await openOrder();
  await at("Paper Boats", 1, 3);
  await next.getByRole("button", { name: /^Move Hollow Keep/ }).focus();
  await page.keyboard.press("Home");
  await at("Hollow Keep", 1, 3);
  await settled(page);
  await page.reload();
  await at("Hollow Keep", 1, 3);

  await next.getByRole("link", { name: "Hollow Keep" }).click();
  await main.getByRole("radio", { name: "Playing" }).check();
  await expect(page.getByText("'Hollow Keep': Playing")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(main.getByRole("radio", { name: "Want to play" })).toBeChecked();
  await settled(page);
  await page.goto("/media?kind=game");
  await openOrder();
  await at("Hollow Keep", 1, 3);
  await at("Paper Boats", 2, 3);
});

test("Media gives a list to someone and to anyone with the link, and takes it back", async ({
  page,
  browser,
}) => {
  test.slow();
  const main = page.getByRole("main");
  const dialog = page.getByRole("dialog");
  await shelve(page, ["Winter Signal"]);
  await page.goto("/media/lists");
  await main.getByRole("button", { name: "New list" }).first().click();
  await dialog.getByLabel("Name").fill("For the long weekend");
  await dialog.getByRole("button", { name: "Create" }).click();
  await main.getByRole("combobox", { name: "Add a title to this list" }).fill("Winter Signal");
  await page.getByRole("option", { name: /^Winter Signal/ }).click();
  await expect(main.getByText("Added Winter Signal")).toBeVisible();
  await settled(page);

  const bob = await signedIn(browser, "Bob");
  await main.getByRole("button", { name: "Share list" }).click();
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill(bob.person.webId);
  await picker.press("Enter");
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await expect(dialog.getByRole("listitem").filter({ hasText: bob.person.name })).toBeVisible();
  const link = await copiedLink(page, dialog);
  const sharing = main.getByRole("region", { name: "Sharing", exact: true });
  await expect(sharing).toContainText("Shared with 1 person");

  // Bob keeps a title from it. Without an account nothing of it is shown yet.
  const theirs = await bob.context.newPage();
  await theirs.goto(link);
  await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
  await expect(
    theirs.getByRole("heading", { level: 1, name: "For the long weekend" }),
  ).toBeVisible();
  await theirs.getByRole("button", { name: "Want to watch: Winter Signal" }).click();
  await expect(theirs.getByRole("link", { name: /Winter Signal, on your shelf/ })).toBeVisible();
  await settled(theirs);
  await bob.close();
  const context = await newContext(browser);
  const visitor = await context.newPage();
  await visitor.goto(link);
  await expect(visitor.getByText("This list is private")).toBeVisible();

  await sharing.getByRole("button", { name: "Manage access" }).click();
  await dialog.getByRole("combobox", { name: "General access", exact: true }).click();
  await page.getByRole("option", { name: /^Anyone with the link/ }).click();
  await settled(page);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await visitor.reload();
  await expect(visitor.getByText("Winter Signal", { exact: true }).first()).toBeVisible();
  await expect(visitor.getByRole("link", { name: "Sign in to keep titles" })).toBeVisible();

  // A list that others can open is deleted only after asking, and closes for them with it.
  await main.getByRole("button", { name: "Delete list" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("can't open it any more");
  await ask.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("'For the long weekend' is no longer shared")).toBeVisible();
  await expect(page.getByText("Deleted 'For the long weekend'")).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByText(/no longer shared|is private/)).toBeVisible();
  await context.close();
});
