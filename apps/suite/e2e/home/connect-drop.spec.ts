// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import {
  ARCHIVE_SAMPLES,
  GOODREADS_CSV,
  NETFLIX_CSV,
  PLAIN_SAMPLES,
  POCKET_CSV,
} from "../../../../packages/pod-connectors/test/export-samples";
import { seedDemoSession } from "../demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));

const archive = (adapterId: string) => {
  const sample = ARCHIVE_SAMPLES.find((sample) => sample.adapterId === adapterId);
  if (!sample) throw new Error(`No ${adapterId} sample`);
  return Buffer.from(sample.content as Uint8Array);
};
const plain = (label: string) => {
  const sample = PLAIN_SAMPLES.find((sample) => sample.label === label);
  if (!sample) throw new Error(`No ${label} sample`);
  return Buffer.from(sample.content);
};

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter(({ impact }) => impact === "serious" || impact === "critical")).toEqual(
    [],
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

/** Drop a file, with a name that says nothing about it, on the Connect page. */
async function drop(page: Page, buffer: Buffer, name = "download") {
  await page.goto("/connect");
  await page
    .getByLabel(/Drop a file you downloaded from another service/)
    .setInputFiles({ name, mimeType: "application/octet-stream", buffer });
}
const answer = (page: Page) => page.locator(".hm-connect-recognised h2");

test("a dropped Netflix file is recognised, added and shown in Media", async ({ page }) => {
  await drop(page, Buffer.from(NETFLIX_CSV));
  await expect(answer(page)).toHaveText("This looks like your Netflix viewing history");
  await expect(answer(page)).toBeFocused();
  await accessible(page);
  await page.getByRole("button", { name: "Add to my pod" }).click();
  await expect(page).toHaveURL("/connect/netflix");
  const result = page.getByRole("heading", { name: /^Added \d+ items to Media$/ });
  await expect(result).toBeFocused();
  await accessible(page);
  await page.getByRole("link", { name: "Open Media" }).click();
  await expect(page).toHaveURL(/\/media/);
  await expect(page.getByText(/Paper Lanterns/).first()).toBeVisible();
});

test("a dropped Spotify archive is recognised, added and shown in Music", async ({ page }) => {
  await drop(page, archive("spotify"));
  await expect(answer(page)).toHaveText("This looks like your Spotify listening history");
  await page.getByRole("button", { name: "Add to my pod" }).click();
  await expect(page.getByRole("heading", { name: /^Added \d+ items? to Music$/ })).toBeVisible();
  await page.getByRole("link", { name: "Open Music" }).click();
  await expect(page).toHaveURL(/\/music/);
  await expect(page.getByText(/Slow Morning/).first()).toBeVisible();
});

test("a dropped Goodreads file is recognised, added and shown in Media", async ({ page }) => {
  await drop(page, Buffer.from(GOODREADS_CSV));
  await expect(answer(page)).toHaveText("This looks like your Goodreads library");
  await page.getByRole("button", { name: "Add to my pod" }).click();
  await expect(page.getByRole("heading", { name: /^Added \d+ items? to Media$/ })).toBeVisible();
  await page.getByRole("link", { name: "Open Media" }).click();
  await expect(page.getByText("The Glass Orchard").first()).toBeVisible();
});

test("a dropped bank statement goes into a Money account, once", async ({ page }) => {
  // Money opens an account on this month, so the statement has to be from today.
  const today = new Date().toISOString().slice(0, 10).split("-").reverse().join("/");
  const statement = Buffer.from(
    plain("Monzo")
      .toString()
      .replace(/\d\d\/\d\d\/\d{4}/g, today),
  );
  await drop(page, statement);
  await expect(answer(page)).toHaveText("This looks like a bank statement");
  await page.getByRole("button", { name: "Add to my pod" }).click();
  await expect(page.getByLabel("Account name")).toHaveValue("Monzo");
  await accessible(page);
  await page.getByRole("button", { name: /^Add \d+ transactions?$/ }).click();
  await expect(page.getByRole("heading", { name: /^Added \d+ items? to Money$/ })).toBeVisible();
  await page.getByRole("link", { name: "Open Money" }).click();
  await expect(page).toHaveURL(/\/money/);
  await page.goto("/money/accounts");
  await page.getByRole("link", { name: /Monzo/ }).first().click();
  await expect(page.getByText("Synthetic shop").first()).toBeVisible();

  // The same statement again finds the account it made and adds nothing.
  await drop(page, statement);
  await page.getByRole("button", { name: "Add to my pod" }).click();
  await expect(page.getByLabel("Account in Money").locator("option:checked")).toHaveText(
    "Monzo (GBP)",
  );
  await page.getByRole("button", { name: /^Add \d+ transactions?$/ }).click();
  await expect(
    page.getByRole("heading", { name: "You already have everything in this file" }),
  ).toBeVisible();
});

test("dropped Pocket links become bookmarks", async ({ page }) => {
  await drop(page, Buffer.from(POCKET_CSV));
  await expect(answer(page)).toHaveText(/Pocket/);
  await page.getByRole("button", { name: "Add to my pod" }).click();
  await expect(
    page.getByRole("heading", { name: /^Added \d+ items? to Bookmarks$/ }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Open Bookmarks" }).click();
  await expect(page.getByText("Growing ferns").first()).toBeVisible();
});

test("a dropped Google Takeout archive is recognised and listed in Home", async ({ page }) => {
  await drop(page, archive("google-takeout"));
  await expect(answer(page)).toHaveText("This looks like a Google Takeout archive");
  await page.getByRole("button", { name: "Add to my pod" }).click();
  await expect(page.getByRole("heading", { name: /^Added \d+ items/ })).toBeVisible();
  await accessible(page);
  await page.getByRole("link", { name: "See in Media" }).click();
  await expect(page).toHaveURL("/home/media");
  await expect(page.getByText(/How to prune a fern/).first()).toBeVisible();
  await page.goto("/home/socials");
  await expect(page.getByText("Alex Example").first()).toBeVisible();
});

test("a file for another service, an unknown one and a PDF each get a helpful answer by keyboard", async ({
  page,
}) => {
  await page.goto("/connect");
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    (async () => {
      await page.getByLabel(/Drop a file you downloaded/).focus();
      await page.keyboard.press("Enter");
    })(),
  ]);
  await chooser.setFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("milk"),
  });
  await expect(answer(page)).toHaveText("Where is this file from?");
  await expect(answer(page)).toBeFocused();
  await expect(page.getByRole("button", { name: "Add to my pod" })).toHaveCount(0);
  await page.getByLabel("Which service is it from?").selectOption("Goodreads");
  await page.getByRole("button", { name: "Add to my pod" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Goodreads sync didn't finish" })).toBeFocused();
  await accessible(page);

  await drop(page, Buffer.from("%PDF-1.7\n1 0 obj"), "statement.csv");
  await expect(answer(page)).toHaveText("This file can't be added");
  await accessible(page);

  await page.goto("/connect/goodreads");
  await page
    .getByLabel(/Drop your Goodreads file here/)
    .setInputFiles({ name: "x.csv", mimeType: "text/csv", buffer: Buffer.from(NETFLIX_CSV) });
  await page.getByRole("button", { name: "Add as Netflix" }).click();
  await expect(page.getByRole("heading", { name: /^Added \d+ items to Media$/ })).toBeVisible();
  await expect(page).toHaveURL("/connect/netflix");
});
