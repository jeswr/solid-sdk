// AUTHORED-BY Claude Opus 5.6
// A collection from another recipe app moved into a real account's pod, and one taken back.

import { type Page, test } from "@playwright/test";
import { PHOTO, paprikaCollection } from "../recipes-import-files";
import { markKnownGap } from "./known-gaps";
import { expect, pageErrors, type SignedIn, settled, signedIn } from "./people";

test.beforeEach(() => markKnownGap(test.info()));
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

let alice: SignedIn;
test.beforeAll(async ({ browser }) => {
  alice = await signedIn(browser, "Alice");
});
test.afterAll(async () => alice?.close());

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function choose(page: Page, names: string[]) {
  await button(page, "Import").first().click();
  await page
    .getByRole("dialog")
    .locator("input[type=file]")
    .setInputFiles({
      name: "Export.paprikarecipes",
      mimeType: "",
      buffer: Buffer.from(
        paprikaCollection(names.map((name) => ({ name, photo_data: PHOTO, photo: "a.png" }))),
      ),
    });
}

test("forty recipes with photos move in, and a second import can be undone", async () => {
  // A pod with ACP takes twice as many requests to prove that a recipe is private.
  const slower = process.env.SUITE_CSS_ACCESS === "acp" ? 2 : 1;
  test.setTimeout(slower * 180_000);
  const page = await alice.context.newPage();
  await page.goto("/recipes");
  const forty = Array.from({ length: 40 }, (_, index) => `Bake ${index + 1}`);
  await choose(page, forty);
  await button(page, "Add 40 recipes").click();
  await expect(page.getByText("Added 40 recipes", { exact: true })).toBeVisible({
    timeout: slower * 90_000,
  });
  await settled(page);
  await page.reload();
  const cards = page.locator(".recipes-card h2");
  await expect(cards).toHaveCount(40);
  await expect(page.locator(".recipes-card img").first()).toBeVisible();

  await choose(page, [...forty.slice(0, 3), "Rye", "Oat loaf"]);
  await expect(page.getByRole("listitem").getByText("Already in your box")).toHaveCount(3);
  await button(page, "Add 2 recipes").click();
  await expect(cards).toHaveCount(42);
  await button(page, "Undo").click();
  await expect(page.getByText("Removed 2 recipes", { exact: true })).toBeVisible();
  await settled(page);
  await page.reload();
  await expect(cards).toHaveCount(40);
  await page.close();
});
