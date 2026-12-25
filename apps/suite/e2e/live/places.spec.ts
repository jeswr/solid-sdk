// AUTHORED-BY Claude Opus 5.6
// Places from the first minute of a new account, on the live server: the demo always has places.

import type { Page } from "@playwright/test";
import { markKnownGap } from "./known-gaps";
import { expect, settled, signedIn, test } from "./people";

test.beforeEach(() => markKnownGap(test.info()));

const rows = (page: Page) => page.getByRole("list", { name: "Places", exact: true });

test("a new account logs its first visit, and is warned about nothing", async ({ browser }) => {
  // One of its own: the other tests share a person, who may have places by now.
  const me = await signedIn(browser);
  const page = await me.context.newPage();
  await page.goto("/places");
  await expect(page.getByRole("heading", { name: "Nothing recorded today" })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("button", { name: "New visit" }).first().click();
  const visit = page.getByRole("dialog", { name: "New visit" });
  await visit.getByLabel("Notes").fill("First one");
  await visit.getByLabel("Arrival time").fill("00:00");
  await visit.getByLabel("Add the leaving time later").click();
  await visit.getByRole("button", { name: "Add the place you visited" }).click();
  const add = page.getByRole("dialog", { name: "New place" });
  await add.getByRole("button", { name: "Set the position another way" }).click();
  await add.getByLabel("Name", { exact: true }).fill("The orchard");
  await add.getByLabel("Or paste coordinates or a map link").fill("51.5, -0.1");
  await add.getByRole("button", { name: "Save place" }).click();
  await expect(add).toHaveCount(0);
  await visit.getByRole("button", { name: "Save visit" }).click();
  const events = page.getByRole("list", { name: "Visits and journeys" });
  await expect(events).toContainText("First one");
  // An account without a private Type Index has none to be missing from.
  await expect(page.getByText(/Type Index/)).toHaveCount(0);
  await settled(page);
  await page.reload();
  await expect(events).toContainText("The orchard");
  await expect(events).toContainText("First one");
  await expect(page.getByText(/Type Index/)).toHaveCount(0);
  await me.close();
});

test("a renamed place stays one place when its file is imported again", async ({ page }) => {
  const bring = async () => {
    await page.goto("/places?view=import");
    await page.getByLabel("File to import").setInputFiles({
      name: "saved.gpx",
      mimeType: "application/gpx+xml",
      buffer: Buffer.from(
        '<gpx version="1.1"><wpt lat="52.26" lon="1.59"><name>Heath bothy</name></wpt></gpx>',
      ),
    });
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.getByRole("button", { name: "Imported" })).toBeVisible();
    await settled(page);
    await page.goto("/places?view=places");
  };
  await bring();
  await rows(page).getByRole("button", { name: "Heath bothy" }).click();
  await page.getByRole("button", { name: "Edit place" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Our bothy");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Our bothy" }).first()).toBeVisible();
  await settled(page);
  await bring();
  await expect(rows(page).getByRole("button", { name: "Our bothy" })).toHaveCount(1);
  await expect(rows(page).getByRole("button", { name: "Heath bothy" })).toHaveCount(0);
});

test("a place in two of Google's lists is one place in both", async ({ page }) => {
  for (const name of ["Want to go", "Favourites"]) {
    await page.goto("/places?view=import");
    await page.getByLabel("File to import").setInputFiles({
      name: `${name}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(
        'Title,Note,URL\nSeal rock,,"https://www.google.com/maps/search/52.31,1.61"\n',
      ),
    });
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.getByRole("button", { name: "Imported" })).toBeVisible();
    await settled(page);
  }
  await page.goto("/places?view=places");
  for (const list of ["Want to go", "Favourites"]) {
    await page.getByLabel("Filter by list").click();
    await page.getByRole("option", { name: list }).click();
    await expect(rows(page).getByRole("button", { name: "Seal rock" })).toHaveCount(1);
  }
});
