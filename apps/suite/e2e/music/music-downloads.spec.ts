// AUTHORED-BY Claude Opus 5.6
// What is downloaded is there without a connection, also for someone who opens the app that way,
// and nothing of it stays behind after signing out.
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});
const rows = (page: Page) => page.locator(".mus-row");
const databases = (page: Page) =>
  page.evaluate(async () =>
    (await indexedDB.databases())
      .map(({ name }) => name ?? "")
      .filter((name) => name.startsWith("suite.music.")),
  );
/** The Music pages that this browser can open without a connection. */
const pages = (page: Page) =>
  page.evaluate(async () => {
    const found: string[] = [];
    for (const name of await caches.keys())
      if (name.startsWith("suite-pages-"))
        for (const { url } of await (await caches.open(name)).keys())
          if (url.includes("/music")) found.push(new URL(url).pathname);
    return found;
  });
async function downloadAlbum(page: Page) {
  await page.goto("/music/albums");
  await page
    .getByRole("link", { name: /Night Garden/ })
    .first()
    .click({ timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Night Garden" })).toBeVisible();
  const songs = await rows(page).count();
  await page.getByRole("button", { name: "Download Night Garden", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Remove the download of Night Garden" }),
  ).toBeVisible({ timeout: 30_000 });
  return songs;
}

test("someone who opens Music without a connection finds and plays what was downloaded", async ({
  page,
  context,
}) => {
  test.slow();
  const songs = await downloadAlbum(page);
  // Songs was never opened here, and is kept as well.
  await expect.poll(() => pages(page), { timeout: 30_000 }).toContain("/music/tracks");
  await expect.poll(async () => (await pages(page)).length).toBeGreaterThan(7);
  await page.close();

  await context.setOffline(true);
  const later = await context.newPage();
  await later.goto("/music/playlists");
  await expect(later.getByText("No connection. Your downloaded songs still play.")).toBeVisible({
    timeout: 30_000,
  });
  await later
    .locator(".mus-content")
    .getByRole("link", { name: /^Downloaded/ })
    .click();
  await expect(later.getByRole("heading", { level: 1, name: "Downloaded" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(rows(later)).toHaveCount(songs);
  await later.getByRole("button", { name: "Play", exact: true }).first().click();
  await expect
    .poll(() => later.evaluate(() => document.querySelector("audio")?.currentTime ?? 0))
    .toBeGreaterThan(0.2);
  await context.setOffline(false);
  await expect(later.getByText("No connection. Your downloaded songs still play.")).toBeHidden();
});

test("a downloaded playlist keeps up with songs added to it, also at the next visit", async ({
  page,
}) => {
  test.slow();
  await page.goto("/music/playlists");
  await page
    .getByRole("list", { name: "Your playlists", exact: true })
    .getByRole("link", { name: /^Slow mornings/ })
    .click({ timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Slow mornings" })).toBeVisible();
  const songs = await rows(page).count();
  await page.getByRole("button", { name: "Download Slow mornings", exact: true }).click();
  const downloaded = page.getByRole("button", { name: "Remove the download of Slow mornings" });
  await expect(downloaded).toBeVisible({ timeout: 60_000 });
  await page.reload();
  await expect(downloaded).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Add songs", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("searchbox", { name: "Find songs" }).fill("Night Bloom");
  await dialog.getByRole("checkbox").first().click();
  await dialog.getByRole("button", { name: /^Add/ }).click();
  await expect(rows(page)).toHaveCount(songs + 1);
  await expect(
    rows(page).filter({ hasText: "Night Bloom" }).getByRole("img", { name: "Downloaded" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(downloaded).toBeVisible();
});

test("signing out takes the downloads and the pages that name them along", async ({ page }) => {
  await downloadAlbum(page);
  expect(await databases(page)).toHaveLength(1);
  await expect.poll(() => pages(page), { timeout: 30_000 }).not.toEqual([]);
  await page
    .getByRole("button", { name: /^Account: / })
    .filter({ visible: true })
    .click();
  await page
    .getByRole("dialog", { name: "Account menu", exact: true })
    .getByRole("button", { name: "Sign out of all accounts", exact: true })
    .click();
  await expect(page).toHaveURL(/\/welcome$/u);
  await expect.poll(() => databases(page)).toEqual([]);
  await expect.poll(() => pages(page)).toEqual([]);
});
