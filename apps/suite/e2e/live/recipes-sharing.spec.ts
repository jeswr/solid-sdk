// AUTHORED-BY Claude Opus 5.6
// A recipe shared between two real accounts, and with someone who has none, on the live server.

import { type Locator, type Page, test } from "@playwright/test";
import { markKnownGap } from "./known-gaps";
import { expect, newContext, pageErrors, type SignedIn, settled, signedIn } from "./people";

const PICTURE = {
  name: "soup.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAFCAIAAADzBuo/AAAAEUlEQVR42mM4EaWBBzEMoDQApBZAdTmtNMYAAAAASUVORK5CYII=",
    "base64",
  ),
};
/** No page in a journey may throw. Refusals are not failures here: a shared link starts with one. */
test.beforeEach(() => markKnownGap(test.info()));
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

let alice: SignedIn;
let bob: SignedIn;
test.beforeAll(async ({ browser }) => {
  [alice, bob] = await Promise.all([signedIn(browser, "Alice"), signedIn(browser, "Bob")]);
});
test.afterAll(async () => {
  await alice?.close();
  await bob?.close();
});

const button = (page: Page | Locator, name: string) =>
  page.getByRole("button", { name, exact: true });
const picture = (page: Page) => page.locator(".recipes-hero img");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const shared = (page: Page) => page.getByText(/shared this recipe\. You can cook from it/);

/** A new recipe of Alice's with a picture, saved to her pod. */
async function recipe(page: Page, name: string) {
  await page.goto("/recipes");
  await button(page, "New recipe").first().click();
  const form = page.getByRole("dialog", { name: "New recipe", exact: true });
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Ingredients", { exact: true }).fill("3 leeks\n1 potato");
  await form.getByLabel("Method", { exact: true }).fill("Simmer for 20 minutes.");
  await form.locator("input[type=file]:not([capture])").setInputFiles(PICTURE);
  await button(form, "Save recipe").click();
  await expect(form).toBeHidden();
  await expect(picture(page)).toBeVisible();
  await settled(page);
}
async function openShare(page: Page) {
  await button(page, "Share").click();
  return page.getByRole("dialog");
}
async function general(page: Page, dialog: Locator, choice: RegExp) {
  const access = dialog.getByRole("combobox", { name: "General access", exact: true });
  await access.click();
  await page.getByRole("option", { name: choice }).click();
  await expect(access).toContainText(choice);
}

test("a recipe shared with someone opens for them, picture and all, and they keep a copy", async () => {
  // A long journey of two people, and each save proves again who can read what.
  test.slow();
  const page = await alice.context.newPage();
  await recipe(page, "Leek soup");
  const dialog = await openShare(page);
  await expect(dialog.getByText("Its picture is shared with it.")).toBeVisible();
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill(bob.person.webId);
  await picker.press("Enter");
  await button(dialog, "Share").click();
  await expect(dialog.getByRole("listitem").filter({ hasText: bob.person.name })).toBeVisible();
  await button(dialog, "Copy link").click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await button(dialog, "Done").click();
  await expect(page.getByText("Shared with 1 person.", { exact: true })).toBeVisible();

  // Bob's account goes to Alice's pod only once he agrees, for the recipe and then its picture.
  const theirs = await bob.context.newPage();
  await theirs.goto(link);
  await expect(theirs.getByText("This recipe is private")).toBeVisible();
  await button(theirs, "Open with your account").click();
  await expect(heading(theirs, "Leek soup")).toBeVisible();
  await expect(shared(theirs)).toBeVisible();
  await expect(picture(theirs)).toHaveCount(0);
  await button(theirs, "Open with your account").click();
  await expect(picture(theirs)).toBeVisible();
  await expect(button(theirs, "Edit")).toHaveCount(0);
  await button(theirs, "Start cooking").click();
  await expect(button(theirs, "Start 20 min timer")).toBeVisible();
  await theirs.keyboard.press("Escape");
  await button(theirs, "Save to my recipes").click();
  await expect(theirs.getByText("Saved to your recipes. This is your copy.")).toBeVisible();
  await settled(theirs);
  await theirs.reload();
  await expect(heading(theirs, "Leek soup")).toBeVisible();
  await expect(button(theirs, "Edit")).toBeVisible();
  await expect(picture(theirs)).toBeVisible();

  // The recipe stays Alice's to change, and stays shared when she undoes deleting it.
  await button(page, "Edit").click();
  const form = page.getByRole("dialog", { name: "Edit recipe", exact: true });
  await form.getByLabel("Ingredients", { exact: true }).fill("4 leeks\n1 potato");
  await button(form, "Save recipe").click();
  await expect(form).toBeHidden();
  await settled(page);
  await button(page, "More actions").click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await button(page, "Undo").click();
  await expect(page.getByText("'Leek soup' is back", { exact: true })).toBeVisible();
  await settled(page);

  // Bob finds it again in his list, as it is now. He agreed before, so nothing is asked.
  await theirs.goto("/recipes");
  await theirs
    .getByRole("list", { name: "Opened from other people" })
    .getByRole("link", { name: "Leek soup", exact: true })
    .click();
  await expect(theirs.getByText("4 leeks", { exact: true })).toBeVisible();
  await expect(picture(theirs)).toBeVisible();
  await expect(button(theirs, "Open with your account")).toHaveCount(0);
  // Taken off his list, it asks again.
  await theirs.goto("/recipes");
  await button(theirs, "Remove Leek soup from this list").click();
  await theirs.goto(link);
  await expect(theirs.getByText("This recipe is private")).toBeVisible();
  await theirs.close();
  await page.close();
});

test("a recipe's link opens without an account until it is taken back", async ({ browser }) => {
  const page = await alice.context.newPage();
  await recipe(page, "Potato cakes");
  const dialog = await openShare(page);
  await general(page, dialog, /^Anyone with the link/);
  await button(dialog, "Copy link").click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const context = await newContext(browser);
  const visitor = await context.newPage();
  await visitor.goto(link);
  await expect(heading(visitor, "Potato cakes")).toBeVisible();
  await expect(picture(visitor)).toBeVisible();
  await expect(visitor.getByRole("link", { name: "Sign in to save it" })).toBeVisible();
  await general(page, dialog, /^Restricted/);
  await settled(page);
  await visitor.reload();
  await expect(visitor.getByText("This recipe is private")).toBeVisible();
  await button(dialog, "Done").click();
  await expect(page.getByText("Anyone with the link can open this recipe.")).toHaveCount(0);
  // The picture closed with it.
  await expect(button(page, "Make the picture private to match")).toHaveCount(0);
  await context.close();
  await page.close();
});
