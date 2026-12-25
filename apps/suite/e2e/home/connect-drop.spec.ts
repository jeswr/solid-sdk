// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import {
  ARCHIVE_SAMPLES,
  GOODREADS_CSV,
  NETFLIX_CSV,
  PLAIN_SAMPLES,
  POCKET_CSV,
  zipOf,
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
  // Only the columns speak for it, so this is a question.
  await expect(answer(page)).toHaveText("Is this your Netflix viewing history?");
  await expect(answer(page)).toBeFocused();
  // What is in it, before anything is added.
  await expect(page.getByRole("heading", { name: "In this file" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "titles you watched" })).toHaveText(
    /^2 titles you watched \(.*2026\): “Harbour Lights: Season 1: The Tide” and “Paper Lanterns”$/,
  );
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
  // Music opens on what was played last; an older listening history is under History.
  await page.getByRole("main").getByRole("link", { name: "History", exact: true }).first().click();
  await expect(page).toHaveURL(/\/music\/history/);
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
  await expect(page.getByRole("heading", { name: "You already have all of this" })).toBeVisible();
});

test("statements from a bank we don't know are checked with the person, then added to one account", async ({
  page,
}) => {
  const month = (...rows: string[]) => `Date;Description;Amount;Currency\n${rows.join("\n")}\n`;
  await drop(
    page,
    Buffer.from(
      zipOf({
        "january.csv": month("13/01/2026;Coffee;-2,50;GBP", "13/01/2026;Coffee;-2,50;GBP"),
        "february.csv": month("03/02/2026;Rent;-1.050,00;GBP"),
      }),
    ),
  );
  await expect(answer(page)).toHaveText("This looks like a bank statement");
  await expect(page.getByText("february.csv and january.csv")).toBeVisible();
  await page.getByRole("button", { name: "Add to my pod" }).click();
  const dates = page.getByRole("group", { name: "Which is right for the dates in february.csv?" });
  await expect(dates).toBeVisible();
  // Once the files had been read, the focused heading used to be replaced by another.
  await expect(page.getByRole("heading", { name: "Your bank statements" })).toBeFocused();
  await page.getByRole("button", { name: "Add transactions" }).click();
  await expect(dates.getByRole("alert")).toHaveText("Choose which dates are right.");
  await expect(dates.getByRole("radio").first()).toBeFocused();
  await expect(dates.getByRole("alert")).toBeInViewport();
  await accessible(page);
  await dates.getByLabel("03/02/2026 is 3 February 2026").check();
  await expect(
    page.getByRole("row", { name: "3 February 2026 Rent None −£1,050.00" }),
  ).toBeVisible();
  await expect(page.getByRole("row", { name: "13 January 2026 Coffee None −£2.50" })).toHaveCount(
    2,
  );
  await expect(page.getByLabel("Account in Money").nth(1).locator("option:checked")).toHaveText(
    "Same as february.csv",
  );
  await accessible(page);
  await page.getByRole("button", { name: "Add 3 transactions" }).click();
  await expect(page.getByRole("heading", { name: "Added 3 items to Money" })).toBeFocused();
});

test("a second Letterboxd file asks before anything goes, and sample data keeps away", async ({
  page,
}) => {
  const films = (...names: string[]) => ({
    name: "letterboxd.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(
      zipOf({
        "watchlist.csv": `Date,Name,Year,Letterboxd URI\n${names
          .map((name) => `2026-01-02,${name},2020,https://boxd.it/${name.toLowerCase()}`)
          .join("\n")}\n`,
      }),
    ),
  });
  const picker = page.getByLabel(/Drop your Letterboxd file here/);
  await page.goto("/connect/letterboxd");
  await picker.setInputFiles(films("Harbour", "Lanterns"));
  await expect(page.getByRole("heading", { name: /^Added 2 items/ })).toBeVisible();
  await page.getByRole("button", { name: "Add another file" }).click();
  await expect(page.getByText("See an example with sample data")).toHaveCount(0);
  await picker.setInputFiles(films("Orchard"));
  await expect(
    page.getByRole("heading", { name: "Keep what you already have from Letterboxd?" }),
  ).toBeFocused();
  await expect(
    page.getByText(/2 items from Letterboxd that aren't in.*“Harbour” and “Lanterns”/),
  ).toBeVisible();
  await accessible(page);
  await page.getByRole("button", { name: "Keep them" }).click();
  await expect(page.getByRole("heading", { name: /^Added 1 item/ })).toBeFocused();
  await page.goto("/home/media");
  for (const film of ["Harbour", "Lanterns", "Orchard"])
    await expect(page.getByText(film).first()).toBeVisible();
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

test("a long history is counted without stopping the page, and can be left at any time", async ({
  page,
}) => {
  // Counting this took the page more than ten seconds while it was done on the page itself.
  const watched = Array.from({ length: 20_000 }, (_, at) => ({
    header: "YouTube",
    title: `Watched film ${at}`,
    titleUrl: `https://www.youtube.com/watch?v=${String(at).padStart(11, "a")}`,
    time: new Date(Date.UTC(2024, 0, 1, 0, at)).toISOString(),
  }));
  await drop(
    page,
    Buffer.from(
      zipOf({
        "Takeout/YouTube and YouTube Music/history/watch-history.json": JSON.stringify(watched),
      }),
    ),
  );
  await expect(answer(page)).toHaveText("This looks like a Google Takeout archive");
  const longest = await page.evaluate(async () => {
    let [worst, last] = [0, performance.now()];
    for (const end = last + 3000; last < end; ) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
    }
    return worst;
  });
  // Usually under a third of a second. A busy runner alone can add most of a second.
  expect(longest).toBeLessThan(2500);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(answer(page)).toHaveCount(0);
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
  // A wrong answer is found out before anything is added, and another can be given at once.
  const service = page.getByLabel("Which service is it from?");
  await service.selectOption("Goodreads");
  await expect(page.locator(".hm-connect-contents")).toHaveText(
    "We found nothing in this file that can be added.",
  );
  await expect(page.getByRole("button", { name: "Add to my pod" })).toHaveCount(0);
  await expect(service).toHaveValue(/./);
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
