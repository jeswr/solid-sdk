// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const bar = (page: Page) => page.getByRole("region", { name: "Now playing", exact: true });
async function openAlbum(page: Page, title: string) {
  await page.goto("/music/albums");
  await page.getByRole("list", { name: "Albums" }).getByRole("link", { name: title }).click();
  await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
}
/** Play a song the way each device does: a tap on its row, or a double click. */
async function playRow(page: Page, title: string) {
  const row = page.locator(".mus-row", { hasText: title }).first();
  if (isPhone(page)) await row.locator(".mus-track-name strong").click();
  else await row.dblclick();
  await expect(row).toHaveAttribute("data-state", "playing");
}
const playhead = (page: Page) =>
  page.evaluate(() => {
    const audio = document.querySelector("audio");
    return { at: audio?.currentTime ?? 0, playing: Boolean(audio && !audio.paused) };
  });
async function hears(page: Page, after = 0.2) {
  await expect
    .poll(async () => {
      const { at, playing } = await playhead(page);
      return playing && at > after;
    })
    .toBe(true);
}
/** Follow a link in the page, so the app is not loaded again. */
async function openApp(page: Page, path: string) {
  await page.locator(`a[href^="${path}"]`).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(new RegExp(path));
}
async function clearOf(bar: Locator, others: Locator) {
  const own = await bar.boundingBox();
  for (const other of await others.all()) {
    if (!(await other.isVisible())) continue;
    const box = await other.boundingBox();
    if (!own || !box) throw new Error("Not on the page");
    expect(box.y + box.height <= own.y + 1 || box.y >= own.y + own.height - 1).toBe(true);
  }
}

test("a demo song plays, goes on in other apps and comes back to Music", async ({ page }) => {
  const loaded: string[] = [];
  page.on("request", (request) => loaded.push(request.url()));
  await openAlbum(page, "Soft Horizons");
  await expect(page.getByRole("region", { name: "Music player" })).toHaveCount(0);
  await playRow(page, "Morning Glass");
  await hears(page);
  // The song is as long as its row says: 1:34.
  expect(await page.evaluate(() => document.querySelector("audio")?.duration)).toBe(94);

  await openApp(page, "/docs");
  await expect(bar(page)).toContainText("Morning Glass");
  await hears(page, 0.5);
  await clearOf(
    bar(page),
    page.locator(".docs-fab, .suite-tabbar, .suite-rail button, .suite-rail a"),
  );
  const { violations } = await new AxeBuilder({ page })
    .include(".mus-bar")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(violations).toEqual([]);

  await bar(page).getByRole("button", { name: "Next song", exact: true }).click();
  await expect(bar(page)).toContainText("The Long Way Home");
  await hears(page);
  await bar(page).getByRole("button", { name: "Pause", exact: true }).click();
  await expect.poll(async () => (await playhead(page)).playing).toBe(false);
  await bar(page).getByRole("button", { name: "Play", exact: true }).click();
  await hears(page);

  await bar(page)
    .getByRole("link", { name: /The Long Way Home/ })
    .click();
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Music player" })).toContainText(
    "The Long Way Home",
  );
  await expect(page.locator("audio")).toHaveCount(1);
  await hears(page);
  expect(loaded.filter((url) => !/^(?:http:\/\/127\.0\.0\.1|blob:|data:)/u.test(url))).toEqual([]);
});

test("closing the bar stops the music and gives the page its room back", async ({ page }) => {
  await openAlbum(page, "Soft Horizons");
  await playRow(page, "Morning Glass");
  await openApp(page, "/docs");
  await bar(page).getByRole("button", { name: "Stop and close player", exact: true }).click();
  await expect(bar(page)).toHaveCount(0);
  expect((await playhead(page)).playing).toBe(false);
  await expect(page.locator("html")).not.toHaveAttribute("data-music-bar");
  await page.goto("/music");
  await expect(page.getByRole("heading", { level: 1, name: "Music" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Music player" })).toHaveCount(0);
});

test("the last song waits, paused where it stopped, until sign-out", async ({ page }) => {
  await openAlbum(page, "Night Garden");
  await playRow(page, "Between Stations");
  await hears(page, 2);
  await page.goto("/docs");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeAttached();
  await expect(bar(page)).toHaveCount(0);
  await page.goto("/music");
  const player = page.getByRole("region", { name: "Music player", exact: true });
  await expect(player).toContainText("Between Stations");
  expect((await playhead(page)).playing).toBe(false);
  await player.getByRole("button", { name: "Play", exact: true }).filter({ visible: true }).click();
  await hears(page, 2);

  await page
    .getByRole("button", { name: /^Account: / })
    .filter({ visible: true })
    .click();
  await page
    .getByRole("dialog", { name: "Account menu", exact: true })
    .getByRole("button", { name: "Sign out of all accounts", exact: true })
    .click();
  await expect(page).toHaveURL(/\/welcome$/u);
  await expect(page.locator("audio")).toHaveCount(0);
  expect(
    await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("music:"))),
  ).toEqual([]);
});

test("search finds songs, albums, artists and playlists", async ({ page }) => {
  await page.goto("/music/search?q=so");
  const found = page.locator(".mus-content");
  // The first visit fills the demo pod with music, which takes a busy machine a while.
  await expect(found.locator(".mus-row").first()).toBeVisible({ timeout: 30_000 });
  for (const [section, name] of [
    ["Artists", "Sol Anara"],
    ["Albums", "Soft Horizons"],
  ] as const)
    await expect(
      found.getByRole("region", { name: section }).getByRole("link", { name: new RegExp(name) }),
    ).toBeVisible();
  await expect(found.getByRole("region", { name: "Songs" }).locator(".mus-row")).not.toHaveCount(0);
  await page.goto("/music/search?q=deep%20focus");
  await expect(
    found.getByRole("region", { name: "Playlists" }).getByRole("link", { name: /Deep focus/ }),
  ).toBeVisible();
});

test("a smart playlist fills itself, can be changed and is still there later", async ({ page }) => {
  await page.goto("/music/playlists");
  await page.getByRole("button", { name: "New smart playlist", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New smart playlist", exact: true });
  await dialog.getByLabel("Name", { exact: true }).fill("Rainy days");
  await dialog.getByLabel("Subject of condition 1").selectOption("Album");
  await dialog.getByLabel("Value of condition 1").fill("After the Rain");
  await expect(dialog.getByRole("status")).toHaveText("5 songs fit now.");
  await dialog.getByRole("button", { name: "Create playlist", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Rainy days" })).toBeVisible();
  await expect(page.locator(".mus-row")).toHaveCount(5);
  await page.reload();
  await expect(page.locator(".mus-row")).toHaveCount(5);
  await page.getByRole("button", { name: "More actions for Rainy days", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Edit/ }).click();
  const edit = page.getByRole("dialog", { name: "Edit smart playlist", exact: true });
  await edit.getByRole("button", { name: "Add condition", exact: true }).click();
  await edit.getByLabel("Subject of condition 2").selectOption("Liked");
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".mus-row")).toHaveCount(1);
});

test("the sleep timer and the full-screen player", async ({ page }) => {
  await openAlbum(page, "Soft Horizons");
  await playRow(page, "Morning Glass");
  await page.getByRole("button", { name: "Expand player", exact: true }).click();
  const now = page.getByRole("dialog", { name: "Now playing", exact: true });
  await expect(now.getByRole("slider", { name: "Seek" })).toBeVisible();
  const picture = await now.locator(".mus-now-panel .mus-artwork").boundingBox();
  expect(Math.abs((picture?.width ?? 0) - (picture?.height ?? 1))).toBeLessThan(2);
  await now.getByRole("button", { name: "Sleep timer", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "15 minutes", exact: true }).click();
  await expect(now.getByRole("button", { name: /^Sleep timer: 15 minutes left/ })).toBeFocused();
  // The end of the song leads into the next one on the album. The closing menu may still be
  // handing the focus back, so the key is pressed again if it went there.
  await expect(async () => {
    await now.getByRole("slider", { name: "Seek" }).focus();
    await page.keyboard.press("End");
    await expect(now.getByRole("link", { name: "The Long Way Home" })).toBeVisible({
      timeout: 1500,
    });
  }).toPass();
});

test("the last song stays, paused, when the queue ends", async ({ page }) => {
  await openAlbum(page, "Soft Horizons");
  await playRow(page, "Wildflower");
  await hears(page);
  const player = page.getByRole("region", { name: "Music player", exact: true });
  await expect(
    player.getByRole("button", { name: "Next song", exact: true }).filter({ visible: true }),
  ).toHaveAttribute("aria-disabled", "true");
  await player.getByRole("button", { name: "Expand player", exact: true }).click();
  const now = page.getByRole("dialog", { name: "Now playing", exact: true });
  await now.getByRole("slider", { name: "Seek" }).focus();
  await page.keyboard.press("End");
  // The view stays open on the same song; it used to close, and the queue was forgotten.
  await expect(now.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await expect(now.getByRole("link", { name: "Wildflower" })).toBeVisible();
  await now.getByRole("button", { name: "Queue", exact: true }).click();
  await expect(
    now.getByRole("list", { name: "Songs in the queue" }).getByRole("listitem"),
  ).toHaveCount(5);
  await now.getByRole("button", { name: "Play", exact: true }).click();
  await hears(page);
});

test("removing the current song while paused stays quiet, and a deleted song leaves the queue", async ({
  page,
}) => {
  await openAlbum(page, "Soft Horizons");
  await playRow(page, "Morning Glass");
  await hears(page);
  const player = page.getByRole("region", { name: "Music player", exact: true });
  await player
    .getByRole("button", { name: "Pause", exact: true })
    .filter({ visible: true })
    .click();
  const queue = page.getByRole("list", { name: "Songs in the queue" });
  await player.getByRole("button", { name: "Expand player", exact: true }).click();
  const now = page.getByRole("dialog", { name: "Now playing", exact: true });
  await now.getByRole("button", { name: "Queue", exact: true }).click();
  await queue.getByRole("button", { name: "More actions for Morning Glass", exact: true }).click();
  await page.getByRole("menuitem", { name: "Remove from queue", exact: true }).click();
  await expect(queue.getByRole("listitem")).toHaveCount(4);
  await expect(now.getByRole("link", { name: "The Long Way Home" })).toBeVisible();
  expect((await playhead(page)).playing).toBe(false);
  await now.getByRole("button", { name: "Close", exact: true }).click();

  const row = page.locator(".mus-row", { hasText: "The Long Way Home" }).first();
  await row.hover();
  await row.getByRole("button", { name: "More actions for The Long Way Home" }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Delete The Long Way Home?", exact: true })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(player).toContainText("Quiet Current");
  expect((await playhead(page)).playing).toBe(false);
});
