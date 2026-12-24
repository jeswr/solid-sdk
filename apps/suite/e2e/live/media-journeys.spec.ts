// AUTHORED-BY Claude Opus 5.6
// A film and a book from the list to the diary, and a yearly goal, in an empty pod on a real server.

import { expect, settled, test } from "./people";

test("Media logs a film that was on the list, moves a book on, and keeps a goal", async ({
  page,
}) => {
  test.slow();
  const main = page.getByRole("main");
  const dialog = page.getByRole("dialog");
  await page.goto("/media");
  await page.getByRole("button", { name: "Add item", exact: true }).first().click();
  await dialog.getByLabel("Title", { exact: true }).fill("The Hidden Orchard");
  await dialog.getByRole("button", { name: "Add another", exact: true }).click();
  await expect(dialog.getByText("Added The Hidden Orchard.")).toBeVisible();
  await dialog.getByLabel("Title", { exact: true }).fill("Low Tide");
  await dialog.getByRole("radio", { name: "Book", exact: true }).check();
  await dialog.getByRole("radio", { name: "Reading", exact: true }).check();
  await dialog.getByLabel("Page you're on").fill("12");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();

  const reached = main.getByLabel("Page reached in Low Tide");
  await reached.fill("48");
  await reached.press("Enter");
  await main.getByRole("button", { name: "Watched The Hidden Orchard" }).click();
  await dialog.getByRole("slider", { name: "Rating" }).press("4");
  await dialog.getByLabel("Review and notes").fill("Quiet, with a good ending.");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  await settled(page);

  await page.reload();
  await expect(reached).toHaveValue("48");
  await main.getByRole("link", { name: "Open the diary" }).first().click();
  const entry = main.getByRole("link", { name: /The Hidden Orchard/ });
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("Quiet, with a good ending.");

  // Adding a title that is under way updates it with its notes in view, and Undo puts it back.
  await page.goto("/media");
  await page.getByRole("button", { name: "Add item", exact: true }).first().click();
  await dialog.getByLabel("Title", { exact: true }).fill("low tide");
  await dialog.getByRole("radio", { name: "Book", exact: true }).check();
  await expect(dialog.getByText("reading. This updates it.")).toBeVisible();
  await dialog.getByRole("radio", { name: "Finished", exact: true }).check();
  await dialog.getByLabel("Review and notes").fill("Read in one go.");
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
  await expect(goal).toHaveAttribute("aria-valuenow", "1");
  await settled(page);
  await page.reload();
  await expect(goal).toHaveAttribute("aria-valuemax", "10");
});
