// AUTHORED-BY Claude Opus 5.6
// One person's own recipes on the live server, changed again and again in one visit.

import { type Page, test } from "@playwright/test";
import { markKnownGap } from "./known-gaps";
import { expect, newContext, pageErrors, type SignedIn, settled, signedIn, signIn } from "./people";

test.beforeEach(() => markKnownGap(test.info()));
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

let alice: SignedIn;
test.beforeAll(async ({ browser }) => {
  alice = await signedIn(browser, "Alice");
});
test.afterAll(async () => {
  await alice?.close();
});

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** Nothing on the way to the pod, and no change was refused. */
async function saved(page: Page) {
  await expect(page.getByText("Saving", { exact: true })).toHaveCount(0);
  await settled(page);
  await expect(
    page.getByText(/^(Couldn't save|This (recipe )?changed somewhere else)/),
  ).toHaveCount(0);
}
async function edit(page: Page, field: string, value: string) {
  await button(page, "Edit").click();
  const form = page.getByRole("dialog", { name: "Edit recipe", exact: true });
  await form.getByLabel(field, { exact: true }).fill(value);
  await form.getByRole("button", { name: "Save recipe" }).click();
  await expect(form).toBeHidden();
  await saved(page);
}

test("a recipe is written, edited twice, liked, noted, planned, deleted and put back in one visit", async () => {
  const page = await alice.context.newPage();
  await page.goto("/recipes");
  await button(page, "New recipe").first().click();
  const form = page.getByRole("dialog", { name: "New recipe", exact: true });
  await form.getByLabel("Name", { exact: true }).fill("Leek soup");
  await form.getByLabel("Ingredients", { exact: true }).fill("3 leeks\n1 potato");
  await form.getByLabel("Method", { exact: true }).fill("Simmer for 20 minutes.");
  await form.getByRole("button", { name: "Save recipe" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "Leek soup" })).toBeVisible();
  // Every save needs the version that the one before it left on the server.
  await edit(page, "Ingredients", "4 leeks\n1 potato");
  await edit(page, "Name", "Leek and potato soup");
  await button(page, "Add to favourites").click();
  await saved(page);
  await button(page, "Add a note").click();
  await page.getByRole("textbox", { name: "Notes" }).fill("Less salt");
  await button(page, "Save").click();
  await saved(page);
  await button(page, "Plan").click();
  await page
    .getByRole("dialog", { name: "Which day?" })
    .getByRole("button", { name: /^Today/ })
    .click();
  await expect(page.getByText(/^In your meal plan:/)).toBeVisible();
  await saved(page);

  const link = page.getByRole("link", { name: "Leek and potato soup", exact: true });
  await button(page, "More actions").click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Deleted 'Leek and potato soup'")).toBeVisible();
  await expect(link).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(page.getByText("'Leek and potato soup' is back")).toBeVisible();
  await saved(page);

  // Only now: everything above is on the server.
  await page.reload();
  // The card, and not "Planned for today" above it.
  await link.last().click();
  await expect(page.getByText("4 leeks", { exact: true })).toBeVisible();
  await expect(button(page, "Remove from favourites")).toBeVisible();
  await expect(page.getByRole("region", { name: "Notes" })).toContainText("Less salt");
  await expect(page.getByText(/^In your meal plan:/)).toBeVisible();
  await edit(page, "Ingredients", "5 leeks");
  await expect(page.getByText("5 leeks", { exact: true })).toBeVisible();
});

test("notes that two devices write at once are never replaced unseen", async ({ browser }) => {
  // Two sign-ins.
  test.setTimeout(180_000);
  const phone = await newContext(browser, { width: 375 });
  try {
    const [one, two] = [await alice.context.newPage(), await phone.newPage()];
    await signIn(two, alice.person);
    await one.goto("/recipes");
    await button(one, "New recipe").first().click();
    const form = one.getByRole("dialog", { name: "New recipe", exact: true });
    await form.getByLabel("Name", { exact: true }).fill("Rice pudding");
    await form.getByLabel("Ingredients", { exact: true }).fill("100 g rice");
    await form.getByRole("button", { name: "Save recipe" }).click();
    await expect(one.getByRole("heading", { level: 1, name: "Rice pudding" })).toBeVisible();
    await saved(one);
    await two.goto(one.url());
    const notes = (page: Page) => page.getByRole("textbox", { name: "Notes" });
    for (const page of [one, two]) await button(page, "Add a note").click();
    await notes(two).fill("Less sugar");
    await notes(one).fill("Use the big pan");
    await button(one, "Save").click();
    await saved(one);
    // The phone hasn't heard of it, so the pod refuses, and both are shown.
    await button(two, "Save").click();
    await expect(two.getByText(/changed somewhere else while you were writing/)).toBeVisible();
    await expect(two.getByText("Use the big pan", { exact: true })).toBeVisible();
    await expect(notes(two)).toHaveValue("Less sugar");
    await button(two, "Keep both").click();
    await button(two, "Save").click();
    await expect(notes(two)).toHaveCount(0);
    await settled(two);
    await one.reload();
    await expect(one.locator(".recipes-note")).toHaveText(/Use the big pan\s+Less sugar/);
    await one.close();
  } finally {
    await phone.close();
  }
});
