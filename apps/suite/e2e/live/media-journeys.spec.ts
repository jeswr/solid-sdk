// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// A film and a book from the list to the diary, a yearly goal, a list, and an order for what is
// next, in an empty pod on a real server.

import type { Page } from "@playwright/test";
import { expect, PHONE, settled, test } from "./people";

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
  await main.getByLabel("Things to finish").fill("10");
  await main.getByRole("button", { name: "Save", exact: true }).click();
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
  const strip = main.getByRole("region", { name: "Up next" });
  // On a phone the strip scrolls under a finger. Its link opens the same ordering controls.
  const next = PHONE ? main.getByRole("list", { name: "Up next, in your order" }) : strip;
  const openOrder = async (first: string) => {
    await expect(strip.getByRole("listitem").first().getByRole("link")).toHaveAccessibleName(first);
    if (PHONE) await strip.getByRole("link", { name: "Change order" }).tap();
  };
  const at = (title: string, position: number, of: number) =>
    expect(
      next.getByRole("button", { name: `Move ${title}, position ${position} of ${of}` }),
    ).toBeVisible();
  // What was added last comes first until there is an order.
  await openOrder("Paper Boats");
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
  await openOrder("Hollow Keep");
  await at("Hollow Keep", 1, 3);
  await at("Paper Boats", 2, 3);
});
